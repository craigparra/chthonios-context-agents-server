import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kitClient, kitEnv, ToolError } from '../src/live/kit.ts';

const start = (t: { after(fn: () => Promise<void>): void }) => {
  const kit = kitClient(process.execPath, [new URL('fixtures/kit-mcp.ts', import.meta.url).pathname], {});
  t.after(() => kit.close());
  return kit;
};
const signal = () => AbortSignal.timeout(20_000);

test("a tool's JSON answer is returned as a value", async (t) => {
  assert.deepEqual(await start(t).call('echo', { a: 1 }, signal()), { a: 1 });
});

test("a refusal is a ToolError with the tool's message", async (t) => {
  await assert.rejects(start(t).call('refuse', {}, signal()), (e: unknown) => e instanceof ToolError && e.message === 'no corpus');
});

test('a crashed kit is started again for the next call', async (t) => {
  const kit = start(t);
  await assert.rejects(kit.call('crash', {}, signal()), ToolError);
  assert.deepEqual(await kit.call('echo', { a: 2 }, signal()), { a: 2 });
});

test('a call stops at the timeout it is given, and the kit is started again for the next call', async (t) => {
  const kit = start(t);
  await assert.rejects(kit.call('slow', { ms: 3000 }, signal(), 200), ToolError);
  assert.deepEqual(await kit.call('echo', { a: 3 }, signal()), { a: 3 });
});

test('a call given a longer timeout finishes', async (t) => {
  assert.deepEqual(await start(t).call('slow', { ms: 300 }, signal(), 5000), { done: true });
});

const delivery = {
  FLOW_DELIVER_REMOTE: '/deliver/flows.git',
  FLOW_DELIVER_SSH_KEY: '/keys/deploy',
  FLOW_DELIVER_KNOWN_HOSTS: '/keys/known_hosts',
  FLOW_DELIVER_AUTHOR_NAME: 'Delivery',
  FLOW_DELIVER_AUTHOR_EMAIL: 'delivery@example.invalid',
  FLOW_JUDGE_IMAGES: 'python:3.12-slim node:22.24.0-slim',
};

test('the kit is handed its configuration, a home and the delivery variables that are set', () => {
  assert.deepEqual(kitEnv({ ...delivery, HOME: '/home/node', CHTHONIOS_AUTHORIZATION: 'Bearer x' }, '/config/kit-mcp.json'),
    { CHTHONIOS_MCP_CONFIG: '/config/kit-mcp.json', HOME: '/home/node', CHTHONIOS_AUTHORIZATION: 'Bearer x', ...delivery });
  assert.deepEqual(kitEnv({}, '/config/kit-mcp.json'), { CHTHONIOS_MCP_CONFIG: '/config/kit-mcp.json', HOME: '/tmp' });
});

test('an empty delivery variable is left out', () => {
  const env = kitEnv({ ...delivery, FLOW_DELIVER_REMOTE: '', FLOW_DELIVER_SSH_KEY: '' }, '/c');
  assert.equal(Object.hasOwn(env, 'FLOW_DELIVER_REMOTE'), false);
  assert.equal(Object.hasOwn(env, 'FLOW_DELIVER_SSH_KEY'), false);
  assert.equal(env.FLOW_DELIVER_KNOWN_HOSTS, '/keys/known_hosts');
});

test("nothing else of the agent server's environment reaches the kit", async (t) => {
  const secrets = { OPENCODE_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', AGENT_SENDER_TOKEN: 'k', CHTHONIOS_PUBLISHER_AUTHORIZATION: 'k',
    FLOW_DELIVER_OTHER: 'k', flow_deliver_remote: 'k', GIT_SSH_COMMAND: 'k', SSH_AUTH_SOCK: 'k' };
  const env = kitEnv({ ...process.env, ...secrets, ...delivery, HOME: '/home/node' }, '/c');
  assert.deepEqual(Object.keys(env).sort(), ['CHTHONIOS_MCP_CONFIG', 'HOME', ...Object.keys(delivery)].sort());
  // The child process, started with those, holds none of the secrets even when this process does.
  Object.assign(process.env, secrets);
  t.after(() => { for (const key of Object.keys(secrets)) delete process.env[key]; });
  const kit = kitClient(process.execPath, [new URL('fixtures/kit-mcp.ts', import.meta.url).pathname], env);
  t.after(() => kit.close());
  const held = await kit.call('env', {}, signal()) as string[];
  for (const key of Object.keys(secrets)) assert.equal(held.includes(key), false, key);
  for (const key of Object.keys(env)) assert.equal(held.includes(key), true, key);
});

test("a call that times out doesn't stop another call in flight, and later calls get a new process", async (t) => {
  const kit = start(t);
  const first = await kit.call('pid', {}, signal()) as number;
  const long = kit.call('slow', { ms: 4500 }, signal(), 20_000); // longer than the 2 seconds a closing kit is given
  await assert.rejects(kit.call('slow', { ms: 9000 }, signal(), 200), ToolError);
  const next = await kit.call('pid', {}, signal()) as number;
  assert.notEqual(next, first);
  assert.deepEqual(await long, { done: true });
});

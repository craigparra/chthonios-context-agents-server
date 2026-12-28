import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { generateText } from 'ai';
import { limitsFor, resolveProfile, type Profile } from '../src/live/provider.ts';
import { endpoint } from './live-http.ts';

const env = { ROUTINE_KEY: 'routine-secret', REASONING_KEY: 'reasoning-secret' };

test('same model, different connection and selected key', async t => {
  const { calls, routine, reasoning } = await endpoint(t, () => 'ok');
  for (const profile of [routine, reasoning]) {
    const model = resolveProfile(profile, env, 'attempt-1');
    assert.equal(model.specificationVersion, 'v4');
    assert.equal(model.modelId, profile.model);
    const reply = await generateText({ model, prompt: 'test', maxRetries: 0, maxOutputTokens: 64 });
    assert.equal(reply.text, 'ok');
  }
  assert.deepEqual(calls.map(r => r.path), ['/v1/chat/completions', '/v1/messages']);
  assert.equal(calls[0]!.headers.authorization, 'Bearer routine-secret');
  assert.equal(calls[1]!.headers['x-api-key'], 'reasoning-secret');
  assert.equal(calls[0]!.headers['x-opencode-session'], 'attempt-1');
  assert.equal(calls[1]!.headers['x-opencode-session'], undefined);
  for (const call of calls) {
    assert.match(call.headers['user-agent']!, /chthonios-context-agents-server/);
    assert.doesNotMatch(call.body, /secret/);
  }
});

test('missing selected key sends nothing, even with another available provider', async t => {
  const { calls, routine, reasoning } = await endpoint(t, () => 'unused');
  for (const profile of [routine, reasoning]) {
    assert.throws(() => resolveProfile(profile, { ANTHROPIC_API_KEY: 'unused' }, 'attempt'), /credential/);
  }
  assert.equal(calls.length, 0);
});

test('profiles reject unsafe connection options', async t => {
  const { routine } = await endpoint(t, () => 'unused');
  const changes: Partial<Profile>[] = [
    { baseURL: undefined }, { baseURL: 'http://example.org' },
    { baseURL: 'https://user:pass@example.org' }, { baseURL: 'https://example.org/?key=test' },
    { sessionHeader: 'Authorization' }, { sessionHeader: 'X-API-Key' },
    { sessionHeader: 'x-invalid header' }, { model: ' ' }, { apiKeyEnv: 'toString' },
  ];
  for (const change of changes) assert.throws(() => resolveProfile({ ...routine, ...change }, env, 'attempt'));
});

test('a profile with no limits gets the defaults', async t => {
  const { routine } = await endpoint(t, () => 'unused');
  assert.deepEqual(limitsFor('routine', routine, {}), { contextBytes: 262144, outputBytes: 65536, callSeconds: 600 });
});

test('a profile sets its own limits, and the environment overrides them', async t => {
  const { routine } = await endpoint(t, () => 'unused');
  const own = { ...routine, contextBytes: 100000, outputBytes: 9000, dailyCalls: 40 };
  assert.deepEqual(limitsFor('routine', own, {}), { contextBytes: 100000, outputBytes: 9000, callSeconds: 600, dailyCalls: 40 });
  assert.deepEqual(limitsFor('routine', own, { AGENT_LIMITS_ROUTINE_OUTPUT_BYTES: '65536', AGENT_LIMITS_ROUTINE_DAILY_CALLS: '7' }),
    { contextBytes: 100000, outputBytes: 65536, callSeconds: 600, dailyCalls: 7 });
  assert.equal(limitsFor('a-b', routine, { AGENT_LIMITS_A_B_CONTEXT_BYTES: '5000' }).contextBytes, 5000);
});

test('a malformed limit in the environment is refused, naming the variable', async t => {
  const { routine } = await endpoint(t, () => 'unused');
  assert.equal(limitsFor('routine', routine, { AGENT_LIMITS_ROUTINE_CONTEXT_BYTES: '' }).contextBytes, 262144);
  for (const bad of ['abc', '0', '-1', '1.5', ' 5'])
    assert.throws(() => limitsFor('routine', routine, { AGENT_LIMITS_ROUTINE_CONTEXT_BYTES: bad }),
      /^Error: Invalid AGENT_LIMITS_ROUTINE_CONTEXT_BYTES$/);
  assert.throws(() => resolveProfile({ ...routine, outputBytes: 0 }, env, 'a'), /Invalid provider profile/);
});

test('the limit on one call is 600 seconds unless set, and at most 900', async t => {
  const { routine } = await endpoint(t, () => 'unused');
  assert.equal(limitsFor('routine', { ...routine, callSeconds: 40 }, {}).callSeconds, 40);
  assert.equal(limitsFor('routine', { ...routine, callSeconds: 40 }, { AGENT_LIMITS_ROUTINE_CALL_SECONDS: '900' }).callSeconds, 900);
  assert.throws(() => limitsFor('routine', routine, { AGENT_LIMITS_ROUTINE_CALL_SECONDS: '901' }),
    /^Error: Invalid AGENT_LIMITS_ROUTINE_CALL_SECONDS$/);
  assert.throws(() => resolveProfile({ ...routine, callSeconds: 901 }, env, 'a'), /Invalid provider profile/);
  assert.doesNotThrow(() => resolveProfile({ ...routine, callSeconds: 900 }, env, 'a'));
});

// Node's fetch gives up on its own after 300 seconds without headers. A shorter limit of that kind stands in for it.
test('a slow reply is not cut by the limits fetch has of its own', { timeout: 10_000 }, async t => {
  const key = Symbol.for('undici.globalDispatcher.1');
  const global = globalThis as unknown as Record<symbol, { constructor: new (options: object) => unknown }>;
  await fetch('data:,');
  const was = global[key]!;
  global[key] = new was.constructor({ headersTimeout: 100, bodyTimeout: 100 }) as typeof was;
  t.after(() => { global[key] = was; });
  const { routine } = await endpoint(t, () => delay(2000, 'late'));
  const reply = await generateText({ model: resolveProfile(routine, env, 'a'), prompt: 'test', maxRetries: 0, maxOutputTokens: 64 });
  assert.equal(reply.text, 'late');
});

test("without Node's dispatcher, calls go by plain fetch, and it is said once", async t => {
  const { routine } = await endpoint(t, () => 'ok');
  const lines: string[] = [];
  t.mock.method(console, 'error', (line: string) => { lines.push(line); });
  const real = globalThis.fetch;
  const sent: (RequestInit | undefined)[] = [];
  t.mock.method(globalThis, 'fetch', (input: string | URL | Request, init?: RequestInit) => (sent.push(init), real(input, init)));
  // An empty scope stands in for a Node that keeps its dispatcher under another name.
  const model = resolveProfile(routine, env, 'a', {});
  resolveProfile(routine, env, 'b', {});
  const reply = await generateText({ model, prompt: 'test', maxRetries: 0, maxOutputTokens: 64 });
  assert.equal(reply.text, 'ok');
  assert.ok(!('dispatcher' in sent[0]!));
  assert.deepEqual(lines, ["Node's fetch dispatcher wasn't found, so a model call also ends after 300 seconds without a reply, whatever callSeconds says"]);
});

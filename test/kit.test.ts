import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kitClient, ToolError } from '../src/live/kit.ts';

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

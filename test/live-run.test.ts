import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { resolveProfile } from '../src/live/provider.ts';
import { runOnce } from '../src/live/run.ts';
import { endpoint, submitted } from './live-http.ts';

const input = { attemptId: 'first', question: 'Which field does Ledger read?', text: 'const ledgerId = order.orderNumber\n' };
const env = { ROUTINE_KEY: 'routine-secret' };

test('answer cites this input, unknown usage stays unknown', async t => {
  const { calls, routine } = await endpoint(t, call =>
    JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] }));
  const model = resolveProfile(routine, env, input.attemptId);
  const result = await runOnce(model, input, new AbortController().signal);
  assert.equal(calls.length, 1);
  const material = submitted(calls[0]!);
  assert.equal(material.text, input.text);
  assert.equal(material.ref.revision, createHash('sha256').update(input.text).digest('hex'));
  assert.ok(calls[0]!.body.includes(input.question));
  assert.doesNotMatch(calls[0]!.body, /routine-secret/);
  assert.equal(result.attemptId, input.attemptId);
  assert.equal(result.provider, model.provider);
  assert.equal(result.model, model.modelId);
  assert.ok(result.elapsedMs > 0);
  assert.equal(result.answer, 'orderNumber');
  assert.deepEqual(result.evidence, [material.ref]);
  assert.deepEqual(result.usage, { input: 'unknown', output: 'unknown' });
});

test('wrong revision, malformed output and other decisions fail without another turn', async t => {
  const { calls, routine } = await endpoint(t, call => {
    if (calls.length === 1) return JSON.stringify({
      kind: 'answer', answer: 'orderNumber', evidence: [{ ...submitted(call).ref, revision: 'wrong' }],
    });
    return calls.length === 2 ? 'hello' : '{"kind":"stop","reason":"done"}';
  });
  const model = resolveProfile(routine, env, input.attemptId);
  for (const reason of [/evidence/, /decision/, /decision/]) {
    await assert.rejects(runOnce(model, input, new AbortController().signal), reason);
  }
  assert.equal(calls.length, 3);
});

test('timeout stops after one request', { timeout: 5000 }, async t => {
  const abort = new AbortController();
  const { calls, routine } = await endpoint(t, () => {
    abort.abort(new DOMException('expired', 'TimeoutError'));
    return undefined;
  });
  await assert.rejects(runOnce(resolveProfile(routine, env, input.attemptId), input, abort.signal), /timeout/);
  assert.equal(calls.length, 1);
});

test('partial usage preserves unknown totals and explicit zeros independently', async t => {
  const results = [];
  for (const counts of [{ prompt_tokens: 7 }, { completion_tokens: 5, prompt_tokens: null },
    {}, { prompt_tokens: 0, completion_tokens: 0 }]) {
    const { routine } = await endpoint(t, call =>
      JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] }), 200, counts);
    const result = await runOnce(resolveProfile(routine, env, input.attemptId), input, new AbortController().signal);
    results.push(result.usage);
  }
  assert.deepEqual(results, [
    { input: 7, output: 'unknown' }, { input: 'unknown', output: 5 },
    { input: 'unknown', output: 'unknown' }, { input: 0, output: 0 },
  ]);
});

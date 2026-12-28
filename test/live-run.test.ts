import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { DEFAULT_LIMITS, resolveProfile } from '../src/live/provider.ts';
import { fits, runOnce } from '../src/live/run.ts';
import { endpoint, submitted } from './live-http.ts';

const input = { attemptId: 'first', question: 'Which field does Ledger read?', text: 'const ledgerId = order.orderNumber\n' };
const env = { ROUTINE_KEY: 'routine-secret' };
const skillOf = (text: string) => ({
  purpose: 'loadSkill' as const, text, bytes: Buffer.byteLength(text), sensitivity: 'public' as const, locations: ['external'],
  digest: createHash('sha256').update(text).digest('hex'),
  ref: { context: 'chthonios', apiVersion: 'kit.chthonios.org/v1', namespace: 'context-kit', kind: 'Skill', name: 'big', revision: 'big-0123456789ab' },
});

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

test('a large skill fits the default limits, and not a small context', async t => {
  const { calls, routine } = await endpoint(t, call =>
    JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] }));
  const big = { ...input, skill: skillOf('x'.repeat(36000)) };
  const result = await runOnce(resolveProfile(routine, env, input.attemptId), big, new AbortController().signal,
    DEFAULT_LIMITS);
  assert.equal(result.answer, 'orderNumber');
  assert.equal(calls.length, 1);
  await assert.rejects(runOnce(resolveProfile(routine, env, input.attemptId), big, new AbortController().signal,
    { ...DEFAULT_LIMITS, contextBytes: 32768 }), /Model or input outside limits/);
});

test('a long reply is accepted within the output limit', async t => {
  const long = 'y'.repeat(20000);
  const { routine } = await endpoint(t, call =>
    JSON.stringify({ kind: 'answer', answer: long, evidence: [submitted(call).ref] }));
  const result = await runOnce(resolveProfile(routine, env, input.attemptId), input, new AbortController().signal,
    DEFAULT_LIMITS);
  assert.equal(result.answer, long);
});

test('a reply that fills the output limit fails, naming outputBytes', async t => {
  const { routine } = await endpoint(t, call =>
    JSON.stringify({ kind: 'answer', answer: 'z'.repeat(2000), evidence: [submitted(call).ref] }), 200,
    { prompt_tokens: 10, completion_tokens: 1000 });
  await assert.rejects(runOnce(resolveProfile(routine, env, input.attemptId), input, new AbortController().signal,
    { ...DEFAULT_LIMITS, outputBytes: 1000 }), /^Error: Reply reached the output limit: outputBytes$/);
});

test('a call of more than a minute answers within the default limit', { timeout: 10_000 }, async t => {
  // The clock is the test's: the provider answers 61 seconds after the call.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const abort = new AbortController();
    setTimeout(() => abort.abort(new DOMException('expired', 'TimeoutError')), ms);
    return abort.signal;
  });
  const { routine } = await endpoint(t, call => {
    t.mock.timers.tick(61_000);
    return JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] });
  });
  const result = await runOnce(resolveProfile(routine, env, input.attemptId), input, new AbortController().signal);
  assert.equal(result.answer, 'orderNumber');
});

test('a call over its limit says how long it waited, and which setting changes it', { timeout: 5000 }, async t => {
  const { calls, routine } = await endpoint(t, () => undefined);
  await assert.rejects(
    runOnce(resolveProfile(routine, env, input.attemptId), input, new AbortController().signal, { ...DEFAULT_LIMITS, callSeconds: 1 }),
    /^Error: Provider timeout after 1 s: the limit is callSeconds, or AGENT_LIMITS_<PROFILE>_CALL_SECONDS$/);
  assert.equal(calls.length, 1);
});

// The worker takes a message of a limited size, and JSON makes a text of quotes or newlines longer.
test('whatever fits the context limit reaches the model, and one more is refused naming the limit', { timeout: 60_000 }, async t => {
  const { calls, routine } = await endpoint(t, call =>
    JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] }));
  const model = resolveProfile(routine, env, input.attemptId);
  for (const unit of ['a', '"', '\n', '\\', '\u0001', '€', '😀', '\u2028']) {
    const of = (n: number) => ({ ...input, text: 'x' + unit.repeat(n) });
    let least = 0;
    let over = DEFAULT_LIMITS.contextBytes;
    while (over - least > 1) {
      const middle = (least + over) >> 1;
      if (fits(model, of(middle), DEFAULT_LIMITS)) least = middle;
      else over = middle;
    }
    assert.ok(least > 10_000, JSON.stringify(unit));
    const result = await runOnce(model, of(least), new AbortController().signal);
    assert.equal(result.answer, 'orderNumber', JSON.stringify(unit));
    await assert.rejects(runOnce(model, of(over), new AbortController().signal), /^Error: Model or input outside limits: contextBytes$/);
  }
  assert.equal(calls.length, 8);
});

test('a reply that fills the output limit with characters JSON escapes reaches the worker', { timeout: 20_000 }, async t => {
  const limits = { ...DEFAULT_LIMITS, contextBytes: 8192, outputBytes: 200_000 };
  let quoted = false;
  const { routine } = await endpoint(t, call => {
    const reply = (answer: string) => JSON.stringify({ kind: 'answer', answer, evidence: [submitted(call).ref] });
    // Once quotes and backslashes in the answer, and once newlines between the tokens, each to the last byte.
    const text = quoted ? reply('"\\'.repeat((limits.outputBytes - reply('').length) >> 2)) : reply('y');
    quoted = true;
    return text.replace(/^\{/, '{' + '\n'.repeat(limits.outputBytes - Buffer.byteLength(text)));
  });
  const model = resolveProfile(routine, env, input.attemptId);
  assert.equal((await runOnce(model, input, new AbortController().signal, limits)).answer, 'y');
  assert.match((await runOnce(model, input, new AbortController().signal, limits)).answer, /^"\\/);
});

test('a refused request says its status, and a cut or long reply says which limit', async t => {
  const answer = (call: Parameters<typeof submitted>[0], size: number) =>
    JSON.stringify({ kind: 'answer', answer: 'z'.repeat(size), evidence: [submitted(call).ref] });
  const limits = { ...DEFAULT_LIMITS, outputBytes: 1000 };
  const fail = async (status: number, size: number, usage: { completion_tokens: number } | undefined, says: RegExp) => {
    const { routine } = await endpoint(t, call => (status === 200 ? answer(call, size) : 'SECRET'), status, usage);
    await assert.rejects(runOnce(resolveProfile(routine, env, input.attemptId), input, new AbortController().signal, limits), says);
  };
  await fail(400, 0, undefined, /^Error: Provider request failed: HTTP 400, so the input or outputBytes may be over what the model takes$/);
  await fail(429, 0, undefined, /^Error: Provider request failed: HTTP 429$/);
  await fail(200, 2000, undefined, /^Error: Reply reached the output limit: outputBytes$/);
  const { routine } = await endpoint(t, call => answer(call, 1), 200, { completion_tokens: 10 }, 'length');
  await assert.rejects(runOnce(resolveProfile(routine, env, input.attemptId), input, new AbortController().signal, limits),
    /^Error: Reply cut at the model's own output limit, under outputBytes$/);
});

// The Anthropic driver lowers a limit above a known model's own, and warns.
test('an output limit above a Claude model\'s own is lowered to it, and the reply is taken', async t => {
  const { calls, reasoning } = await endpoint(t, call =>
    JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] }));
  const result = await runOnce(resolveProfile(reasoning, { REASONING_KEY: 'k' }, input.attemptId), input,
    new AbortController().signal, { ...DEFAULT_LIMITS, outputBytes: 65536 });
  assert.equal(result.answer, 'orderNumber');
  assert.equal(JSON.parse(calls[0]!.body).max_tokens, 64000);
});

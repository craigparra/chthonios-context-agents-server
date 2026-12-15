import assert from 'node:assert/strict';
import test from 'node:test';
import { APICallError } from 'ai';
import { contextOps } from '../src/execution/context.ts';
import { guard } from '../src/execution/guard.ts';
import { modelAdapter, modelReport, promptBytes, type Turn } from '../src/execution/model.ts';
import { selectModel } from '../src/execution/selection.ts';
import { started } from './execution-fixture.ts';
import { completion, scriptedModel } from './scripted-model.ts';

const text = '{"kind":"stop","reason":"done"}';
async function setup() {
  const fixture = await started({ terms: { trial: { reasoning: 'low' } } });
  const controller = new AbortController();
  const { signal } = controller;
  const context = await contextOps(fixture.service, signal).assemble(fixture.handle);
  const selection = selectModel(context.policy, context, 7, 1);
  assert.equal(selection.kind, 'selected');
  const turn: Turn = { context, selection, outputBytes: fixture.terms.outputBytes };
  return { ...fixture, controller, signal, turn, selection };
}

test('one bounded SDK generation sends only approved data and returns separate observed settings', async () => {
  const { turn, signal } = await setup();
  turn.history = ['{"kind":"switch","model":"standard","reason":"earlier"}'];
  turn.context.policy.preferred = 'private-policy';
  const provider = scriptedModel(completion(text, {
    content: [{ type: 'reasoning', text: 'private chain' }, { type: 'text', text }],
    response: { modelId: 'observed-model', body: 'private body' },
  }));
  const adapter = modelAdapter(() => provider);
  assert.equal(adapter.maximumCharge(turn), 2);
  const reply = await adapter.generate(turn, signal);
  assert.equal(reply.text, text);
  assert.deepEqual(modelReport(reply), {
    cost: 2, usage: { input: 100, output: 20 }, reported: { model: 'observed-model' },
  });
  assert.doesNotMatch(JSON.stringify(reply), /private|Ledger/);
  assert.equal(provider.doGenerateCalls.length, 1);
  const options = provider.doGenerateCalls[0]!;
  assert.equal(options.tools?.length ?? 0, 0);
  assert.equal(options.reasoning, 'low');
  assert.equal(options.maxOutputTokens, 4096);
  assert.match(JSON.stringify(options.prompt), /Ledger/);
  assert.match(JSON.stringify(options.prompt), /earlier/);
  assert.doesNotMatch(JSON.stringify(options.prompt), /private-policy/);
  const bytes = Buffer.byteLength(JSON.stringify(options.prompt));
  assert.equal(promptBytes(turn.context, turn.history), bytes);
});

test('retryable error is sanitised and never retried', async () => {
  const { turn, signal } = await setup();
  const provider = scriptedModel(async () => {
    throw new APICallError({ message: 'secret', url: 'private', requestBodyValues: {}, isRetryable: true });
  });
  await assert.rejects(modelAdapter(() => provider).generate(turn, signal), /^Error: Generation failed$/);
  assert.equal(provider.doGenerateCalls.length, 1);
});

test('withdrawal during SDK preparation blocks dispatch before any provider call', async () => {
  const { turn, signal, service, handle, suspend, request } = await setup();
  const provider = scriptedModel(completion(text));
  const pending = guard(service, signal).deferred(handle, { kind: 'model', maximum: 2 },
    (abort, dispatch) => modelAdapter(() => provider).generate(turn, abort, dispatch), modelReport);
  await suspend();
  await assert.rejects(pending);
  assert.equal(provider.doGenerateCalls.length, 0);
  assert.deepEqual(service.inspect(request.actor, request).actions.map(a => a.kind), ['context']);
});

test('in-flight cancellation reaches the injected provider', async () => {
  const { turn, signal, controller } = await setup();
  const started = Promise.withResolvers<AbortSignal>();
  const provider = scriptedModel(async ({ abortSignal }) => {
    started.resolve(abortSignal!);
    return new Promise((_, reject) => abortSignal!.addEventListener('abort', () => reject(Error('secret'))));
  });
  const pending = modelAdapter(() => provider).generate(turn, signal);
  const observed = await started.promise;
  controller.abort();
  await assert.rejects(pending);
  assert.equal(observed.aborted, true);
});

test('absent usage and response settings stay unknown, measured zero is free', async () => {
  const { turn, signal } = await setup();
  for (const total of [undefined, 0]) {
    const result = completion(text, { response: undefined });
    result.usage.inputTokens.total = total;
    result.usage.outputTokens.total = 0;
    const provider = scriptedModel(result);
    const reply = await modelAdapter(() => provider).generate(turn, signal);
    assert.equal(reply.reported.model, undefined);
    assert.equal(reply.cost, total);
    assert.equal(modelReport(reply).cost, total ?? 'unknown');
    assert.equal(reply.usage.output, 0);
  }
});

test('rejects oversize prompts, underquotes, mismatched providers and unsupported settings before sending', async () => {
  const { turn, signal, selection } = await setup();
  const provider = scriptedModel(completion(text));
  const adapter = modelAdapter(() => provider);
  for (const patch of [{ history: ['🔒'.repeat(9000)] }, { selection: { ...selection, maximum: 1 } },
    { selection: { ...selection, reasoning: 'unsupported' } }, { selection: { ...selection, contextBytes: 50 } }]) {
    assert.throws(() => adapter.maximumCharge({ ...turn, ...patch }));
    await assert.rejects(adapter.generate({ ...turn, ...patch }, signal));
  }
  const wrong = scriptedModel(completion(text), 'local');
  await assert.rejects(modelAdapter(() => wrong).generate(turn, signal));
  assert.equal(wrong.doGenerateCalls.length, 0);
  assert.equal(provider.doGenerateCalls.length, 0);
});

test('invalid responses withhold all text but preserve the measured charge for the guard', async () => {
  const { turn, signal } = await setup();
  for (const result of [
    completion(text, { finishReason: { unified: 'length', raw: 'truncated' } }),
    completion(text, { content: [{ type: 'text', text }, { type: 'text', text }] }),
    completion(text, { content: [{ type: 'text', text },
      { type: 'tool-call', toolCallId: '1', toolName: 'read', input: '{}', providerExecuted: true }] }),
    completion(text, { warnings: [{ type: 'unsupported', feature: 'reasoning', details: 'private' }] }),
    completion('🔒'.repeat(1025)),
  ]) {
    const provider = scriptedModel(result);
    const reply = await modelAdapter(() => provider).generate(turn, signal);
    assert.equal(reply.text, '');
    assert.ok(modelReport(reply).failure);
    assert.equal(reply.cost, 2);
    assert.equal(provider.doGenerateCalls.length, 1);
  }
});

test('provider overrun reaches the deferred journal as measured failure', async () => {
  const { turn, service, handle, signal, request } = await setup();
  const result = completion(text);
  result.usage.outputTokens.total = 4097;
  const adapter = modelAdapter(() => scriptedModel(result));
  await assert.rejects(guard(service, signal).deferred(handle,
    { kind: 'model', maximum: adapter.maximumCharge(turn) },
    (abort, dispatch) => adapter.generate(turn, abort, dispatch), modelReport));
  const last = service.inspect(request.actor, request).actions.at(-1)!;
  assert.equal(last.failure, 'overrun');
  assert.equal(last.cost, 3);
  assert.equal(last.usage?.output, 4097);
});

test('provider omitting the usage object cannot turn a successful response into a false measurement', async () => {
  const { turn, signal } = await setup();
  const provider = scriptedModel(completion(text, { usage: undefined }));
  const reply = await modelAdapter(() => provider).generate(turn, signal);
  assert.equal(reply.text, text);
  assert.equal(reply.cost, undefined);
});

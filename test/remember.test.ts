import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextOps } from '../src/execution/context.ts';
import { executor, type Dependencies } from '../src/execution/execute.ts';
import { modelAdapter } from '../src/execution/model.ts';
import { childChannel, nextRequest, parentChannel, parseDecision } from '../src/execution/protocol.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import { deliberateKey } from '../src/memory/policy.ts';
import type { Remember } from '../src/memory/submission.ts';
import { scenario, started } from './execution-fixture.ts';
import { MemoryService } from './memory-service.ts';
import { completion, scriptedModel } from './scripted-model.ts';

const interpretation = 'Ledger consumes the order number through this alias.';
function remember(ref: Remember['ref']): Remember {
  return { kind: 'remember', requestId: 'ledger-alias', ref, interpretation };
}
const optIn = { remember: true, terms: { remember: true } } as const;

test('only the expected decision accepts a receipt', async () => {
  const { service, handle, mapping7 } = await started();
  const { projection } = await contextOps(service, new AbortController().signal).assemble(handle);
  const decision = remember(mapping7);
  const generated = { kind: 'ok', text: JSON.stringify(decision) } as const;
  const turn = { kind: 'turn' } as const;
  const accepted = { kind: 'accepted', receipt: { request: 'opaque' } } as const;
  const disabled = { projection, messageBytes: 65536 };
  assert.throws(() => nextRequest(disabled, turn, generated));
  const initial = { ...disabled, projection: { ...projection, remember: true as const } };
  const parent = parentChannel('private', initial);
  const child = childChannel(parent.init());
  parent.receive(child.request(turn));
  assert.throws(() => parent.reply(accepted));
  child.receive(parent.reply(generated));
  const raw = child.request(decision);
  assert.throws(() => parent.receive(raw.replace('private', 'other')));
  assert.throws(() => parent.receive(raw.replace('ledger-alias', 'another')));
  parent.receive(raw);
  assert.throws(() => parent.reply(generated));
  for (const receipt of [{ request: ' ' }, { request: 'opaque', payer: 'C2' }]) {
    assert.throws(() => parent.reply({ kind: 'accepted', receipt }));
    assert.throws(() => parentChannel('private', { ...initial,
      projection: { ...initial.projection, receipts: [receipt] } }).init());
  }
  const next = nextRequest(initial, decision, child.receive(parent.reply(accepted)));
  assert.deepEqual(next, { kind: 'turn' });
  assert.deepEqual(parent.receive(child.request(next!)), turn);
});

async function fixture(options: Parameters<typeof scenario>[0] = optIn) {
  const service = new MemoryService();
  const { request, mapping7 } = await scenario({ ...options, service });
  const input = remember(mapping7);
  const read = { kind: 'read', tool: 'readMapping', ref: mapping7 };
  const answer = { kind: 'answer', answer: 'Yes', evidence: [mapping7] };
  const { access, grant } = service.authoriseObservation(request, mapping7);
  const revoke = () => service.allowMemory(access, grant, 'inspect', false);
  const steps = [read, input, answer].map(value => JSON.stringify(value));
  let index = 0;
  const provider = scriptedModel(async () => completion(steps[index++]!));
  const deps: Dependencies = { service, memory: service, model: modelAdapter(() => provider),
    now: () => service.policy.now() };
  async function run(signal?: AbortSignal) {
    const result = await executor(deps).run(request, signal);
    assert.equal(result.kind, 'finished');
    assert.ok(result.snapshot.finish);
    return result.snapshot.finish;
  }
  const journal = () => service.inspect(request.actor, request);
  return { service, input, steps, provider, deps, revoke, run, journal, access };
}

test('supervised read, remember and answer keep receipts separate from decisions and journal', async () => {
  const f = await fixture();
  f.service.acceptanceFault = 'after';
  const finish = await f.run();
  assert.equal(finish.status, 'succeeded');
  const receipt = f.service.recover(f.access, deliberateKey(f.journal().start, f.input.requestId))!;
  assert.ok(receipt);
  const calls = f.provider.doGenerateCalls;
  assert.equal(calls.length, 3);
  assert.match(JSON.stringify(calls[0]!.prompt), /requestId/);
  const message = calls[2]!.prompt.find(m => m.role === 'user')!.content[0]!;
  assert.equal(message.type, 'text');
  const prompt = JSON.parse(message.text);
  assert.equal(prompt.history.length, 2);
  assert.deepEqual(prompt.history, f.steps.slice(0, 2));
  assert.deepEqual(prompt.context.receipts, [receipt]);
  assert.deepEqual(f.journal().actions.filter(a => a.kind === 'remember').map(a => a.cost), [1]);
  for (const text of [interpretation, receipt.request]) assert.equal(JSON.stringify(f.journal()).includes(text), false);

  const contextBytes = Buffer.byteLength(JSON.stringify(calls[2]!.prompt)) - 1;
  const limited = await fixture({ remember: true, terms: { remember: true, contextBytes } });
  const stopped = await limited.run();
  assert.equal(stopped.status, 'failed');
  assert.equal(stopped.failure, 'model-constraint');
  assert.equal(limited.provider.doGenerateCalls.length, 2);
  assert.equal(limited.service.acceptanceCounts().requests, 1);
});

test('terms, class, every grant, adapter and service permission are all required', async () => {
  for (const absent of ['terms', 'policies', 'root', 'adapter', 'permission']) {
    const f = await fixture({
      remember: absent === 'policies' ? undefined : true,
      terms: absent === 'terms' ? {} : optIn.terms,
      rootPolicy: absent === 'root' ? { remember: undefined } : {},
    });
    if (absent === 'adapter') delete f.deps.memory;
    if (absent === 'permission') f.revoke();
    const denied = await f.run();
    assert.equal(denied.status, 'failed');
    assert.equal(denied.failure, 'remember');
    assert.doesNotMatch(JSON.stringify(f.provider.doGenerateCalls[0]?.prompt), /remember|requestId/);
    assert.equal(f.service.acceptanceCounts().requests, 0);
    assert.equal(f.journal().actions.some(a => a.kind === 'remember'), false);
  }
});

test('ambiguous decisions, new fields and invalid UTF-8 text fail as invalid output', async () => {
  const { input } = await fixture();
  const oversizedId = JSON.stringify({ ...input, requestId: 'ø'.repeat(65) });
  assert.throws(() => parseDecision(oversizedId));
  const boundary = { ...input, requestId: 'ø'.repeat(64) };
  assert.deepEqual(parseDecision(JSON.stringify(boundary)), boundary);
  for (const raw of [
    oversizedId, JSON.stringify(input).replace('{', '{"requestId":"other",'),
    ...[{ payer: 'C2' }, { triple: ['a', 'b', 'c'] }, { interpretation: ' ' }, { interpretation: '\ud800' }]
      .map(patch => JSON.stringify({ ...input, ...patch })),
  ]) {
    const f = await fixture();
    f.steps[1] = raw;
    const malformed = await f.run();
    assert.equal(malformed.status, 'failed');
    assert.equal(malformed.failure, 'invalid-output');
    assert.equal(f.service.acceptanceCounts().requests, 0);
  }
});

test('caller cancellation during submission prevents commit', async () => {
  const f = await fixture();
  const controller = new AbortController();
  f.service.beforeSubmissionCommit = () => controller.abort();
  const cancelled = await f.run(controller.signal);
  assert.equal(cancelled.status, 'failed');
  assert.equal(cancelled.failure, 'cancelled');
  assert.equal(f.service.acceptanceCounts().requests, 0);
});

test('revocation after commit or during model preparation blocks further disclosure', async t => {
  for (const stage of ['commit', 'release', 'model', 'ticket']) {
    const f = await fixture();
    const sent: string[] = [];
    f.deps.launcher = () => {
      const child = launchWorker();
      const send = child.send.bind(child);
      t.mock.method(child, 'send', (...args: Parameters<typeof send>) => {
        sent.push(JSON.parse(String(args[0])).body.kind);
        return send(...args);
      });
      return child;
    };
    if (stage === 'commit') f.service.afterSubmissionCommit = f.revoke;
    if (stage === 'release') f.service.afterSubmissionCommit = () => queueMicrotask(f.revoke);
    if (stage === 'model') f.deps.model = modelAdapter(() => {
      if (f.provider.doGenerateCalls.length === 2) f.service.canInspect = () => false;
      return f.provider;
    });
    if (stage === 'ticket') {
      const begin = f.service.begin.bind(f.service);
      f.service.begin = (handle, action) => {
        const ticket = begin(handle, action);
        if (action.kind === 'model' && f.provider.doGenerateCalls.length === 2) f.revoke();
        return ticket;
      };
    }
    const denied = await f.run();
    assert.equal(denied.status, 'failed');
    assert.equal(denied.failure, 'remember');
    assert.equal(sent.includes('accepted'), stage === 'model' || stage === 'ticket');
    const forbiddenPromptCount = f.provider.doGenerateCalls.length - 2;
    assert.equal(forbiddenPromptCount, 0);
    assert.equal(f.service.acceptanceCounts().requests, 1);
    assert.deepEqual(f.journal().actions.filter(a => a.kind === 'remember').map(a => a.cost), [1]);
  }
});

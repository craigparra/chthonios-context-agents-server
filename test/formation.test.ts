import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextOps } from '../src/execution/context.ts';
import { accept } from '../src/memory/acceptance.ts';
import { advance } from '../src/memory/formation.ts';
import { pinKey, qualify, type Access } from '../src/memory/policy.ts';
import { buildOutputs, validateOutputs } from '../src/memory/profile.ts';
import { started } from './execution-fixture.ts';
import { monday, procedure } from './memory-fixture.ts';
import { MemoryService } from './memory-service.ts';

const access: Access = {
  actor: 'executor', context: 'orders', programme: 'Orders', purpose: 'formation', recipient: 'Secretariat',
};

function fixture(kind: 'record' | 'investigate' = 'investigate', ceiling?: number) {
  const store = new MemoryService();
  const facts = monday();
  const rule = facts.requirements[0]!;
  rule.procedure = procedure(kind);
  rule.scope.author = rule.procedure.executor;
  if (ceiling !== undefined) rule.procedure.ceiling = ceiling;
  const intent = qualify(facts).intents[0]!;
  store.policy.setTime(30);
  store.policy.seedProgrammeGrant('orders', {
    ref: 'office', programme: 'Orders', goalRevision: 'goal', issuer: 'Orders', recipient: 'Orders',
    mandate: 'office', inputs: [], tools: [], term: 1000, budget: 10, delegation: true,
  });
  store.seedFacts(facts);
  store.allowFunding(intent, true);
  store.allowMemory(access, intent.key, 'accept', true);
  store.allowMemory(access, intent.key, 'inspect', true);
  const receipt = accept(store, access, intent);
  store.authoriseFormation(access, intent);
  const activity = () => store.activity(access, receipt);
  const outputs = () => store.outputs(access, receipt);
  const snapshot = () => ({ claims: outputs().filter(o => o.role === 'claim'), formedAt: activity().formedAt });
  const group = (ordinal: number) => buildOutputs(activity(), store.profile(access, receipt),
    activity().formedAt ?? store.policy.now()).filter(o => o.ordinal === ordinal);
  const next = () => advance(store, access, receipt);
  return { store, receipt, intent, facts, activity, outputs, snapshot, group, next };
}

test('takeover preserves two claims and rejects a stale third', () => {
  const { store, receipt, intent, snapshot, activity, next, group } = fixture();
  store.policy.setTime(40);
  for (let i = 0; i < 3; i++) assert.equal(next(), 'progress');
  const partial = snapshot();
  assert.equal(partial.claims.length, 2);
  assert.equal(partial.formedAt, 40);
  const stale = store.claim(access, receipt)!;
  const outputs = group(3);
  store.policy.setTime(50);
  const replacement = { ...access, actor: 'replacement' };
  store.authoriseFormation(replacement, intent);
  const current = store.claim(replacement, receipt)!;
  assert.equal(stale.id, current.id);
  assert.ok(current.fence > stale.fence);
  assert.throws(() => store.publish(access, stale, outputs, 1));
  assert.throws(() => store.publish(access, current, outputs, 1));
  store.publish(replacement, current, outputs, 1);
  const resumed = snapshot();
  assert.deepEqual(resumed.claims.slice(0, 2), partial.claims);
  assert.equal(resumed.claims.length, 3);
  assert.equal(resumed.formedAt, partial.formedAt);
  assert.throws(() => store.publish(access, stale, outputs, 1));
  assert.equal(next(), 'ready');
  assert.deepEqual(activity().steps.map(s => s.cost), [0, 1, 1, 1]);
});

test('each write survives loss of its acknowledgement, including the final claim', () => {
  for (let interrupted = 0; interrupted <= 3; interrupted++) {
    const { store, next, receipt, outputs, activity } = fixture();
    for (let i = 0; i < interrupted; i++) assert.equal(next(), 'progress');
    store.formationFault = 'after';
    assert.equal(next(), 'blocked');
    const committed = outputs();
    assert.equal(activity().steps.length, interrupted + 1);
    for (let i = interrupted; i < 3; i++) assert.equal(next(), 'progress');
    assert.equal(next(), 'ready');
    assert.deepEqual(outputs().slice(0, committed.length), committed);
    validateOutputs(activity(), store.profile(access, receipt), outputs());
    assert.equal(store.invocations.length, 3);
  }
});

test('uncertain invocation blocks until the exact result is proved', () => {
  const { store, receipt, next, group, activity } = fixture();
  assert.equal(next(), 'progress');
  store.formationFault = 'unknown';
  assert.equal(next(), 'blocked');
  const step = activity().steps[1]!;
  assert.deepEqual([step.cost, step.maximum], [undefined, 1]);
  assert.equal(store.policy.balance('orders', 'office')!.held, 3);
  const result = { outputs: group(1), cost: 1 };
  assert.throws(() => store.publish(access, step, result.outputs, 1));
  store.results.set('other', result);
  const uncertain = { invocations: store.invocations.length, state: next() };
  assert.deepEqual([uncertain.invocations, uncertain.state], [1, 'blocked']);
  store.results.set(step.id, { outputs: group(2), cost: 1 });
  assert.equal(next(), 'blocked');
  store.results.set(step.id, result);
  assert.equal(next(), 'progress');
  assert.deepEqual(store.invocations, [step.id]);
  assert.equal(activity().steps[1]!.cost, 1);
});

test('both boundaries recheck current grants, graph, allocation, chain and conflicts', () => {
  for (const loss of ['execute', 'retain', 'source', 'archive', 'allocation', 'chain', 'conflict'] as const) {
    const { store, next, intent, receipt, facts, outputs, group } = fixture();
    assert.equal(next(), 'progress');
    const step = store.claim(access, receipt)!;
    const pending = group(1);
    const before = outputs().length;
    if (loss === 'archive') store.archived.add(pinKey(intent.scope.graph));
    else if (loss === 'allocation') store.allowFunding(intent, false);
    else if (loss === 'chain') store.policy.setWithdrawn('office', true);
    else if (loss === 'conflict') {
      const other = structuredClone(facts.requirements[0]!);
      other.id = 'other';
      other.procedure.constraints = 'conflicting';
      facts.requirements.push(other);
      store.seedFacts(facts);
    } else store.allowMemory(access, intent.key, loss, false);
    assert.throws(() => store.publish(access, step, pending, 1));
    assert.throws(() => store.claim(access, receipt));
    assert.equal(next(), 'blocked');
    if (loss === 'source') {
      assert.throws(outputs);
      store.allowMemory(access, intent.key, loss, true);
    }
    const denied = { additionalWrites: outputs().length - before };
    assert.equal(denied.additionalWrites, 0);
    assert.equal(store.invocations.length, 0);
  }
});

test('the measured and pending tariff fits the reserved ceiling even across takeover', () => {
  const { store, receipt, activity, next, group } = fixture('investigate', 1);
  assert.equal(next(), 'progress');
  const pending = store.claim(access, receipt)!;
  assert.deepEqual([pending.maximum, activity().steps[1]!.cost], [1, undefined]);
  for (const cost of [-1, 0, 0.5, 2, NaN]) assert.throws(() => store.publish(access, pending, group(1), cost));
  assert.equal(next(), 'progress');
  assert.equal(next(), 'blocked');
  assert.equal(activity().steps.length, 2);
  assert.equal(store.invocations.length, 1);
});

test('only authorised repair versions a conflicting role and retains its earlier output', () => {
  const { store, receipt, next, intent, group, activity, outputs } = fixture();
  assert.equal(next(), 'progress');
  const step = store.claim(access, receipt)!;
  const wrong = group(1);
  wrong.find(o => o.role === 'claim')!.resource.spec.object.literal = 'another judgement';
  assert.throws(() => store.publish(access, step, wrong, 1));
  assert.throws(() => store.publish(access, step, group(2), 1));
  store.publish(access, step, group(1), 1);
  store.changeOutput(receipt, 'claim', 1, wrong.find(o => o.role === 'claim')!);
  assert.equal(next(), 'blocked');
  assert.throws(() => store.repair(access, receipt, 1));
  store.allowMemory(access, intent.key, 'repair', true);
  store.repair(access, receipt, 1);
  assert.equal(outputs().find(o => o.role === 'claim')!.pin.revision, '2');
  assert.deepEqual(store.outputHistory(access, receipt).filter(o => o.role === 'claim')[0], wrong[0]);
  assert.equal(next(), 'progress');
  assert.equal(next(), 'progress');
  assert.equal(next(), 'ready');
  assert.equal(store.invocations.length, 3);
  validateOutputs(activity(), store.profile(access, receipt), outputs());
});

test('routine formation uses first-write time and charges one unit of two', () => {
  const { store, receipt, activity, next, group } = fixture('record');
  const step = store.claim(access, receipt)!;
  const old = group(0);
  assert.equal(activity().formedAt, undefined);
  store.policy.setTime(35);
  assert.throws(() => store.publish(access, step, old, 1));
  assert.equal(next(), 'progress');
  assert.equal(next(), 'ready');
  assert.equal(activity().formedAt, 35);
  assert.equal(activity().ceiling, 2);
  assert.deepEqual(activity().steps.map(s => s.cost), [1]);
});

test('a suspended initiator cannot form, an independently authorised executor can', async () => {
  const store = new MemoryService();
  const { request, mapping7, handle, suspend } = await started({ service: store, remember: true, terms: { remember: true, cap: 5 } });
  const { access: worker, grant, facts } = store.authoriseObservation(request, mapping7);
  const signal = new AbortController().signal;
  const ops = contextOps(store, signal);
  await ops.assemble(handle);
  await ops.readInput(handle, 'readMapping', mapping7);
  store.acknowledgeDelivery(handle);
  const receipt = store.submit(handle, {
    kind: 'remember', requestId: 'alias', ref: mapping7, interpretation: 'Ledger uses this alias.',
  }, signal);
  const other = store.submit(handle, {
    kind: 'remember', requestId: 'other', ref: mapping7, interpretation: 'Another observation.',
  }, signal);
  const { intent } = store.activity(worker, receipt);
  await suspend();
  store.allowMemory(worker, grant, 'retain', false);
  assert.equal(advance(store, worker, receipt), 'blocked');
  assert.equal(advance(store, access, receipt), 'blocked');
  store.authoriseFormation(access, intent);
  assert.throws(() => store.activity(access, other));
  assert.throws(() => store.profile(access, other));
  const first = store.claim(access, receipt)!;
  const outputs = buildOutputs(store.activity(access, receipt), store.profile(access, receipt), first.at);
  store.seedObservation(grant, { ...facts, location: 'elsewhere' });
  assert.throws(() => store.publish(access, first, outputs.filter(o => !o.ordinal), 1));
  assert.equal(advance(store, access, receipt), 'blocked');
  store.seedObservation(grant, facts);
  assert.equal(advance(store, access, receipt), 'progress');
  assert.equal(advance(store, access, receipt), 'progress');
  assert.equal(advance(store, access, receipt), 'ready');
  assert.deepEqual(store.activity(access, receipt).steps.map(s => s.cost), [1, 0]);
  assert.equal(store.outputs(access, receipt).filter(o => o.role === 'claim').length, 1);
});

test('delayed proof recovers the original base effect, time and charge exactly once', () => {
  const { store, receipt, activity, outputs, group, next } = fixture('record');
  store.policy.setTime(35);
  const original = group(0);
  store.formationFault = 'unknown';
  assert.equal(next(), 'blocked');
  const pending = activity().steps[0]!;
  assert.equal(activity().formedAt, undefined);
  assert.equal(pending.cost, undefined);
  store.policy.setTime(40);
  store.results.set(pending.id, { outputs: group(0), cost: 1 });
  assert.equal(next(), 'blocked');
  store.results.set(pending.id, { outputs: original, cost: 1 });
  assert.equal(next(), 'progress');
  assert.equal(next(), 'ready');
  assert.deepEqual(store.invocations, [pending.id]);
  assert.deepEqual(activity().steps.map(s => [s.id, s.cost]), [[pending.id, 1]]);
  assert.equal(activity().formedAt, 35);
  assert.deepEqual(outputs(), original);
  validateOutputs(activity(), store.profile(access, receipt), outputs());
});

test('authorised repair rejects an occupied revision hidden from the current view', () => {
  const { store, receipt, intent, activity, outputs, next } = fixture('record');
  assert.equal(next(), 'progress');
  const entry = outputs().find(o => o.role === 'entry')!;
  entry.pin.revision = '2';
  store.changeOutput(receipt, 'entry', 0, entry);
  assert.equal(outputs().some(o => o.role === 'entry'), false);
  store.allowMemory(access, intent.key, 'repair', true);
  const before = activity();
  const history = store.outputHistory(access, receipt);
  assert.throws(() => store.repair(access, receipt, 0));
  assert.deepEqual(activity(), before);
  const after = store.outputHistory(access, receipt);
  assert.deepEqual(after, history);
  assert.equal(new Set(after.map(o => pinKey(o.pin))).size, after.length);
  assert.equal(next(), 'blocked');
});

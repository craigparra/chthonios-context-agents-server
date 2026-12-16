import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accept } from '../src/memory/acceptance.ts';
import { advance } from '../src/memory/formation.ts';
import { pinKey, qualify, type Access, type Pin } from '../src/memory/policy.ts';
import { buildOutputs } from '../src/memory/profile.ts';
import { settleFormation, verify } from '../src/memory/verification.ts';
import { monday, procedure } from './memory-fixture.ts';
import { MemoryService } from './memory-service.ts';

const executor: Access = {
  actor: 'specialist', context: 'orders', programme: 'Orders', purpose: 'formation', recipient: 'Secretariat',
};
const reviewer = { ...executor, actor: 'reviewer', purpose: 'verification' };

function fixture(kind: 'record' | 'investigate' = 'investigate', extraInput?: Pin) {
  const store = new MemoryService();
  const facts = monday();
  const rule = facts.requirements[0]!;
  rule.procedure = procedure(kind);
  if (extraInput) rule.procedure.inputs.push(extraInput);
  rule.scope.author = rule.procedure.executor;
  const intent = qualify(facts).intents[0]!;
  store.policy.setTime(30);
  for (const ref of ['root', 'office']) {
    store.policy.seedProgrammeGrant('orders', {
      ref, programme: 'Orders', goalRevision: 'goal', issuer: 'Orders', recipient: 'Orders',
      mandate: 'root', parent: ref === 'office' ? 'root' : undefined,
      inputs: [], tools: [], term: 1000, budget: 10, delegation: true,
    });
  }
  store.seedFacts(facts);
  store.allowFunding(intent, true);
  store.allowMemory(executor, intent.key, 'accept', true);
  store.authoriseFormation(executor, intent);
  store.authoriseVerification(reviewer, intent);
  const receipt = accept(store, executor, intent);
  const activity = () => store.activity(executor, receipt);
  const history = () => store.verification(reviewer, receipt);
  const next = () => advance(store, executor, receipt);
  const review = () => verify(store, reviewer, receipt);
  const settle = () => settleFormation(store, executor, receipt);
  return { store, intent, receipt, activity, history, next, review, settle };
}

test('a lost verdict cannot repeat an investigation', () => {
  const { store, intent, receipt, activity, history, next, review, settle } = fixture();
  for (let i = 0; i < 3; i++) assert.equal(next(), 'progress');
  store.allowMemory(executor, intent.key, 'verify', true);
  const selfReview = verify(store, executor, receipt);
  assert.equal(selfReview, undefined);
  assert.equal(history().manifests.length, 0);
  const incomplete = review()!;
  assert.equal(incomplete.result, 'failed');
  assert.equal(settle(), false);
  assert.equal(next(), 'progress');
  const claim = store.outputs(reviewer, receipt).find(o => o.role === 'claim')!;
  claim.resource.spec.object.literal = 'different bytes';
  store.changeOutput(receipt, 'claim', 1, claim);
  assert.equal(review()?.result, 'failed');
  const original = history().manifests.at(-1)!;
  store.allowMemory(executor, intent.key, 'repair', true);
  store.repair(executor, receipt, 1);
  store.verificationFault = 'verdict';
  assert.equal(review(), undefined);
  const independent = history().verdicts.at(-1)!;
  assert.equal(independent.result, 'verified');
  const repaired = history().manifests.at(-1)!;
  assert.notEqual(repaired.version, original.version);
  assert.equal(repaired.version, independent.manifest);
  assert.equal(repaired.outputs.find(o => o.role === 'claim' && o.ordinal === 1)?.pin.revision, '2');
  assert.deepEqual(repaired.evidence.map(e => e.pin), intent.procedure.inputs);
  assert.deepEqual(repaired.criteria, intent.procedure.criteria);
  assert.equal(independent.verifier, 'reviewer');
  assert.equal(independent.at, 30);
  assert.deepEqual(history().verdicts.map(v => v.result), ['failed', 'failed', 'verified']);
  assert.equal(activity().state, 'verified');
  assert.equal(store.policy.balance('orders', 'root')!.held, 3);
  store.policy.setTime(31);
  const afterRetry = review();
  assert.deepEqual(afterRetry, independent);
  store.verificationFault = 'settlement';
  assert.equal(settle(), false);
  assert.equal(store.policy.balance('orders', 'root')!.spent, 3);
  assert.equal(settle(), true);
  assert.deepEqual(review(), independent);
  for (const ref of ['office', 'root']) {
    assert.deepEqual(store.policy.balance('orders', ref), { ceiling: 10, held: 0, spent: 3, available: 7 });
  }
  const settlements = Number(!!history().settlement);
  const investigations = store.invocations.filter(id => id === activity().steps[1]!.id).length;
  assert.deepEqual([settlements, investigations], [1, 1]);
  assert.equal(store.invocations.length, 3);
});

test('a racing write or a changed claim at the same pin fences a positive verdict', () => {
  for (const race of ['repair', 'bytes'] as const) {
    const { store, intent, receipt, history, next, review, settle } = fixture();
    for (let i = 0; i < 4; i++) assert.equal(next(), 'progress');
    const claim = store.outputs(reviewer, receipt).find(o => o.role === 'claim')!;
    store.beforeVerdictCommit = () => {
      claim.resource.spec.object.literal = 'changed';
      store.changeOutput(receipt, 'claim', 1, claim);
      if (race === 'repair') {
        store.allowMemory(executor, intent.key, 'repair', true);
        store.repair(executor, receipt, 1);
      }
    };
    assert.equal(review(), undefined);
    const stalePositiveWrites = history().verdicts.filter(v => v.result === 'verified').length;
    assert.equal(stalePositiveWrites, 0);
    assert.equal(settle(), false);
    store.beforeVerdictCommit = undefined;
    assert.equal(review()?.result, race === 'repair' ? 'verified' : 'failed');
    const [first, second] = history().manifests;
    const before = first!.outputs.find(o => o.role === 'claim')!;
    const after = second!.outputs.find(o => o.role === 'claim' && o.ordinal === 1)!;
    if (race === 'repair') {
      assert.notEqual(before.pin.revision, after.pin.revision);
      assert.equal(before.digest, after.digest);
    } else {
      assert.deepEqual(before.pin, after.pin);
      assert.notEqual(before.digest, after.digest);
    }
  }
});

test('a coordinated timestamp rewrite cannot change the committed formation time', () => {
  const { store, receipt, next, review } = fixture('record');
  assert.equal(next(), 'progress');
  for (const o of store.outputs(reviewer, receipt)) {
    if (o.role === 'entry') o.resource.spec.prov.generatedAtTime++;
    else if (o.role === 'activity') o.resource.spec.prov.startedAtTime++;
    else continue;
    store.changeOutput(receipt, o.role, 0, o);
  }
  assert.equal(review()?.result, 'failed');
});

test('direct writes cannot fabricate a review or spend after loss of authority', () => {
  const { store, receipt, intent, activity, next, review, history, settle } = fixture();
  assert.equal(next(), 'progress');
  assert.equal(review()?.result, 'failed');
  const manifest = history().manifests[0]!;
  const verdict = history().verdicts[0]!;
  const { version } = activity();
  assert.throws(() => store.recordManifest(reviewer, { ...manifest, criteria: intent.procedure.pin }, version));
  assert.throws(() => store.recordVerdict(reviewer, { ...verdict, result: 'verified' }, version));
  assert.throws(() => store.recordVerdict(executor, verdict, version));
  assert.equal(settle(), false);
  for (let i = 0; i < 3; i++) assert.equal(next(), 'progress');
  store.beforeVerdictCommit = () => store.allowMemory(reviewer, intent.key, 'verify', false);
  assert.equal(review(), undefined);
  store.beforeVerdictCommit = undefined;
  assert.equal(history().verdicts.length, 1);
  store.allowMemory(reviewer, intent.key, 'verify', true);
  assert.equal(review()?.result, 'verified');
  store.allowMemory(executor, intent.key, 'settle', false);
  assert.equal(settle(), false);
  store.allowMemory(executor, intent.key, 'settle', true);
  store.policy.setWithdrawn('root', true);
  assert.equal(settle(), false);
  assert.equal(store.policy.balance('orders', 'office')!.held, 3);
  store.allowMemory(reviewer, intent.key, 'source', false);
  assert.throws(history);
  assert.equal(review(), undefined);
});

test('routine deterministic checks settle actual costs and release unused capacity', () => {
  const { store, receipt, next, settle } = fixture('record');
  assert.equal(next(), 'progress');
  assert.equal(verify(store, executor, receipt)?.result, 'verified');
  assert.equal(settle(), true);
  for (const ref of ['office', 'root']) {
    assert.deepEqual(store.policy.balance('orders', ref), { ceiling: 10, held: 0, spent: 1, available: 9 });
  }
});

test('only authorised termination releases known exposure and unknown costs remain held', () => {
  for (const uncertain of [true, false]) {
    const { store, receipt, intent, next, activity, review, settle } = fixture('record');
    if (uncertain) store.formationFault = 'unknown';
    assert.equal(next(), uncertain ? 'blocked' : 'progress');
    const terminate = () => store.terminate(executor, receipt, activity().version);
    assert.throws(terminate);
    store.allowMemory(executor, intent.key, 'terminate', true);
    terminate();
    assert.equal(activity().state, 'terminated');
    assert.equal(review(), undefined);
    assert.equal(settle(), !uncertain);
    const unknown = store.policy.balance('orders', 'root')!;
    if (uncertain) assert.equal(unknown.held, 2);
    else assert.deepEqual([unknown.held, unknown.spent], [0, 1]);
  }
});

test('after termination only the original result can resolve an uncertain charge', () => {
  const { store, receipt, intent, next, activity, settle } = fixture('record');
  store.formationFault = 'unknown';
  assert.equal(next(), 'blocked');
  const step = activity().steps[0]!;
  const outputs = buildOutputs(activity(), store.profile(executor, receipt), step.at);
  store.allowMemory(executor, intent.key, 'terminate', true);
  store.terminate(executor, receipt, activity().version);
  store.results.set(step.id, { outputs: [], cost: 1 });
  assert.equal(settle(), false);
  store.results.set(step.id, { outputs, cost: 1 });
  assert.equal(settle(), true);
  assert.equal(activity().steps[0]!.cost, 1);
  assert.equal(store.policy.balance('orders', 'root')!.spent, 1);
  assert.equal(store.outputs(executor, receipt).length, 0);
  assert.deepEqual(store.invocations, [step.id]);
});

test('settlement cannot use a verdict for different bytes at the same pin', () => {
  const { store, receipt, next, review, settle } = fixture('record');
  assert.equal(next(), 'progress');
  assert.equal(review()?.result, 'verified');
  const original = store.outputs(reviewer, receipt).find(o => o.role === 'entry')!;
  const damaged = structuredClone(original);
  damaged.resource.spec.memory.sourceRevision = 'another';
  store.changeOutput(receipt, 'entry', 0, damaged);
  assert.equal(settle(), false);
  assert.equal(store.policy.balance('orders', 'root')!.held, 2);
  store.changeOutput(receipt, 'entry', 0, original);
  assert.equal(settle(), true);
});

test('a declared routine input needs a digest of the retained record, even for a valid target', () => {
  const missing = fixture('record', procedure('investigate').inputs[0]!);
  assert.equal(missing.next(), 'progress');
  assert.equal(missing.review(), undefined);
  assert.equal(missing.history().manifests.length, 0);
  assert.equal(missing.settle(), false);
  assert.equal(missing.store.policy.balance('orders', 'root')!.held, 2);

  const source = monday().occurrence.source;
  const available = fixture('record', source);
  assert.equal(available.next(), 'progress');
  assert.equal(available.review()?.result, 'verified');
  const record = available.history().manifests[0]!.inputs.find(input => input.pin.identity === source.identity)!;
  assert.deepEqual(record.pin, source);
  assert.match(record.digest, /^[a-f0-9]{64}$/);
  assert.equal(available.settle(), true);
});

test('expiry blocks new execution but permits authorised termination and settlement of measured work', () => {
  const { store, intent, receipt, activity, next, settle } = fixture();
  assert.equal(next(), 'progress');
  assert.equal(next(), 'progress');
  store.policy.setTime(1000);
  assert.equal(next(), 'blocked');
  const terminate = () => store.terminate(executor, receipt, activity().version);
  assert.throws(terminate);
  store.allowMemory(executor, intent.key, 'terminate', true);
  terminate();
  assert.equal(settle(), true);
  assert.equal(settle(), true);
  for (const account of ['office', 'root']) {
    assert.deepEqual(store.policy.balance('orders', account), { ceiling: 10, held: 0, spent: 1, available: 9 });
  }
});

test('a missing investigation input blocks spending and cannot race a positive verdict', () => {
  const { store, intent, next, review, history, settle } = fixture();
  const key = pinKey(intent.procedure.inputs[0]!);
  store.missing.add(key);
  assert.equal(next(), 'blocked');
  assert.equal(store.invocations.length, 0);
  store.missing.clear();
  for (let i = 0; i < 4; i++) assert.equal(next(), 'progress');
  store.beforeVerdictCommit = () => store.missing.add(key);
  assert.equal(review(), undefined);
  assert.deepEqual(history().verdicts, []);
  assert.equal(settle(), false);
  store.beforeVerdictCommit = undefined;
  store.missing.clear();
  assert.equal(review()?.result, 'verified');
  assert.equal(store.invocations.length, 3);
});

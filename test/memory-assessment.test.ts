import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accept, type Receipt } from '../src/memory/acceptance.ts';
import { assess, remedy, type Basis } from '../src/memory/assessment.ts';
import { advance } from '../src/memory/formation.ts';
import { pinKey, qualify, type Access, type Intent } from '../src/memory/policy.ts';
import { buildOutputs } from '../src/memory/profile.ts';
import { settleFormation, verify } from '../src/memory/verification.ts';
import { friday, monday, pin, procedure } from './memory-fixture.ts';
import { MemoryService } from './memory-service.ts';

const access: Access = {
  actor: 'assessor', context: 'orders', programme: 'Orders', purpose: 'review', recipient: 'Secretariat',
};

function fixture(facts: Basis = monday()) {
  const store = new MemoryService();
  store.policy.setTime(30);
  store.policy.seedProgrammeGrant('orders', {
    ref: 'office', programme: 'Orders', goalRevision: 'goal', issuer: 'Orders', recipient: 'Orders',
    mandate: 'office', inputs: [], tools: [], term: 1000, budget: 10, delegation: true,
  });
  function seed(basis: Basis) {
    const intent = qualify(basis).intents[0]!;
    store.seedFacts(basis);
    store.authoriseFormation(access, intent);
    store.authoriseAssessment(access, intent);
    store.allowMemory(access, intent.key, 'accept', true);
    store.allowFunding(intent, true);
    return intent;
  }
  const intent = seed(facts);
  const submit = (proposal: Intent = intent) => accept(store, access, proposal);
  const receipt = submit();
  const activity = () => store.activity(access, receipt);
  function finish(act: Receipt = receipt) {
    while (advance(store, access, act) === 'progress') {}
    assert.equal(verify(store, access, act)?.result, 'verified');
    assert.ok(settleFormation(store, access, act));
  }
  return { store, intent, facts, rule: facts.requirements[0]!, receipt, activity, seed, submit, finish };
}

test('Friday recognition preserves Wednesday authorship', () => {
  const { store, receipt, activity, finish, seed, submit, rule } = fixture();
  finish();
  const original = assess(store, access, rule, receipt);
  const entry = store.outputs(access, receipt).find(o => o.role === 'entry')!;
  store.policy.setTime(51);
  const review = friday(receipt);
  const later = review.requirements[0]!;
  const intent = seed(review);
  assert.equal(remedy(store, access, later), 'reuse');
  assert.throws(() => submit(intent));
  const recognition = assess(store, access, later, receipt);
  assert.equal(recognition.result, 'satisfied');
  assert.deepEqual(recognition.subject, original.subject);
  assert.equal(recognition.occurrence.id, 'friday');
  assert.equal(recognition.requirement.policy.revision, '2');
  assert.equal(recognition.assessor, access.actor);
  assert.equal(entry.resource.spec.prov.wasAttributedTo.name, 'policy-service');
  const days = new Map([[30, 'Wednesday'], [51, 'Friday']]);
  const formedDay = days.get(activity().formedAt!);
  const recognisedDay = days.get(recognition.at);
  assert.deepEqual([formedDay, recognisedDay], ['Wednesday', 'Friday']);
  store.policy.setTime(52);
  assert.deepEqual(assess(store, access, later, receipt), recognition);
  assert.equal(remedy(store, access, later), 'closed');
  assert.deepEqual(store.history(access, rule), [original]);
  assert.deepEqual(store.history(access, later), [recognition]);
  assert.throws(() => submit(intent));
  assert.equal(store.acceptanceCounts().requests, 1);
  assert.deepEqual(store.outputs(access, receipt).find(o => o.role === 'entry'), entry);
  const planDuty = store.facts(access, rule).duty!;
  assert.equal(planDuty.open, true);
});

test('one verified act can meet only some of its requirements', () => {
  const facts: Basis = monday();
  const first = facts.requirements[0]!;
  facts.requirements.push(
    { ...first, id: 'evidence', criteria: pin('Criteria', 'claims'), assessment: { claims: 1 } },
    { ...first, id: 'retention', criteria: pin('Criteria', 'retention'), assessment: { preservation: true } },
  );
  const { store, receipt, finish } = fixture(facts);
  finish();
  const results = facts.requirements.map(rule => assess(store, access, rule, receipt).result);
  assert.deepEqual(results, ['satisfied', 'unmet', 'indeterminate']);
  assert.deepEqual(facts.requirements.map(rule => remedy(store, access, rule)), ['closed', 'wait', 'wait']);
  assert.equal(store.acceptanceCounts().requests, 1);
});

test('independence requires a distinct act and does not transfer recognition', () => {
  const { store, receipt, finish, seed, submit } = fixture();
  finish();
  store.policy.setTime(51);
  const review = friday();
  const intent = seed(review);
  const rule = review.requirements[0]!;
  assert.throws(() => assess(store, access, rule, receipt));
  assert.equal(remedy(store, access, rule), 'form');
  const independent = submit(intent);
  assert.notDeepEqual(independent, receipt);
  finish(independent);
  assert.equal(assess(store, access, rule, independent).result, 'satisfied');
});

test('only an established negative with explicit fallback permits the first act', () => {
  for (const failure of ['unknown', 'assurance', 'evidence', 'attribution', 'subject'] as const) {
    const { store, receipt, finish, seed, submit } = fixture();
    finish();
    store.policy.setTime(51);
    const review = friday(receipt);
    const rule = review.requirements[0]!;
    const criteria = rule.assessment!;
    criteria.fallback = failure !== 'assurance';
    if (failure === 'unknown') criteria.preservation = true;
    if (failure === 'assurance') criteria.assurance = 'independent';
    if (failure === 'evidence') criteria.evidence = [pin('Evidence', 'required')];
    if (failure === 'attribution') rule.scope.author = 'another';
    if (failure === 'subject') review.commission!.subject.identity = review.subject.identity = 'another';
    const intent = seed(review);
    assert.throws(() => submit(intent));
    const result = assess(store, access, rule, receipt);
    assert.equal(result.result, failure === 'unknown' ? 'indeterminate' : 'unmet');
    if (failure === 'unknown' || !criteria.fallback) {
      assert.equal(remedy(store, access, rule), 'wait');
      assert.throws(() => submit(intent));
    } else {
      assert.equal(remedy(store, access, rule), 'form');
      const fallback = submit(intent);
      assert.deepEqual(submit(intent), fallback);
      assert.equal(remedy(store, access, rule), 'wait');
      assert.equal(store.acceptanceCounts().requests, 2);
    }
  }
});

test('retention decisions preserve the earlier check and require current evidence access', () => {
  const facts: Basis = monday();
  facts.requirements[0]!.assessment = { preservation: true };
  facts.interval = { from: 30, until: 31 };
  facts.preservation = { pin: pin('Evidence', 'integrity'), subject: facts.subject, intact: true };
  const { store, receipt, finish, rule, intent, activity } = fixture(facts);
  finish();
  const january = assess(store, access, rule, receipt);
  const version = activity().version;
  store.policy.setTime(180);
  facts.interval = { from: 179, until: 180 };
  facts.preservation = { ...facts.preservation, pin: pin('Evidence', 'integrity', '2'), intact: false };
  store.seedFacts(facts);
  assert.throws(() => store.recordAssessment(access, january, version));
  const june = assess(store, access, rule, receipt);
  assert.equal(june.custodian, 'Secretariat');
  assert.equal(remedy(store, access, rule), 'wait');
  const months = new Map([[30, 'January'], [180, 'June']]);
  const retentionHistory = store.history(access, rule).map(d => [months.get(d.at), d.result]);
  assert.deepEqual(retentionHistory, [['January', 'satisfied'], ['June', 'unmet']]);
  assert.throws(() => store.recordAssessment(access, { ...june, result: 'satisfied' }, activity().version));
  store.allowMemory(access, intent.key, 'source', false);
  assert.throws(() => store.history(access, rule));
  assert.throws(() => assess(store, access, rule, receipt));
});

test('late conflict fences a writer until authorised confirmation, even after redelivery', () => {
  const { store, receipt, activity, rule, facts, intent, finish } = fixture();
  const step = store.claim(access, receipt)!;
  const outputs = buildOutputs(activity(), store.profile(access, receipt), step.at);
  const extra = { ...structuredClone(rule), id: 'late', procedure: procedure('investigate') };
  store.seedFacts({ ...facts, requirements: [rule, extra] });
  assert.ok(store.disputed(access, receipt));
  const stale = () => store.publish(access, step, outputs, 1);
  assert.throws(stale);
  store.seedFacts(facts);
  assert.throws(stale);
  assert.equal(advance(store, access, receipt), 'blocked');
  const conflict = { additionalOutputs: store.outputs(access, receipt).length };
  assert.equal(conflict.additionalOutputs, 0);
  assert.equal(store.policy.balance('orders', 'office')!.held, 2);
  const confirm = () => store.confirm(access, receipt, activity().version);
  assert.throws(confirm);
  store.allowMemory(access, intent.key, 'resolve', true);
  confirm();
  assert.throws(stale);
  finish();
  assert.equal(store.invocations.length, 1);
});

test('changed routing in an occupied group cannot reserve a second hold', () => {
  const { store, facts, intent, receipt, seed, submit } = fixture();
  facts.requirements[0]!.scope.graph = pin('Graph', 'different');
  const rerouted = seed(facts);
  assert.equal(intent.group, rerouted.group);
  assert.notEqual(intent.key, rerouted.key);
  assert.throws(() => submit(rerouted));
  assert.equal(store.recover(access, rerouted.key), undefined);
  assert.deepEqual(store.recover(access, intent.key), receipt);
  assert.deepEqual(store.acceptanceCounts(), { requests: 1, formationHolds: 1 });
});

test('completed work and costs survive a dispute without new positive determinations', () => {
  const { store, receipt, activity, facts, finish, rule, intent } = fixture();
  finish();
  const earlier = assess(store, access, rule, receipt);
  const before = store.verification(access, receipt);
  const late = { ...rule, id: 'late', procedure: procedure('investigate') };
  store.seedFacts({ ...facts, requirements: [rule, late] });
  assert.equal(remedy(store, access, rule), 'wait');
  assert.throws(() => assess(store, access, rule, receipt));
  assert.deepEqual(store.history(access, rule), [earlier]);
  store.allowMemory(access, intent.key, 'resolve', true);
  store.confirm(access, receipt, activity().version);
  assert.deepEqual(assess(store, access, rule, receipt), earlier);
  assert.deepEqual(store.verification(access, receipt), before);
  assert.equal(store.policy.balance('orders', 'office')!.spent, 1);
});

test('termination needs a new funded decision, a distinct slot and the prior act', () => {
  const { store, receipt, activity, facts, rule, intent, submit, seed } = fixture();
  assert.equal(advance(store, access, receipt), 'progress');
  store.seedFacts({ ...facts, requirements: [rule, { ...rule, id: 'late', procedure: procedure('investigate') }] });
  assert.throws(() => store.terminate(access, receipt, activity().version));
  store.allowMemory(access, intent.key, 'terminate', true);
  store.terminate(access, receipt, activity().version);
  assert.ok(settleFormation(store, access, receipt));
  store.seedFacts(facts);
  assert.equal(assess(store, access, rule, receipt).result, 'unmet');
  const before = store.acceptanceCounts().formationHolds;
  for (let n = 0; n < 2; n++) {
    assert.equal(remedy(store, access, rule), 'wait');
    assert.deepEqual(submit(), receipt);
  }
  const repeated = { newHolds: store.acceptanceCounts().formationHolds - before };
  const replacement = structuredClone(facts);
  const next = replacement.requirements[0]!;
  next.share = 'replacement';
  next.scope.decision = pin('Decision', 'replace');
  next.funding.decision = pin('Decision', 'replace-funds');
  let proposal = seed(replacement);
  assert.throws(() => submit(proposal));
  next.assessment = { replaces: receipt };
  proposal = seed(replacement);
  assert.throws(() => submit(proposal));
  store.allowMemory(access, proposal.key, 'replace', true);
  store.allowFunding(proposal, false);
  assert.equal(remedy(store, access, next), 'wait');
  assert.throws(() => submit(proposal));
  store.allowFunding(proposal, true);
  assert.equal(remedy(store, access, next), 'form');
  const fresh = submit(proposal);
  assert.notDeepEqual(fresh, receipt);
  assert.deepEqual(submit(proposal), fresh);
  const authorisedReplacement = { newHolds: store.acceptanceCounts().formationHolds - before };
  assert.deepEqual([repeated.newHolds, authorisedReplacement.newHolds], [0, 1]);
});

test('a refutation is evidence about the claim and cannot change a verification', () => {
  const facts: Basis = monday();
  const rule = facts.requirements[0]!;
  rule.procedure = procedure('investigate');
  rule.scope.author = rule.procedure.executor;
  rule.assessment = { evidence: rule.procedure.inputs, claims: 3, assurance: 'independent' };
  const { store, receipt, intent } = fixture(facts);
  const specialist = { ...access, actor: 'specialist' };
  store.authoriseFormation(specialist, intent);
  store.authoriseVerification(access, intent);
  for (let n = 0; n < 4; n++) assert.equal(advance(store, specialist, receipt), 'progress');
  assert.equal(verify(store, access, receipt)?.result, 'verified');
  const before = store.verification(access, receipt).verdicts;
  const decision = assess(store, access, rule, receipt);
  assert.equal(decision.result, 'satisfied');
  assert.equal(decision.manifest?.evidence.length, 3);
  const evidence = store.outputs(access, receipt).find(o => o.role === 'evidence' && o.ordinal === 3)!;
  assert.ok(evidence.role === 'evidence');
  assert.equal(evidence.resource.spec.predicate.name, 'refutes');
  const after = store.verification(access, receipt).verdicts;
  const refutation = { changedVerdicts: after.filter((v, i) => v.result !== before[i]?.result).length };
  assert.equal(refutation.changedVerdicts, 0);
});

test('revoked reuse access and missing authority cannot disclose or fund a remedy', () => {
  const { store, receipt, intent, finish, seed, submit } = fixture();
  finish();
  store.policy.setTime(51);
  const review = friday(receipt);
  const rule = review.requirements[0]!;
  rule.assessment = { candidate: receipt, fallback: true, claims: 1 };
  const proposed = seed(review);
  assert.equal(assess(store, access, rule, receipt).result, 'unmet');
  store.allowMemory(access, intent.key, 'source', false);
  assert.throws(() => store.history(access, rule));
  assert.throws(() => submit(proposed));
  store.allowMemory(access, intent.key, 'source', true);
  store.allowMemory(access, proposed.key, 'assess', false);
  assert.throws(() => store.history(access, rule));
  assert.throws(() => submit(proposed));
  assert.equal(store.acceptanceCounts().requests, 1);
});

test('a dispute can terminate an undispatched claim without losing measured charges', () => {
  const facts = monday();
  const rule = facts.requirements[0]!;
  rule.procedure = procedure('investigate');
  rule.scope.author = rule.procedure.executor;
  const { store, receipt, activity, intent } = fixture(facts);
  for (let n = 0; n < 2; n++) assert.equal(advance(store, access, receipt), 'progress');
  const stale = store.claim(access, receipt)!;
  const outputs = buildOutputs(activity(), store.profile(access, receipt), stale.at);
  store.seedFacts({ ...facts, requirements: [rule, { ...rule, id: 'late', procedure: procedure('record') }] });
  store.allowMemory(access, intent.key, 'terminate', true);
  store.terminate(access, receipt, activity().version);
  assert.throws(() => store.publish(access, stale, outputs.filter(o => o.ordinal === 2), 1));
  assert.ok(settleFormation(store, access, receipt));
  assert.deepEqual(store.policy.balance('orders', 'office'), { ceiling: 10, held: 0, spent: 1, available: 9 });
});

test('assessing a single slot does not reveal other independent instructions', () => {
  const facts = monday();
  const rule = facts.requirements[0]!;
  const other = { ...rule, id: 'private', share: 'private' };
  facts.requirements.push(other);
  const { store } = fixture(facts);
  assert.throws(() => store.facts(access, other));
  assert.deepEqual(store.facts(access, rule).requirements, [rule]);
});

test('same-pin damage invalidates current satisfaction without rewriting the verified manifest', () => {
  const { store, receipt, finish, rule, activity } = fixture();
  finish();
  const original = assess(store, access, rule, receipt);
  const entry = store.outputs(access, receipt).find(o => o.role === 'entry')!;
  entry.resource.spec.prov.wasAttributedTo.name = 'Curator';
  store.changeOutput(receipt, 'entry', 0, entry);
  assert.throws(() => store.recordAssessment(access, original, activity().version));
  assert.equal(remedy(store, access, rule), 'wait');
  const current = assess(store, access, rule, receipt);
  assert.equal(current.result, 'unmet');
  assert.deepEqual(current.reasons, ['integrity']);
  assert.deepEqual(store.history(access, rule).map(d => d.result), ['satisfied', 'unmet']);
  assert.deepEqual(store.verification(access, receipt).manifests, [original.manifest]);
  assert.equal(store.policy.balance('orders', 'office')!.spent, 1);
});

function replacementOf(facts: Basis, receipt: Receipt): Basis {
  const replacement = structuredClone(facts);
  const rule = replacement.requirements[0]!;
  rule.share = 'replacement';
  rule.scope.decision = pin('Decision', 'replace');
  rule.funding.decision = pin('Decision', 'replace-funds');
  rule.assessment = { replaces: receipt };
  rule.reuse = false;
  return replacement;
}

test('replacement history requires each assessment grant and access to its actual candidate', () => {
  for (const reused of [false, true]) {
    const { store, receipt, rule, facts, intent, finish, seed, submit } = fixture();
    finish();
    store.policy.setTime(51);
    const basis = reused ? friday(receipt) : facts;
    const assessed = reused ? basis.requirements[0]! : rule;
    let original = intent;
    let assigned = receipt;
    if (reused) {
      assessed.assessment = { candidate: receipt, fallback: true, claims: 1 };
      original = seed(basis);
    }
    const decision = assess(store, access, assessed, receipt);
    if (reused) {
      assert.equal(decision.result, 'unmet');
      assigned = submit(original);
      finish(assigned);
    } else assert.equal(decision.result, 'satisfied');
    const replacement = replacementOf(basis, assigned);
    const next = replacement.requirements[0]!;
    const proposal = seed(replacement);
    store.allowMemory(access, proposal.key, 'replace', true);
    submit(proposal);
    const history = () => store.history(access, next);
    store.allowMemory(access, original.key, 'source', false);
    assert.throws(() => store.facts(access, next));
    store.allowMemory(access, original.key, 'source', true);
    assert.deepEqual(history(), [decision]);
    for (const grant of ['assess', 'inspect', 'source'] as const) {
      store.allowMemory(access, original.key, grant, false);
      assert.throws(history);
      store.allowMemory(access, original.key, grant, true);
    }
    store.allowMemory(access, intent.key, 'source', false);
    assert.throws(history);
    store.allowMemory(access, intent.key, 'source', true);
    assert.deepEqual(history(), [decision]);
  }
});

test('each distinct dispute fences both stale confirmation and stale termination', () => {
  const { store, receipt, activity, rule, facts, intent } = fixture();
  store.allowMemory(access, intent.key, 'resolve', true);
  store.allowMemory(access, intent.key, 'terminate', true);
  const first = { ...rule, id: 'risk', procedure: procedure('investigate') };
  const second = { ...first, id: 'compliance' };
  store.seedFacts({ ...facts, requirements: [rule, first] });
  const stale = activity().version;
  store.seedFacts({ ...facts, requirements: [rule, second] });
  const current = activity().version;
  store.seedFacts({ ...facts, requirements: [rule, second] });
  assert.equal(activity().version, current);
  assert.throws(() => store.confirm(access, receipt, stale));
  assert.throws(() => store.terminate(access, receipt, stale));
  assert.ok(store.disputed(access, receipt));
  assert.ok(current > stale);
  store.confirm(access, receipt, current);
  assert.equal(store.disputed(access, receipt), false);
});

test('authorised disposition of settled work preserves history and permits a funded replacement', () => {
  const { store, receipt, activity, facts, rule, intent, seed, finish, submit } = fixture();
  finish();
  const decision = assess(store, access, rule, receipt);
  const outputs = store.outputs(access, receipt);
  const before = store.verification(access, receipt);
  const balance = store.policy.balance('orders', 'office');
  store.allowMemory(access, intent.key, 'terminate', true);
  const terminate = () => store.terminate(access, receipt, activity().version);
  assert.throws(terminate);
  const changed = structuredClone(facts);
  changed.requirements[0]!.scope.graph = pin('Graph', 'other');
  seed(changed);
  store.allowMemory(access, intent.key, 'resolve', true);
  assert.throws(() => store.confirm(access, receipt, activity().version));
  assert.ok(store.disputed(access, receipt));
  store.allowMemory(access, intent.key, 'terminate', false);
  assert.throws(terminate);
  const replacement = replacementOf(changed, receipt);
  const next = replacement.requirements[0]!;
  const proposal = seed(replacement);
  store.allowMemory(access, proposal.key, 'replace', true);
  assert.equal(remedy(store, access, next), 'wait');
  assert.throws(() => submit(proposal));
  store.allowMemory(access, intent.key, 'terminate', true);
  terminate();
  assert.equal(activity().state, 'terminated');
  assert.equal(advance(store, access, receipt), 'blocked');
  assert.equal(verify(store, access, receipt), undefined);
  assert.deepEqual(store.outputs(access, receipt), outputs);
  assert.deepEqual(store.history(access, next), [decision]);
  const after = store.verification(access, receipt);
  assert.deepEqual(after.verdicts, before.verdicts);
  assert.deepEqual(after.manifests, before.manifests);
  assert.deepEqual(after.settlement, before.settlement);
  assert.deepEqual(after.termination?.authority, access);
  assert.ok(settleFormation(store, access, receipt));
  assert.deepEqual(store.policy.balance('orders', 'office'), balance);
  assert.equal(remedy(store, access, next), 'form');
  assert.notDeepEqual(submit(proposal), receipt);
  assert.deepEqual(store.acceptanceCounts(), { requests: 2, formationHolds: 1 });
  assert.equal(store.policy.balance('orders', 'office')!.spent, 1);
});

test('reuse requires the triggering record and current preservation evidence', () => {
  const { store, receipt, finish, seed } = fixture();
  finish();
  store.policy.setTime(51);
  const review = friday(receipt);
  const rule = review.requirements[0]!;
  rule.assessment = { candidate: receipt, preservation: true, fallback: true };
  review.preservation = { pin: pin('Evidence', 'integrity'), subject: review.subject, intact: true };
  seed(review);
  store.missing.add(pinKey(review.preservation.pin));
  assert.equal(assess(store, access, rule, receipt).result, 'indeterminate');
  assert.equal(remedy(store, access, rule), 'wait');
  store.missing.clear();
  store.missing.add(pinKey(review.occurrence.source));
  assert.throws(() => assess(store, access, rule, receipt));
  store.missing.clear();
  assert.equal(assess(store, access, rule, receipt).result, 'satisfied');
  assert.deepEqual(store.history(access, rule).map(d => d.result), ['indeterminate', 'satisfied']);
});

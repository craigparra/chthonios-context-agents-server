import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accept } from '../src/memory/acceptance.ts';
import { assess } from '../src/memory/assessment.ts';
import { advance } from '../src/memory/formation.ts';
import { verify } from '../src/memory/verification.ts';
import { admit } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import { pinKey, qualify, type Access } from '../src/memory/policy.ts';
import { reconcile, roles, type Window } from '../src/memory/reconcile.ts';
import { started } from './execution-fixture.ts';
import {
  configureMemory, friday as review, monday, outcome, outcomeId, registerMemory, route, ruleSession,
} from './memory-fixture.ts';
import { MemoryService } from './memory-service.ts';

const access: Access = {
  actor: 'client', context: 'orders', programme: 'Orders', purpose: 'reconcile', recipient: 'Secretariat',
};
const other = { ...access, actor: 'client-2' };
const period = { from: 10, until: 11, limit: 1 };
const later = { from: 60, until: 70, limit: 1 };

function pass(store: MemoryService, window: Window = later, client = access) {
  const pages = [];
  let cursor: string | undefined;
  do {
    const page = reconcile(store, { ...client }, { ...window, cursor });
    assert.ok(page.results.length <= window.limit);
    pages.push(page);
    assert.ok(pages.length < 100);
    cursor = page.cursor;
  } while (cursor);
  return pages;
}

function repeat(store: MemoryService, count = 7) {
  for (let i = 0; i < count; i++) pass(store);
}

function setup() {
  const store = new MemoryService();
  configureMemory(store, [access, other]);
  store.policy.setTime(30);
  return store;
}

test('one-item pages repair missed work across periods', async () => {
  const store = setup();
  store.policy.setTime(12);
  const facts = monday();
  facts.requirements.push({ ...facts.requirements[0]!, id: 'audit' });
  const [intent] = registerMemory(store, [access, other], facts);
  const openBeforeWednesday = store.occurrence(access, 'monday')?.duty?.open;
  assert.equal(openBeforeWednesday, true);
  store.policy.setTime(20);
  const revision = review().requirements[0]!;
  store.seedFacts({ ...facts, requirements: [...facts.requirements, { ...revision, id: 'retrospective' }] });
  const tuesday = { reviews: pass(store, { ...period, from: 20, until: 30 }).flatMap(p => p.results).length };
  assert.equal(tuesday.reviews, 0);
  store.policy.setTime(30);
  // All four have the same hint before any request exists.
  const callers = [
    () => reconcile(store, access, period).results, () => ruleSession(store, access, 'monday'),
    () => route(store, other, 'monday'), () => reconcile(store, other, period).results,
  ];
  const deliveries = await Promise.all(callers.map(call => Promise.resolve().then(call)));
  const receipt = deliveries[0]![0]!;
  assert.ok(receipt);
  for (const result of deliveries) assert.deepEqual(result, [receipt]);
  const holdsCreated = store.acceptanceCounts().formationHolds;
  const wednesday = { policyRevision: store.activity(access, receipt).intent.requirements[0]!.policy.revision };
  assert.equal(wednesday.policyRevision, '1');
  repeat(store);
  const { requests } = store.acceptanceCounts();
  const outputSets = store.outputs(access, receipt).filter(o => o.role === 'entry').length;
  const assessments = facts.requirements.flatMap(r => store.history(roles(intent!).assessor, r)).length;
  assert.deepEqual([requests, holdsCreated, outputSets, assessments], [1, 1, 1, 2]);
  assert.equal(store.verification(access, receipt).settlement?.charged, 1);

  store.policy.setTime(51);
  const basis = review(receipt);
  const [reuse] = registerMemory(store, [access], basis);
  pass(store, { from: 50, until: 51, limit: 1 });
  repeat(store);
  const friday = { newActs: store.acceptanceCounts().requests - requests };
  assert.equal(friday.newActs, 0);
  assert.equal(store.history(roles(reuse!).assessor, basis.requirements[0]!)[0]?.result, 'satisfied');
  assert.equal(store.occurrence(access, 'monday')?.duty?.open, true);
});

test('old funding gaps, incomplete coverage and late historical evidence have distinct recovery paths', () => {
  const store = setup();
  const facts = monday();
  const [intent] = registerMemory(store, [access], facts);
  store.allowFunding(intent!, false);
  pass(store, period);
  assert.equal(store.acceptanceCounts().requests, 0);
  store.allowFunding(intent!, true);
  const late = review();
  registerMemory(store, [access], late);
  repeat(store);
  const olderGapRepaired = !!store.recover(access, intent!.key);
  const key = qualify(late).intents[0]!.key;
  const lateFoundNow = !!store.recover(access, key);
  pass(store, { from: 50, until: 51, limit: 1 });
  const lateFoundOnRevisit = !!store.recover(access, key);
  assert.deepEqual([olderGapRepaired, lateFoundNow, lateFoundOnRevisit], [true, false, true]);

  const gap = setup();
  const [known] = registerMemory(gap, [access], facts);
  const missing = monday();
  delete missing.requirements[0]!.acceptance;
  gap.seedFacts(missing);
  assert.equal(pass(gap, period)[0]!.partial, true);
  assert.equal(gap.acceptanceCounts().requests, 0);
  gap.seedFacts(facts);
  repeat(gap);
  assert.ok(gap.recover(access, known!.key));
});

test('bounded review needs an actual commission and inaccessible history is partial', () => {
  const store = setup();
  const basis = review();
  delete basis.commission;
  registerMemory(store, [access], basis);
  assert.deepEqual(route(store, access, 'friday'), []);
  const facts = monday();
  registerMemory(store, [access], facts);
  store.allowPin(access, facts.subject, 'history', false);
  const restricted = reconcile(store, access, period);
  assert.equal(restricted.partial, true);
  assert.deepEqual(restricted.results, []);
  assert.deepEqual(ruleSession(store, access, 'monday'), []);
  assert.equal(store.acceptanceCounts().requests, 0);
});

test('journal finishes use their original time, alternate with work and exclude late arrivals', async () => {
  const store = new MemoryService();
  const { handle, request, sibling, mapping7 } = await started({ service: store });
  configureMemory(store, [access, other]);
  const facts = monday();
  registerMemory(store, [access], facts);
  const [receipt] = route(store, access, 'monday');
  assert.ok(receipt);
  const foreign = monday();
  foreign.occurrence.programme = 'Billing';
  store.seedFacts(foreign);
  store.policy.setTime(10);
  const failure = { status: 'failed', failure: 'model-constraint', reporter: 'parent' } as const;
  store.finish(handle, failure);
  const first = reconcile(store, access, period);
  assert.ok(first.cursor);
  const next = { ...period, cursor: first.cursor };
  for (const actor of [other, { ...access, purpose: 'other' }, { ...access, recipient: 'other' },
    { ...access, programme: 'Billing' }, { ...access, context: 'other' }]) {
    assert.throws(() => reconcile(store, actor, next));
  }
  assert.throws(() => reconcile(store, access, { ...next, until: 12 }));
  assert.throws(() => reconcile(store, access, { ...next, cursor: 'invented' }));
  for (const limit of [0, 1.5, NaN, Infinity]) assert.throws(() => reconcile(store, access, { ...period, limit }));
  const success = await admit(store, sibling);
  assert.equal(success.kind, 'created');
  store.finish(success.handle, { status: 'succeeded', reporter: 'parent', result: { answer: 'ok', evidence: [mapping7] } });
  store.policy.setTime(30);
  store.finish(handle, failure);
  const second = reconcile(store, access, next);
  assert.deepEqual(second.results, [receipt]);
  assert.ok(second.cursor);
  const third = reconcile(store, access, { ...period, cursor: second.cursor });
  assert.ok(third.cursor);
  assert.equal(store.activity(access, receipt).state, 'accepted');
  const last = reconcile(store, access, { ...period, cursor: third.cursor });
  assert.equal(store.activity(access, receipt).state, 'forming');
  assert.equal(last.cursor, undefined);
  assert.deepEqual(last.covered, { from: 10, until: 11 });
  assert.equal(store.acceptanceCounts().requests, 2);
  const outcome = store.occurrence(access, outcomeId(request))!;
  assert.equal(outcome.occurrence.effectiveAt, 10);
  assert.equal(outcome.occurrence.trigger, 'failed');
  pass(store, period);
  repeat(store);
  const successFacts = store.occurrence(access, outcomeId(sibling))!;
  assert.notEqual(successFacts.subject.identity, outcome.subject.identity);
  for (const basis of [outcome, successFacts]) {
    const intent = qualify(basis).intents[0]!;
    const act = store.recover(access, intent.key)!;
    assert.equal(store.verification(access, act).settlement?.charged, 1);
    assert.deepEqual(ruleSession(store, access, basis.occurrence.id), [act]);
  }
  const otherProgrammeWrites = store.acceptanceCounts().requests - 3;
  const modelCalls = [request, sibling].flatMap(run => store.inspect(run.actor, run).actions.filter(a => a.kind === 'model')).length;
  assert.deepEqual([otherProgrammeWrites, modelCalls], [0, 0]);
});

test('running and unresolved starts have no terminal occurrence', async () => {
  const store = new MemoryService();
  const { handle } = await started({ service: store });
  configureMemory(store, [access]);
  const scan = () => pass(store, { from: 0, until: 100, limit: 1 }).flatMap(page => page.results);
  assert.deepEqual(scan(), []);
  store.confirmLoss(handle);
  const unresolved = { terminalOccurrences: scan().length };
  assert.equal(unresolved.terminalOccurrences, 0);
});

test('an older deliberate request resumes independently and stops on unknown effects', async () => {
  const store = new MemoryService();
  const { handle, request, mapping7 } = await started({ service: store, remember: true, terms: { remember: true } });
  configureMemory(store, [access]);
  const signal = new AbortController().signal;
  const ops = contextOps(store, signal);
  store.authoriseObservation(request, mapping7);
  await ops.assemble(handle);
  await ops.readInput(handle, 'readMapping', mapping7);
  store.acknowledgeDelivery(handle);
  const receipt = store.submit(handle, {
    kind: 'remember', requestId: 'request', ref: mapping7, interpretation: 'Ledger consumes the alias.',
  }, signal);
  store.finish(handle, { status: 'failed', failure: 'stopped', reporter: 'parent' });
  const { intent } = store.activity(access, receipt);
  const { verifier } = roles(intent);
  store.allowMemory(verifier, intent.key, 'verify', false);
  repeat(store);
  assert.equal(store.activity(access, receipt).state, 'forming');
  assert.equal(store.verification(access, receipt).verdicts.length, 0);
  store.allowMemory(verifier, intent.key, 'verify', true);
  repeat(store);
  assert.equal(store.verification(access, receipt).verdicts[0]?.verifier, verifier.actor);
  assert.equal(store.verification(access, receipt).settlement?.charged, 1);
  assert.equal(store.acceptanceCounts().requests, 1);
  const unknown = setup();
  registerMemory(unknown, [access], monday());
  route(unknown, access, 'monday');
  unknown.formationFault = 'unknown';
  repeat(unknown);
  assert.equal(unknown.invocations.length, 1);
  assert.equal(unknown.acceptanceCounts().formationHolds, 1);
});

test('independent roles repair lost verdicts and settlements without permitting premature closure', () => {
  const store = setup();
  const [intent] = registerMemory(store, [access], monday(), true);
  const initial = store.scan(access, later);
  const obligation = initial.candidates[0]!;
  assert.ok('work' in obligation);
  assert.throws(() => store.close(access, obligation.work));
  pass(store);
  const receipt = store.recover(access, intent!.key)!;
  const { executor, assessor } = roles(intent!);
  store.allowMemory(executor, intent!.key, 'settle', false);
  store.verificationFault = 'verdict';
  repeat(store, 3);
  assert.equal(store.verification(access, receipt).verdicts.length, 1);
  assert.equal(store.verification(access, receipt).settlement, undefined);
  store.allowMemory(executor, intent!.key, 'settle', true);
  store.verificationFault = 'settlement';
  pass(store);
  assert.equal(store.verification(access, receipt).settlement?.charged, 1);
  const rule = intent!.requirements[0]!;
  assert.deepEqual(store.history(assessor, rule), []);
  repeat(store);
  assert.equal(store.history(assessor, rule).length, 1);
  assert.equal(store.invocations.length, 1);
  assert.equal(store.acceptanceCounts().formationHolds, 0);
  assert.deepEqual(store.scan(access, later).candidates, []);
});

test('a cursor and a prior grant cannot continue or disclose a revoked scope', () => {
  const store = setup();
  registerMemory(store, [access], monday());
  const [receipt] = route(store, access, 'monday');
  const first = reconcile(store, access, later);
  assert.ok(first.cursor);
  store.allowReconciliation(access, false);
  const denied = reconcile(store, access, { ...later, cursor: first.cursor });
  assert.equal(denied.partial, true);
  assert.deepEqual(denied.results, []);
  assert.deepEqual(store.outputs(access, receipt!), []);
  store.allowReconciliation(access, true);
  pass(store);
  store.beforeVerdictCommit = () => store.allowReconciliation(access, false);
  const page = reconcile(store, access, { ...later, limit: 5 });
  assert.deepEqual(page.results, []);
  assert.equal(page.partial, true);
  assert.equal(page.covered, undefined);
  assert.deepEqual(route(store, access, 'monday'), []);
});

test('shared conflicts stop disputed work, ordinary observations cannot create it', () => {
  const store = setup();
  const facts = monday();
  const first = facts.requirements[0]!;
  const next = structuredClone(first);
  next.id = 'other';
  next.procedure.constraints = 'different';
  registerMemory(store, [access], { ...facts, requirements: [first, next] });
  pass(store, period);
  assert.equal(store.acceptanceCounts().requests, 0);
  registerMemory(store, [access], facts);
  const [receipt] = ruleSession(store, access, 'monday');
  assert.ok(receipt);
  store.seedFacts({ ...facts, requirements: [first, next] });
  repeat(store);
  assert.equal(store.acceptanceCounts().requests, 1);
  assert.equal(store.disputed(access, receipt), true);
  assert.deepEqual(store.outputs(access, receipt), []);
  const ordinary = monday();
  ordinary.occurrence.id = 'noise';
  ordinary.occurrence.trigger = 'mutation';
  registerMemory(store, [access], ordinary);
  assert.deepEqual(route(store, access, 'noise'), []);
  assert.deepEqual(ruleSession(store, access, 'noise'), []);
  assert.equal(store.acceptanceCounts().requests, 1);
});

test('unmet reuse is assessed before an explicit fallback, then no automatic replacement', () => {
  const store = setup();
  registerMemory(store, [access], monday());
  const [original] = ruleSession(store, access, 'monday');
  repeat(store);
  store.policy.setTime(51);
  const basis = review(original);
  const rule = basis.requirements[0]!;
  rule.assessment = { candidate: original, fallback: true, claims: 1 };
  const [intent] = registerMemory(store, [access], basis);
  const { assessor } = roles(intent!);
  pass(store, { from: 50, until: 51, limit: 1 });
  assert.equal(store.acceptanceCounts().requests, 1);
  assert.equal(store.history(assessor, rule)[0]?.result, 'unmet');
  repeat(store, 10);
  assert.deepEqual(store.history(assessor, rule).map(d => d.result), ['unmet', 'unmet']);
  assert.equal(store.acceptanceCounts().requests, 2);
  assert.equal(store.invocations.length, 2);
});

test('outcome discovery honours each denial before the first hint or scan', async () => {
  for (const entry of ['hint', 'scan', 'preconfigured']) for (const grant of ['history', 'issuer', 'funding', 'scope']) {
    const store = new MemoryService();
    const { handle } = await started({ service: store });
    if (entry !== 'preconfigured') configureMemory(store, [access]);
    store.policy.setTime(10);
    const snapshot = store.finish(handle, { status: 'failed', reporter: 'parent', failure: 'stopped' });
    const facts = outcome(snapshot, 10);
    const intent = qualify(facts).intents[0]!;
    if (grant === 'history') store.allowPin(access, facts.subject, 'history', false);
    if (grant === 'issuer') store.allowMemory(roles(intent).issuer, intent.key, 'accept', false);
    if (grant === 'funding') store.allowFunding(intent, false);
    if (grant === 'scope') store.allowReconciliation(access, false);
    if (entry === 'preconfigured') configureMemory(store, [access]);
    const listen = () => route(store, access, facts.occurrence.id);
    const scan = () => reconcile(store, access, period).results;
    assert.deepEqual(entry === 'hint' ? listen() : scan(), [], entry + ' ' + grant);
    assert.deepEqual(entry === 'hint' ? scan() : listen(), []);
    assert.deepEqual(store.acceptanceCounts(), { requests: 0, formationHolds: 0 });
  }
});

test('authorised confirmation restores assessment and work retirement for the original terms', () => {
  const store = setup();
  const facts = monday();
  const [intent] = registerMemory(store, [access], facts);
  const [receipt] = route(store, access, 'monday');
  assert.ok(receipt);
  const rule = facts.requirements[0]!;
  const extra = structuredClone(rule);
  extra.id = 'extra';
  extra.procedure.constraints = 'disputed';
  const conflict = { ...facts, requirements: [rule, extra] };
  store.seedFacts(conflict);
  assert.equal(store.disputed(access, receipt), true);
  store.allowMemory(access, intent!.key, 'resolve', true);
  store.confirm(access, receipt, store.activity(access, receipt).version);
  assert.equal(store.disputed(access, receipt), false);
  repeat(store);
  assert.equal(store.activity(access, receipt).state, 'verified');
  assert.deepEqual(store.history(roles(intent!).assessor, rule).map(d => d.result), ['satisfied']);
  assert.deepEqual(store.scan(access, later).candidates, []);
  assert.deepEqual(route(store, access, 'monday'), [receipt]);
  store.seedFacts(conflict);
  assert.equal(store.disputed(access, receipt), false);
  extra.procedure.constraints = 'new evidence';
  store.seedFacts(conflict);
  assert.equal(store.disputed(access, receipt), true);
});

test('visit gaps survive every continuation until a fresh complete pass', () => {
  for (const reason of ['incomplete', 'unfunded']) {
    const store = setup();
    const mondayFacts = monday();
    const [intent] = registerMemory(store, [access], mondayFacts);
    registerMemory(store, [access], review());
    if (reason === 'incomplete') store.seedFacts({ ...mondayFacts, complete: false });
    else store.allowFunding(intent!, false);
    const interval = { from: 10, until: 60 };
    const window = { ...interval, limit: 1 };
    const first = reconcile(store, access, window);
    assert.ok(first.cursor);
    assert.equal(first.partial, true);
    store.seedFacts(mondayFacts);
    store.allowFunding(intent!, true);
    const last = reconcile(store, access, { ...window, cursor: first.cursor });
    assert.equal(last.cursor, undefined);
    assert.equal(last.partial, true, reason);
    assert.equal(last.covered, undefined);
    const fresh = pass(store, window).at(-1)!;
    assert.equal(fresh.partial, false);
    assert.deepEqual(fresh.covered, interval);
  }
});

test('direct acceptance and later execution recheck the historical commission', () => {
  for (const accepted of [false, true]) {
    const store = setup();
    store.policy.setTime(51);
    const basis = review();
    const [intent] = registerMemory(store, [access], basis);
    const { issuer } = roles(intent!);
    const submit = () => accept(store, issuer, intent!);
    if (accepted) submit();
    delete basis.commission;
    store.seedFacts(basis);
    assert.deepEqual(route(store, access, 'friday'), []);
    if (!accepted) assert.throws(submit);
    repeat(store);
    assert.equal(store.invocations.length, 0);
    assert.equal(store.acceptanceCounts().formationHolds, Number(accepted));
  }
});

test('direct reuse assessment cannot bypass a missing, mismatched or expired commission', () => {
  const store = setup();
  registerMemory(store, [access], monday());
  const [original] = route(store, access, 'monday');
  repeat(store);
  store.policy.setTime(51);
  const basis = review(original);
  const [intent] = registerMemory(store, [access], basis);
  const { assessor } = roles(intent!);
  for (const bad of ['missing', 'subject', 'trigger', 'mandate', 'expired'] as const) {
    const invalid = structuredClone(basis);
    if (bad === 'missing') delete invalid.commission;
    else if (bad === 'expired') invalid.commission!.until = 50;
    else invalid.commission![bad].identity = 'other';
    store.seedFacts(invalid);
    assert.throws(() => assess(store, assessor, basis.requirements[0]!, original!), bad);
  }
  store.seedFacts(basis);
  assert.deepEqual(store.history(assessor, basis.requirements[0]!), []);
});

test('shared instructions assign only the sibling needing an act after successful reuse', () => {
  const store = setup();
  registerMemory(store, [access], monday());
  const [original] = route(store, access, 'monday');
  repeat(store);
  store.policy.setTime(51);
  const basis = review(original);
  const first = basis.requirements[0]!;
  first.share = 'joint';
  const sibling = { ...structuredClone(first), id: 'audit', reuse: false };
  delete sibling.assessment;
  basis.requirements.push(sibling);
  const [intent] = registerMemory(store, [access], basis, true);
  repeat(store, 20);
  const second = store.recover(access, intent!.key);
  assert.ok(second);
  assert.notDeepEqual(second, original);
  assert.deepEqual(store.activity(access, second).requirements, [sibling]);
  assert.deepEqual(store.activity(access, second).intent.requirements, [sibling]);
  const { assessor } = roles(intent!);
  assert.deepEqual(store.history(assessor, first).map(d => [d.activity, d.result]), [[original, 'satisfied']]);
  assert.deepEqual(store.history(assessor, sibling).map(d => [d.activity, d.result]), [[second, 'satisfied']]);
  assert.deepEqual(store.scan(access, later).candidates, []);
  assert.equal(store.policy.balance('orders', 'office')!.spent, 2);
  first.procedure.constraints = 'incompatible';
  store.seedFacts(basis);
  assert.equal(store.disputed(access, second), true);
});

test('identical standing rules produce separate assignments, histories and recoverable decisions per event', () => {
  const store = setup();
  const events = [monday(), monday()];
  events[1]!.occurrence.id = 'second';
  const intents = events.map(e => registerMemory(store, [access], e, true)[0]!);
  repeat(store, 20);
  assert.deepEqual(store.acceptanceCounts(), { requests: 2, formationHolds: 0 });
  assert.deepEqual(store.scan(access, later).candidates, []);
  const { assessor } = roles(intents[0]!);
  const rule = events[0]!.requirements[0]!;
  assert.throws(() => store.history(assessor, rule));
  for (const intent of intents) {
    const receipt = store.recover(access, intent.key)!;
    assert.deepEqual(store.facts(assessor, rule, intent).assigned, receipt);
    const decisions = store.history(assessor, rule, intent);
    assert.deepEqual(decisions.map(d => [d.occurrence.id, d.activity, d.result]),
      [[intent.occurrence.id, receipt, 'satisfied']]);
    const wrong = intents.find(i => i !== intent)!;
    assert.throws(() => assess(store, assessor, rule, receipt, wrong));
    assert.throws(() => store.history(assessor, rule, { ...intent, subject: { ...intent.subject, identity: 'fake' } }));
    assert.throws(() => store.recordAssessment(assessor,
      { ...decisions[0]!, occurrence: wrong.occurrence }, store.activity(access, receipt).version));
  }
});

test('reconciliation settles a verified exact hold after expiry without authorising more work', () => {
  const store = setup();
  const [intent] = registerMemory(store, [access], monday());
  const [receipt] = route(store, access, 'monday');
  const { executor, verifier } = roles(intent!);
  assert.equal(advance(store, executor, receipt!), 'progress');
  assert.equal(verify(store, verifier, receipt!)?.result, 'verified');
  store.policy.setTime(20000);
  registerMemory(store, [access], review(), true);
  store.allowMemory(executor, intent!.key, 'settle', false);
  repeat(store);
  assert.equal(store.policy.balance('orders', 'office')!.held, 2);
  store.allowMemory(executor, intent!.key, 'settle', true);
  repeat(store, 20);
  assert.deepEqual(store.acceptanceCounts(), { requests: 1, formationHolds: 0 });
  assert.deepEqual(store.policy.balance('orders', 'office'), { ceiling: 10, held: 0, spent: 1, available: 9 });
});

test('a retrospective manifest binds the retained subject record, never just its address', () => {
  const store = setup();
  store.policy.setTime(51);
  const basis = review();
  const [intent] = registerMemory(store, [access], basis, true);
  repeat(store);
  const receipt = store.recover(access, intent!.key)!;
  assert.deepEqual(store.verification(access, receipt).verdicts, []);
  assert.equal(store.invocations.length, 0);
  const [original] = registerMemory(store, [access], monday(), true);
  repeat(store, 15);
  const prior = store.recover(access, original!.key)!;
  const digest = (act: typeof receipt) => store.verification(access, act).manifests[0]!.inputs
    .find(input => input.pin.identity === basis.subject.identity)!.digest;
  assert.equal(digest(receipt), digest(prior));
  assert.equal(store.verification(access, receipt).verdicts[0]?.result, 'verified');
});

test('a later ambiguous subject preserves a verified review and its settlement but blocks fresh decisions', () => {
  const store = setup();
  store.policy.setTime(51);
  registerMemory(store, [access], monday());
  const basis = review();
  const [intent] = registerMemory(store, [access], basis);
  const [receipt] = route(store, access, 'friday');
  assert.ok(receipt);
  const { executor, verifier, assessor } = roles(intent!);
  assert.equal(advance(store, executor, receipt), 'progress');
  assert.equal(verify(store, verifier, receipt)?.result, 'verified');
  assert.equal(store.policy.balance('orders', 'office')!.held, 2);
  store.authoriseRead(access, receipt);
  const entry = store.progress(access, receipt)?.completed;
  assert.ok(entry);

  const second = monday();
  second.occurrence.id = 'second';
  registerMemory(store, [access], second);
  repeat(store);
  assert.deepEqual(store.policy.balance('orders', 'office'), { ceiling: 10, held: 0, spent: 1, available: 9 });
  assert.equal(store.verification(access, receipt).settlement?.charged, 1);
  assert.deepEqual(store.history(assessor, basis.requirements[0]!).map(d => d.result), ['indeterminate']);
  assert.equal(pass(store).at(-1)!.partial, true);
  assert.equal(store.view(access, entry)?.provisional, false);

  const another = review();
  another.occurrence.id = 'another-review';
  registerMemory(store, [access], another);
  const [fresh] = route(store, access, another.occurrence.id);
  assert.ok(fresh);
  assert.equal(advance(store, executor, fresh), 'blocked');
  assert.equal(store.invocations.length, 1);

  store.missing.add(pinKey(basis.subject));
  assert.deepEqual(store.view(access, entry)?.gaps, [basis.subject]);
  store.allowPin(access, basis.subject, 'read', false);
  assert.equal(store.view(access, entry), undefined);
});

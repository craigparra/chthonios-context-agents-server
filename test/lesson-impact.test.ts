import assert from 'node:assert/strict';
import { test } from 'node:test';
import { challenge, impact, recordUse, review, type Challenge, type ReviewBatch } from '../src/lessons/impact.ts';
import { propose } from '../src/lessons/contributions.ts';
import type { Access, Pin } from '../src/memory/policy.ts';
import type { Operation } from '../src/lessons/operations.ts';
import type { Claim, Contribution, Lesson, Use } from '../src/lessons/records.ts';
import { adoptionScenario, example } from './lesson-fixture.ts';

function scenario(mode: 'assertion' | 'contribution' | 'claim' | 'later' = 'assertion', crossGraph = false, deferChallenge = false) {
  const { store, pin, decide, analyst: standard } = adoptionScenario();
  const { first, mapping7, l1, second } = example();
  const lesson = mode === 'assertion' ? l1.pin : pin('Lesson', 'linked-assertions');
  const analyst = { ...standard, lesson };
  const access: Access = { context: analyst.pin.context, programme: 'billing',
    actor: 'Curator', recipient: 'standing-curator', purpose: analyst.purpose };
  const authority = pin('Mandate', 'impact-review');
  const counter = pin('Source', 'namespace-counterexample');
  const dependentFinding = pin('Finding', 'alias-confirmed');
  const independentFinding = pin('Finding', 'contract-confirmed');
  const graph = analyst.graph;
  const privateGraph = crossGraph ? pin('Graph', 'restricted-findings') : graph;
  const graphs = crossGraph ? [graph, privateGraph] : [graph];
  const reviewGraph = pin('Graph', 'protected-review-destination');
  function seed(tag: string, pin: Pin, payload: unknown = {}, destination = graph) {
    store.seed({ tag, pin, graph: destination, payload, issuer: 'Billing', authority, effectiveAt: 10, recordedAt: 10 });
  }
  function operation<T>(target: Pin, payload: T, caller = access): Operation<T> {
    const basis = { context: access.context, proposal: target, policies: [authority],
      temporal: 'current' as const, stamps: [{ scope: graph, collection: 1 }] };
    store.setBasis(target, basis);
    store.grant(caller, caller.actor, target);
    store.grantEffect(caller, caller.actor, target);
    return { id: target.name, target, owner: caller.actor, payload, basis };
  }
  seed('assertion', first.pin, first);
  seed('assertion', second.pin, second);
  seed('source', counter);
  function proposeSupport(payload: Lesson, id: string) {
    const submission = { ...operation(payload.pin, payload), id };
    store.admit(access, payload.pin, { kind: 'curator', author: access.actor, steward: access.actor, graph,
      authority, owner: access.actor, delivered: payload.supports, effectiveAt: 10, recordedAt: 10 });
    assert.equal(propose(store, access, submission).kind, 'committed');
  }
  if (mode !== 'assertion') {
    const contribution = pin('Contribution', 'alias-support');
    const claim = pin('Claim', 'alias-support');
    seed('contribution', contribution, {
      pin: contribution, assertion: first, instance: 'orders-analyst-one', class: 'Dependency analyst',
      classRevision: analyst.conditions.class, personaRevision: analyst.conditions.persona, authority,
      circumstances: 'Mapped the Ledger readers.', outcome: 'Followed a matching alias.',
      effectiveAt: 10, recordedAt: 10, mode: 'deliberate',
    } satisfies Contribution);
    seed('claim', claim, { pin: claim, assertions: [first.pin] } satisfies Claim);
    const supports = mode === 'contribution' ? [contribution] : mode === 'claim' ? [claim] : [second.pin];
    proposeSupport({ ...l1, pin: lesson, supports }, 'proposal');
  }
  assert.equal(decide(analyst).kind, 'committed');
  seed('finding', dependentFinding, { status: 'approved' }, privateGraph);
  seed('finding', independentFinding, { status: 'approved' });
  const billing = { ...access, actor: 'Billing', recipient: 'billing-appointment' };
  function use(name: string, work: Pin, relationship: Use['relationship'], source: Use['source'], delivered = true) {
    const caller = source === 'agent' ? billing : { ...billing, actor: 'Delivery service' };
    const target = pin('LessonUse', name);
    const payload: Use = { actor: billing.actor, source, work, lesson: analyst.lesson, adoption: analyst.pin,
      evidence: [mapping7], relationship, at: 10, reasons: ['Recorded during the mapping investigation.'] };
    store.setUseAdmission(caller, target, { source, actor: billing.actor, graph: work === dependentFinding ? privateGraph : graph, authority, work,
      delivered: delivered ? { lesson: analyst.lesson, adoption: analyst.pin } : undefined, now: 10, evidence: [mapping7], cleared: relationship === 'relied-upon' });
    const result = recordUse(store, caller, operation(target, payload, caller));
    assert.equal(result.kind, delivered ? 'committed' : 'denied');
    return target;
  }
  const unrelatedLesson = pin('Lesson', 'unrelated');
  const unrelatedAdoption = pin('Adoption', 'unrelated');
  seed('lesson', unrelatedLesson, { ...example().l1, pin: unrelatedLesson, supports: [] });
  seed('adoption', unrelatedAdoption, { ...analyst, pin: unrelatedAdoption, lesson: unrelatedLesson });
  for (let n = 0; n < 1000; n++) {
    seed('lesson-use', pin('LessonUse', 'unrelated-' + n), { work: independentFinding,
      lesson: unrelatedLesson, adoption: unrelatedAdoption, evidence: [], relationship: 'relied-upon' });
  }
  use('offer', independentFinding, 'encountered', 'platform', false);
  use('delivery', independentFinding, 'encountered', 'platform');
  use('investigated', independentFinding, 'investigated', 'agent');
  use('applied', independentFinding, 'applied', 'agent');
  use('rejected', independentFinding, 'rejected', 'agent');
  const relied = use('decisive', dependentFinding, 'relied-upon', 'agent');
  const target = pin('Challenge', 'ambiguous-alias');
  const payload: Challenge = { subject: first.pin, counterevidence: [counter], scope: { graphs, purpose: access.purpose },
    authority, reasons: ['A second namespace uses the same alias.'] };
  store.setChallengeAdmission(access, target, { subject: first.pin, scope: payload.scope, graph, authority, now: 11,
    suspend: true, counterevidence: [counter] });
  const challengeOp = operation(target, payload);
  function raiseChallenge() {
    assert.equal(challenge(store, access, challengeOp).kind, 'committed');
  }
  if (!deferChallenge) raiseChallenge();
  const grant = { graphs, version: '1', protected: true, authority, now: 12, reviewGraph };
  store.setImpactAccess(access, target, grant);
  const query = { challenge: target, examined: 2, bytes: 8000 };
  return { store, pin, access, operation, authority, target, grant, query, graph, privateGraph, relied,
    dependentFinding, analyst, billing, seed, raiseChallenge, addSupport() {
      const initial = store.read(lesson)?.payload as Lesson;
      proposeSupport({ ...initial, supports: [first.pin] }, 'additional-support');
    } };
}

test('one affected finding after a lost page', () => {
  const { store, pin, access, operation, authority, target, query, graph, relied, dependentFinding } = scenario();
  const requirement = pin('Requirement', 'recheck-confirmation');
  store.setReviewAssignment(target, relied, { graph, requirement, successor: 'Billing successor', authority });
  const pages = [];
  const reviewTargets: Pin[] = [];
  let duplicateDutyCount = 0;
  let cursor: string | undefined;
  do {
    const page = impact(store, access, { ...query, cursor });
    pages.push(page);
    assert.ok(page.state === 'partial' || page.state === 'complete');
    const replacementPage = impact(store, { ...access }, { ...query, cursor });
    assert.deepEqual(replacementPage.uses, page.uses);
    const op: Operation<ReviewBatch> = operation(pin('ImpactReview', 'batch-' + pages.length), {
      query: { ...query, cursor }, page: replacementPage.proof!, authority,
      decisions: replacementPage.uses.map(({ pin, use }) => ({
        use: pin, disposition: use.relationship === 'relied-upon' ? 'reassess' : 'stands',
        reasons: ['Compared the source of the conclusion against the challenge.'],
        ...(use.relationship === 'relied-upon' ? { successor: 'Billing successor' } : {}),
      })),
    } satisfies ReviewBatch);
    const result = review(store, access, op);
    assert.equal(result.kind, 'committed');
    assert.deepEqual(review(store, access, op), result);
    cursor = replacementPage.next;
  } while (cursor);
  for (const duty of store.unresolvedReviews(target)) {
    reviewTargets.push(duty.payload.work);
    if (reviewTargets.length > 1) duplicateDutyCount++;
  }
  const originalDecision = store.read(dependentFinding)?.payload as { status: string };
  assert.ok(pages.every(p => p.examined <= 2));
  assert.deepEqual(reviewTargets, [dependentFinding]);
  assert.equal(duplicateDutyCount, 0);
  assert.equal(originalDecision.status, 'approved');
});

test('a revoked cursor stops', () => {
  const { store, access, target, query } = scenario();
  const first = impact(store, access, query);
  assert.equal(first.state, 'partial');
  store.setImpactAccess(access, target, undefined);
  const revokedPage = impact(store, access, { ...query, cursor: first.next });
  assert.equal(revokedPage.state, 'restart');
  assert.deepEqual(revokedPage.uses, []);
});


test('changed index scope restarts protected review and preserves its duty', () => {
  const { store, pin, access, operation, authority, target, grant, query, graph, relied, dependentFinding, analyst } = scenario();
  const requirement = pin('Requirement', 'recheck-confirmation');
  store.setReviewAssignment(target, relied, { graph, requirement, successor: 'Billing successor', authority });
  function decide(cursor: string | undefined, id: string, limit = query.examined) {
    const request = { ...query, cursor, examined: limit, bytes: limit === query.examined ? query.bytes : 32000 };
    const page = impact(store, access, request);
    const batch = operation(pin('ImpactReview', id), {
      query: request, page: page.proof!, authority,
      decisions: page.uses.map(({ pin, use }) => ({
        use: pin, disposition: use.relationship === 'relied-upon' ? 'reassess' : 'stands',
        reasons: ['The conclusion was checked against the challenge.'],
        ...(use.relationship === 'relied-upon' ? { successor: 'Billing successor' } : {}),
      })),
    } satisfies ReviewBatch);
    return { page, batch, result: review(store, access, batch) };
  }
  const first = impact(store, access, query);
  assert.equal(decide(first.next, 'skip').result.kind, 'stale');
  const { page: reviewed, batch: original, result } = decide(undefined, 'all', 20);
  assert.equal(reviewed.state, 'complete');
  assert.equal(result.kind, 'committed');
  const [duty] = store.unresolvedReviews(target);
  assert.ok(duty);
  assert.deepEqual(duty.payload.work, dependentFinding);
  assert.equal(store.atomic(tx => tx.adoptionSuspended?.(analyst)), true);

  const newUse = pin('LessonUse', 'new-account');
  store.seed({ tag: 'lesson-use', pin: newUse, graph, issuer: access.actor, authority, effectiveAt: 12, recordedAt: 12,
    payload: { ...store.read(relied)?.payload as Use, relationship: 'challenged' } });
  assert.equal(impact(store, access, { ...query, cursor: first.next }).state, 'restart');
  assert.equal(decide(undefined, 'all-again', 20).result.kind, 'committed');
  assert.deepEqual(store.unresolvedReviews(target), [duty]);

  store.setImpactAccess(access, target, { ...grant, graphs: [] });
  assert.equal(review(store, access, original).kind, 'denied');
  assert.deepEqual(impact(store, access, query).uses, []);
});

test('review resumes from committed coverage for a replacement reviewer', () => {
  const { store, pin, access, operation, authority, target, grant, query } = scenario();
  const page = impact(store, access, query);
  assert.ok(page.next);
  const batch = operation(pin('ImpactReview', 'first-page'), {
    query, page: page.proof!, authority,
    decisions: page.uses.map(({ pin }) => ({ use: pin, disposition: 'stands', reasons: ['Delivery only.'] })),
  } satisfies ReviewBatch);
  assert.equal(review(store, access, batch).kind, 'committed');
  const replacement = { ...access, actor: 'Successor Curator' };
  store.setImpactAccess(replacement, target, grant);
  const resumed = impact(store, replacement, { ...query, resume: true });
  assert.deepEqual(resumed.uses, impact(store, access, { ...query, cursor: page.next }).uses);
  assert.equal(impact(store, replacement, { ...query, cursor: page.next }).state, 'restart');
});


for (const mode of ['claim', 'contribution', 'later'] as const) {
  test('an assertion challenge follows ' + mode + ' support', () => {
    const { store, access, query, analyst, relied, addSupport } = scenario(mode);
    const large = { ...query, examined: 32, bytes: 32000 };
    if (mode === 'later') {
      assert.deepEqual(impact(store, access, large).uses, []);
      assert.equal(store.atomic(tx => tx.adoptionSuspended?.(analyst)), false);
      addSupport();
    }
    const page = impact(store, access, large);
    assert.deepEqual(page.adoptions.map(row => row.pin), [analyst.pin]);
    assert.ok(page.uses.some(({ pin }) => pin.identity === relied.identity));
    assert.equal(store.atomic(tx => tx.adoptionSuspended?.(analyst)), true);
  });
}

test('cross-graph review requires a protected destination for private decisions', () => {
  const { store, access, query, target, grant, pin, operation, authority, relied, privateGraph } = scenario('assertion', true);
  store.setImpactAccess(access, target, { ...grant, reviewGraph: undefined });
  const request = { ...query, examined: 32, bytes: 32000 };
  const requirement = pin('Requirement', 'private-recheck');
  const reviewPin = pin('ImpactReview', 'private-review');
  store.setReviewAssignment(target, relied, { graph: privateGraph, requirement, successor: 'Billing successor', authority });
  const batch = (): Operation<ReviewBatch> => {
    const page = impact(store, access, request);
    assert.ok(page.uses.some(({ pin }) => pin.identity === relied.identity));
    return operation(reviewPin, { query: request, authority, page: page.proof!, decisions: page.uses.map(({ pin, use }) => ({
      use: pin, disposition: use.relationship === 'relied-upon' ? 'reassess' : 'stands',
      reasons: ['Private evidence from the investigation.'],
      ...(use.relationship === 'relied-upon' ? { successor: 'Billing successor' } : {}),
    })) });
  };
  assert.equal(review(store, access, batch()).kind, 'denied');
  assert.equal(store.read(reviewPin), undefined);
  store.setImpactAccess(access, target, grant);
  assert.equal(review(store, access, batch()).kind, 'committed');
  assert.deepEqual(store.read(reviewPin)?.graph, grant.reviewGraph);
  assert.deepEqual(store.unresolvedReviews(target)[0]?.graph, privateGraph);
});


for (const tag of ['claim', 'contribution'] as const) {
  test('invalid ' + tag + ' evidence cannot bypass an assertion hold on reliance', () => {
    const { store, pin, access, billing, seed, operation, analyst, dependentFinding, privateGraph, authority,
      raiseChallenge, query } = scenario('later', true, true);
    const { first } = example();
    const evidence = pin(tag === 'claim' ? 'Claim' : 'Contribution', 'indirect-use-evidence');
    const bad = { ...first.pin, identity: '' };
    const malformed = tag === 'claim' ? { assertions: [first.pin, bad] } : { assertion: { ...first, pin: bad } };
    const valid = tag === 'claim' ? { assertions: [first.pin] } : { assertion: first };
    const payload: Use = { actor: billing.actor, source: 'agent', work: dependentFinding, lesson: analyst.lesson,
      adoption: analyst.pin, evidence: [evidence], relationship: 'relied-upon', at: 10,
      reasons: ['The assertion carried the conclusion.'] };
    function prepare(name: string) {
      const target = pin('LessonUse', name);
      store.setUseAdmission(billing, target, {
        source: 'agent', actor: billing.actor, graph: privateGraph, authority, work: dependentFinding,
        delivered: { lesson: analyst.lesson, adoption: analyst.pin }, now: 10, evidence: [evidence], cleared: true,
      });
      return operation(target, payload, billing);
    }
    const priorUse = prepare('before-hold');
    seed(tag, evidence, { pin: evidence, ...malformed });
    const count = store.effectCount();
    assert.equal(recordUse(store, billing, priorUse).kind, 'denied');
    assert.equal(store.effectCount(), count);
    assert.equal(store.read(priorUse.target), undefined);

    seed(tag, evidence, { pin: evidence, ...valid });
    assert.equal(recordUse(store, billing, priorUse).kind, 'committed');
    raiseChallenge();
    const page = impact(store, access, query);
    assert.deepEqual(page.adoptions, []);
    assert.deepEqual(page.uses.map(row => row.pin), [priorUse.target]);
    const held = prepare('after-hold');
    assert.equal(recordUse(store, billing, held).kind, 'pending');
    assert.equal(store.read(held.target), undefined);
  });
}

for (const change of ['revoked', 'programme', 'role'] as const) {
  test('material reliance rechecks disclosure after admission for ' + change, () => {
    const { store, pin, billing, analyst, authority, dependentFinding, graph, operation, relied } =
      scenario('assertion', false, true);
    const historical = store.read(relied)!;
    const payload = historical.payload as Use;
    const caller = change === 'programme' ? { ...billing, programme: 'orders' } : billing;
    const target = pin('LessonUse', 'fresh-reliance');
    store.setUseAdmission(caller, target, { actor: caller.actor, source: 'agent', graph, work: dependentFinding,
      authority, now: 10, evidence: payload.evidence, cleared: true,
      delivered: { lesson: analyst.lesson, adoption: analyst.pin } });
    const request = operation(target, payload, caller);
    if (change === 'revoked') store.setDisclosureAuthority(store.read(analyst.release)!.authority, undefined);
    if (change === 'role') {
      const scope = store.atomic(tx => tx.adoptionScope!(analyst))!;
      store.setAdoptionScope(analyst, { ...scope, audience: { ...scope.audience, role: 'architect' } });
    }
    assert.deepEqual(recordUse(store, caller, request), { kind: 'pending' });
    assert.equal(store.read(target), undefined);
    assert.deepEqual(store.read(relied), historical);
    if (change === 'revoked') {
      assert.equal(recordUse(store, caller, { ...request,
        payload: { ...payload, relationship: 'investigated' } }).kind, 'committed');
    }
  });
}

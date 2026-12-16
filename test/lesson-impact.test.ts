import assert from 'node:assert/strict';
import { test } from 'node:test';
import { challenge, impact, recordUse, review, type Challenge, type ReviewBatch } from '../src/lessons/impact.ts';
import type { Access, Pin } from '../src/memory/policy.ts';
import type { Operation } from '../src/lessons/operations.ts';
import type { Use } from '../src/lessons/records.ts';
import { adoptionScenario, example } from './lesson-fixture.ts';

function scenario() {
  const { store, pin, decide, analyst } = adoptionScenario();
  assert.equal(decide(analyst).kind, 'committed');
  const { first, mapping7 } = example();
  const access: Access = { context: analyst.pin.context, programme: 'billing',
    actor: 'Curator', recipient: 'standing-curator', purpose: analyst.purpose };
  const authority = pin('Mandate', 'impact-review');
  const counter = pin('Source', 'namespace-counterexample');
  const dependentFinding = pin('Finding', 'alias-confirmed');
  const independentFinding = pin('Finding', 'contract-confirmed');
  const graph = analyst.graph;
  function seed(tag: string, pin: Pin, payload: unknown = {}) {
    store.seed({ tag, pin, graph, payload, issuer: 'Billing', authority, effectiveAt: 10, recordedAt: 10 });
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
  seed('source', counter);
  seed('finding', dependentFinding, { status: 'approved' });
  seed('finding', independentFinding, { status: 'approved' });
  const billing = { ...access, actor: 'Billing', recipient: 'billing-appointment' };
  function use(name: string, work: Pin, relationship: Use['relationship'], source: Use['source'], delivered = true) {
    const caller = source === 'agent' ? billing : { ...billing, actor: 'Delivery service' };
    const target = pin('LessonUse', name);
    const payload: Use = { actor: billing.actor, source, work, lesson: analyst.lesson, adoption: analyst.pin,
      evidence: [mapping7], relationship, at: 10, reasons: ['Recorded during the mapping investigation.'] };
    store.setUseAdmission(caller, target, { source, actor: billing.actor, graph, authority, work,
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
  const payload: Challenge = { subject: first.pin, counterevidence: [counter], scope: { graphs: [graph], purpose: access.purpose },
    authority, reasons: ['A second namespace uses the same alias.'] };
  store.setChallengeAdmission(access, target, { subject: first.pin, scope: payload.scope, graph, authority, now: 11,
    suspend: true, counterevidence: [counter] });
  const challengeOp = operation(target, payload);
  assert.equal(challenge(store, access, challengeOp).kind, 'committed');
  const grant = { graphs: [graph], version: '1', protected: true, authority, now: 12 };
  store.setImpactAccess(access, target, grant);
  const query = { challenge: target, examined: 2, bytes: 8000 };
  return { store, pin, access, operation, authority, target, grant, query, graph, relied, dependentFinding, analyst };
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

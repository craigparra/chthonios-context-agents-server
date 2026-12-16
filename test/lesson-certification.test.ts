import assert from 'node:assert/strict';
import { test } from 'node:test';
import { certify, dispose } from '../src/lessons/certification.ts';
import { billingDecisions } from './lesson-decisions.ts';

test('a lost namespace correction prevents stale certification', () => {
  const affected = billingDecisions();
  affected.correctNamespace();
  const stale = certify(affected.store, affected.certifier, affected.original);
  const control = billingDecisions();
  control.changeOrders();
  const unrelated = certify(control.store, control.certifier, control.original);
  assert.equal(stale.kind, 'stale');
  assert.equal(unrelated.kind, 'committed');
});

test('authority alone cannot fulfil the duty', () => {
  const protectedCase = billingDecisions();
  protectedCase.correctNamespace(true);
  const hidden = certify(protectedCase.store, protectedCase.certifier, protectedCase.original);
  const routineCase = billingDecisions();
  routineCase.pendingProtectedReview();
  const routine = certify(routineCase.store, routineCase.certifier, routineCase.original);
  assert.deepEqual([hidden.kind, routine.kind], ['pending','pending']);

  const attempt = protectedCase.trace();
  const dutyStates = [protectedCase.state(protectedCase.billing)];
  const unassessedAlternative = certify(protectedCase.store, protectedCase.certifier, attempt);
  protectedCase.assess(attempt);
  const verifiedAlternative = certify(protectedCase.store, protectedCase.certifier, attempt);
  dutyStates.push(protectedCase.state(protectedCase.billing));
  const closing = protectedCase.closing(attempt);
  assert.equal(dispose(protectedCase.store, protectedCase.secretariat, closing).kind, 'committed');
  dutyStates.push(protectedCase.state(protectedCase.billing));
  assert.equal(unassessedAlternative.kind, 'pending');
  assert.equal(verifiedAlternative.kind, 'committed');
  assert.deepEqual(dutyStates, ['open','open','closed']);
  assert.equal(protectedCase.state(protectedCase.orders), 'open');
  assert.equal(protectedCase.state(protectedCase.earlier), 'open');
});

for (const verdict of ['insufficient', 'disputed'] as const) {
  test('a trace with ' + verdict + ' protected assurance leaves the Billing duty open', () => {
    const f = billingDecisions();
    f.correctNamespace();
    const op = f.trace();
    f.assess(op, verdict, 'protected');
    assert.equal(certify(f.store, f.certifier, op).kind, 'pending');
    f.assess(op, 'satisfied', 'visible');
    assert.equal(certify(f.store, f.certifier, op).kind, 'pending');
    assert.equal(dispose(f.store, f.secretariat, f.closing(op)).kind, 'pending');
    assert.equal(f.state(f.billing), 'open');
  });
}

test('a pre-authorised trace still needs a fresh independent determination', () => {
  const f = billingDecisions();
  f.correctNamespace(true);
  const op = f.trace();
  for (const change of [
    { purpose: 'Orders checks' },
    { subject: { ...op.payload.finding, identity: 'recreated' } },
    { period: { from: 1, until: 20 } },
    { mandate: f.pin('Mandate', 'unrelated-authority') },
    { evidence: [] },
    { basis: f.original.basis },
  ]) {
    f.assess(op, 'satisfied', 'visible', row => ({ ...row, ...change }));
    f.assess(op, 'satisfied', 'protected');
    assert.equal(certify(f.store, f.certifier, op).kind, 'pending');
  }
  f.assess(op);
  const staleFinding = { ...op, payload: { ...op.payload, finding: f.original.payload.finding } };
  assert.equal(certify(f.store, f.certifier, staleFinding).kind, 'pending');
  assert.equal(certify(f.store, f.certifier, op).kind, 'committed');

  const unapproved = billingDecisions('mandatory', false);
  const alternate = unapproved.trace();
  unapproved.assess(alternate);
  assert.equal(certify(unapproved.store, unapproved.certifier, alternate).kind, 'pending');
});

test('adoption levels require appropriate consideration, proof, departure or exception', () => {
  for (const level of ['informative', 'recommended', 'consider', 'presumptive', 'mandatory'] as const) {
    const f = billingDecisions(level);
    const op = f.prepare('alias-check', { noProof: true });
    f.assess(op);
    assert.equal(certify(f.store, f.certifier, op).kind,
      level === 'informative' || level === 'recommended' ? 'committed' : 'pending', level);
  }

  const presumptive = billingDecisions('presumptive');
  const missing = presumptive.prepare('justified-departure', { noProof: true });
  presumptive.assess(missing);
  assert.equal(certify(presumptive.store, presumptive.certifier, missing).kind, 'pending');
  const departure = presumptive.prepare('justified-departure');
  presumptive.assess(departure);
  assert.equal(certify(presumptive.store, presumptive.certifier, departure).kind, 'committed');

  const mandatory = billingDecisions();
  const exception = mandatory.prepare('exception');
  mandatory.assess(exception);
  mandatory.store.setCertificationGrant(mandatory.exceptionAuthority);
  assert.equal(certify(mandatory.store, mandatory.certifier, exception).kind, 'pending');
  mandatory.assess(exception, 'insufficient', 'protected');
  mandatory.assess(exception, 'satisfied', 'visible');
  assert.equal(certify(mandatory.store, mandatory.certifier, exception).kind, 'pending');
  mandatory.assess(exception);
  assert.equal(certify(mandatory.store, mandatory.certifier, exception).kind, 'committed');
});

test('current access controls commit and receipt recovery', () => {
  const f = billingDecisions();
  const { original: op, store, certifier } = f;
  store.onCertificationScope(() => store.setCertificationGrant(f.certAuthority));
  assert.equal(certify(store, certifier, op).kind, 'denied');
  assert.equal(store.read(op.target), undefined);
  const restored = f.prepare('alias-check');
  f.assess(restored);
  const result = certify(store, certifier, restored);
  assert.equal(result.kind, 'committed');
  assert.deepEqual(certify(store, certifier, restored), result);
  assert.equal(certify(store, certifier, { ...restored,
    payload: { ...restored.payload, method: 'exception' } }).kind, 'conflict');
  store.revokeEffect(certifier, certifier.actor, restored.target);
  assert.equal(certify(store, certifier, restored).kind, 'denied');
});

test('a competing private mutation prevents certification without exposing protected revisions', () => {
  const f = billingDecisions();
  let reads = 0;
  function mutateAtFinalPage() {
    if (++reads === 4) f.pendingProtectedReview();
    else f.store.onCertificationScope(mutateAtFinalPage);
  }
  f.store.onCertificationScope(mutateAtFinalPage);
  assert.deepEqual(certify(f.store, f.certifier, f.original), { kind: 'pending' });
  assert.equal(reads, 4);
  assert.equal(f.store.read(f.original.target), undefined);
});

test('an earlier review limits reliance on its own finding and can close separately', () => {
  const f = billingDecisions();
  f.holdFinding(f.original);
  assert.equal(certify(f.store, f.certifier, f.original).kind, 'pending');
  const trace = f.trace();
  f.assess(trace);
  assert.equal(certify(f.store, f.certifier, trace).kind, 'committed');
  assert.equal(f.state(f.billing), 'open');
  const review = f.trace(f.earlier);
  f.assess(review);
  assert.equal(certify(f.store, f.certifier, review).kind, 'committed');
  assert.equal(f.state(f.earlier), 'open');
  const closeReview = f.closing(review);
  const result = dispose(f.store, f.secretariat, closeReview);
  assert.equal(result.kind, 'committed');
  assert.deepEqual(dispose(f.store, f.secretariat, closeReview), result);
  assert.deepEqual([f.state(f.billing), f.state(f.orders), f.state(f.earlier)], ['open', 'open', 'closed']);
});

test('a disposition requires the exact certification, duty and original authority', () => {
  const f = billingDecisions();
  const { store, certifier, secretariat, original } = f;
  assert.equal(certify(store, certifier, original).kind, 'committed');
  const orders = store.read(f.orders)!;
  const billing = store.read(f.billing)!;
  assert.notDeepEqual(orders.graph, billing.graph);
  assert.notDeepEqual(orders.authority, billing.authority);
  for (const key of ['programme', 'purpose', 'criterion', 'subject', 'policy', 'analyst', 'appointment',
    'adoption', 'originalFinding']) {
    assert.notDeepEqual((orders.payload as Record<string, unknown>)[key],
      (billing.payload as Record<string, unknown>)[key], key);
  }
  const unrelated = f.closing(original, f.orders);
  assert.equal(dispose(store, secretariat, unrelated).kind, 'pending');
  const closing = f.closing(original);
  const wrongAuthority = { ...closing, payload: { ...closing.payload,
    originalAuthority: f.pin('Mandate', 'another-authority') } };
  assert.equal(dispose(store, secretariat, wrongAuthority).kind, 'pending');
  assert.equal(dispose(store, certifier, closing).kind, 'denied');
  assert.equal(f.state(f.billing), 'open');
  assert.equal(dispose(store, secretariat, closing).kind, 'committed');
  assert.equal(f.state(f.billing), 'closed');
  assert.deepEqual(store.read(f.orders), orders);
  assert.equal(f.state(f.orders), 'open');
});

test('an earlier protected review cannot cover a new visible epoch with identical members', () => {
  const f = billingDecisions();
  f.advanceVisibleEpoch();
  const op = f.prepare('alias-check');
  f.assess(op);
  f.retainOldProtectedEpoch(op);
  assert.equal(certify(f.store, f.certifier, op).kind, 'pending');
});

test('proof must meet the policy requirement and a trace requires proof even with independent assessment', () => {
  const f = billingDecisions();
  for (const wrongRule of ['id', 'revision', 'material'] as const) {
    const wrong = f.prepare('alias-check', { wrongRule });
    f.assess(wrong);
    assert.equal(certify(f.store, f.certifier, wrong).kind, 'pending', wrongRule);
  }
  const noProof = f.prepare('contract-trace', { noProof: true });
  // Its finding is later than the provisional finding.
  f.assess(noProof);
  assert.equal(certify(f.store, f.certifier, noProof).kind, 'pending');
  const verified = f.trace();
  f.assess(verified);
  assert.equal(certify(f.store, f.certifier, verified).kind, 'committed');
});

test('a review hold added after certification prevents closure', () => {
  const f = billingDecisions();
  assert.equal(certify(f.store, f.certifier, f.original).kind, 'committed');
  const closing = f.closing(f.original);
  f.holdFinding(f.original);
  assert.equal(dispose(f.store, f.secretariat, closing).kind, 'pending');
  assert.equal(f.state(f.billing), 'open');
});

test('private assurance collisions are pending and public target collisions are conflicts', () => {
  const hidden = billingDecisions();
  hidden.occupy(hidden.original, 'protected');
  assert.deepEqual(certify(hidden.store, hidden.certifier, hidden.original), { kind: 'pending' });
  assert.equal(hidden.store.read(hidden.original.target), undefined);
  const visible = billingDecisions();
  visible.occupy(visible.original, 'public');
  assert.deepEqual(certify(visible.store, visible.certifier, visible.original), { kind: 'conflict' });
});

test('a trace inspection must occur after the provisional finding and by the corrected finding', () => {
  const f = billingDecisions();
  for (const proofAt of [10, 17, 21]) {
    const trace = f.prepare('contract-trace', { proofAt });
    f.assess(trace);
    assert.equal(certify(f.store, f.certifier, trace).kind, 'pending', String(proofAt));
  }
  const timely = f.prepare('contract-trace', { proofAt: 19 });
  f.assess(timely);
  assert.equal(certify(f.store, f.certifier, timely).kind, 'committed');
});

for (const hidden of [false, true]) {
  test((hidden ? 'protected' : 'visible') + ' suspension blocks closure before impact traversal', () => {
    const f = billingDecisions();
    assert.equal(certify(f.store, f.certifier, f.original).kind, 'committed');
    const historical = f.store.read(f.original.target);
    f.correctNamespace(hidden);
    assert.deepEqual(f.store.unresolvedReviews(f.correction), []);
    assert.deepEqual(dispose(f.store, f.secretariat, f.closing(f.original)), { kind: 'pending' });
    assert.equal(f.state(f.billing), 'open');
    assert.deepEqual(f.store.read(f.original.target), historical);
    const trace = f.trace();
    f.assess(trace);
    assert.equal(certify(f.store, f.certifier, trace).kind, 'committed');
    assert.equal(dispose(f.store, f.secretariat, f.closing(trace)).kind, 'committed');
  });
}

test('consideration can conclude against use without a trace policy or mandatory exception', () => {
  const f = billingDecisions('consider', false);
  const missing = f.prepare('justified-departure', { noProof: true });
  f.assess(missing);
  assert.equal(certify(f.store, f.certifier, missing).kind, 'pending');
  const assessed = f.prepare('justified-departure');
  f.assess(assessed);
  assert.equal(certify(f.store, f.certifier, assessed).kind, 'committed');
  const mandatory = billingDecisions('mandatory', false);
  const departure = mandatory.prepare('justified-departure');
  mandatory.assess(departure);
  assert.equal(certify(mandatory.store, mandatory.certifier, departure).kind, 'pending');
});

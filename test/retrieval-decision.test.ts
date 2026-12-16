import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import type { Requirement } from '../src/retrieval/attention.ts';
import { decide, determine, type Proposal } from '../src/retrieval/decision.ts';
import { decisions } from './retrieval-decisions.ts';
import { orders } from './retrieval-fixture.ts';
import { reviewOrders } from './retrieval-orders.ts';
import { ScopeStore } from './retrieval-scopes.ts';

async function finding() {
  const { service, run, plan, secretariat, toSecretariat } = await reviewOrders();
  const scopes = new ScopeStore();
  const store = decisions(service, scopes);
  const access = { ...toSecretariat, purpose: 'decision' };
  for (const action of ['determine', 'decide']) service.allowPin(access, plan, action, true);
  const requirement: Requirement = { id: 'plan', revision: '1', basis: scopes.snapshot('visible'),
    responsible: secretariat.id, duty: orders().pins.duty, purpose: 'initial', level: 'source',
    material: plan, assurance: 'inspection', operation: 'recommend' };
  service.seedRequirement(requirement);
  service.seedRequirement({ ...requirement, id: 'alias', assurance: 'consideration' });
  const admission = await admit(service, run('second'));
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const { projection } = await contextOps(service, new AbortController().signal).assemble(handle);
  service.acknowledgeDelivery(handle);
  const reference = projection.materials[0]!.ref;
  for (const id of ['plan', 'alias']) {
    const assessment = service.recordProof(handle, { requirement: id, revision: '1', reference,
      level: 'source', passage: 'Ledger alias', observation: 'Alias retained', significance: 'Compatibility',
      citations: [reference], ...(id === 'alias' && {
        disposition: { effect: 'compatible', reason: 'The plan retains the alias.' },
      }) });
    assert.equal(assessment.satisfied, true);
  }
  const result = { answer: 'The plan retains the alias.', evidence: [reference] };
  const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  const snapshot = service.finish(handle, { status: 'succeeded', reporter: 'agent-server', result,
    outputs: [{ reference: JSON.stringify(['orders', 'Orders', 'second', 'finding']), digest }] });
  const proposal: Proposal = { proposal: plan, criterion: 'check-ledger', recommendation: 'approve',
    proofs: service.assessments(snapshot.start).map(a => a.proofRevision) };
  return { service, store, scopes, access, snapshot, proposal, requirement };
}

async function prepared() {
  const fixture = await finding();
  const { store, access, snapshot, proposal } = fixture;
  const d = determine(store, access, snapshot, proposal);
  assert.equal(d.kind, 'determination');
  const op = { id: 'review-1', determination: d, expected: d.basis };
  const approve = () => {
    store.review(d, 'independent', 'satisfied');
    store.review(d, 'protected', 'satisfied');
  };
  return { ...fixture, d, op, approve, commit: () => decide(store, access, op) };
}

test('A new relationship defeats stale approval', async () => {
  const changed = await prepared();
  changed.approve();
  changed.scopes.mutate('refutation'); // No notice sent to the custodian.
  const stale = changed.commit();
  const staleWrites = changed.store.audit().decisions.length;
  assert.equal(changed.store.audit().attempts[0]!.outcome.kind, 'stale');
  assert.deepEqual(changed.store.audit().determinations, [changed.d]);
  const unrelated = await prepared();
  unrelated.approve();
  unrelated.scopes.mutate('billing');
  const billing = unrelated.commit();
  assert.deepEqual(unrelated.commit(), billing);
  const billingCommits = unrelated.store.audit().decisions.length;
  unrelated.scopes.mutate('refutation');
  const afterChange = { historicalDecision: unrelated.commit() };
  const hidden = await prepared();
  hidden.approve();
  const before = hidden.scopes.page('visible');
  hidden.scopes.mutate('private');
  const hiddenPending = hidden.commit();
  assert.deepEqual(hidden.scopes.page('visible'), before);
  const routine = await prepared();
  routine.store.review(routine.d, 'independent', 'satisfied');
  const routinePending = routine.commit();
  routine.store.review(routine.d, 'protected', 'disputed');
  const disputed = decide(routine.store, routine.access, { ...routine.op, id: 'review-2' });
  assert.deepEqual(routine.store.audit().reviews.map(r => r.verdict), ['satisfied', 'disputed']);
  assert.equal(stale.kind, 'stale')
  assert.equal(staleWrites, 0)
  assert.deepEqual([billing.kind, billingCommits], ['approved', 1])
  assert.deepEqual(hiddenPending, routinePending)
  assert.equal(disputed.kind, 'pending')
  assert.equal(afterChange.historicalDecision.kind, 'approved')
  assert.deepEqual(hiddenPending, { kind: 'pending' });
  assert.deepEqual(disputed, routinePending);
});

test('Only a current permit and complete authoritative scope set allow a write or retry', async () => {
  for (const change of ['definition', 'recreate', 'status', 'rebuild', 'linked', 'move'] as const) {
    const { approve, scopes, commit, store } = await prepared();
    approve();
    scopes.mutate(change);
    assert.equal(commit().kind, 'stale');
    assert.equal(store.audit().decisions.length, 0);
  }
  const { service, store, scopes, access, op, approve, commit } = await prepared();
  approve();
  const partial = { ...op.expected, stamps: op.expected.stamps.slice(1) };
  assert.equal(decide(store, access, { ...op, expected: partial }).kind, 'denied');
  assert.equal(decide(store, access, { ...op, determination: { ...op.determination, proofs: [] } }).kind, 'denied');
  assert.equal(decide(store, { ...access, actor: 'librarian' }, op).kind, 'denied');
  assert.equal(store.audit().decisions.length, 0);
  const outcome = commit();
  assert.equal(outcome.kind, 'approved');
  assert.deepEqual(decide(decisions(service, scopes), access, op), outcome);
  assert.equal(decide(store, access, { ...op, id: 'other' }).kind, 'denied');
  assert.equal(decide(store, access, { ...op, expected: partial }).kind, 'denied');
  service.allowPin(access, op.expected.proposal, 'decide', false);
  assert.equal(commit().kind, 'denied');
  const withdrawn = await prepared();
  withdrawn.approve();
  withdrawn.service.policy.setWithdrawn('root', true);
  assert.equal(withdrawn.commit().kind, 'denied');
  assert.equal(withdrawn.store.audit().decisions.length, 0);
});

test('A provisional finding cannot substitute for current consideration or independent review', async () => {
  const { service, store, access, snapshot, proposal, requirement, d, commit, op } = await prepared();
  assert.equal(determine(store, access, { ...snapshot, actions: [] }, proposal).kind, 'gap');
  for (const invalid of [{ criterion: 'other' }, { proofs: proposal.proofs.slice(0, 1) },
    { proofs: ['fabricated'] }, { proposal: { ...proposal.proposal, identity: 'recreated' } }]) {
    assert.equal(determine(store, access, snapshot, { ...proposal, ...invalid }).kind, 'gap');
  }
  store.review(d, 'protected', 'satisfied');
  assert.deepEqual(commit(), { kind: 'pending' });
  store.review(d, 'independent', 'insufficient');
  assert.deepEqual(decide(store, access, { ...op, id: 'insufficient' }), { kind: 'pending' });
  store.review(d, 'independent', 'satisfied');
  assert.deepEqual(commit(), { kind: 'pending' });
  assert.equal(store.audit().decisions.length, 0);
  service.seedRequirement({ ...requirement, id: 'new-exception', assurance: 'consideration' });
  assert.equal(determine(store, access, snapshot, proposal).kind, 'gap');
  assert.equal(decide(store, access, { ...op, id: 'incomplete' }).kind, 'denied');
  assert.equal(service.inspect(access.actor, snapshot.start).status, 'succeeded');
});

test('An amendment records consideration without certifying readiness or closing a duty', async () => {
  const { service, store, access, snapshot, proposal, requirement } = await finding();
  service.seedRequirement({ ...requirement, id: 'additional', operation: 'approve' });
  const d = determine(store, access, snapshot, { ...proposal, recommendation: 'amendment' });
  assert.equal(d.kind, 'determination');
  const outcome = decide(store, access, { id: 'amend', determination: d, expected: d.basis });
  assert.equal(outcome.kind, 'amendment');
  assert.equal(store.audit().decisions.length, 1);
  assert.deepEqual(store.audit().reviews, []);
});

test('Mixed pages and refreshed tokens cannot rebind an earlier judgement', async () => {
  const { scopes, service, access, store, snapshot, proposal, op, commit, approve } = await prepared();
  approve();
  const page = scopes.page.bind(scopes);
  scopes.page = (view, cursor) => {
    const result = page(view, cursor);
    if (!cursor && view === 'visible') scopes.mutate('refutation');
    return result;
  };
  assert.equal(commit().kind, 'stale');
  const expected = scopes.snapshot('visible');
  assert.equal(decide(store, access, { ...op, expected, id: 'new' }).kind, 'denied');
  assert.equal(determine(store, access, snapshot, proposal).kind, 'gap');
  assert.equal(store.audit().decisions.length, 0);
  assert.equal(service.assessments(snapshot.start).length, 2);
});

test('Revocation or disputed assurance during reconciliation defeats the write', async () => {
  for (const change of ['withdraw', 'dispute'] as const) {
    const { service, store, scopes, d, commit, approve } = await prepared();
    approve();
    const page = scopes.page.bind(scopes);
    scopes.page = (view, cursor) => {
      if (view === 'full' && !cursor) {
        if (change === 'withdraw') service.policy.setWithdrawn('delegate', true);
        else store.review(d, 'protected', 'disputed');
      }
      return page(view, cursor);
    };
    assert.equal(commit().kind, change === 'withdraw' ? 'denied' : 'pending');
    assert.equal(store.audit().decisions.length, 0);
  }
});

test('Additional approval requirements cannot be waived by either reviewer', async () => {
  const { service, store, requirement, commit, approve } = await prepared();
  approve();
  service.seedRequirement({ ...requirement, id: 'other-inspection', operation: 'approve' });
  assert.equal(commit().kind, 'denied');
  assert.equal(store.audit().decisions.length, 0);
});

test('Reviews cannot silently cover a subsequently introduced criterion', async () => {
  const { service, store, requirement, commit, approve } = await prepared();
  approve();
  service.seedRequirement({ ...requirement, assurance: 'independent', id: 'review-alias', operation: 'approve' });
  assert.equal(commit().kind, 'pending');
  assert.equal(store.audit().decisions.length, 0);
});

test('A reviewer must assess the exact proposal, and renewed protected review stays private', async () => {
  const { d, store, access, op, commit, scopes } = await prepared();
  store.review({ ...d, proposal: { ...d.proposal, identity: 'other' } }, 'independent', 'satisfied');
  store.review(d, 'protected', 'satisfied');
  assert.deepEqual(commit(), { kind: 'pending' });
  store.review(d, 'independent', 'satisfied');
  scopes.mutate('private');
  store.review(d, 'protected', 'satisfied');
  const renewed = { ...op, id: 'renewed' };
  const approval = decide(store, access, renewed);
  assert.equal(approval.kind, 'approved');
  const copy = structuredClone(approval);
  Object.assign(approval, { kind: 'stale' });
  assert.deepEqual(decide(store, access, renewed), copy);
  assert.deepEqual(commit(), { kind: 'pending' });
  assert.deepEqual(store.audit().decisions, [copy]);
});

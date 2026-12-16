import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import type { Requirement } from '../src/retrieval/attention.ts';
import { decide, determine, type Proposal } from '../src/retrieval/decision.ts';
import { commission, handover } from '../src/retrieval/research.ts';
import { decisions } from './retrieval-decisions.ts';
import { orders } from './retrieval-fixture.ts';
import { reviewOrders, type ReviewFixture } from './retrieval-orders.ts';
import { configure } from './retrieval-session.ts';
import { ScopeStore } from './retrieval-scopes.ts';

async function historicalComparison(fixture: ReviewFixture, scopes: ScopeStore) {
  const { service, run, secretariat, question, history, childRun } = fixture;
  service.seedRequirement({ id: 'compare', revision: '1', basis: scopes.snapshot('visible'),
    responsible: secretariat.id, duty: orders().pins.duty, purpose: 'initial', level: 'source',
    material: history, assurance: 'comparison', operation: 'recommend', requestId: question.requestId });
  const first = await admit(service, run('first'));
  assert.equal(first.kind, 'created');
  const receipt = commission(service, first.handle, question);
  assert.equal(receipt.kind, 'receipt');
  service.finish(first.handle, { status: 'failed', failure: 'stopped', reporter: 'agent-server' });
  const research = childRun(receipt);
  configure(service, research, history, [], { basis: scopes.snapshot('visible') });
  const child = await admit(service, research);
  assert.equal(child.kind, 'created');
  const { projection } = await contextOps(service, new AbortController().signal).assemble(child.handle);
  service.acknowledgeDelivery(child.handle);
  const reference = projection.materials[0]!.ref;
  const examined = service.recordProof(child.handle, { requirement: 'compare', revision: '1', reference,
    level: 'source', passage: 'orderNumber', observation: 'Alias retained', significance: 'Historical precedent',
    citations: [reference] });
  assert.equal(examined.satisfied, true);
  const result = { answer: 'Earlier migration retained orderNumber.', evidence: [reference] };
  const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  service.finish(child.handle, { status: 'succeeded', reporter: 'agent-server', result,
    outputs: [{ reference: JSON.stringify(['orders', 'Orders', 'research', 'finding']), digest }] });
}

async function finding(afterComparison?: 'recreate' | 'definition' | 'status' | 'linked') {
  const fixture = await reviewOrders();
  const { service, run, plan, secretariat, toSecretariat } = fixture;
  const scopes = new ScopeStore();
  const store = decisions(service, scopes);
  const access = { ...toSecretariat, purpose: 'decision' };
  for (const action of ['determine', 'decide']) service.allowPin(access, plan, action, true);
  if (afterComparison) {
    await historicalComparison(fixture, scopes);
    scopes.mutate(afterComparison);
  }
  const requirement: Requirement = { id: 'plan', revision: '1', basis: scopes.snapshot('visible'),
    responsible: secretariat.id, duty: orders().pins.duty, purpose: 'initial', level: 'source',
    material: plan, assurance: 'inspection', operation: 'recommend' };
  service.seedRequirement(requirement);
  service.seedRequirement({ ...requirement, id: 'alias', assurance: 'consideration' });
  configure(service, run('second'), plan, [], { basis: requirement.basis });
  const admission = await admit(service, run('second'));
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const { projection } = await contextOps(service, new AbortController().signal).assemble(handle);
  service.acknowledgeDelivery(handle);
  const reference = projection.materials[0]!.ref;
  if (afterComparison) {
    const report = handover(service, handle, fixture.question.requestId);
    assert.equal(report.kind, 'handover');
    const ticket = service.begin(handle, { kind: 'read', maximum: 0, reason: 'handover' });
    service.complete(ticket, { cost: 0, acquired: [report.finding] });
    service.acknowledgeDelivery(handle);
    assert.equal(service.recordProof(handle, { requirement: 'compare', revision: '1', level: 'source',
      reference: report.finding, citations: [report.finding] }).satisfied, true);
  }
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
  return { service, store, scopes, access, snapshot, proposal, requirement, history: fixture.history };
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

test('An earlier comparison can survive a collection change but not a replacement scope or definition', async () => {
  for (const change of ['status', 'recreate', 'definition'] as const) {
    const { store, snapshot, access, proposal } = await finding(change);
    assert.equal(proposal.proofs.length, 3);
    const result = determine(store, access, snapshot, proposal);
    assert.equal(result.kind, change === 'status' ? 'determination' : 'gap', change);
  }
});

test('Revocation during visible pagination prevents disclosure of a concurrent refutation', async () => {
  const { service, scopes, store, access, op, approve, commit } = await prepared();
  approve();
  const page = scopes.page.bind(scopes);
  scopes.page = (view, cursor) => {
    const result = page(view, cursor);
    if (!cursor && view === 'visible') {
      service.allowPin(access, op.expected.proposal, 'decide', false);
      scopes.mutate('refutation');
    }
    return result;
  };
  assert.deepEqual(commit(), { kind: 'denied' });
  assert.equal(store.audit().attempts.some(a => a.outcome.kind === 'stale'), false);
  assert.equal(store.audit().decisions.length, 0);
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

test('Only an admitted operation retains its denial after access returns', async () => {
  for (const permission of ['decide', 'inspect'] as const) {
    const { service, store, access, scopes, op, approve, commit } = await prepared();
    approve();
    function permit(allowed: boolean) {
      if (permission === 'decide') service.allowPin(access, op.expected.proposal, 'decide', allowed);
      else service.allowRead(access.actor, access.programme, op.determination.run, allowed);
    }
    permit(false);
    assert.deepEqual(commit(), { kind: 'denied' });
    assert.deepEqual(store.audit().attempts, []);
    permit(true);

    const page = scopes.page.bind(scopes);
    scopes.page = (view, cursor) => {
      if (view === 'full' && !cursor) permit(false);
      return page(view, cursor);
    };
    assert.deepEqual(commit(), { kind: 'denied' });
    scopes.page = page;
    permit(true);
    assert.deepEqual(commit(), { kind: 'denied' });
    assert.deepEqual(store.audit().attempts.map(a => a.outcome.kind), ['denied']);
    assert.equal(store.audit().decisions.length, 0);
    assert.equal(decide(store, access, { ...op, id: 'fresh' }).kind, 'approved');
  }
});

test('A revoked caller cannot read or overwrite a concurrent commit', async () => {
  const { service, store, access, scopes, op, approve, commit } = await prepared();
  approve();
  const page = scopes.page.bind(scopes);
  scopes.page = (view, cursor) => {
    if (view === 'full' && !cursor) {
      scopes.page = page;
      assert.equal(commit().kind, 'approved');
      service.allowPin(access, op.expected.proposal, 'decide', false);
    }
    return page(view, cursor);
  };
  assert.deepEqual(commit(), { kind: 'denied' });
  assert.deepEqual(store.audit().attempts.map(a => a.outcome.kind), ['approved']);
  service.allowPin(access, op.expected.proposal, 'decide', true);
  assert.deepEqual(commit(), store.audit().decisions[0]);
});

test('Even a fresh comparison and plan judgement cannot omit a linked refutation', async () => {
  const { store, snapshot, access, proposal } = await finding('linked');
  assert.equal(proposal.proofs.length, 3);
  for (const recommendation of ['approve', 'amendment'] as const) {
    assert.equal(determine(store, access, snapshot, { ...proposal, recommendation }).kind, 'gap');
  }
  assert.deepEqual(store.audit().determinations, []);
});

test('A replaced retrieval binding defeats determination after settlement', async () => {
  const { service, store, snapshot, access, proposal } = await finding();
  configure(service, snapshot.start, proposal.proposal, [], { revision: 'superseded' });
  assert.equal(determine(store, access, snapshot, proposal).kind, 'gap');
  assert.deepEqual(store.audit().determinations, []);
});

test('A replaced retrieval binding during protected reconciliation defeats commit', async () => {
  const { service, store, snapshot, proposal, approve, commit, scopes } = await prepared();
  approve();
  const page = scopes.page.bind(scopes);
  scopes.page = (view, cursor) => {
    if (view === 'full' && !cursor) configure(service, snapshot.start, proposal.proposal, [], { revision: 'new' });
    return page(view, cursor);
  };
  assert.equal(commit().kind, 'denied');
  assert.deepEqual(store.audit().decisions, []);
});

test('Superseding the researcher policy invalidates delegated proof before approval', async () => {
  const { service, store, snapshot, access, proposal, history } = await finding('status');
  const d = determine(store, access, snapshot, proposal);
  assert.equal(d.kind, 'determination');
  store.review(d, 'independent', 'satisfied');
  store.review(d, 'protected', 'satisfied');
  const run = service.childRun(service.researchReceipts()[0]!);
  configure(service, run, history, [], { revision: 'changed' });
  assert.equal(decide(store, access, { id: 'review', determination: d, expected: d.basis }).kind, 'denied');
  assert.deepEqual(store.audit().decisions, []);
});

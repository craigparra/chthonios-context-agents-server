import assert from 'node:assert/strict';
import test from 'node:test';
import type { Commission, ProgrammeGrant } from '../src/authority.ts';
import { registry, type GraphItem } from '../src/identity.ts';
import { request, setup } from './service.ts';

async function panels() {
  const { service, worker } = setup();
  const a = await worker().appoint(request);
  const ordersMandate: ProgrammeGrant = {
    ref: 'orders-mandate',
    mandate: 'orders-mandate',
    programme: 'Orders',
    goalRevision: 'orders-goal-r1',
    issuer: 'Orders',
    recipient: 'Orders',
    inputs: ['orders plan'],
    tools: ['review plan'],
    term: 20,
    budget: 10,
    delegation: true,
  };
  const procurementMandate: ProgrammeGrant = {
    ...ordersMandate,
    ref: 'procurement-mandate',
    mandate: 'procurement-mandate',
    programme: 'Procurement',
    goalRevision: 'procurement-goal-r1',
    issuer: 'Procurement',
    recipient: 'Procurement',
    inputs: ['procurement plan'],
  };
  const dependent: ProgrammeGrant = {
    ...ordersMandate, ref: 'orders-dependent', parent: 'orders-mandate', recipient: 'orders delegate',
  };
  for (const grant of [ordersMandate, dependent, procurementMandate]) {
    service.policy.seedProgrammeGrant('orders', grant);
  }
  function issue(ref: string, grant: ProgrammeGrant, overrides: Partial<Commission> = {}) {
    const { programme, goalRevision, mandate, inputs, tools } = grant;
    service.policy.seedCommission('orders', {
      ref, programme, goalRevision, mandate, inputs, tools,
      grant: grant.ref,
      issuer: grant.recipient,
      recipient: a.id,
      term: 10,
      budget: 2,
      delegation: false,
      ...overrides,
    });
  }
  issue('C1', ordersMandate);
  issue('C2', dependent);
  issue('C3', procurementMandate);
  return { service, worker, a, issue, ordersMandate, procurementMandate };
}

test('withdrawing Orders ends its direct and delegated starts while Procurement continues', async () => {
  const { service, worker, a, ordersMandate } = await panels();
  service.policy.seedProgrammeGrant('other', ordersMandate);
  const office = worker(a.principal);
  for (const c of ['C1', 'C2', 'C3']) assert.equal(await office.eligible(a.id, a.principal, c), true);
  service.withdraw('orders-mandate', 'other');
  assert.equal(await office.eligible(a.id, a.principal, 'C2'), true);
  service.withdraw('orders-mandate');
  assert.deepEqual(
    await Promise.all(['C1', 'C2', 'C3'].map(c => office.eligible(a.id, a.principal, c))),
    [false, false, true],
  );
  assert.deepEqual(await worker().read(a.id), a);
  assert.throws(() => service.policy.seedProgrammeGrant('orders', ordersMandate), /immutable/i);
});

test('a commission must fit one current and unexhausted chain from its own panel', async () => {
  const { service, worker, a, issue, procurementMandate } = await panels();
  const office = worker(a.principal);
  const grant: ProgrammeGrant = {
    ...procurementMandate, ref: 'delegate', parent: 'procurement-mandate',
    recipient: 'procurement delegate',
  };
  const cycle: ProgrammeGrant = {
    ...grant, ref: 'cycle', parent: 'cycle', issuer: grant.recipient,
  };
  const expired: ProgrammeGrant = { ...grant, ref: 'expired-grant', term: 10 };
  const spent: ProgrammeGrant = { ...grant, ref: 'spent-grant', budget: 2 };
  const nondelegating: ProgrammeGrant = { ...grant, ref: 'nondelegating-grant', delegation: false };
  for (const entry of [cycle, expired, spent, nondelegating]) {
    service.policy.seedProgrammeGrant('orders', entry);
  }
  service.policy.spend('orders', spent.ref, 2);
  issue('cyclic', cycle, { term: 19 });
  issue('wrong-goal', procurementMandate, { goalRevision: 'wrong-goal-r1', term: 19 });
  issue('expired', expired, { term: 10 });
  issue('exhausted', spent, { term: 19 });
  issue('combined-permissions', procurementMandate, { inputs: ['orders plan', 'procurement plan'], term: 19 });
  issue('wrong-recipient', procurementMandate, { recipient: 'different-agent', term: 19 });
  issue('wrong-issuer', procurementMandate, { issuer: 'Orders', term: 19 });
  issue('no-delegation', nondelegating, { term: 19 });
  issue('commission-too-long', procurementMandate, { term: 21 });
  issue('budget-too-large', procurementMandate, { term: 19, budget: 11 });
  issue('valid-procurement', procurementMandate, { term: 19, budget: 10 });
  service.withdraw('orders-mandate');
  assert.equal(await office.eligible(a.id, a.principal, 'expired'), true);
  service.policy.setTime(10);
  for (const ref of [
    'cyclic', 'wrong-goal', 'expired', 'exhausted', 'combined-permissions', 'wrong-recipient',
    'wrong-issuer', 'no-delegation', 'commission-too-long', 'budget-too-large',
  ]) assert.equal(await office.eligible(a.id, a.principal, ref), false, ref);
  assert.equal(await office.eligible(a.id, a.principal, 'valid-procurement'), true);
  assert.equal(await office.eligible(a.id, a.principal, 'valid-procurement'), true);
  assert.throws(() => issue('valid-procurement', procurementMandate, { term: 19 }), /immutable/i);
});

test('review preserves same-named items and an outstanding Orders duty across withdrawal', async () => {
  const { service, worker, a } = await panels();
  const ordersPlan: GraphItem = {
    reference: 'plan', kind: 'duty', programme: 'Orders', mandate: 'orders-mandate', owner: a.id,
    content: 'Check the architect’s Orders plan',
    attribution: { ...a.appointmentEvidence, id: 'orders-duty-r1', actor: 'orders-architect' },
  };
  const procurementPlan: GraphItem = {
    reference: 'plan', kind: 'finding', programme: 'Procurement', mandate: 'procurement-mandate', owner: a.id,
    content: 'Procurement’s plan passes review',
    attribution: { ...a.appointmentEvidence, id: 'procurement-finding-r1', actor: 'procurement-analyst' },
  };
  service.seedItem(a.graph, ordersPlan);
  service.seedItem(a.graph, procurementPlan);
  service.approveReview('orders', a.id, 'Procurement', procurementPlan);
  service.approveReview('orders', a.id, 'board', ordersPlan);
  service.withdraw('orders-mandate');

  const procurement = worker('Procurement');
  const orders = worker('Orders');
  const overseer = worker('board');
  assert.deepEqual(await procurement.review(a.id, 'Procurement', 'plan'), procurementPlan);
  await assert.rejects(procurement.review(a.id, 'Orders', 'plan'), /authority/i);
  await assert.rejects(overseer.review(a.id, 'Procurement', 'plan'), /authority/i);
  assert.deepEqual(await overseer.review(a.id, 'Orders', 'plan'), ordersPlan);
  await assert.rejects(worker(a.principal).review(a.id, 'Orders', 'plan'), /authority/i);
  assert.equal(await overseer.eligible(a.id, a.principal, 'C1'), false);

  for (const [actor, client] of [['Procurement', procurement], ['Orders', orders]] as const) {
    const retire = { action: 'retire', actor, decision: actor + '-retire' } as const;
    service.approveChange('orders', a.id, retire);
    await assert.rejects(client.change(a.id, retire), /authority/i);
  }
  service.graphs.set(a.graph, 'another-owner');
  await assert.rejects(overseer.review(a.id, 'Orders', 'plan'), /authority/i);
});

test('review requires the retained mandate and approval to remain in scope', async () => {
  const { service, worker, a } = await panels();
  const record: GraphItem = {
    reference: 'plan', kind: 'finding', programme: 'Orders', mandate: 'orders-mandate', owner: a.id,
    content: 'Orders approved the plan', attribution: a.appointmentEvidence,
  };
  service.seedItem(a.graph, record);
  service.approveReview('orders', a.id, 'wrong-mandate', { ...record, mandate: 'different-mandate' });
  service.approveReview('orders', a.id, 'board', record);
  await assert.rejects(worker('wrong-mandate').review(a.id, 'Orders', 'plan'), /authority/i);
  const item = service.item.bind(service);
  service.item = async (...args) => {
    const found = await item(...args);
    service.withdraw(JSON.stringify(['review', a.id, 'board', 'Orders', 'plan']));
    return found;
  };
  await assert.rejects(worker('board').review(a.id, 'Orders', 'plan'), /authority/i);
});

test('a permit for another item cannot authorise review even under the same mandate', async () => {
  const { service, a } = await panels();
  const plan: GraphItem = {
    reference: 'plan', kind: 'finding', programme: 'Orders', mandate: 'orders-mandate', owner: a.id,
    content: 'Orders approved the plan', attribution: a.appointmentEvidence,
  };
  service.seedItem(a.graph, plan);
  service.approveReview('orders', a.id, 'board', { ...plan, reference: 'receipt' });
  const mixedScope = registry(service, 'orders', 'board', {
    commission: (context, ref) => service.policy.commission(context, ref),
    check: (query) => query.action === 'review'
      ? service.policy.check({ ...query, item: 'receipt' })
      : service.policy.check(query),
  });
  await assert.rejects(mixedScope.review(a.id, 'Orders', 'plan'), /authority/i);
});

test('a start permit must name the mandate of the issued commission', async () => {
  const { service, worker, a } = await panels();
  assert.equal(await worker(a.principal).eligible(a.id, a.principal, 'C1'), true);
  const mixedMandate = registry(service, 'orders', a.principal, {
    commission: (context, ref) => service.policy.commission(context, ref),
    check: (query) => {
      const permit = service.policy.check(query);
      if (query.action !== 'start' || !permit) return permit;
      return { ...permit, evidence: { ...permit.evidence, authority: 'procurement-mandate' } };
    },
  });
  assert.equal(await mixedMandate.eligible(a.id, a.principal, 'C1'), false);
});

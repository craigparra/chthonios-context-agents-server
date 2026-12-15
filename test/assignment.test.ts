import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { analyst, request, setup } from './service.ts';

function assignment(commission: string, decision = 'assign-' + commission, actor = 'Orders') {
  return { action: 'assign', actor, decision, commission } as const;
}

async function temporary() {
  const { service, worker } = setup();
  const a = await worker().appoint(analyst);
  return {
    service, worker, a,
    issuer: worker('Orders'), analystClient: worker(a.principal),
  };
}

test('appointment approval binds a temporary analyst to the specified programme', async () => {
  const { worker } = setup();
  await assert.rejects(worker().appoint({ ...analyst, programme: 'Procurement' }), /authority/i);
  const a = await worker().appoint(analyst);
  assert.equal(a.request.programme, 'Orders');
  assert.equal(a.appointmentEvidence.programme, 'Orders');
});

test('an eligible grant alone cannot start an unassigned analyst or bind its commission', async () => {
  const { service, a, issuer, analystClient } = await temporary();
  service.approveStart('orders', a.id, a.principal, 'C1');
  assert.equal(await analystClient.eligible(a.id, a.principal, 'C1'), false);
  await assert.rejects(issuer.change(a.id, assignment('C1')), /authority/i);
});

test('an older temporary record without programme approval cannot start', async () => {
  const { service, a, analystClient } = await temporary();
  service.approveStart('orders', a.id, a.principal, 'C1');
  const { programme: _requested, ...request } = a.request;
  const { programme: _approved, ...appointmentEvidence } = a.appointmentEvidence;
  service.agents.set(a.id, { ...a, request, appointmentEvidence });
  assert.equal(await analystClient.eligible(a.id, a.principal, 'C1'), false);
});

test('assignments require the issuing actor, correct recipient and appointed programme', async () => {
  const { service, worker, a, issuer } = await temporary();
  const other = await worker().appoint(request);
  service.approveStart('orders', other.id, other.principal, 'other-recipient');
  service.approveStart('orders', a.id, a.principal, 'orders-commission');
  const bounds = {
    programme: 'Procurement', goalRevision: 'procurement-r1', mandate: 'procurement-mandate',
    issuer: 'Orders', inputs: [], tools: [], term: 2, budget: 1,
  };
  service.policy.seedProgrammeGrant('orders', {
    ...bounds, ref: bounds.mandate, recipient: 'Orders', delegation: true,
  });
  service.policy.seedCommission('orders', {
    ...bounds, ref: 'other-programme', recipient: a.id, grant: bounds.mandate, delegation: false,
  });

  const invalidAssignments = [
    assignment('other-recipient'),
    assignment('other-programme'),
    assignment('orders-commission', 'wrong-issuer', 'platform'),
  ];
  for (const bad of invalidAssignments) {
    service.approveChange('orders', a.id, bad);
    await assert.rejects(worker(bad.actor).change(a.id, bad), /authority/i);
  }
  const standing = assignment('other-recipient', 'assign-standing');
  service.approveChange('orders', other.id, standing);
  await assert.rejects(issuer.change(other.id, standing));
  assert.deepEqual(await worker().read(a.id), a);
  assert.deepEqual(await worker().read(other.id), other);
});

test('an authorised assignment cannot bind a suspended appointment', async () => {
  const { service, a, issuer } = await temporary();
  service.approveStart('orders', a.id, a.principal, 'C1');
  const assign = assignment('C1');
  service.approveChange('orders', a.id, assign);
  const suspend = { action: 'suspend', actor: 'Orders', decision: 'pause' } as const;
  service.approveChange('orders', a.id, suspend);
  await issuer.change(a.id, suspend);
  await assert.rejects(issuer.change(a.id, assign), /active/i);
});

test('competing assignments persist only the winner across worker restarts and grant withdrawal', async () => {
  const { service, worker, a, issuer, analystClient } = await temporary();
  const first = assignment('C1');
  const second = assignment('C2');
  for (const change of [first, second]) {
    service.approveStart('orders', a.id, a.principal, change.commission);
    service.approveChange('orders', a.id, change);
  }

  const results = await Promise.allSettled([
    issuer.change(a.id, first), worker('Orders').change(a.id, second),
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const [attempt] = results;
  const winner = attempt.status === 'fulfilled' ? first : second;
  const loser = winner === first ? second : first;
  const bound = await worker().read(a.id);
  assert.ok(bound);
  assert.equal(bound.commission, winner.commission);
  assert.equal(await analystClient.eligible(a.id, a.principal, winner.commission), true);
  assert.equal(await analystClient.eligible(a.id, a.principal, loser.commission), false);
  const restarted = worker('Orders');
  assert.deepEqual(await restarted.change(a.id, winner), bound);
  assert.equal(bound.history.filter(entry => entry.action === 'assign').length, 1);
  const duplicate = assignment(winner.commission, 'another-assignment-decision');
  service.approveChange('orders', a.id, duplicate);
  await assert.rejects(restarted.change(a.id, duplicate));

  const issued = service.policy.commission('orders', winner.commission);
  assert.ok(issued);
  service.withdraw(issued.grant);
  assert.equal(await analystClient.eligible(a.id, a.principal, winner.commission), false);
  await assert.rejects(restarted.change(a.id, winner), /authority/i);
  await assert.rejects(restarted.change(a.id, loser));
  assert.deepEqual(await worker().read(a.id), bound);
});

test('identical concurrent assignments converge on one binding and one decision', async () => {
  const { service, worker, a, issuer } = await temporary();
  const assign = assignment('C1');
  service.approveStart('orders', a.id, a.principal, 'C1');
  service.approveChange('orders', a.id, assign);
  const identical = await Promise.all([
    issuer.change(a.id, assign), worker('Orders').change(a.id, assign),
  ]);
  assert.deepEqual(identical[0], identical[1]);
  assert.equal(identical[0].commission, 'C1');
  assert.equal(identical[0].history.filter(entry => entry.action === 'assign').length, 1);
  assert.equal(identical[0].generation, a.generation + 1);
});

test('mandate withdrawal after assignment authorisation prevents the binding write', async () => {
  const { service, worker, a, issuer } = await temporary();
  const assign = assignment('C1');
  service.approveStart('orders', a.id, a.principal, 'C1');
  service.approveChange('orders', a.id, assign);
  const issued = service.policy.commission('orders', 'C1');
  assert.ok(issued);
  service.beforeWrite = () => service.withdraw(issued.grant);
  await assert.rejects(issuer.change(a.id, assign), /stale/i);
  assert.deepEqual(await worker().read(a.id), a);
});

for (const when of ['before assignment', 'after assignment']) {
  test('a stricter revision adopted ' + when + ' limits work independently of programme grants', async () => {
    const { service, a, issuer, analystClient } = await temporary();
    const revision = await service.revision('orders', analyst.revision);
    assert.ok(revision);
    const change = assignment('C1');
    service.approveStart('orders', a.id, a.principal, 'C1', 10);
    service.approveChange('orders', a.id, change);
    if (when === 'after assignment') {
      await issuer.change(a.id, change);
      assert.equal(await analystClient.eligible(a.id, a.principal, 'C1'), true);
    }
    const adopt = { action: 'adopt', actor: 'Orders', decision: 'adopt-r2', revision: 'analyst-r2' } as const;
    const limits = { inputs: [], tools: [], term: 9, budget: 1, delegation: false };
    service.seedRevision('orders', adopt.revision, { ...revision, limits, approval: 'approve-analyst-r2' });
    limits.term = 10;
    service.approveChange('orders', a.id, adopt);
    await issuer.change(a.id, adopt);
    if (when === 'before assignment') await assert.rejects(issuer.change(a.id, change), /authority/i);
    assert.equal(await analystClient.eligible(a.id, a.principal, 'C1'), false);
    const approved = await service.revision('orders', adopt.revision);
    assert.equal(approved?.approval, 'approve-analyst-r2');
    assert.equal(approved?.limits.term, 9);
  });
}

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { classOwner, type Change, type Definition, type Request } from '../src/identity.ts';
import { analyst, request, setup } from './service.ts';

const delegatedOffice: Request = {
  revision: 'registrar-r1',
  requestId: 'appoint-registrar',
  principal: 'orders-registrar',
  decision: 'delegated-office',
  appointer: 'Secretariat',
  overseer: 'board',
};

const suspend: Change = { action: 'suspend', decision: 'pause', actor: 'platform' };

test('Orders and Procurement cannot use the platform approval to establish the Secretariat', async () => {
  const { service, worker } = setup();
  for (const actor of ['Orders', 'Procurement', 'Secretariat']) {
    await assert.rejects(worker(actor).appoint(request), /authority/i);
    assert.equal(service.agents.size, 0);
    assert.equal(service.graphs.size, 0);
  }
  assert.equal((await worker().appoint(request)).state, 'active');
});

test('a shared worker cannot reserve an appointment using an unrecognised standing approval', async () => {
  const { service, worker } = setup();
  await assert.rejects(worker().appoint({ ...request, decision: 'unrecognised' }), /authority/i);
  assert.equal(service.agents.size, 0);
  assert.equal(service.graphs.size, 0);
});

test('the Secretariat cannot appoint itself using its delegation for another office', async () => {
  const { service, worker } = setup();
  const revision = await service.revision('orders', request.revision);
  assert.ok(revision);
  service.seedRevision('orders', delegatedOffice.revision, {
    ...revision,
    approval: 'approve-registrar',
    agentClass: { ...revision.agentClass, name: 'registrar' },
  });
  const target = service.approveAppointment('orders', delegatedOffice, 'constitutional-delegation');
  service.policy.bind('orders', target, delegatedOffice.principal);
  const selfAppointment = { ...delegatedOffice, revision: request.revision };
  await assert.rejects(worker('Secretariat').appoint(selfAppointment), /authority/i);
  assert.equal(service.agents.size, 0);
  assert.equal((await worker('Secretariat').appoint(delegatedOffice)).state, 'active');
});

test('public lookup requires authority over the exact appointment', async () => {
  const { worker } = setup();
  const existing = await worker().appoint(request);
  await assert.rejects(worker('Orders').read(existing.id), /authority/i);
  assert.deepEqual(await worker().read(existing.id), existing);
});

test('withdrawal at activation leaves the interrupted reservation recoverable', async () => {
  const { service, worker } = setup();
  service.interrupt = true;
  await assert.rejects(worker().appoint(analyst), /Interrupted/);
  const [pending] = service.agents.values();
  assert.ok(pending);
  service.beforeWrite = () => service.withdraw(analyst.decision);
  await assert.rejects(worker().appoint(analyst), /stale/i);
  assert.deepEqual(await worker().read(pending.id), pending);
  assert.equal(service.graphs.get(pending.graph), pending.id);
  await assert.rejects(worker().appoint(analyst), /authority/i);
  service.restore(analyst.decision);
  const recovered = await worker().appoint(analyst);
  assert.equal(recovered.state, 'active');
  assert.equal(recovered.graph, pending.graph);
  assert.equal(service.graphs.size, 2);
});

test('withdrawal at suspension defeats the write without changing the appointment generation', async () => {
  const { service, worker } = setup();
  const before = await worker().appoint(request);
  service.approveChange('orders', before.id, suspend);
  service.beforeWrite = () => service.withdraw(suspend.decision);
  await assert.rejects(worker().change(before.id, suspend), /stale/i);
  assert.deepEqual(await worker().read(before.id), before);
});

test('operations committed before withdrawal retain their original evidence', async () => {
  const { service, worker } = setup();
  const before = await worker().appoint(request);
  service.approveChange('orders', before.id, suspend);
  const suspended = await worker().change(before.id, suspend);
  service.withdraw(suspend.decision);
  service.withdraw(request.decision);
  assert.equal(suspended.state, 'suspended');
  assert.equal(suspended.appointmentEvidence.ruleRevision, 'constitution-r1');
  const evidence = suspended.history[0]?.evidence;
  assert.ok(evidence);
  const { order, ...decision } = evidence;
  assert.ok(order > before.appointmentEvidence.order);
  assert.deepEqual(decision, {
    id: 'pause',
    actor: 'platform',
    action: 'suspend',
    target: before.id,
    authority: 'constitution',
    ruleRevision: 'constitution-r1',
    reason: 'Approved suspension',
    effectiveTime: 0,
  });
  await assert.rejects(worker().change(before.id, suspend), /authority/i);
  await assert.rejects(worker().appoint(request), /authority/i);
  assert.deepEqual(await worker().read(before.id), suspended);
});

test('eligibility requires the actor to be the current principal', async () => {
  const { service, worker } = setup();
  const existing = await worker().appoint(request);
  service.approveStart('orders', existing.id, existing.principal, 'C1');
  assert.equal(await worker().eligible(existing.id, existing.principal, 'C1'), false);
  assert.equal(await worker(existing.principal).eligible(existing.id, existing.principal, 'C1'), true);
});

test('withdrawal after reservation prevents the first graph allocation', async () => {
  const { service, worker } = setup();
  const write = service.write.bind(service);
  service.write = async (record, expected, version) => {
    const result = await write(record, expected, version);
    if (expected === undefined) service.withdraw(request.decision);
    return result;
  };
  await assert.rejects(worker().appoint(request), /stale/i);
  assert.equal(service.agents.size, 1);
  assert.equal(service.graphs.size, 0);
});

test('activation rejects a reservation whose stored principal differs from the approved binding', async () => {
  const { service, worker } = setup();
  service.interrupt = true;
  await assert.rejects(worker().appoint(analyst), /Interrupted/);
  const [pending] = service.agents.values();
  assert.ok(pending);
  service.agents.set(pending.id, { ...pending, principal: 'unapproved-principal' });

  await assert.rejects(worker().appoint(analyst), /conflict/i);
  assert.equal((await worker().read(pending.id))?.state, 'pending');
});

test('a panel lifecycle grant cannot suspend or retire a standing officer', async () => {
  const { service, worker } = setup();
  const standing = await worker().appoint(request);
  for (const action of ['suspend', 'retire'] as const) {
    const decision = { action, actor: 'Orders', decision: 'orders-' + action };
    service.approveChange('orders', standing.id, decision);
    await assert.rejects(worker('Orders').change(standing.id, decision), /authority/i);
  }
  assert.deepEqual(await worker().read(standing.id), standing);
});

test('nonfinite clock values cannot revive an expired start grant', async () => {
  const { service, worker } = setup();
  const { id, principal } = await worker().appoint(request);
  service.approveStart('orders', id, principal, 'C1', 1);
  const client = worker(principal);
  assert.equal(await client.eligible(id, principal, 'C1'), true);
  service.policy.setTime(1);
  assert.equal(await client.eligible(id, principal, 'C1'), false);

  const version = service.policy.version('orders');
  for (const time of [NaN, Infinity, -Infinity]) {
    assert.throws(() => service.policy.setTime(time), /finite clock/i);
    assert.equal(await client.eligible(id, principal, 'C1'), false);
    assert.equal(service.policy.version('orders'), version);
  }
});

test('nonfinite expiry cannot register a start grant', async () => {
  const { service, worker } = setup();
  const { id, principal } = await worker().appoint(request);
  const client = worker(principal);
  const version = service.policy.version('orders');
  for (const expiry of [NaN, Infinity, -Infinity]) {
    assert.throws(() => service.approveStart('orders', id, principal, 'C1', expiry), /finite expiry/i);
    assert.equal(await client.eligible(id, principal, 'C1'), false);
    assert.equal(service.policy.version('orders'), version);
  }

  service.approveStart('orders', id, principal, 'C1', 1);
  assert.equal(await client.eligible(id, principal, 'C1'), true);
});

test('defining a standing class requires a constitutional decision for the platform', async () => {
  const { service, worker } = setup();
  const revision = await service.revision('orders', request.revision);
  assert.ok(revision);
  const proposal: Definition = {
    revision,
    programme: 'Orders',
    goalRevision: 'orders-goal-r1',
    grant: 'try-standing-definition',
    inputs: [],
    tools: [],
    term: 1,
    budget: 1,
    delegation: false,
  };
  const target = classOwner('orders', revision.agentClass);
  const query = { action: 'define', context: 'orders', target } as const;
  service.policy.approve(
    { ...query, actor: 'Orders', proposal },
    'panel-definition-grant',
    'Orders may define a temporary class',
  );
  assert.equal(await worker('Orders').canDefine(proposal), false);

  const selfApproval = { ...proposal, grant: 'secretariat-definition' };
  service.policy.approve(
    { ...query, actor: 'Secretariat', proposal: selfApproval },
    'constitution',
    'Secretariat requests a standing class',
  );
  assert.equal(await worker('Secretariat').canDefine(selfApproval), false);

  const constitutional = { ...proposal, grant: 'platform-definition' };
  service.policy.approve(
    { ...query, actor: 'platform', proposal: constitutional },
    'constitution',
    'Platform approves defining the standing class',
  );
  assert.equal(await worker().canDefine(constitutional), true);
  assert.equal(service.agents.size, 0);
  assert.equal(service.graphs.size, 0);
});

test('programme review cannot authorise a registry lookup', async () => {
  const { service, worker } = setup();
  const { id: target } = await worker().appoint(analyst);
  service.policy.approve(
    { action: 'read', actor: 'Procurement', context: 'orders', target },
    'programme-review', 'Review only',
  );
  await assert.rejects(worker('Procurement').read(target), /authority/i);
});

test('temporary lifecycle decisions require both lifecycle authority and the appointed programme', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(analyst);
  for (const [authority, programme] of [['programme-review', 'Orders'], ['panel-grant', 'Procurement']] as const) {
    const change = { ...suspend, actor: programme, decision: 'pause-' + programme };
    service.policy.approve(
      { action: 'change', actor: programme, context: 'orders', target: agent.id, change },
      authority, 'Attempted suspension',
    );
    await assert.rejects(worker(programme).change(agent.id, change), /authority/i);
  }
  assert.deepEqual(await worker().read(agent.id), agent);
});

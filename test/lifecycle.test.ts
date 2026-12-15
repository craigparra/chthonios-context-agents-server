import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { classOwner, type Change, type Definition } from '../src/identity.ts';
import { analyst as analystRequest, request, setup } from './service.ts';

test('an appointment delegation does not include definition and a definition grant respects each bound', async () => {
  const { service, worker } = setup();
  const delegate = worker('Orders');
  const analyst = { ...analystRequest, appointer: 'Orders', decision: 'orders-appointment' };
  const target = service.approveAppointment('orders', analyst, 'panel-grant');
  service.policy.bind('orders', target, analyst.principal);
  const approved = await service.revision('orders', analyst.revision);
  assert.ok(approved);

  const proposal: Definition = {
    revision: { ...approved, agentClass: { ...approved.agentClass, name: 'orders-analyst' } },
    programme: 'Orders',
    goalRevision: 'orders-goal-r1',
    grant: 'define-orders-analyst',
    inputs: ['orders-ledger'],
    tools: ['read-ledger'],
    term: 30,
    budget: 100,
    delegation: false,
  };
  assert.equal(await delegate.canDefine(proposal), false);
  assert.equal((await delegate.appoint(analyst)).state, 'active');

  const definitionTarget = classOwner('orders', proposal.revision.agentClass);
  service.policy.approve(
    { action: 'define', actor: 'Orders', context: 'orders', target: definitionTarget, proposal },
    'panel-definition-grant',
    'Orders may define a temporary ledger analyst',
  );
  assert.equal(await delegate.canDefine(proposal), true);
  assert.equal(await delegate.canDefine({ ...proposal, term: 15, budget: 50, tools: [] }), true);
  const outsideLimits: Definition[] = [
    { ...proposal, programme: 'Procurement' },
    { ...proposal, goalRevision: 'orders-goal-r2' },
    { ...proposal, grant: analyst.decision },
    { ...proposal, inputs: ['orders-ledger', 'procurement-ledger'] },
    { ...proposal, tools: ['read-ledger', 'write-ledger'] },
    { ...proposal, term: 31 },
    { ...proposal, term: NaN },
    { ...proposal, budget: 101 },
    { ...proposal, budget: -1 },
    { ...proposal, delegation: true },
    { ...proposal, revision: { ...proposal.revision, lifetime: 'standing' } },
  ];
  for (const excess of outsideLimits) {
    assert.equal(await delegate.canDefine(excess), false);
  }
  assert.equal(await worker('Procurement').canDefine(proposal), false);
  assert.equal(service.graphs.size, 2);
  assert.equal(service.agents.size, 1);
  assert.equal(await service.revision('orders', 'orders-analyst'), undefined);
  service.withdraw(proposal.grant);
  assert.equal(await delegate.canDefine(proposal), false);
});

test('adoption preserves the original appointment and its earlier principal bindings', async () => {
  const { service, worker } = setup();
  const admin = worker();
  const a = await admin.appoint(request);
  assert.equal(a.currentRevision, request.revision);
  assert.equal(a.currentPersona, a.personaVersion);
  const revision = await service.revision('orders', request.revision);
  assert.ok(revision);

  const bind = { action: 'bind', actor: 'platform', decision: 'rotate-before-adoption', principal: 'new-coordinator' } satisfies Change;
  service.approveChange('orders', a.id, bind);
  service.policy.bind('orders', a.id, bind.principal);
  const rotated = await admin.change(a.id, bind);
  service.policy.setRuleRevision('orders', 'constitution-r2');

  service.seedRevision('orders', 'registrar-r1', {
    ...revision,
    approval: 'approve-registrar',
    agentClass: { ...revision.agentClass, name: 'registrar' },
  });
  service.seedRevision('orders', 'secretariat-r2', {
    ...revision, approval: 'approve-secretariat-r2', personaVersion: 'secretariat-abcdef',
  });
  service.seedRevision('other', 'secretariat-r3', revision);
  const adopt = { action: 'adopt', actor: 'platform', decision: 'adopt-amendment', revision: 'secretariat-r2' } satisfies Change;
  const foreignRevision = { ...adopt, decision: 'adopt-registrar', revision: 'registrar-r1' };
  const foreignContext = { ...adopt, decision: 'adopt-other-context', revision: 'secretariat-r3' };
  service.approveChange('orders', a.id, foreignRevision);
  service.approveChange('orders', a.id, foreignContext);
  await assert.rejects(admin.change(a.id, foreignRevision), /class/i);
  await assert.rejects(admin.change(a.id, foreignContext), /revision/i);
  await assert.rejects(admin.change(a.id, adopt), /authority/i);
  assert.deepEqual(await worker().read(a.id), rotated);

  service.approveChange('orders', a.id, adopt);
  const updated = await admin.change(a.id, adopt);
  assert.deepEqual([updated.id, updated.graph, updated.classGraph], [a.id, a.graph, a.classGraph]);
  assert.equal(updated.currentRevision, 'secretariat-r2');
  assert.equal(updated.currentPersona, 'secretariat-abcdef');
  assert.equal(updated.personaVersion, a.personaVersion);
  assert.deepEqual(updated.appointmentEvidence, a.appointmentEvidence);
  assert.equal(updated.appointmentEvidence.ruleRevision, 'constitution-r1');
  assert.equal(updated.history.at(-1)?.evidence.ruleRevision, 'constitution-r2');
  assert.deepEqual(updated.request, a.request);
  assert.equal(updated.principal, bind.principal);
  assert.deepEqual(updated.history.slice(0, -1), rotated.history);
  assert.equal(updated.history.length, 2);
  assert.equal(updated.generation, rotated.generation + 1);
  assert.equal(service.graphs.size, 2);
  assert.deepEqual(await admin.appoint(request), updated);
  assert.deepEqual(await admin.change(a.id, adopt), updated);

  const altered = { ...adopt, revision: request.revision };
  await assert.rejects(admin.change(a.id, altered), /conflict/i);
  service.withdraw(adopt.decision);
  await assert.rejects(admin.change(a.id, adopt), /authority/i);
  assert.deepEqual(await worker().read(a.id), updated);
});

test('withdrawal of the adoption decision before commit preserves the current revision', async () => {
  const { service, worker } = setup();
  const admin = worker();
  const a = await admin.appoint(request);
  const revision = await service.revision('orders', request.revision);
  assert.ok(revision);
  service.seedRevision('orders', 'secretariat-r2', {
    ...revision, approval: 'approve-secretariat-r2', personaVersion: 'secretariat-abcdef',
  });
  const adopt = { action: 'adopt', actor: 'platform', decision: 'adopt-amendment', revision: 'secretariat-r2' } satisfies Change;
  service.approveChange('orders', a.id, adopt);
  service.beforeWrite = () => service.withdraw(adopt.decision);

  await assert.rejects(admin.change(a.id, adopt), /stale/i);
  assert.deepEqual(await worker().read(a.id), a);
  service.restore(adopt.decision);
  const updated = await worker().change(a.id, adopt);
  assert.equal(updated.currentRevision, 'secretariat-r2');
  assert.equal(updated.history.length, 1);
});

test('adoption rejects an unapproved revision or a contradictory class lifetime', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(request);
  const original = await service.revision('orders', request.revision);
  assert.ok(original);
  for (const revision of [
    { ...original, approval: ' ' },
    { ...original, approval: 'temporary-secretariat', lifetime: 'temporary' as const },
  ]) {
    const id = 'secretariat-' + revision.lifetime;
    service.seedRevision('orders', id, revision);
    const adopt = { action: 'adopt', actor: 'platform', decision: 'adopt-' + id, revision: id } as const;
    service.approveChange('orders', agent.id, adopt);
    await assert.rejects(worker().change(agent.id, adopt), /revision|lifetime/i);
  }
  assert.deepEqual(await worker().read(agent.id), agent);
});

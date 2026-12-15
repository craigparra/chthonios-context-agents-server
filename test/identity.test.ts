import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { registry, type Request } from '../src/identity.ts';
import { analyst, request, setup, type TestService } from './service.ts';

const billingAnalyst: Request = {
  ...analyst,
  requestId: 'appoint-3',
  principal: 'billing-analyst',
  decision: 'billing-approval',
};

function authoriseAppointment(
  service: TestService,
  input: Request,
  authority: 'constitution' | 'panel-grant',
) {
  const target = service.approveAppointment('orders', input, authority);
  service.policy.bind('orders', target, input.principal);
  return target;
}

test('concurrent workers converge on the same standing identity across restarts', async () => {
  const { service, worker } = setup();
  const [a, b] = await Promise.all([worker().appoint(request), worker().appoint(request)]);
  assert.deepEqual(a, b);
  assert.equal(a.state, 'active');
  assert.deepEqual(await worker().read(a.id), a);
  assert.equal(service.agents.size, 1);
  assert.equal(service.graphs.size, 2);
  assert.equal(service.graphs.get(a.graph), a.id);
  assert.equal(a.personaVersion, 'secretariat-0123456789ab');
});

test('two different requests racing for one standing slot cannot both win', async () => {
  const { service, worker } = setup();
  const competing = { ...request, requestId: 'other', principal: 'other', decision: 'competing' };
  authoriseAppointment(service, competing, 'constitution');
  const results = await Promise.allSettled([
    worker().appoint(request),
    worker().appoint(competing),
  ]);
  const rejected = results.find((result) => result.status === 'rejected');
  assert.match(String(rejected?.reason), /conflict/i);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(service.agents.size, 1);
  assert.equal(service.graphs.size, 2);
});

test('the slot survives a revision, a new principal and retirement', async () => {
  const { service, worker } = setup();
  const a = await worker().appoint(request);
  service.seedRevision('orders', 'secretariat-r2', {
    agentClass: {
      namespace: 'orders',
      apiVersion: 'dcterms.chthonios.org/v1',
      kind: 'AgentClass',
      name: 'Secretariat',
    },
    lifetime: 'standing',
    approval: 'approve-secretariat-r2',
    limits: { inputs: [], tools: [], term: 30, budget: 10, delegation: false },
    personaVersion: 'secretariat-aaaaaaaaaaaa',
  });
  const retire = { action: 'retire', decision: 'retired', actor: 'platform' } as const;
  service.approveChange('orders', a.id, retire);
  await worker().change(a.id, retire);
  const replacement = {
    ...request,
    revision: 'secretariat-r2',
    requestId: 'new',
    principal: 'new',
    decision: 'replacement-approval',
  };
  authoriseAppointment(service, replacement, 'constitution');
  await assert.rejects(worker().appoint(replacement), /conflict/i);
  assert.equal((await worker().appoint(request)).state, 'archived');
  assert.equal(service.agents.size, 1);
  assert.equal(service.graphs.size, 2);
});

test('partial allocation is ineligible and resumes without replacing a graph', async () => {
  const { service, worker } = setup();
  service.interrupt = true;
  await assert.rejects(worker().appoint(analyst), /Interrupted/);
  const [pending] = service.agents.values();
  assert.ok(pending);
  assert.equal(pending.state, 'pending');
  service.approveStart('orders', pending.id, analyst.principal, 'C1');
  assert.equal(await worker(analyst.principal).eligible(pending.id, analyst.principal, 'C1'), false);
  assert.equal(service.graphs.get(pending.graph), pending.id);
  const reinstate = { action: 'reinstate', actor: 'Orders', decision: 'invalid' } as const;
  service.approveChange('orders', pending.id, reinstate);
  await assert.rejects(worker('Orders').change(pending.id, reinstate), /inactive/i);
  const recovered = await worker().appoint(analyst);
  assert.equal(recovered.id, pending.id);
  assert.equal(recovered.graph, pending.graph);
  assert.equal(recovered.state, 'active');
  assert.equal(service.graphs.size, 2);
  const competing = { ...analyst, principal: 'different', decision: 'competing-analyst-approval' };
  authoriseAppointment(service, competing, 'panel-grant');
  await assert.rejects(worker().appoint(competing), /conflict/i);
});

test('two classes and three agents retain five graphs and a history of principal rotation', async () => {
  const { service, worker } = setup();
  const coordinator = await worker().appoint(request);
  const ledger = await worker().appoint(analyst);
  const billingId = authoriseAppointment(service, billingAnalyst, 'panel-grant');
  service.approveRead('orders', billingId, 'platform');
  const billing = await worker().appoint(billingAnalyst);
  assert.notEqual(ledger.graph, billing.graph);
  assert.equal(ledger.classGraph, billing.classGraph);
  assert.notEqual(ledger.classGraph, coordinator.classGraph);
  service.approveStart('orders', ledger.id, ledger.principal, 'C1');
  const suspend = { action: 'suspend', actor: 'Orders', decision: 's1' } as const;
  service.approveChange('orders', ledger.id, suspend);
  const panel = worker('Orders');
  const ledgerAssignment = { action: 'assign', actor: 'Orders', decision: 'assign-ledger', commission: 'C1' } as const;
  service.approveChange('orders', ledger.id, ledgerAssignment);
  await worker('Orders').change(ledger.id, ledgerAssignment);
  const suspended = await panel.change(ledger.id, suspend);
  assert.equal(suspended.state, 'suspended');
  assert.equal(await worker(ledger.principal).eligible(ledger.id, ledger.principal, 'C1'), false);
  assert.equal((await worker().appoint(analyst)).state, 'suspended');
  const reinstate = { action: 'reinstate', actor: 'Orders', decision: 'r1' } as const;
  service.approveChange('orders', ledger.id, reinstate);
  assert.equal((await panel.change(ledger.id, reinstate)).state, 'active');
  const bind = {
    action: 'bind',
    actor: 'Orders',
    decision: 'b1',
    principal: 'billing-2',
  } as const;
  service.approveStart('orders', billing.id, billing.principal, 'C2');
  const billingAssignment = { action: 'assign', actor: 'Orders', decision: 'assign-billing', commission: 'C2' } as const;
  service.approveChange('orders', billing.id, billingAssignment);
  await worker('Orders').change(billing.id, billingAssignment);
  service.approveChange('orders', billing.id, bind);
  await assert.rejects(panel.change(billing.id, bind), /authority/i);
  service.policy.bind('orders', billing.id, bind.principal);
  const rotated = await panel.change(billing.id, bind);
  assert.equal(rotated.request.principal, 'billing-analyst');
  assert.equal(rotated.principal, 'billing-2');
  assert.deepEqual(await worker().appoint(billingAnalyst), rotated);
  assert.equal(await worker(billing.principal).eligible(billing.id, billing.principal, 'C2'), false);
  const restarted = worker(rotated.principal);
  assert.equal(await restarted.eligible(billing.id, rotated.principal, 'C2'), true);
  assert.equal(await restarted.eligible(billing.id, rotated.principal, 'C2'), true);
  for (const instance of [ledger, rotated]) {
    const retire = { action: 'retire', actor: 'Orders', decision: 'close-' + instance.id } as const;
    service.approveChange('orders', instance.id, retire);
    const commission = instance.id === ledger.id ? 'C1' : 'C2';
    const issued = service.policy.commission('orders', commission);
    assert.ok(issued);
    service.recordOutcome('orders', {
      ref: 'outcome-' + commission, actor: issued.issuer, target: instance.id, status: 'completed',
      programme: issued.programme, commission, mandate: issued.mandate,
    });
    await panel.change(instance.id, retire);
    assert.equal((await worker().read(instance.id))?.state, 'archived');
    assert.equal(await worker(instance.principal).eligible(instance.id, instance.principal, commission), false);
    const reopen = { action: 'reinstate', actor: 'Orders', decision: 'reopen-' + instance.id } as const;
    service.approveChange('orders', instance.id, reopen);
    await assert.rejects(panel.change(instance.id, reopen), /inactive/i);
  }
  assert.equal(service.graphs.size, 5);
  assert.deepEqual(await worker().read(coordinator.id), coordinator);
});

test('a denied decision leaves no appointment or graph and cannot update another worker’s records', async () => {
  const { service, worker } = setup();
  const denied = registry(service, 'orders', 'platform', { check: () => undefined, commission: () => undefined });
  await assert.rejects(denied.appoint(request), /authority/i);
  assert.equal(service.agents.size, 0);
  assert.equal(service.graphs.size, 0);
  const a = await worker().appoint(request);
  await assert.rejects(
    denied.change(a.id, { action: 'retire', actor: 'platform', decision: 'x' }),
    /authority/i,
  );
  assert.deepEqual(await worker().read(a.id), a);
});

test('authority lost during allocation prevents activation', async () => {
  const { service, worker } = setup();
  const ensureGraph = service.ensureGraph.bind(service);
  service.ensureGraph = async (graph, owner, version) => {
    await ensureGraph(graph, owner, version);
    if (!owner.startsWith('class-')) service.policy.unbind('orders', owner, request.principal);
  };
  await assert.rejects(worker().appoint(request), /authority/i);
  const [reserved] = service.agents.values();
  assert.ok(reserved);
  assert.equal(reserved.state, 'pending');
  service.ensureGraph = ensureGraph;
  service.policy.bind('orders', reserved.id, request.principal);
  const recovered = await worker().appoint(request);
  assert.equal(recovered.id, reserved?.id);
  assert.equal(recovered.state, 'active');
});

test('concurrent lifecycle decisions cannot overwrite an intervening change', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(request);
  const suspend = { action: 'suspend', actor: 'platform', decision: 'pause' } as const;
  const retire = { action: 'retire', actor: 'platform', decision: 'archive' } as const;
  for (const change of [suspend, retire]) service.approveChange('orders', agent.id, change);
  const results = await Promise.allSettled([
    worker().change(agent.id, suspend),
    worker().change(agent.id, retire),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const latest = await worker().read(agent.id);
  assert.ok(latest);
  assert.equal(latest.history.length, 1);
  const winner = results[0]?.status === 'fulfilled' ? suspend : retire;
  const loser = winner === suspend ? retire : suspend;
  assert.deepEqual(await worker().change(agent.id, winner), latest);
  const [entry] = latest.history;
  assert.ok(entry);
  assert.deepEqual(await worker().change(agent.id, entry), latest);
  await assert.rejects(
    worker().change(agent.id, { ...loser, decision: winner.decision }),
    /conflict/i,
  );
});

test('standing identities are scoped to the server context', async () => {
  const { worker, service } = setup();
  const other = registry(service, 'other', 'platform', service.policy);
  const a = await worker().appoint(request);
  const b = await other.appoint({ ...request, decision: 'other-context-approval' });
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.classGraph, b.classGraph);
  await assert.rejects(other.read(a.id), /scope/i);
});

test('a grant can expire while the same appointment and follow-up remain visible', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(request);
  service.approveStart('orders', agent.id, agent.principal, 'expired', 1);
  service.approveStart('orders', agent.id, agent.principal, 'renewed', 2);
  const commission = service.policy.commission('orders', 'expired');
  assert.ok(commission);
  const obligation = {
    kind: 'duty', reference: 'ledger-plan', programme: 'Orders', mandate: commission.mandate, owner: agent.id,
    attribution: agent.appointmentEvidence, content: 'Check the plan for Ledger',
  } as const;
  service.seedItem(agent.graph, obligation);
  service.approveReview('orders', agent.id, 'board', obligation);
  assert.equal(await worker(agent.principal).eligible(agent.id, agent.principal, 'expired'), true);
  service.policy.setTime(1);
  const restarted = worker(agent.principal);
  assert.equal(await restarted.eligible(agent.id, agent.principal, 'expired'), false);
  assert.equal(await restarted.eligible(agent.id, agent.principal, 'renewed'), true);
  const recovered = await worker().read(agent.id);
  assert.ok(recovered);
  assert.deepEqual(await worker('board').review(recovered.id, 'Orders', 'ledger-plan'), obligation);
});

test('same class name in another namespace has its own standing slot', async () => {
  const { service, worker } = setup();
  const a = await worker().appoint(request);
  const revision = await service.revision('orders', request.revision);
  assert.ok(revision);
  service.seedRevision('orders', 'billing-secretariat-r1', {
    ...revision,
    approval: 'approve-billing-secretariat',
    agentClass: { ...revision.agentClass, namespace: 'billing' },
  });
  const otherClass = {
    ...request,
    revision: 'billing-secretariat-r1',
    decision: 'billing-secretariat-approval',
  };
  authoriseAppointment(service, otherClass, 'constitution');
  const b = await worker().appoint(otherClass);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.classGraph, b.classGraph);
});

test('retry preserves a foreign graph and leaves the appointment pending', async () => {
  const { service, worker } = setup();
  service.interrupt = true;
  await assert.rejects(worker().appoint(analyst), /Interrupted/);
  const [pending] = service.agents.values();
  assert.ok(pending);
  service.graphs.set(pending.graph, 'foreign');

  await assert.rejects(worker().appoint(analyst), /owner/i);
  assert.equal(service.graphs.get(pending.graph), 'foreign');
  assert.equal((await worker().read(pending.id))?.state, 'pending');
});

test('activation conflict rejects a winner with a different instance graph', async () => {
  const { service, worker } = setup();
  const write = service.write.bind(service);
  service.write = async (record, expected, version) => {
    if (record.state === 'active') {
      await write({ ...record, graph: 'different-graph' }, expected, version);
    }
    return write(record, expected, version);
  };

  await assert.rejects(worker().appoint(request), /conflict/i);
});

test('reservation conflict rejects a winner with a different class graph', async () => {
  const { service, worker } = setup();
  const active = await worker().appoint(request);
  service.agents.set(active.id, { ...active, classGraph: 'different-class-graph' });

  await assert.rejects(worker().appoint(request), /conflict/i);
});

test('another revision cannot change a canonical standing class to temporary', async () => {
  const { service, worker } = setup();
  await worker().appoint(request);
  const revision = await service.revision('orders', request.revision);
  assert.ok(revision);
  service.seedRevision('orders', 'contradictory-r2', {
    ...revision,
    lifetime: 'temporary',
    agentClass: { ...revision.agentClass, namespace: 'Orders', name: 'Secretariat' },
  });
  const changedLifetime = { ...request, revision: 'contradictory-r2' };

  await assert.rejects(worker().appoint(changedLifetime), /lifetime/i);
  assert.equal(service.agents.size, 1);
});

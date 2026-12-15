import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { registry } from '../src/identity.ts';
import { analyst, request, setup } from './service.ts';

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
  const results = await Promise.allSettled([
    worker().appoint(request),
    worker().appoint({ ...request, requestId: 'other', principal: 'other' }),
  ]);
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
    personaVersion: 'secretariat-aaaaaaaaaaaa',
  });
  await worker().change(a.id, { action: 'retire', decision: 'retired', actor: 'platform' });
  await assert.rejects(
    worker().appoint({
      ...request,
      revision: 'secretariat-r2',
      requestId: 'new',
      principal: 'new',
    }),
    /conflict/i,
  );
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
  assert.equal(await worker().eligible(pending.id, analyst.principal, 'C1'), false);
  assert.equal(service.graphs.get(pending.graph), pending.id);
  await assert.rejects(
    worker().change(pending.id, { action: 'reinstate', actor: 'panel', decision: 'invalid' }),
  );
  const recovered = await worker().appoint(analyst);
  assert.equal(recovered.id, pending.id);
  assert.equal(recovered.graph, pending.graph);
  assert.equal(recovered.state, 'active');
  assert.equal(service.graphs.size, 2);
  await assert.rejects(worker().appoint({ ...analyst, principal: 'different' }), /conflict/i);
});

test('two classes and three agents retain five graphs and a history of principal rotation', async () => {
  const { service, worker } = setup();
  const coordinator = await worker().appoint(request);
  const ledger = await worker().appoint(analyst);
  const billing = await worker().appoint({
    ...analyst,
    requestId: 'appoint-3',
    principal: 'billing-analyst',
  });
  assert.notEqual(ledger.graph, billing.graph);
  assert.equal(ledger.classGraph, billing.classGraph);
  assert.notEqual(ledger.classGraph, coordinator.classGraph);
  const suspended = await worker().change(ledger.id, {
    action: 'suspend',
    actor: 'panel',
    decision: 's1',
  });
  assert.equal(suspended.state, 'suspended');
  assert.equal(await worker().eligible(ledger.id, ledger.principal, 'C1'), false);
  assert.equal((await worker().appoint(analyst)).state, 'suspended');
  assert.equal(
    (await worker().change(ledger.id, { action: 'reinstate', actor: 'panel', decision: 'r1' }))
      .state,
    'active',
  );
  const rotated = await worker().change(billing.id, {
    action: 'bind',
    actor: 'panel',
    decision: 'b1',
    principal: 'billing-2',
  });
  assert.equal(rotated.request.principal, 'billing-analyst');
  assert.equal(rotated.principal, 'billing-2');
  assert.deepEqual(
    await worker().appoint({ ...analyst, requestId: 'appoint-3', principal: 'billing-analyst' }),
    rotated,
  );
  assert.equal(await worker().eligible(billing.id, billing.principal, 'C2'), false);
  assert.equal(await worker().eligible(billing.id, rotated.principal, 'C2'), true);
  for (const instance of [ledger, billing]) {
    await worker().change(instance.id, {
      action: 'retire',
      actor: 'panel',
      decision: 'close-' + instance.id,
    });
    assert.equal((await worker().read(instance.id))?.state, 'archived');
    assert.equal(
      await worker().eligible(
        instance.id,
        instance.id === ledger.id ? ledger.principal : rotated.principal,
        'C1',
      ),
      false,
    );
    await assert.rejects(
      worker().change(instance.id, { action: 'reinstate', actor: 'panel', decision: 'again' }),
    );
  }
  assert.equal(service.graphs.size, 5);
  assert.deepEqual(await worker().read(coordinator.id), coordinator);
});

test('a denied decision leaves no appointment or graph and cannot update another worker’s records', async () => {
  const { service, worker } = setup();
  const denied = registry(service, 'orders', () => false);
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
  const revoking = registry(service, 'orders', () => service.graphs.size === 0);
  await assert.rejects(revoking.appoint(request), /authority/i);
  const [reserved] = service.agents.values();
  assert.equal(reserved?.state, 'pending');
  const recovered = await worker().appoint(request);
  assert.equal(recovered.id, reserved?.id);
  assert.equal(recovered.state, 'active');
});

test('concurrent lifecycle decisions cannot overwrite an intervening change', async () => {
  const { worker } = setup();
  const agent = await worker().appoint(request);
  const results = await Promise.allSettled([
    worker().change(agent.id, { action: 'suspend', actor: 'platform', decision: 'pause' }),
    worker().change(agent.id, { action: 'retire', actor: 'platform', decision: 'archive' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const latest = await worker().read(agent.id);
  assert.equal(latest?.history.length, 1);
  assert.deepEqual(await worker().change(agent.id, latest.history[0]!), latest);
  await assert.rejects(
    worker().change(agent.id, { ...latest.history[0]!, actor: 'other' }),
    /conflict/i,
  );
});

test('standing identities are scoped to the server context', async () => {
  const { worker, service } = setup();
  const other = registry(service, 'other', () => true);
  const a = await worker().appoint(request);
  const b = await other.appoint(request);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.classGraph, b.classGraph);
  await assert.rejects(other.read(a.id), /scope/i);
});

test('a grant can expire while the same appointment and follow-up remain visible', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(request);
  const obligations = new Map([[agent.graph, 'Check the plan for Ledger']]);
  const restarted = registry(
    service,
    'orders',
    (d) => d.action === 'start' && d.commission === 'renewed',
  );
  assert.equal(await restarted.eligible(agent.id, agent.principal, 'expired'), false);
  assert.equal(await restarted.eligible(agent.id, agent.principal, 'renewed'), true);
  const recovered = await restarted.read(agent.id);
  assert.ok(recovered);
  assert.equal(obligations.get(recovered.graph), 'Check the plan for Ledger');
});

test('same class name in another namespace has its own standing slot', async () => {
  const { service, worker } = setup();
  const a = await worker().appoint(request);
  const revision = await service.revision('orders', request.revision);
  assert.ok(revision);
  service.seedRevision('orders', 'billing-secretariat-r1', {
    ...revision,
    agentClass: { ...revision.agentClass, namespace: 'billing' },
  });
  const b = await worker().appoint({ ...request, revision: 'billing-secretariat-r1' });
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
  service.write = async (record, expected) => {
    if (record.state === 'active') {
      await write({ ...record, graph: 'different-graph' }, expected);
    }
    return write(record, expected);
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

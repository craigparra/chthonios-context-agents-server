import assert from 'node:assert/strict';
import test from 'node:test';
import { registry, type Change } from '../src/identity.ts';
import { admit } from '../src/execution/admission.ts';
import { guard } from '../src/execution/guard.ts';
import { panels, started } from './execution-fixture.ts';

const success = { status: 'succeeded', reporter: 'agent-server', result: { answer: 'yes', evidence: [] } } as const;
const read = { kind: 'read', maximum: 3, tool: 'readMapping' } as const;

type Running = Awaited<ReturnType<typeof started>>;
async function change({ service, request }: Running, change: Change) {
  const { appointment, context } = request;
  service.identity.approveChange(context, appointment, change);
  await registry(service.identity, context, change.actor, service.policy).change(appointment, change);
}

const interruptions: Record<string, (run: Running) => void | Promise<void>> = {
  ...Object.fromEntries(['root', 'delegate', 'C1'].map(id => [id, ({ service }: Running) => {
    service.identity.withdraw(id);
    service.identity.restore(id);
  }])),
  binding({ service, request }) {
    service.policy.unbind(request.context, request.appointment, request.actor);
    service.policy.bind(request.context, request.appointment, request.actor);
  },
  async suspension(run) {
    await run.suspend();
    await change(run, { action: 'reinstate', actor: 'platform', decision: 'reinstate' });
  },
  async rotation(run) {
    run.service.policy.bind('orders', run.request.appointment, 'replacement');
    await change(run, { action: 'bind', actor: 'platform', principal: 'replacement', decision: 'rotate' });
  },
  async adoption(run) {
    const { identity } = run.service;
    identity.seedRevision('orders', 'r2', identity.currentRevision('orders', 'ledger-analyst-r1')!);
    await change(run, { action: 'adopt', actor: 'platform', revision: 'r2', decision: 'adopt' });
  },
  outcome({ service, request }) {
    service.identity.recordOutcome('orders', {
      actor: 'Orders', programme: 'Orders', target: request.appointment,
      commission: 'C1', mandate: 'root', ref: 'outcome', status: 'completed',
    });
    service.identity.withdraw('outcome');
  },
  cancellation({ service, request }) {
    service.identity.recordOutcome('orders', {
      actor: 'Orders', programme: 'Orders', target: request.appointment, ref: 'cancel', status: 'cancelled',
    });
    service.identity.withdraw('cancel');
  },
  deadline({ service, terms }) {
    service.policy.setTime(terms.deadline);
  },
};

for (const [name, interrupt] of Object.entries(interruptions)) {
  test(name + ' blocks dispatch and converts stale success to failure', async () => {
    const run = await started();
    const { service, handle } = run;
    await interrupt(run);
    assert.throws(() => service.begin(handle, read));
    const staleResult = service.finish(handle, success);
    assert.equal(staleResult.status, 'failed');
    assert.equal(staleResult.invalidated, true);
    assert.equal(staleResult.finish!.released, 7);
    assert.equal(JSON.stringify(staleResult).includes('"answer"'), false);
  });
}

test('only open attempts are interrupted and a new start can use restored grants', async () => {
  const { service, handle, request } = await started();
  service.identity.withdraw('root');
  service.identity.restore('root');
  assert.equal(service.finish(handle, success).invalidated, true);
  const fresh = await admit(service, { ...request, attempt: 'second' });
  assert.equal(fresh.kind, 'created');
  service.allowRead(request.actor, 'Orders', fresh.snapshot.start, true);
  service.finish(fresh.handle, success);
  service.identity.withdraw('root');
  assert.equal(service.finish(fresh.handle, success).invalidated, false);
});

for (const [name, interrupt] of Object.entries(interruptions)) {
  test(name + ' wins before a queued mapping read', async () => {
    const run = await started();
    const { service, handle, request, mapping7 } = run;
    const { deferred } = guard(service, new AbortController().signal);
    const queue = Promise.withResolvers<void>();
    let reads = 0;
    const result = deferred(handle, { ...read, resource: mapping7 }, async (_, dispatch) => {
      await queue.promise;
      return dispatch(() => ++reads);
    });
    const denied = assert.rejects(result);
    await interrupt(run);
    queue.resolve();
    await denied;
    assert.equal(reads, 0);
    assert.equal(service.inspect(request.actor, request).actions.length, 0);
  });

  test(name + ' cancels a dispatched read and withholds measured material', async () => {
    const run = await started();
    const { service, handle, mapping7 } = run;
    const { guarded } = guard(service, new AbortController().signal);
    const response = Promise.withResolvers<string>();
    let dispatched = 0, delivered = 0;
    let signal!: AbortSignal;
    const result = guarded(handle, { ...read, resource: mapping7 }, async active => {
      signal = active;
      dispatched++;
      return response.promise;
    }, () => ({ cost: 2, delivered: [mapping7] })).then(() => delivered++);
    const denied = assert.rejects(result);
    assert.equal(dispatched, 1);
    await interrupt(run);
    assert.equal(signal.aborted, true);
    response.resolve('mapping');
    await denied;
    assert.equal(delivered, 0);
    const resultRecord = service.finish(handle, { status: 'failed', reporter: 'agent-server', failure: 'lost' });
    assert.equal(resultRecord.finish!.charged, 2);
    assert.equal(resultRecord.actions[0]!.delivered, undefined);
  });
}

test('unrelated Procurement policy changes and different bindings allow revalidation', async () => {
  const { service, handle, request } = await started();
  const { guarded, check } = guard(service, new AbortController().signal);
  const value = await guarded(handle, read, async () => {
    service.policy.seedProgrammeGrant('orders', {
      ref: 'Procurement', programme: 'Procurement', goalRevision: 'r1', mandate: 'Procurement',
      issuer: 'Procurement', recipient: 'Procurement', delegation: true, inputs: [], tools: [], term: 20000, budget: 10,
    });
    service.identity.withdraw('Procurement');
    service.invalidate({ context: 'orders', appointment: request.appointment, principal: 'another' }, 'other');
    service.invalidate({ context: 'other', grant: 'root' }, 'other');
    return 'mapping';
  }, () => ({ cost: 1 }));
  assert.equal(value, 'mapping');
  check(handle);
  const record = service.finish(handle, success);
  assert.equal(record.invalidated, false);
  assert.equal(record.status, 'succeeded');
  assert.throws(() => check(handle));
});

test('supervisor cancellation bounds a non-cooperating adapter and preserves the unknown charge', async () => {
  const { handle, service } = await started();
  const supervisor = new AbortController();
  const { guarded } = guard(service, supervisor.signal);
  const call = guarded(handle, read, async () => new Promise(() => {}));
  supervisor.abort();
  await assert.rejects(call);
  const snapshot = service.finish(handle, { status: 'failed', reporter: 'agent-server', failure: 'cancelled' });
  assert.equal(snapshot.finish!.charged, 3);
  assert.deepEqual(snapshot.finish!.unresolved, [1]);
});

test('one abort listener restoring a grant cannot revive its sibling', async () => {
  const { service, handle, sibling } = await started({ terms: { cap: 3 } });
  const second = await admit(service, sibling);
  assert.equal(second.kind, 'created');
  service.signal(handle).addEventListener('abort', () => service.identity.restore('root'));
  service.identity.withdraw('root');
  assert.throws(() => service.check(second.handle));
});

test('a late reply adds measured evidence without releasing data or changing the charge', async () => {
  const { service, request, handle } = await started();
  const { guarded } = guard(service, new AbortController().signal);
  const reply = Promise.withResolvers<number>();
  const result = guarded(handle, read, () => reply.promise, cost => ({ cost }));
  service.identity.withdraw('root');
  await assert.rejects(result);
  service.finish(handle, { status: 'failed', reporter: 'agent-server', failure: 'lost' });
  reply.resolve(1);
  await new Promise<void>(resolve => setImmediate(resolve));
  const record = service.inspect(request.actor, request);
  assert.equal(record.finish!.charged, 3);
  assert.equal(record.actions[0]!.measurements[0]?.cost, 1);
});

test('success revalidates even without a version advance and repeats its failed settlement', async () => {
  const { service, handle, request } = await started();
  service.identity.agents.delete(request.appointment);
  const stale = service.finish(handle, success);
  assert.equal(stale.status, 'failed');
  assert.deepEqual(service.finish(handle, success), stale);
});

test('a synchronous adapter failure during cancellation closes its ticket', async () => {
  const { service, handle } = await started();
  const supervisor = new AbortController();
  const { guarded } = guard(service, supervisor.signal);
  await assert.rejects(guarded(handle, read, () => {
    supervisor.abort();
    throw Error('adapter');
  }));
  const record = service.finish(handle, { status: 'failed', reporter: 'agent-server', failure: 'cancelled' });
  assert.equal(record.actions[0]!.pending, false);
  await new Promise<void>(resolve => setImmediate(resolve));
});

test('queued action keeps the initial cap and mapping revision through adapter failure', async () => {
  const { service, handle, mapping7 } = await started();
  const { deferred } = guard(service, new AbortController().signal);
  const queue = Promise.withResolvers<void>();
  const action = { ...read, maximum: 0, resource: { ...mapping7 } };
  const result = deferred(handle, action, async (_, dispatch) => {
    await queue.promise;
    return dispatch(() => { throw Error('adapter failure'); });
  });
  action.maximum = 3;
  action.resource.revision = '8';
  queue.resolve();
  await assert.rejects(result, /adapter failure/);
  const record = service.finish(handle, { status: 'failed', reporter: 'agent-server', failure: 'adapter' });
  assert.equal(record.actions[0]!.maximum, 0);
  assert.equal(record.actions[0]!.resource!.revision, '7');
  assert.equal(record.actions[0]!.cost, 0);
  assert.equal(record.finish!.charged, 0);
});

test('a standing commission outcome blocks Orders reads and admission while Procurement continues', async () => {
  const { service, orders, procurement } = await panels();
  const left = await admit(service, orders.request);
  const right = await admit(service, procurement.request);
  assert.equal(left.kind, 'created');
  assert.equal(right.kind, 'created');
  const { context, appointment, commission } = orders.request;
  service.identity.recordOutcome(context, {
    actor: 'Orders', programme: 'Orders', target: appointment, commission, mandate: 'root',
    ref: 'orders-complete', status: 'completed',
  });
  assert.throws(() => service.begin(left.handle, { ...read, resource: orders.mapping7 }));
  assert.equal(service.finish(left.handle, success).status, 'failed');
  assert.equal((await admit(service, { ...orders.request, attempt: 'second' })).kind, 'denied');

  const ticket = service.begin(right.handle, { ...read, resource: procurement.mapping7 });
  service.complete(ticket, { cost: 1 });
  assert.equal(service.finish(right.handle, success).status, 'succeeded');
  service.identity.withdraw('orders-complete');
  assert.equal((await admit(service, { ...orders.request, attempt: 'third' })).kind, 'created');
});

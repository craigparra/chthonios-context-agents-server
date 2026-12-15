import assert from 'node:assert/strict';
import test from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { started } from './execution-fixture.ts';

const failure = { status: 'failed', reporter: 'agent-server', failure: 'timeout' } as const;
const turn = { kind: 'model', maximum: 3 } as const;

test('five of ten units settle once even after repeated late evidence and conflicting finish', async () => {
  const { service, handle, request } = await started();
  const first = service.begin(handle, turn);
  service.complete(first, { cost: 2 });
  const second = service.begin(handle, turn);
  const finish = service.finish(handle, failure).finish!;
  assert.deepEqual([finish.charged, finish.released, finish.measured], [5, 2, 2]);
  assert.deepEqual(finish.unresolved, [2]);
  const measurement = { id: 'provider-2', cost: 1 };
  service.appendMeasurement(second, measurement);
  service.appendMeasurement(second, measurement);
  assert.throws(() => service.appendMeasurement(second, { ...measurement, cost: 2 }));
  assert.throws(() => service.complete(second, { cost: 1 }));
  const repeated = service.finish(handle, failure);
  assert.deepEqual(repeated.finish, finish);
  const late = repeated.actions[1]!;
  assert.equal(late.measurements.length, 1);
  assert.equal(late.cost, 'unknown');
  const conflictingFinish = () => service.finish(handle, { ...failure, failure: 'spawn' });
  assert.throws(conflictingFinish);
  const root = service.policy.balance('orders', 'root')!;
  assert.equal(root.available, 5);
  for (const ref of ['C1', 'delegate', 'root']) {
    assert.deepEqual(service.policy.balance('orders', ref), { ceiling: 10, spent: 5, held: 0, available: 5 });
  }
  const duplicate = await admit(service, request);
  assert.equal(duplicate.kind, 'existing');
  assert.deepEqual(duplicate.snapshot, repeated);
  assert.equal('handle' in duplicate, false);
  service.allowRead('auditor', 'Procurement', request, true);
  const crossProgrammeRead = () => service.inspect('auditor', request);
  assert.throws(crossProgrammeRead);
  service.allowRead('auditor', 'Orders', request, true);
  service.allowRead(request.actor, 'Orders', request, false);
  assert.throws(() => service.inspect(request.actor, request));
  assert.throws(() => service.finish(handle, failure));
  assert.deepEqual(service.policy.balance('orders', 'root'), root);
  assert.equal((await admit(service, request)).kind, 'denied');
  assert.deepEqual(service.inspect('auditor', request), repeated);
});

test('only confirmed supervisor loss seals an unresolved attempt and retains its hold', async () => {
  const { service, handle, request } = await started({ terms: { cap: 2 } });
  const ticket = service.begin(handle, { ...turn, maximum: 1 });
  assert.equal(service.inspect(request.actor, request).status, 'running');
  service.confirmLoss(handle);
  const abandoned = service.inspect(request.actor, request);
  assert.equal(abandoned.status, 'unresolved');
  assert.equal(abandoned.finish, undefined);
  assert.throws(() => service.complete(ticket, { cost: 1 }));
  assert.throws(() => service.finish(handle, failure));
  const replacement = await admit(service, { ...request, attempt: 'again' });
  assert.equal(replacement.kind, 'denied');
  assert.equal(service.policy.balance('orders', 'root')!.held, 2);
  const replay = await admit(service, request);
  assert.equal(replay.kind, 'existing');
  assert.equal('handle' in replay, false);
  assert.deepEqual(replay.snapshot, abandoned);
});

test('failed spawn releases the full hold but consumes an attempt including the last retry', async () => {
  const { service, handle, request } = await started();
  const spawn = { ...failure, failure: 'spawn' };
  assert.equal(service.finish(handle, spawn).finish!.released, 7);
  const second = await admit(service, { ...request, attempt: 'second' });
  assert.equal(second.kind, 'created');
  service.finish(second.handle, spawn);
  assert.equal(service.policy.balance('orders', 'root')!.available, 10);
  assert.equal((await admit(service, { ...request, attempt: 'third' })).kind, 'denied');
});

test('only authentic sequential tickets within the remaining budget and action limit can complete', async () => {
  const { service, handle, request, mapping7 } = await started({ terms: { actions: 2 } });
  assert.throws(() => service.begin({ ...handle }, turn));
  const action = { ...turn, requested: { model: 'standard' }, offered: [mapping7] };
  const ticket = service.begin(handle, action);
  action.requested.model = 'other';
  assert.throws(() => service.begin(handle, turn));
  assert.throws(() => service.complete({ ...ticket }, { cost: 0 }));
  service.complete(ticket, { cost: 2, reported: { model: 'actual' }, delivered: [mapping7] });
  assert.throws(() => service.complete(ticket, { cost: 2 }));
  assert.throws(() => service.begin(handle, { ...turn, maximum: 6 }));
  const second = service.begin(handle, { ...turn, maximum: 5 });
  service.complete(second, { cost: 0 });
  assert.throws(() => service.begin(handle, turn));
  const result = service.finish(handle, failure);
  assert.equal(result.actions[0]!.requested!.model, 'standard');
  assert.equal(result.actions[0]!.reported!.model, 'actual');
  assert.equal(result.actions[1]!.cost, 0);
  assert.deepEqual(result.finish!.unresolved, []);
  assert.equal(result.finish!.charged, 2);
  Object.assign(mapping7, { name: 'corrupt' });
  assert.equal(service.inspect(request.actor, request).actions[0]!.delivered![0]!.name, 'ledger');
});

test('invalid amounts cannot enter the journal and an overrun fails with a capped charge', async () => {
  const { service, handle } = await started();
  const invalid = [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1];
  for (const maximum of invalid) assert.throws(() => service.begin(handle, { ...turn, maximum }));
  const ticket = service.begin(handle, turn);
  for (const cost of invalid) assert.throws(() => service.complete(ticket, { cost }));
  service.complete(ticket, { cost: 4 });
  assert.throws(() => service.begin(handle, turn));
  assert.throws(() => service.finish(handle, { status: 'succeeded', reporter: 'agent-server', result: { answer: 'yes', evidence: [] } }));
  const snapshot = service.finish(handle, failure);
  assert.equal(snapshot.actions[0]!.failure, 'overrun');
  assert.equal(snapshot.actions[0]!.cost, 4);
  assert.equal(snapshot.finish!.charged, 3);
  assert.equal(snapshot.finish!.measured, 4);
});

test('success preserves a detached result, performer and unknown cost after delivery', async () => {
  const { service, handle, request, mapping7 } = await started({ terms: { turns: 1 } });
  const ticket = service.begin(handle, turn);
  service.complete(ticket, { cost: 'unknown', delivered: [mapping7] });
  assert.throws(() => service.begin(handle, turn));
  const success = {
    status: 'succeeded', reporter: 'agent-server', result: { answer: 'yes', evidence: [mapping7] },
  } as const;
  const result = service.finish(handle, success);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.finish!.performer, request.appointment);
  assert.equal(result.finish!.reporter, 'agent-server');
  assert.equal(result.finish!.charged, 3);
  assert.deepEqual(result.finish!.unresolved, [1]);
  Object.assign(mapping7, { name: 'other' });
  assert.throws(() => service.finish(handle, success));
  const persisted = service.inspect(request.actor, request).finish!;
  assert.equal(persisted.status, 'succeeded');
  assert.equal(persisted.result.evidence[0]!.name, 'ledger');
});

test('the journal keeps supplied prompts and unexpected adapter fields out of stored actions', async () => {
  const { service, handle } = await started();
  const selected = { model: 'standard', provider: 'scripted', location: 'AU', revision: 'class-r2', secret: 'private' };
  const supplied = { ...turn, selected, prompt: 'private', requested: { model: 'standard', secret: 'private' } };
  const ticket = service.begin(handle, supplied);
  service.complete(ticket, { cost: 0, reported: supplied.requested });
  const record = service.finish(handle, failure);
  assert.equal(record.actions[0]?.selected?.location, 'AU');
  assert.equal(record.actions[0]?.selected?.revision, 'class-r2');
  assert.equal(JSON.stringify(record).includes('private'), false);
});

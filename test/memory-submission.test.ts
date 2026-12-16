import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextOps } from '../src/execution/context.ts';
import { deliberateKey } from '../src/memory/policy.ts';
import { submitMemory, type Remember } from '../src/memory/submission.ts';
import { started } from './execution-fixture.ts';
import { MemoryService } from './memory-service.ts';

const interpretation = 'Ledger consumes the order number through this alias.';
const denied = { message: 'Memory operation denied' };

async function fixture(actions = 16, restricted = false) {
  const service = new MemoryService();
  const { handle, request, mapping7, skill, suspend } = await started({
    service, remember: true, terms: { actions, remember: true }, restricted,
  });
  const controller = new AbortController();
  const ops = contextOps(service, controller.signal);
  const { projection } = await ops.assemble(handle);
  const input: Remember = { kind: 'remember', requestId: 'ledger-alias', ref: mapping7, interpretation };
  const { access, grant, facts } = service.authoriseObservation(request, mapping7);
  const journal = () => service.inspect(request.actor, request);
  const key = deliberateKey(journal().start, input.requestId);
  const submit = (patch?: Partial<Remember>) => submitMemory(service, handle, { ...input, ...patch }, controller.signal);
  const read = () => ops.readInput(handle, 'readMapping', mapping7);
  const acknowledge = () => service.acknowledgeDelivery(handle);
  const deliver = async () => { const material = await read(); acknowledge(); return material; };
  const tickets = () => journal().actions.filter(action => action.kind === 'remember');
  return { service, handle, request, controller, ops, skill, mapping7, suspend, journal, submit, key, access,
    grant, facts, read, acknowledge, deliver, tickets, persona: projection.persona.ref };
}

test('receipt and ticket have one commit point', async () => {
  const before = await fixture();
  await before.read();
  assert.throws(before.submit, denied);
  const undelivered = before.service.acceptanceCounts();
  assert.equal(undelivered.requests, 0);
  assert.equal(before.tickets().length, 0);

  const f = await fixture();
  const material = await f.deliver();
  f.service.acceptanceFault = 'after';
  const afterLoss = f.submit();
  const accepted = f.service.recover(f.access, f.key)!;
  assert.deepEqual(afterLoss, accepted);
  assert.deepEqual(f.submit(), accepted);
  assert.throws(() => f.submit({ interpretation: 'another judgement' }), denied);
  assert.throws(() => f.submit({ ref: { ...f.mapping7, revision: '8' } }), denied);
  const activity = f.service.activity(f.access, accepted);
  assert.equal(activity.intent.scope.author, f.request.appointment);
  assert.equal(activity.intent.subject.identity, f.facts.subject.identity);
  assert.deepEqual(activity.intent.procedure.inputs, [f.facts.subject]);
  assert.ok('observation' in activity.intent);
  assert.deepEqual(activity.intent.observation, { interpretation, digest: material.digest, sequence: 2 });
  const journal = f.journal();
  assert.equal(JSON.stringify(journal).includes(interpretation), false);
  assert.equal(JSON.stringify(journal).includes(accepted.request), false);
  const submissions = f.tickets();
  assert.deepEqual(submissions.map(a => [a.cost, a.pending]), [[1, false]]);
  f.service.finish(f.handle, { status: 'failed', failure: 'stopped', reporter: 'parent' });
  assert.deepEqual(f.submit(), accepted);
  assert.throws(() => f.submit({ requestId: 'new' }), denied);
  const afterClose = { newTickets: f.tickets().length - submissions.length };
  assert.equal(afterClose.newTickets, 0);
  f.service.allowMemory(f.access, f.grant, 'inspect', false);
  assert.throws(f.submit, denied);
  const deniedLookup = f.service.recover(f.access, f.key);
  assert.equal(deniedLookup, undefined);
  assert.deepEqual(f.service.acceptanceCounts(), { requests: 1, formationHolds: 1 });
});

test('only a delivered input at the original revision, identity and digest qualifies', async () => {
  const f = await fixture();
  await f.ops.loadSkill(f.handle, f.skill);
  f.acknowledge();
  const mapping8 = { ...f.mapping7, revision: '8' };
  f.service.seedMaterial({ ref: mapping8, text: 'Updated', locations: ['AU'], sensitivity: 'public' });
  for (const ref of [f.mapping7, f.persona, f.skill, mapping8]) {
    f.service.authoriseObservation(f.request, ref);
    assert.throws(() => f.submit({ ref }), denied);
  }
  const spoof = contextOps(f.service, f.controller.signal, {
    revision: f.service.revision,
    async read(query, signal, dispatch) {
      return { ...await f.service.read(query, signal, dispatch), text: 'Other material' };
    },
  });
  await spoof.assemble(f.handle);
  await spoof.readInput(f.handle, 'readMapping', f.mapping7);
  f.acknowledge();
  assert.throws(f.submit, denied);
  await f.deliver();
  f.facts.occurrence.source.identity = f.facts.subject.identity = 'replacement';
  f.service.seedObservation(f.grant, f.facts);
  assert.throws(f.submit, denied);
  assert.equal(f.tickets().length, 0);
});

test('live grants, scope, destination, restrictions and attempt limits guard dispatch', async () => {
  for (const action of ['accept', 'source', 'retain', 'inspect'] as const) {
    const f = await fixture();
    await f.deliver();
    f.service.allowMemory(f.access, f.grant, action, false);
    assert.throws(f.submit, denied);
    assert.equal(f.tickets().length, 0);
  }
  const f = await fixture();
  await f.deliver();
  for (const patch of [{ requestId: ' ' }, { requestId: 'ø'.repeat(65) }, { interpretation: ' ' }, { payer: 'other', requestId: 'test' }]) {
    assert.throws(() => f.submit(patch), denied);
  }
  f.service.seedObservation(f.grant, { ...f.facts, location: 'elsewhere' });
  assert.throws(f.submit, denied);
  f.service.seedObservation(f.grant, { ...f.facts, occurrence: { ...f.facts.occurrence, programme: 'other' } });
  assert.throws(f.submit, denied);
  f.service.seedObservation(f.grant, f.facts);
  const graph = f.facts.requirements[0]!.scope.graph.name;
  f.service.identity.graphs.set(graph, 'other');
  assert.throws(f.submit, denied);
  f.service.identity.graphs.set(graph, f.request.appointment);
  await f.suspend();
  assert.throws(f.submit, denied);
  assert.equal(f.tickets().length, 0);

  const restricted = await fixture(16, true);
  await restricted.deliver();
  assert.throws(restricted.submit, denied);
  const exhausted = await fixture(2);
  await exhausted.deliver();
  assert.throws(exhausted.submit, denied);
  const cancelled = await fixture();
  await cancelled.deliver();
  cancelled.controller.abort();
  assert.throws(cancelled.submit);
  for (const other of [restricted, exhausted, cancelled]) assert.equal(other.tickets().length, 0);
});

test('dispatched rejection costs one and an uncertain dispatch retains its maximum', async () => {
  const rejected = await fixture();
  await rejected.deliver();
  rejected.service.acceptanceFault = 'before';
  assert.throws(rejected.submit, denied);
  assert.deepEqual(rejected.service.acceptanceCounts(), { requests: 0, formationHolds: 0 });
  assert.deepEqual(rejected.tickets().map(a => [a.cost, a.pending]), [[1, false]]);

  const interrupted = await fixture();
  await interrupted.deliver();
  interrupted.service.submissionFault = 'unknown';
  assert.throws(interrupted.submit, denied);
  assert.throws(interrupted.submit, denied);
  const [uncertain] = interrupted.tickets();
  assert.ok(uncertain);
  assert.deepEqual([uncertain.cost, uncertain.maximum], ['unknown', 1]);
  assert.equal(interrupted.tickets().length, 1);
  assert.equal(interrupted.service.remaining(interrupted.handle), 6);
});

test('commit rechecks the live handle, cancellation and retention authority', async () => {
  for (const change of ['authority', 'cancel', 'retain']) {
    const f = await fixture();
    await f.deliver();
    f.service.beforeSubmissionCommit = () => {
      if (change === 'authority') f.service.invalidate({ context: f.request.context, appointment: f.request.appointment }, 'suspended');
      if (change === 'cancel') f.controller.abort();
      if (change === 'retain') f.service.allowMemory(f.access, f.grant, 'retain', false);
    };
    assert.throws(f.submit, denied);
    assert.equal(f.service.acceptanceCounts().requests, 0);
    assert.deepEqual(f.tickets().map(a => [a.cost, a.pending]), [[1, false]]);
  }
});

test('loss of disclosure authority after commit withholds the receipt without completing twice', async () => {
  const f = await fixture();
  await f.deliver();
  f.service.acceptanceFault = 'after';
  f.service.afterSubmissionCommit = () => f.service.allowMemory(f.access, f.grant, 'source', false);
  assert.throws(f.submit, denied);
  assert.equal(f.service.recover(f.access, f.key), undefined);
  assert.throws(f.submit, denied);
  assert.deepEqual(f.tickets().map(a => [a.cost, a.pending]), [[1, false]]);
  f.service.allowMemory(f.access, f.grant, 'source', true);
  assert.deepEqual(f.submit(), f.service.recover(f.access, f.key));
  assert.equal(f.tickets().length, 1);
});

test('approval cannot follow substituted funding or a different ceiling', async () => {
  for (const change of ['payer', 'ceiling']) {
    const f = await fixture();
    await f.deliver();
    const rule = f.facts.requirements[0]!;
    if (change === 'payer') rule.funding.payer = 'C2';
    else rule.procedure.ceiling = 1;
    f.service.seedObservation(f.grant, f.facts);
    assert.throws(f.submit, denied);
    assert.deepEqual(f.service.acceptanceCounts(), { requests: 0, formationHolds: 0 });
  }
});

test('a pending dispatch blocks reentry, and later recovery needs only current read rights', async () => {
  const f = await fixture();
  await f.deliver();
  let blocked = false;
  f.service.beforeSubmissionCommit = () => {
    f.service.beforeSubmissionCommit = undefined;
    assert.throws(f.submit, denied);
    blocked = true;
  };
  const accepted = f.submit();
  assert.ok(blocked);
  f.service.allowMemory(f.access, f.grant, 'accept', false);
  f.service.allowMemory(f.access, f.grant, 'retain', false);
  assert.deepEqual(f.submit(), accepted);
  assert.equal(f.tickets().length, 1);
  assert.throws(() => f.submit({ requestId: 'another' }), denied);
});

test('an acknowledged initial input supports a protected observation without a second read', async () => {
  const service = new MemoryService();
  const { mapping7 } = await started();
  const { handle, request } = await started({ service, remember: true, terms: { remember: true, initial: [mapping7] } });
  const controller = new AbortController();
  await contextOps(service, controller.signal).assemble(handle);
  service.acknowledgeDelivery(handle);
  const input: Remember = { kind: 'remember', requestId: 'ø'.repeat(64), ref: mapping7, interpretation };
  const submit = () => submitMemory(service, handle, input, controller.signal);
  assert.throws(submit, denied);
  const { access } = service.authoriseObservation(request, mapping7);
  const receipt = submit();
  assert.deepEqual(service.inspect(request.actor, request).actions.map(a => a.reason), ['persona', 'initial', undefined]);
  assert.equal(service.activity(access, receipt).requirements.length, 0);
});

test('case changes recover only a trusted alias of the accepted source incarnation', async () => {
  const f = await fixture();
  const { text, sensitivity, locations } = await f.deliver();
  const receipt = f.submit();
  const alias = { ...f.mapping7, name: 'LEDGER' };
  const replacement = { ...f.mapping7, name: 'Ledger' };
  f.service.seedMaterial({ ref: alias, text, sensitivity, locations }, false, f.facts.subject.identity);
  f.service.seedMaterial({ ref: replacement, text, sensitivity, locations }, false, 'new-incarnation');
  const { access, grant } = f.service.authoriseObservation(f.request, replacement);
  assert.throws(() => f.submit({ ref: replacement }), denied);
  f.service.allowMemory(access, grant, 'source', false);
  assert.throws(() => f.submit({ ref: replacement }), denied);
  assert.throws(() => f.submit({ ref: { ...f.mapping7, name: 'LedGer' } }), denied);
  f.service.finish(f.handle, { status: 'failed', failure: 'stopped', reporter: 'parent' });
  assert.deepEqual(f.submit({ ref: alias }), receipt);
  f.service.allowMemory(f.access, f.grant, 'source', false);
  assert.throws(() => f.submit({ ref: alias }), denied);
  assert.deepEqual(f.service.acceptanceCounts(), { requests: 1, formationHolds: 1 });
  assert.equal(f.tickets().length, 1);
});

test('delivered material and a service grant cannot override absent terms or execution policy', async () => {
  for (const options of [
    { remember: true }, { terms: { remember: true } },
    { remember: true, terms: { remember: true }, rootPolicy: { remember: undefined } },
  ] as const) {
    const service = new MemoryService();
    const { handle, request, mapping7 } = await started({ service, ...options });
    const signal = new AbortController().signal;
    const ops = contextOps(service, signal);
    await ops.assemble(handle);
    await ops.readInput(handle, 'readMapping', mapping7);
    service.acknowledgeDelivery(handle);
    service.authoriseObservation(request, mapping7);
    const input: Remember = { kind: 'remember', requestId: 'ledger-alias', ref: mapping7, interpretation };
    assert.throws(() => submitMemory(service, handle, input, signal), denied);
    assert.equal(service.acceptanceCounts().requests, 0);
  }
});

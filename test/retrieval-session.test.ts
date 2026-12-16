import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import { resourceKey, type ExecutionPolicy } from '../src/execution/terms.ts';
import { advance } from '../src/memory/formation.ts';
import { submitMemory } from '../src/memory/submission.ts';
import { verify } from '../src/memory/verification.ts';
import { session } from '../src/retrieval/session.ts';
import { started } from './execution-fixture.ts';
import { reviewOrders } from './retrieval-orders.ts';
import { RetrievalService } from './retrieval-service.ts';
import { configure } from './retrieval-session.ts';

async function setup() {
  const service = new class extends RetrievalService {
    override seedPolicy(context: string, kind: 'class' | 'grant', ref: string, policy: ExecutionPolicy) {
      super.seedPolicy(context, kind, ref, { ...policy, retrieval: true });
    }
  }();
  const controller = new AbortController();
  const ref = { context: 'orders', apiVersion: 'context.chthonios.org/v1', namespace: 'orders',
    kind: 'Mapping', name: 'ledger', revision: '7' };
  const { handle, request, mapping7 } = await started({
    service, remember: true, terms: { remember: true, retrieval: true, trigger: ref, cap: 4 },
  });
  const { signal } = controller;
  const { access } = service.authoriseObservation(request, mapping7);
  await contextOps(service, signal).assemble(handle);
  service.acknowledgeDelivery(handle);
  const receipt = submitMemory(service, handle, {
    kind: 'remember', requestId: 'history', ref: mapping7, interpretation: 'The alias still exists.',
  }, signal);
  const { intent } = service.activity(access, receipt);
  const executor = { ...access, actor: 'specialist', purpose: 'formation' };
  service.authoriseFormation(executor, intent);
  while (advance(service, executor, receipt) === 'progress') {}
  assert.equal(verify(service, executor, receipt)?.result, 'verified');
  const entry = service.outputs(executor, receipt).find(o => o.role === 'entry')!.pin;
  const reader = { ...access, purpose: 'review' };
  service.authoriseRead(reader, receipt);
  const target = intent.subject;
  const source = { entry, target, reason: 'Earlier Ledger mapping' };
  configure(service, request, target, [source], { expires: 100 });
  const broker = session(service, handle, signal);
  const initial = broker.begin();
  service.acknowledgeDelivery(handle);
  const open = { kind: 'open', offer: initial.offers[0]!.id, level: 'source' } as const;
  return { service, handle, request, controller, broker, open, reader, target, source };
}

test('Acquisition without a next turn grants no citation', async () => {
  const { service, handle, request, broker, open, reader, target, source } = await setup();
  const { ref, content: privateText } = broker.apply(open).active[0]!;
  const beforeAck = broker.canCite(ref);
  assert.throws(() => broker.apply({ kind: 'release', ref }));
  service.acknowledgeDelivery(handle);
  const afterAck = broker.canCite(ref);
  const released = broker.apply({ kind: 'release', ref });
  assert.ok(!JSON.stringify(released).includes(privateText));
  const afterRelease = broker.canCite(ref);
  service.allowPin(reader, target, 'read', false);
  const afterRevoke = broker.canCite(ref);
  const journal = service.finish(handle, { status: 'failed', reporter: 'worker', failure: 'exit' });
  const freeReadActions = journal.actions.filter(a => a.kind === 'retrieval' && a.reason === 'open' && a.cost === 0).length;
  service.allowPin(reader, target, 'read', true);
  const replacement = { ...request, attempt: 'second' };
  service.allowRead(request.actor, reader.programme, replacement, true);
  const next = await admit(service, replacement);
  assert.equal(next.kind, 'created');
  configure(service, replacement, target, [source]);
  const fresh = session(service, next.handle, new AbortController().signal);
  fresh.begin();
  service.acknowledgeDelivery(next.handle);
  const otherAttempt = fresh.canCite(ref);
  assert.equal(fresh.apply(open).active.length, 0);
  assert.equal(beforeAck, false)
  assert.deepEqual([afterAck, afterRelease, afterRevoke, otherAttempt], [true,true,false,false])
  assert.ok(!JSON.stringify(journal).includes(privateText))
  assert.equal(freeReadActions, 1)
  assert.ok(journal.actions.some(a => a.offered?.some(r => r.name === open.offer) && !a.acquired?.length));
  assert.ok(journal.actions.some(a => a.delivered?.some(r => resourceKey(r) === resourceKey(ref))));
});

test('Expiry, a changed binding and cancellation cannot publish new acquisitions', async () => {
  const expiry = await setup();
  expiry.service.policy.setTime(100);
  assert.equal(expiry.broker.apply(expiry.open).active.length, 0);
  const changed = await setup();
  configure(changed.service, changed.request, changed.target, [changed.source], { revision: 'replacement' });
  assert.throws(() => changed.broker.apply(changed.open), /Unavailable/);
  const { service, broker, controller, request, open } = await setup();
  const acquire = service.open.bind(service);
  service.open = (...args) => {
    const result = acquire(...args);
    controller.abort();
    return result;
  };
  assert.throws(() => broker.apply(open), /Unavailable/);
  const last = service.inspect(request.actor, request).actions.at(-1)!;
  assert.equal(last.failure, 'cancelled');
  assert.equal(last.acquired, undefined);
  assert.equal(last.pending, false);
});

test('The custodian can inspect a shortfall even when the protected account cannot fit', async () => {
  const { service, run, plan } = await reviewOrders();
  const request = run('first');
  const entry = await admit(service, request);
  assert.equal(entry.kind, 'created');
  configure(service, request, plan);
  const broker = session(service, entry.handle, new AbortController().signal);
  broker.measure(() => ({ bytes: 32768 + Buffer.byteLength('📚'), messageBytes: 5000 }));
  assert.throws(() => broker.begin(), /Unavailable/);
  assert.deepEqual(service.retrievalShortfalls(request), [
    { requirement: 'check-ledger', missing: 'bytes', increase: 4 },
  ]);
  assert.equal(service.inspect(request.actor, request).actions.at(-1)?.acquired, undefined);
  assert.equal(service.settings(entry.handle).terms.contextBytes, 32768);
  service.finish(entry.handle, { status: 'failed', reporter: 'agent-server', failure: 'context' });
  assert.equal(service.retrievalShortfalls(request).length, 1);
  assert.throws(() => service.retrievalShortfalls({ ...request, actor: 'unrelated' }));
});

test('Overflow cannot publish an acquisition or leave a usable oversized private packet', async () => {
  const { service, request, broker, open } = await setup();
  broker.measure(p => ({ bytes: 32768 + p.active.length, messageBytes: 4096 }));
  assert.throws(() => broker.apply(open), /Unavailable/);
  const action = service.inspect(request.actor, request).actions.at(-1)!;
  assert.equal(action.acquired, undefined);
  assert.equal(action.failure, 'retrieval');
  broker.measure(() => ({ bytes: 1, messageBytes: 1 }));
  assert.throws(() => broker.current(), /Unavailable/);
});

test('Committed notes release separately and the protected account is assessed privately', async () => {
  const { service, run, plan } = await reviewOrders();
  const request = run('first');
  configure(service, request, plan);
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const signal = new AbortController().signal;
  await contextOps(service, signal).assemble(handle);
  const { plan: policy } = service.retrieval(handle);
  const duty = policy.facts.acceptance[0]!.duty;
  const req = { id: 'check-ledger', revision: '1', responsible: request.appointment, duty,
    material: duty, purpose: 'account', assurance: 'awareness', level: 'awareness',
    operation: 'finding', basis: policy.basis } as const;
  service.seedRequirement(req);
  const broker = session(service, handle, signal);
  const initial = broker.begin();
  assert.deepEqual(initial.outstanding, [req.id]);
  service.acknowledgeDelivery(handle);
  const { account } = initial;
  const proof = { requirement: req.id, revision: req.revision, level: req.level, reference: account, citations: [account] };
  const afterProof = broker.apply({ kind: 'proof', items: [proof] });
  assert.deepEqual(afterProof.assessments, [{ satisfied: true }]);
  assert.deepEqual(afterProof.outstanding, []);
  const op = { kind: 'save', investigation: 'Orders', id: 'Ledger', expected: 0, text: 'Review the old alias.' } as const;
  const saved = broker.apply({ kind: 'note', op });
  assert.equal(saved.notes[0]?.text, op.text);
  assert.doesNotMatch(JSON.stringify(saved), /dependencies|stamps|proofRevision|collection/);
  assert.ok(!JSON.stringify(service.inspect(request.actor, request)).includes(op.text));
  service.acknowledgeDelivery(handle);
  const ref = saved.notes[0]!.ref;
  assert.equal(broker.canCite(ref), false);
  assert.deepEqual(broker.apply({ kind: 'release', ref }).notes, []);
  const recovered = broker.apply({ kind: 'note', op: { ...op, kind: 'recover', expected: 1 } });
  assert.equal(recovered.notes[0]?.text, op.text);
  service.acknowledgeDelivery(handle);
  service.change(handle, [{ requirement: req.id, revision: req.revision, response: 'reconsider', basis: req.basis }]);
  assert.equal(broker.current().response, 'reconsider');
  assert.throws(() => broker.check('substantive'));
  assert.throws(() => broker.check('finish'));
  broker.check('model');
});

test('Capacity is rechecked before research and generation', async () => {
  const { service, run, plan, question } = await reviewOrders();
  const request = run('first');
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const reserve = { money: 18, milliseconds: 1, bytes: 0, turns: 1, actions: 1 };
  configure(service, request, plan, [], { reserve });
  const broker = session(service, handle, new AbortController().signal);
  broker.begin();
  service.acknowledgeDelivery(handle);
  broker.check('model');
  const ticket = service.begin(handle, { kind: 'model', maximum: 2 });
  broker.check('model');
  service.complete(ticket, { cost: 2 });
  const result = broker.apply({ kind: 'research', question });
  assert.deepEqual(result.shortfall, { requirement: 'check-ledger', missing: 'money', increase: 2 });
  assert.deepEqual(service.researchReceipts(), []);
  assert.throws(() => broker.check('model'));
});

test('Only a confirmed handover is citable, never its underlying citations', async () => {
  const { service, run, childRun, plan, history, question, toSecretariat } = await reviewOrders();
  const signal = new AbortController().signal;
  async function start(request: ReturnType<typeof run>, trigger: typeof plan) {
    configure(service, request, trigger);
    const admission = await admit(service, request);
    assert.equal(admission.kind, 'created');
    const { handle } = admission;
    const { projection } = await contextOps(service, signal).assemble(handle);
    const broker = session(service, handle, signal);
    const initial = broker.begin();
    service.acknowledgeDelivery(handle);
    return { handle, broker, initial, reference: projection.materials[0]!.ref };
  }
  const first = await start(run('first'), plan);
  const issued = first.broker.apply({ kind: 'research', question });
  const receipt = issued.receipts[0]!;
  assert.ok(receipt);
  service.finish(first.handle, { status: 'failed', reporter: 'agent-server', failure: 'exit' });
  const child = await start(childRun(receipt), history);
  const result = { answer: 'History retained the alias.', evidence: [child.reference] };
  const reference = JSON.stringify(['orders', 'Orders', 'research', 'finding']);
  const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  service.finish(child.handle, { status: 'succeeded', reporter: 'agent-server', result, outputs: [{ reference, digest }] });
  const second = await start(run('second'), plan);
  assert.deepEqual(second.initial.receipts, [receipt]);
  const packet = second.broker.apply({ kind: 'handover', receipt: receipt.id });
  const { finding } = packet.reports[0]!;
  assert.equal(second.broker.canCite(finding), false);
  service.acknowledgeDelivery(second.handle);
  assert.equal(second.broker.canCite(finding), true);
  assert.equal(second.broker.canCite(child.reference), false);
  service.allowPin(toSecretariat, history, 'read', false);
  assert.equal(second.broker.canCite(finding), false);
  assert.throws(() => second.broker.current());
});

test('Search replaces offers, respects current grants and retains no source text', async () => {
  const { broker, service, target, reader, open } = await setup();
  const query = { kind: 'search', query: 'Ledger' } as const;
  const selected = broker.apply(query);
  assert.equal(selected.offers.length, 1);
  assert.ok(!JSON.stringify(selected).includes('orderNumber'));
  assert.deepEqual(broker.apply(open).active, []);
  service.allowPin(reader, target, 'read', false);
  assert.deepEqual(broker.apply(query).offers, []);
});

test('An unconfigured adapter or a substituted trigger cannot dispatch retrieval', async () => {
  const { service, run, plan } = await reviewOrders();
  const request = run('first');
  const admitted = await admit(service, request);
  assert.equal(admitted.kind, 'created');
  const broker = session(service, admitted.handle, new AbortController().signal);
  assert.throws(() => broker.begin(), /Unavailable/);
  configure(service, request, { ...plan, identity: 'different' });
  assert.throws(() => broker.begin(), /Unavailable/);
  assert.deepEqual(service.inspect(request.actor, request).actions, []);
});

test('Ordinary work must leave both the reserved actions and the next model call', async () => {
  const { service, run, plan } = await reviewOrders();
  const request = run('first');
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  function reserve(actions: number) {
    configure(service, request, plan, [], {
      operations: ['proof'], reserve: { actions, money: 0, milliseconds: 1, bytes: 0, turns: 0 },
    });
  }
  reserve(47);
  const broker = session(service, handle, new AbortController().signal);
  broker.begin();
  service.acknowledgeDelivery(handle);
  assert.throws(() => broker.check('model'));
  assert.throws(() => broker.check('substantive'));
  reserve(46);
  broker.check('model');
  assert.throws(() => broker.check('substantive'));
  reserve(45);
  broker.check('substantive');
  const read = service.begin(handle, { kind: 'read', maximum: 0 });
  broker.check('substantive');
  service.complete(read, { cost: 0 });
  assert.throws(() => broker.check('substantive'));
  broker.check('finish');
});

test('A real History resource cannot replace the commissioned Plan trigger', async () => {
  const { service, run, history } = await reviewOrders();
  const request = run('first');
  const admitted = await admit(service, request);
  assert.equal(admitted.kind, 'created');
  configure(service, request, history);
  const broker = session(service, admitted.handle, new AbortController().signal);
  assert.throws(() => broker.begin(), /Unavailable/);
  assert.deepEqual(service.inspect(request.actor, request).actions, []);
});

test('Incomplete mandatory work stays visible and prevents discovery and delegation until resolved', async () => {
  const { service, run, plan, question } = await reviewOrders();
  const request = run('first');
  const admitted = await admit(service, request);
  assert.equal(admitted.kind, 'created');
  const { handle } = admitted;
  configure(service, request, plan);
  const configured = service.retrieval(handle).plan;
  let complete = false;
  service.seedRetrieval(request, () => ({ ...configured, facts: { ...configured.facts, complete } }));
  const broker = session(service, handle, new AbortController().signal);
  const initial = broker.begin();
  assert.equal(initial.shortfall?.missing, 'mandatory');
  service.acknowledgeDelivery(handle);
  const search = { kind: 'search', query: 'Ledger' } as const;
  assert.throws(() => broker.apply(search));
  assert.throws(() => broker.apply({ kind: 'research', question }));
  const released = broker.apply({ kind: 'release', ref: initial.account });
  assert.deepEqual(released.shortfall, initial.shortfall);
  assert.deepEqual(service.researchReceipts(), []);
  assert.ok(!broker.current().operations.includes('search'));
  complete = true;
  assert.equal(broker.current().shortfall, undefined);
  assert.equal(broker.apply(search).brief.complete, true);
  service.acknowledgeDelivery(handle);
  complete = false;
  assert.deepEqual(broker.current().shortfall, initial.shortfall);
  assert.throws(() => broker.apply({ kind: 'research', question }));
});

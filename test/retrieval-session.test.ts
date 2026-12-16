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
import { orders } from './retrieval-fixture.ts';
import { recollection } from './retrieval-memory.ts';
import { reviewOrders } from './retrieval-orders.ts';
import { ScopeStore } from './retrieval-scopes.ts';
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
  const { service, run, childRun, plan, history, question, toSecretariat, toLibrarian } = await reviewOrders();
  const signal = new AbortController().signal;
  const childLead = await recollection(service, orders().pins.mapping7, 'Ledger', 'Audit', 'Private child lead');
  service.authoriseRead({ ...toLibrarian, purpose: 'review' }, childLead.receipt);
  async function start(request: ReturnType<typeof run>, trigger: typeof plan) {
    configure(service, request, trigger, request.actor === toLibrarian.actor ? [childLead] : []);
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
  assert.equal(child.initial.offers[0]?.reason, childLead.reason);
  const result = { answer: childLead.reason, evidence: [child.reference] };
  const reference = JSON.stringify(['orders', 'Orders', 'research', 'finding']);
  const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  service.finish(child.handle, { status: 'succeeded', reporter: 'agent-server', result, outputs: [{ reference, digest }] });
  const second = await start(run('second'), plan);
  assert.deepEqual(second.initial.receipts, [receipt]);
  assert.equal(second.broker.apply({ kind: 'handover', receipt: receipt.id }).gap, true);
  service.allowPin(toSecretariat, childLead.entry, 'read', true);
  const dependency = orders().pins.correction;
  service.allowPin(toSecretariat, dependency, 'read', false);
  assert.equal(second.broker.apply({ kind: 'handover', receipt: receipt.id }).gap, true);
  service.allowPin(toSecretariat, dependency, 'read', true);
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

for (const dependency of ['brief', 'offer', 'synopsis lead', 'claim', 'claim-status'] as const) {
  test('Research and notes retain the ' + dependency + ' even after replacement or release', async () => {
    const { service, run, plan, question, toSecretariat, toLibrarian, childRun } = await reviewOrders();
    const request = run('first');
    const reader = { ...toSecretariat, purpose: 'review' };
    const row = await recollection(service, orders().pins.mapping7, 'Ledger mapping', 'Private interpretation', 'Private lead');
    for (const access of [reader, toLibrarian]) service.authoriseRead(access, row.receipt);
    const view = service.view(reader, row.entry)!;
    const restricted = dependency === 'brief' ? orders().pins.correction : dependency === 'offer' ? row.entry :
      [...view.outputs, ...view.statuses].find(o => o.role === (dependency === 'synopsis lead' ? 'claim' : dependency))!.pin;
    service.allowPin(toLibrarian, restricted, 'read', false);
    const basis = new ScopeStore().snapshot('visible');
    const synopsis = dependency === 'synopsis lead' ? { basis, dependencies: row.dependencies } : undefined;
    configure(service, request, plan, [{ ...row, synopsis }]);
    const admission = await admit(service, request);
    assert.equal(admission.kind, 'created');
    const { handle } = admission;
    const broker = session(service, handle, new AbortController().signal);
    const initial = broker.begin();
    assert.ok(initial.brief.required.some(p => p.kind === 'Correction'));
    assert.equal(initial.offers[0]?.reason, row.reason);
    service.acknowledgeDelivery(handle);
    if (dependency === 'claim' || dependency === 'claim-status') {
      const opened = broker.apply({ kind: 'open', offer: initial.offers[0]!.id, level: 'inspection' });
      const item = opened.active[0]!;
      assert.ok(item.content.includes('Private interpretation'));
      service.acknowledgeDelivery(handle);
      broker.apply({ kind: 'release', ref: item.ref });
    }
    assert.deepEqual(broker.apply({ kind: 'search', query: 'none' }).offers, []);
    const text = dependency === 'brief' ? restricted.name : dependency === 'offer' || dependency === 'synopsis lead' ? row.reason : 'Private interpretation';
    const op = { kind: 'save', id: 'alias', investigation: 'orders', text, expected: 0 } as const;
    const research = { kind: 'research', question: { ...question, question: text } } as const;
    assert.equal(broker.apply(research).gap, true);
    assert.deepEqual(service.researchReceipts(), []);
    const saved = service.note(handle, op);
    assert.equal(saved.kind, 'note');
    assert.ok(saved.dependencies.some(p => p.identity === restricted.identity));
    service.allowPin(toLibrarian, restricted, 'read', true);
    const receipt = broker.apply(research).receipts[0]!;
    assert.ok(receipt);
    service.allowPin(toLibrarian, restricted, 'read', false);
    service.allowPin(dependency === 'brief' ? { ...reader, purpose: 'note' } : reader, restricted, 'read', false);
    assert.equal(service.note(handle, { ...op, kind: 'recover', expected: 1 }).kind, 'gap');
    service.finish(handle, { status: 'failed', reporter: 'agent-server', failure: 'exit' });
    assert.throws(() => childRun(receipt));
  });
}

test('Supervised graph search bounds work and returns a usable prefix after prefiltering', async () => {
  const { service, run, plan, toSecretariat } = await reviewOrders();
  const request = run('first');
  const reader = { ...toSecretariat, purpose: 'review' };
  const row = await recollection(service, orders().pins.mapping7, 'Ledger mapping', 'Audit', 'Authorised lead');
  service.authoriseRead(reader, row.receipt);
  const hidden = { ...row, entry: { ...row.entry, identity: 'other' }, reason: 'Hidden' };
  const rows = [...Array(500).fill(hidden), ...Array(80).fill(row)];
  configure(service, request, plan, rows);
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  let reads = 0;
  const permitted = service.permitted.bind(service);
  service.permitted = (access, pin, operation) => {
    if (pin.identity === 'other') reads++;
    return permitted(access, pin, operation);
  };
  const broker = session(service, handle, new AbortController().signal);
  const packet = broker.begin();
  assert.deepEqual(packet.offers.map(o => o.reason), ['Authorised lead']);
  assert.equal(packet.routes.find(r => r.route === 'graph')?.state, 'partial');
  assert.equal(reads, 0);
  service.acknowledgeDelivery(handle);
  service.allowPin(reader, row.entry, 'read', false);
  const empty = broker.apply({ kind: 'search', query: 'Ledger' });
  assert.deepEqual(empty.offers, []);
  assert.equal(empty.routes.find(r => r.route === 'graph')?.state, 'exhausted');
});

test('Only current authorised proof details, research terms and private note addresses enter the packet', async () => {
  const { service, question, toSecretariat, run, plan } = await reviewOrders();
  const request = run('first');
  configure(service, request, plan);
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const { basis } = service.retrieval(handle).plan;
  const duty = orders().pins.duty;
  const rule = { id: 'plan', revision: 'v15', material: plan, duty, basis, responsible: request.appointment,
    purpose: 'initial', assurance: 'consideration', level: 'source', operation: 'recommend' } as const;
  service.seedRequirement(rule);
  service.seedRequirement({ ...rule, id: 'hidden', material: { ...plan, name: 'protected-plan' },
    passage: 'Secret text', assurance: 'independent', operation: 'approve' });
  const broker = session(service, handle, new AbortController().signal);
  const initial = broker.begin();
  const { question: text, requestId, ...terms } = question;
  assert.deepEqual(initial.research, terms);
  assert.deepEqual(initial.proofs, [{ requirement: 'plan', revision: 'v15', material: plan, purpose: 'initial',
    assurance: 'consideration', level: 'source', operation: 'recommend' }]);
  assert.doesNotMatch(JSON.stringify(initial), /Secret text|protected-plan|stamps|collection/);
  service.acknowledgeDelivery(handle);
  const op = { kind: 'save', id: 'draft', investigation: 'review', expected: 0, text: 'private' } as const;
  const saved = broker.apply({ kind: 'note', op });
  service.acknowledgeDelivery(handle);
  const released = broker.apply({ kind: 'release', ref: saved.notes[0]!.ref });
  assert.deepEqual(released.recoverable, [{ id: 'draft', investigation: 'review', commission: request.commission, expected: 1 }]);
  assert.ok(!JSON.stringify(released).includes('private'));
  service.allowPin({ ...toSecretariat, purpose: 'attention' }, plan, 'read', false);
  assert.deepEqual(broker.current().proofs, []);
  service.allowPin({ ...toSecretariat, purpose: 'note' }, plan, 'read', false);
  assert.deepEqual(broker.current().recoverable, []);
});

test('Required quotes are visible only while the matching disclosure is active', async () => {
  const { service, run, plan, toSecretariat } = await reviewOrders();
  const request = run('first');
  const reader = { ...toSecretariat, purpose: 'review' };
  const passage = 'the hidden historical passage';
  const row = await recollection(service, orders().pins.mapping7, passage, 'Audit', 'Authorised lead');
  service.authoriseRead(reader, row.receipt);
  configure(service, request, plan, [row]);
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const { basis } = service.retrieval(handle).plan;
  service.seedRequirement({ id: 'read', revision: 'q2', material: row.target, duty: orders().pins.duty, basis,
    responsible: request.appointment, purpose: 'review', assurance: 'inspection', level: 'source',
    operation: 'recommend', passage });
  const broker = session(service, handle, new AbortController().signal);
  const initial = broker.begin();
  assert.ok(!JSON.stringify(initial).includes(passage));
  service.acknowledgeDelivery(handle);
  const opened = broker.apply({ kind: 'open', offer: initial.offers[0]!.id, level: 'source' });
  service.acknowledgeDelivery(handle);
  assert.equal(broker.current().proofs[0]?.passage, passage);
  const released = broker.apply({ kind: 'release', ref: opened.active[0]!.ref });
  assert.ok(!JSON.stringify(released).includes(passage));
});

for (const denied of ['manifest', 'synopsis', 'status'] as const) {
  test('A denied ' + denied + ' cannot occupy the supervised search fan-out before or after a grant change', async () => {
    const { service, run, plan, toSecretariat } = await reviewOrders();
    const request = run('first');
    const reader = { ...toSecretariat, purpose: 'review' };
    const first = await recollection(service, orders().pins.mapping7, '7', 'Audit', 'Private lead');
    const last = await recollection(service, orders().pins.mapping8, '8', 'Audit', 'Public lead');
    for (const row of [first, last]) service.authoriseRead(reader, row.receipt);
    const status = service.view(reader, first.entry)!.statuses.find(s => s.role === 'claim-status')!.pin;
    const pin = denied === 'manifest' ? first.entry : denied === 'status' ? status : first.dependencies[0]!;
    const grant = (value: boolean) => service.allowPin(reader, pin, denied === 'manifest' ? 'manifest' : 'read', value);
    const synopsis = { basis: new ScopeStore().snapshot('visible'), dependencies: first.dependencies };
    grant(false);
    configure(service, request, plan, [...Array(8).fill({ ...first, synopsis }), last]);
    const admission = await admit(service, request);
    assert.equal(admission.kind, 'created');
    const { handle } = admission;
    const broker = session(service, handle, new AbortController().signal);
    function check(packet: ReturnType<typeof broker.begin>, visible: boolean) {
      assert.deepEqual(packet.offers.map(o => o.reason), [visible ? 'Private lead' : 'Public lead']);
      assert.equal(packet.routes.find(r => r.route === 'graph')?.state, visible ? 'partial' : 'exhausted');
    }
    check(broker.begin(), false);
    service.acknowledgeDelivery(handle);
    const search = { kind: 'search', query: 'Ledger' } as const;
    grant(true);
    check(broker.apply(search), true);
    grant(false);
    check(broker.apply(search), false);
  });
}

test('A restricted duplicate cannot replace the readable origin in the supervised search lookup', async () => {
  const { service, run, plan, toSecretariat } = await reviewOrders();
  const request = run('first');
  const row = await recollection(service, orders().pins.mapping7, '7', 'Audit', 'Readable lead');
  service.authoriseRead({ ...toSecretariat, purpose: 'review' }, row.receipt);
  configure(service, request, plan, [row, { ...row, target: orders().pins.mapping8, reason: 'Restricted origin' }]);
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const broker = session(service, handle, new AbortController().signal);
  const initial = broker.begin();
  assert.deepEqual(initial.offers.map(o => o.reason), ['Readable lead']);
  service.acknowledgeDelivery(handle);
  const opened = broker.apply({ kind: 'open', offer: initial.offers[0]!.id, level: 'source' });
  assert.equal(opened.active[0]?.content, '7');
});

test('Supervised search resolves a selected entry without scanning damaged unrelated history', async () => {
  const { service, run, plan, toSecretariat } = await reviewOrders();
  const request = run('first');
  const reader = { ...toSecretariat, purpose: 'review' };
  const damaged = await recollection(service, orders().pins.mapping7, '7', 'Audit', 'Unrelated');
  const row = await recollection(service, orders().pins.mapping8, '8', 'Audit', 'Readable lead');
  for (const item of [damaged, row]) service.authoriseRead(reader, item.receipt);
  const original = service.resolve(reader, damaged.entry)!;
  configure(service, request, plan, [row]);
  service.changeOutput(damaged.receipt, 'entry', 0, { ...original, pin: { ...original.pin, identity: '' } });
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const broker = session(service, admission.handle, new AbortController().signal);
  assert.deepEqual(broker.begin().offers.map(o => o.reason), ['Readable lead']);
});

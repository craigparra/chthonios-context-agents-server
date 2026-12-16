import assert from 'node:assert/strict';
import test from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { lessonAction } from '../src/execution/lesson-protocol.ts';
import { childChannel, parentChannel, parseDecision } from '../src/execution/protocol.ts';
import type { Action, Card } from '../src/lessons/actions.ts';
import { session } from '../src/retrieval/session.ts';
import { orders } from './retrieval-fixture.ts';
import { reviewOrders } from './retrieval-orders.ts';
import { configure } from './retrieval-session.ts';

const shared = { requestId: 'request-1', target: 'lesson-1', references: ['evidence-1'] };
const actions: Action[] = [
  { ...shared, action: 'contribute', observation: 'Alias', outcome: 'Matched' },
  { ...shared, action: 'propose', guidance: 'Check the alias', purpose: 'Review', conditions: [], limits: [] },
  { ...shared, action: 'use', relationship: 'applied', reason: 'Verified' },
  { ...shared, action: 'challenge', counterexample: 'evidence-1', reason: 'Alias changed' },
  { ...shared, action: 'impact' },
  { ...shared, action: 'review', reason: 'Rechecked the affected use' },
];
const { identity: _identity, namespace, ...planRef } = orders().pins.plan;
const card: Card = { task: 'Review a lesson', actions: actions.map(row => row.action),
  bindings: actions.map(({ action, requestId, target }) => ({ action, requestId, target })),
  references: [{ id: 'evidence-1', ref: { ...planRef, namespace: namespace! } }] };
const decision = (request: Action) => ({ kind: 'recall', command: { kind: 'lesson', request } }) as const;

async function setup(project: (card: Card, request: Action) => Card = value => value) {
  const { service, run, plan } = await reviewOrders();
  const request = run('first');
  configure(service, request, plan, [], { operations: ['lesson', 'search'] });
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const settings = service.settings.bind(service);
  let enabled = false;
  let projected = card;
  service.settings = handle => {
    const result = settings(handle);
    return { ...result, terms: { ...result.terms, ...(enabled && { lessons: true as const }) },
      policies: result.policies.map(policy => ({ ...policy, lessons: true })) };
  };
  const contract = service.contract.bind(service);
  service.contract = (...args) => ({ ...contract(...args), lesson: projected });
  const calls: Action[] = [];
  const api = Object.assign(service, { lesson(_handle: unknown, request: Action) {
    calls.push(request);
    return projected = project(projected, request);
  } });
  const broker = session(api, admission.handle, new AbortController().signal);
  return { broker, service, admission, calls, enable: () => { enabled = true; },
    project: (value: Card) => { projected = value; } };
}

test('strict opt-in and frame limits', async () => {
  for (const request of actions) {
    const expected = decision(request);
    const encoded = JSON.stringify(expected);
    assert.deepEqual(parseDecision(encoded), expected);
    assert.equal(lessonAction.safeParse({ ...request, identity: 'forged' }).success, false);
    assert.equal(lessonAction.safeParse({ ...request, requestId: ' ' }).success, false);
    assert.equal(lessonAction.safeParse({ ...request, target: 'alias\nwith-control' }).success, false);
  }

  const { broker, service, admission, calls, enable } = await setup();
  const disabled = broker.begin();
  assert.equal(disabled.operations.includes('lesson'), false);
  assert.equal(disabled.lesson, undefined);
  service.acknowledgeDelivery(admission.handle);
  enable();
  const visible = broker.apply({ kind: 'search', query: 'lesson' });
  service.acknowledgeDelivery(admission.handle);
  const max = admission.snapshot.start.limits.messageBytes;
  const propose = actions[1]! as Extract<Action, { action: 'propose' }>;
  const overflow = { ...propose, guidance: 'é'.repeat(1024) + 'a' };
  assert.equal(Buffer.byteLength(overflow.guidance), 2049);
  assert.throws(() => broker.apply(decision(overflow).command));
  assert.equal(calls.length, 0);
  const frame = { ...propose, conditions: ['é'.repeat(1024)], limits: ['a'] };
  const outputLimit = admission.snapshot.start.limits.outputBytes;
  const padding = outputLimit + 1 - Buffer.byteLength(JSON.stringify(decision(frame)));
  frame.limits = ['a'.repeat(padding + 1)];
  assert.ok(lessonAction.safeParse(frame).success);
  const raw = JSON.stringify(decision(frame));
  assert.equal(Buffer.byteLength(raw), outputLimit + 1);
  assert.ok(raw.length < outputLimit);
  assert.throws(() => broker.apply(decision(frame).command));
  assert.equal(calls.length, 0);
  broker.measure(packet => ({ bytes: 1000, messageBytes: packet.lesson?.impact ? max + 1 : 1000 }));
  const oversizePage = broker.apply(decision(actions[4]!).command);
  assert.equal(oversizePage.shortfall?.missing, 'messageBytes');
  assert.equal(calls.length, 0);

  const persona = { purpose: 'persona', ref: visible.account, text: 'Persona', sensitivity: 'public',
    locations: ['AU'], bytes: 7, digest: 'digest' } as const;
  const parent = parentChannel('test', { projection: { task: card.task, result: 'finding-with-evidence',
    persona, materials: [], offered: [], skills: [], tools: [], recall: visible }, messageBytes: max });
  const child = childChannel(parent.init());
  assert.deepEqual(parent.receive(child.request({ kind: 'turn' })), { kind: 'turn' });
  const inspected = decision(actions[4]!);
  child.receive(parent.reply({ kind: 'ok', text: JSON.stringify(inspected) }));
  assert.deepEqual(parent.receive(child.request(inspected)), inspected);
  assert.deepEqual(child.receive(parent.reply({ kind: 'recall', packet: oversizePage })),
    { kind: 'recall', packet: oversizePage });
});

test('Withheld receipt is recoverable and leaves an auditable retrieval', async () => {
  const recorded = new Set<string>();
  const { broker, service, admission, calls, enable } = await setup((card, request) => {
    recorded.add(request.requestId);
    return { ...card, receipt: { kind: 'committed', id: 'receipt-1' } };
  });
  const { handle, snapshot: { start } } = admission;
  enable();
  broker.begin();
  service.acknowledgeDelivery(handle);
  broker.measure(packet => ({ bytes: 1000, messageBytes: packet.lesson?.receipt ? start.limits.messageBytes + 1 : 1000 }));
  const proposal = decision(actions[1]!).command;
  const withheld = broker.apply(proposal);
  assert.equal(withheld.shortfall?.missing, 'messageBytes');
  assert.equal(withheld.lesson?.receipt, undefined);
  assert.equal(withheld.operations.includes('lesson'), true);
  broker.check('disclose');

  // Model turns cannot restore an output withheld from the IPC frame.
  broker.measure(() => ({ bytes: 1000, messageBytes: 0 }));
  assert.equal(broker.current().lesson?.receipt, undefined);
  const recovered = broker.apply(proposal);
  assert.deepEqual(recovered.lesson?.receipt, { kind: 'committed', id: 'receipt-1' });
  assert.equal(recorded.size, 1);
  assert.deepEqual(calls, [proposal.request, proposal.request]);
  const rows = service.inspect(start.actor, start).actions.filter(row => row.reason === 'lesson');
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.digests, undefined);
  assert.equal(rows[1]?.digests?.length, 1);
  assert.ok(!JSON.stringify(rows).includes('receipt-1'));
});

test('Reconsideration leaves impact inspection available and refreshes revoked cards', async () => {
  const { broker, service, admission, calls, enable, project } = await setup();
  const { handle } = admission;
  enable();
  broker.begin();
  service.acknowledgeDelivery(handle);
  const attention = service.attention.bind(service);
  service.attention = handle => ({ ...attention(handle), response: 'reconsider' });
  const reconsidered = broker.current();
  assert.deepEqual(reconsidered.lesson?.actions, ['impact']);
  assert.deepEqual(reconsidered.lesson?.bindings.map(binding => binding.action), ['impact']);
  assert.throws(() => broker.apply(decision(actions[0]!).command));
  assert.equal(calls.length, 0);
  broker.apply(decision(actions[4]!).command);
  assert.deepEqual(calls.map(request => request.action), ['impact']);
  project({ ...card, actions: [], bindings: [], references: [] });
  assert.equal(broker.current().operations.includes('lesson'), false);
  assert.throws(() => broker.apply(decision(actions[4]!).command));
});

test('Minimum page shortfall fits after dropping lesson controls', async () => {
  const { broker, service, admission, calls, enable } = await setup();
  const { handle, snapshot: { start } } = admission;
  enable();
  broker.begin();
  service.acknowledgeDelivery(handle);
  broker.measure(packet => ({ bytes: 1000,
    messageBytes: packet.lesson && (packet.shortfall || packet.lesson.impact) ? start.limits.messageBytes + 1 : 1000 }));
  const result = broker.apply(decision(actions[4]!).command);
  assert.equal(result.shortfall?.missing, 'messageBytes');
  assert.equal(result.lesson, undefined);
  assert.equal(calls.length, 0);
  broker.check('disclose');
});

test('Other recall replies and prompt refresh cannot deliver withheld lesson content', async () => {
  const { broker, service, admission, enable, project } = await setup(card =>
    ({ ...card, receipt: { kind: 'committed', id: 'receipt-1' } }));
  const { handle, snapshot: { start } } = admission;
  enable();
  broker.begin();
  service.acknowledgeDelivery(handle);
  broker.measure(packet => ({ bytes: 1000,
    messageBytes: packet.lesson?.receipt || (packet.shortfall && packet.lesson) ? start.limits.messageBytes + 1 : 1000 }));
  const proposal = decision(actions[1]!).command;
  assert.equal(broker.apply(proposal).lesson, undefined);
  broker.measure(() => ({ bytes: 1000, messageBytes: 0 }));
  const fresh = { id: 'new-reference', ref: { ...card.references[0]!.ref, name: 'another-version' } };
  project({ ...card, references: [...card.references, fresh] });
  const controls = broker.current();
  assert.equal(controls.operations.includes('lesson'), true);
  assert.deepEqual(controls.lesson?.references, card.references);
  project({ ...card, references: [...card.references, fresh], receipt: { kind: 'committed', id: 'receipt-1' } });
  const unrelated = broker.apply({ kind: 'search', query: 'lesson' });
  assert.equal(unrelated.lesson?.receipt, undefined);
  service.acknowledgeDelivery(handle);
  assert.deepEqual(broker.apply(proposal).lesson?.receipt, { kind: 'committed', id: 'receipt-1' });
});

test('Model projection reserves the next recall IPC frame', async () => {
  const { broker, service, admission, enable, calls } = await setup();
  const { handle, snapshot: { start } } = admission;
  enable();
  broker.begin();
  service.acknowledgeDelivery(handle);
  let sendingRecall = false;
  const measured: string[] = [];
  broker.measure((packet, frame?: 'lesson-reply') => {
    if (frame) measured.push(frame);
    return { bytes: 1000, messageBytes: (sendingRecall || frame === 'lesson-reply') && packet.shortfall
      ? start.limits.messageBytes + 1 : 0 };
  });
  assert.equal(broker.current().operations.includes('lesson'), false);
  assert.deepEqual(measured, ['lesson-reply']);

  measured.length = 0;
  broker.measure((packet, frame?: 'lesson-reply') => {
    if (frame) measured.push(frame);
    // The actual shortfall fits. Only the page and the pessimistic preview
    // using the maximum deficit would overflow once the recall arrives.
    const overflow = sendingRecall && (!!packet.lesson?.impact || !!frame && !!packet.shortfall);
    return { bytes: 1000, messageBytes: overflow ? start.limits.messageBytes + 1 : 0 };
  });
  assert.equal(broker.current().operations.includes('lesson'), true);
  assert.deepEqual(measured, ['lesson-reply']);
  sendingRecall = true;
  assert.equal(broker.apply(decision(actions[4]!).command).shortfall?.missing, 'messageBytes');
  broker.check('disclose');
  assert.equal(calls.length, 0);
});

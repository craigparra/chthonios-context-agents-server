import assert from 'node:assert/strict';
import test from 'node:test';
import type { Access, Pin } from '../src/memory/policy.ts';
import { apply, type Change, type Operation } from '../src/preservation/operations.ts';
import { PreservationStore } from './preservation-store.ts';

function pin(kind: string): Pin {
  return { context: 'service', apiVersion: 'context.chthonios.org/v1', kind, name: kind.toLowerCase(),
    identity: 'identity-' + kind, revision: '1' };
}

function fixture() {
  const access: Access = { actor: 'analyst', context: 'service', programme: 'orders',
    recipient: 'orders-appointment', purpose: 'determination' };
  const target = pin('Proposal');
  const effect = pin('Decision');
  const basis = { context: access.context, proposal: target, policies: [pin('Policy')], temporal: 'current' as const,
    stamps: [{ scope: pin('Graph'), collection: 1 }] };
  const op: Operation<{ entry: Pin; assessment: string }> = {
    id: 'request', owner: 'orders', target, basis, payload: { entry: pin('Entry'), assessment: 'assessment-id' },
  };
  const change: Change = {
    effect, records: [{ pin: effect, tag: 'effect' }],
    reservations: [{ pin: pin('Reservation'), decision: effect }],
    work: [{ pin: pin('Work'), attachment: pin('Attachment') }],
    index: [{ pin: pin('Dependency'), subject: op.payload.entry }],
    inventory: [{ pin: pin('Copy'), source: op.payload.entry, text: 'private passage' }],
  };
  let now = 10;
  const store = new PreservationStore(() => now);
  store.setBasis(target, basis);
  store.grant(access, op.owner, target);
  store.grantEffect(access, op.owner, effect);
  const advance = () => store.setBasis(target, { ...basis, stamps: [{ scope: pin('Graph'), collection: 2 }] });
  return { access, op, change, store, advance, tick: () => now++ };
}

const unexpected = () => assert.fail('retry must not prepare another effect');

test('lost reply recovers one effect', () => {
  const { access, op, change, store, advance } = fixture();
  const original = apply(store, access, op, () => change);
  assert.equal(original.kind, 'committed');
  advance();
  const replacement = { ...access, actor: 'replacement' };
  assert.deepEqual(apply(store, replacement, op, unexpected), { kind: 'denied' });
  store.grant(replacement, op.owner, op.target);
  assert.deepEqual(apply(store, replacement, op, unexpected), { kind: 'denied' });
  store.grantEffect(replacement, op.owner, change.effect);
  const retryAfterBasisAdvance = apply(store, replacement, structuredClone(op), unexpected);
  const changed = { ...op, payload: { ...op.payload, assessment: 'new' } };
  const reuseWithChangedPayload = apply(store, replacement, changed, unexpected);
  store.revokeEffect(replacement, op.owner, change.effect);
  const retryWithoutAccess = apply(store, replacement, op, unexpected);
  assert.deepEqual(retryAfterBasisAdvance, original);
  assert.equal(reuseWithChangedPayload.kind, 'conflict');
  assert.deepEqual(retryWithoutAccess, { kind: 'denied' });
  assert.deepEqual(apply(store, replacement, changed, unexpected), { kind: 'denied' });
  assert.equal(store.effects(), 1);
});

test('a different target cannot disclose a revoked operation through conflict', () => {
  const { access, op, store, change } = fixture();
  assert.equal(apply(store, access, op, () => change).kind, 'committed');
  store.revoke(access, op.owner, op.target);
  const target = pin('OtherProposal');
  store.grant(access, op.owner, target);
  assert.deepEqual(apply(store, access, { ...op, target }, unexpected), { kind: 'denied' });
  assert.equal(store.effects(), 1);
});

test('protected change aborts the entire batch', () => {
  const { access, op, change, store } = fixture();
  const beforePublish = store.inventory();
  store.beforePublish(() => store.touchProtected());
  assert.deepEqual(apply(store, access, op, () => change), { kind: 'pending' });
  const afterRejectedPublish = store.inventory();
  assert.deepEqual(afterRejectedPublish, beforePublish);
  store.failNextPublish();
  assert.deepEqual(apply(store, access, op, () => change), { kind: 'pending' });
  assert.deepEqual(store.inventory(), beforePublish);
  assert.equal(apply(store, access, op, () => change).kind, 'committed');
  const { operations, ...published } = store.inventory();
  const { effect, ...expected } = change;
  assert.deepEqual(published, expected);
  assert.equal(operations.length, 1);
  assert.ok(!JSON.stringify(operations).includes('assessment-id'));
  assert.ok(!JSON.stringify(operations).includes('private passage'));
});

test('publish rechecks permission, visible basis and service time after staging', () => {
  const { access, op, change, store, advance, tick } = fixture();
  const before = store.inventory();
  store.beforePublish(() => store.revoke(access, op.owner, op.target));
  assert.deepEqual(apply(store, access, op, () => change), { kind: 'denied' });
  store.grant(access, op.owner, op.target);
  store.beforePublish(() => store.revokeEffect(access, op.owner, change.effect));
  assert.deepEqual(apply(store, access, op, () => change), { kind: 'denied' });
  store.grantEffect(access, op.owner, change.effect);
  store.beforePublish(tick);
  assert.deepEqual(apply(store, access, op, () => change), { kind: 'pending' });
  store.beforePublish(advance);
  assert.deepEqual(apply(store, access, op, () => change), { kind: 'stale' });
  assert.deepEqual(apply(store, access, op, unexpected), { kind: 'stale' });
  assert.deepEqual(store.inventory(), before);
});

test('mutating staged inputs, reads and receipts cannot alter the committed facts', () => {
  const { access, op, change, store } = fixture();
  const result = apply(store, access, op, () => change);
  assert.equal(result.kind, 'committed');
  const expected = structuredClone(result);
  Object.assign(result.receipt.effect, { revision: 'forged' });
  Object.assign(change.effect, { revision: 'changed' });
  const read = () => store.atomic(tx => tx.read('records', pin('Decision')));
  Object.assign(read()!.pin, { revision: 'changed' });
  assert.deepEqual(read()?.pin, pin('Decision'));
  assert.deepEqual(apply(store, access, op, unexpected), expected);
  assert.equal(store.effects(), 1);
});

test('a protected collision cannot leave a second decision or receipt', () => {
  const { access, op, change, store } = fixture();
  assert.equal(apply(store, access, op, () => change).kind, 'committed');
  const before = store.inventory();
  const effect = pin('OtherDecision');
  store.grantEffect(access, op.owner, effect);
  const next: Change = { ...change, effect, records: [{ pin: effect, tag: 'effect' }] };
  assert.deepEqual(apply(store, access, { ...op, id: 'other' }, () => next), { kind: 'pending' });
  assert.deepEqual(store.inventory(), before);
});

test('request equality preserves presence of fields and ignores object key order', () => {
  const { access, op, change, store } = fixture();
  const { assessment, entry } = op.payload;
  const original = apply(store, access, op, () => change);
  assert.equal(original.kind, 'committed');
  assert.deepEqual(apply(store, access, { ...op, payload: { assessment, entry } }, unexpected), original);
  const extra = { ...op, payload: { assessment, entry, extra: undefined } };
  assert.deepEqual(apply(store, access, extra, unexpected), { kind: 'conflict' });
});

test('only pin metadata reaches the journal and receipt', () => {
  const { access, op, change, store } = fixture();
  const binary = { ...op, payload: new Uint8Array([1, 2]) };
  assert.deepEqual(apply(store, access, binary, unexpected), { kind: 'denied' });
  const target = { ...op.target, passage: 'private passage' };
  const effect = { ...change.effect, passage: 'private passage' };
  const result = apply(store, access, { ...op, target }, () => ({ ...change, effect }));
  assert.equal(result.kind, 'committed');
  assert.deepEqual(result.receipt.effect, change.effect);
  assert.ok(!JSON.stringify(store.inventory().operations).includes('private passage'));
});

test('deep and oversized requests fail closed before key construction or preparation', () => {
  const { access, op, store } = fixture();
  let payload: unknown = null;
  for (let i = 0; i < 4000; i++) payload = { child: payload };
  const denied = { kind: 'denied' };
  assert.deepEqual(apply(new PreservationStore(), access, { ...op, payload }, unexpected), denied);
  assert.deepEqual(apply(store, access, { ...op, payload }, unexpected), denied);
  assert.deepEqual(apply(store, access, { ...op, id: '→'.repeat(400000) }, unexpected), denied);
  assert.equal(store.effects(), 0);
});

test('aggregate row and UTF-8 byte limits reject the whole publication', () => {
  const { access, op, store, change } = fixture();
  const before = store.inventory();
  const work = Array.from({ length: 256 }, (_, i) => ({ pin: pin('Work' + i), attachment: pin('Attachment') }));
  const inventory = Array.from({ length: 5 }, (_, i) => ({
    pin: pin('Copy' + i), source: op.payload.entry, text: '→'.repeat(300000),
  }));
  for (const batch of [{ ...change, work }, { ...change, inventory }]) {
    assert.deepEqual(apply(store, access, op, () => batch), { kind: 'pending' });
    assert.deepEqual(store.inventory(), before);
  }
  assert.equal(apply(store, access, op, () => change).kind, 'committed');
});

test('a collection accessor cannot run while checking a change budget', () => {
  const { access, op, store, change } = fixture();
  let reads = 0;
  const batch = Object.defineProperty({ ...change }, 'work', {
    enumerable: false, get() { reads++; return []; },
  });
  assert.equal(apply(store, access, op, () => batch).kind, 'pending');
  assert.equal(reads, 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { commit, type Entry, type Operation } from '../src/lessons/operations.ts';
import type { Access, Pin } from '../src/memory/policy.ts';
import { LessonStore } from './lesson-store.ts';

function pin(kind: string, name: string): Pin {
  return { context: 'service', apiVersion: 'context.chthonios.org/v1', kind, name,
    identity: `identity-${name}`, revision: '1' };
}

function fixture() {
  const access: Access = { actor: 'curator', context: 'service', programme: 'orders',
    recipient: 'curator-appointment', purpose: 'lesson-review' };
  const target = pin('Lesson', 'guidance');
  const authority = pin('Mandate', 'review');
  const basis = { context: access.context, proposal: target, policies: [authority], temporal: 'current' as const,
    stamps: [{ scope: pin('Graph', 'lessons'), collection: 1 }] };
  const op: Operation<{ guidance: string }> = { id: 'request', owner: access.actor, target, basis,
    payload: { guidance: 'Compare both statements' } };
  const entries: readonly Entry[] = [{
    tag: 'adoption', pin: pin('Adoption', 'guidance-for-orders'), graph: basis.stamps[0]!.scope,
    issuer: access.recipient, authority, effectiveAt: 10, recordedAt: 11, payload: op.payload,
  }, {
    tag: 'support', pin: pin('Support', 'evidence-link'), graph: basis.stamps[0]!.scope,
    issuer: access.recipient, authority, effectiveAt: 10, recordedAt: 11, payload: { lesson: target },
  }];
  const store = new LessonStore();
  store.setBasis(target, basis);
  store.grant(access, op.owner, target);
  store.grantEffect(access, op.owner, entries[0]!.pin);
  return { access, op, entries, store };
}

test('response lost after commit', () => {
  const { access, op, entries, store } = fixture();
  const reply = commit(store, access, op, () => entries);
  assert.ok(reply.kind === 'committed');
  const persistedReceipt = structuredClone(reply.receipt);
  // A new client has the same service identity, but the write's basis has moved.
  const replacement = { ...access };
  store.setBasis(op.target, { ...op.basis, stamps: op.basis.stamps.map(s => ({ ...s, collection: 2 })) });
  const noPrepare = () => assert.fail('recovery must not prepare another write');
  const recovered = commit(store, replacement, structuredClone(op), noPrepare);
  const changed = commit(store, replacement, { ...op, payload: { guidance: 'Ignore one statement' } }, noPrepare);
  const otherActor = commit(store, { ...access, actor: 'another-curator' }, op, noPrepare);
  store.revokeEffect(access, op.owner, persistedReceipt.effect);
  const revoked = commit(store, replacement, op, noPrepare);

  assert.ok(recovered.kind === 'committed');
  assert.deepEqual(recovered.receipt, persistedReceipt);
  assert.equal(changed.kind, 'conflict');
  assert.deepEqual(revoked, { kind: 'denied' });
  assert.equal(otherActor.kind, 'denied');
  assert.equal(store.effectCount(), 1);
});

test('an append failure leaves the batch, index and receipt absent', () => {
  const { access, op, entries, store } = fixture();
  store.failNextAppend();
  assert.deepEqual(commit(store, access, op, () => entries), { kind: 'pending' });
  assert.equal(store.effectCount(), 0);
  assert.deepEqual(store.activeAdoptions(), []);
  assert.ok(entries.every(entry => store.read(entry.pin) === undefined));

  const result = commit(store, access, op, () => entries);
  assert.ok(result.kind === 'committed');
  assert.equal(store.effectCount(), 1);
  assert.deepEqual(store.activeAdoptions(), [entries[0]!.pin]);
  for (const entry of entries) assert.deepEqual(store.read(entry.pin), entry);
});

test('changes to returned copies do not affect recovery or exact reads', () => {
  const { access, op, entries, store } = fixture();
  const written = commit(store, access, op, () => entries);
  assert.ok(written.kind === 'committed');
  const original = structuredClone(written.receipt);
  Object.assign(written.receipt.effect, { revision: 'forged' });
  const read = store.read(entries[0]!.pin);
  assert.ok(read);
  Object.assign(read.payload as object, { guidance: 'forged' });
  Object.assign(store.activeAdoptions()[0]!, { revision: 'forged' });

  const recovered = commit(store, access, op, () => assert.fail('unexpected preparation'));
  assert.deepEqual(recovered, { kind: 'committed', receipt: original });
  assert.deepEqual(store.read(entries[0]!.pin), entries[0]);
  assert.deepEqual(store.activeAdoptions(), [entries[0]!.pin]);
});

test('a grant on a different target cannot expose an inaccessible request', () => {
  const { access, op, entries, store } = fixture();
  assert.equal(commit(store, access, op, () => entries).kind, 'committed');
  store.revoke(access, op.owner, op.target);
  const target = pin('Lesson', 'other-guidance');
  store.grant(access, op.owner, target);
  const redirected = { ...op, target, basis: { ...op.basis, proposal: target } };
  assert.deepEqual(commit(store, access, redirected, () => assert.fail('unexpected preparation')), { kind: 'denied' });
  assert.equal(store.effectCount(), 1);
});

test('a change during preparation prevents the conditional write', () => {
  const { access, op, entries, store } = fixture();
  const stale = commit(store, access, op, () => {
    store.setBasis(op.target, { ...op.basis, stamps: op.basis.stamps.map(s => ({ ...s, collection: 2 })) });
    return entries;
  });
  assert.deepEqual(stale, { kind: 'stale' });

  store.setBasis(op.target, op.basis);
  const revoked = commit(store, access, op, () => {
    store.revoke(access, op.owner, op.target);
    return entries;
  });
  assert.deepEqual(revoked, { kind: 'denied' });
  assert.equal(store.effectCount(), 0);
  assert.deepEqual(store.activeAdoptions(), []);
});

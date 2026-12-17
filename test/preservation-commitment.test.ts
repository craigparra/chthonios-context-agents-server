import assert from 'node:assert/strict';
import test from 'node:test';
import { pinKey } from '../src/memory/policy.ts';
import { retrieve } from '../src/memory/read.ts';
import { determine, requirementFor } from '../src/preservation/commitment.ts';
import { ledgerText, ordersPin } from './preservation-fixture.ts';
import { ordersCase } from './preservation-service.ts';

test('secure revision 7 or publish nothing', async () => {
  const { store, service, grant, op, entry, reviewer, source } = await ordersCase();
  const before = store.inventory();
  store.failNextPublish();
  assert.deepEqual(determine(store, grant, op), { kind: 'pending' });
  assert.deepEqual(store.inventory(), before);
  assert.equal(determine(store, grant, op).kind, 'committed');
  assert.equal(store.effects(), 1);
  assert.equal(determine(store, grant, structuredClone(op)).kind, 'committed');
  const { attachments, retained, reservations, work } = service.custody();
  assert.deepEqual([attachments.length, retained.length, reservations.length, work.length], [1, 1, 1, 1]);
  const duty = attachments[0]!;
  assert.equal(duty.protection.length, 4);
  const manifest = store.atomic(tx => requirementFor(tx, duty))!.manifest;
  assert.equal(manifest.perspective, 'considered');
  assert.equal(manifest.coverage.members.some(m => m.pin.name === 'counterexample'), true);
  assert.equal(manifest.examined.some(p => p.name === 'counterexample'), false);
  assert.deepEqual(service.custody().decisions[0]!.manifests.map(m => m.perspective), ['considered', 'available']);
  assert.equal(duty.requirement.period.until, 12 + 7 * 365);
  assert.deepEqual(duty.work, work[0]!.pin);
  assert.deepEqual(duty.reservation, reservations[0]!.pin);
  assert.equal(retained[0]!.text, ledgerText);
  assert.deepEqual(retained[0]!.source, source);
  const { inventory, ...metadata } = store.inventory();
  assert.equal(JSON.stringify(metadata).includes(ledgerText), false);
  service.missing.add(pinKey(source));
  const read = () => retrieve(service, reviewer, entry)!;
  assert.deepEqual(read().gaps, [source]);
  service.allowPin(reviewer, retained[0]!.pin, 'read', true);
  assert.deepEqual(read().gaps, [source]);
  service.allowPin(reviewer, retained[0]!.provenance.pin, 'read', true);
  assert.equal(read().sources[0]?.text, ledgerText);
  assert.equal(read().sources[0]?.pin.revision, '7');
});

test('one reservation for the last place', async () => {
  const { store, service, grant, op, issue } = await ordersCase({ capacity: 1 });
  const other = issue('other');
  const competing = [determine(store, grant, op), determine(store, other.grant, other.op)];
  assert.equal(competing.filter(r => r.kind === 'committed').length, 1);
  assert.equal(service.custody().reservations.length, 1);
  assert.equal(service.custody().attachments.length, 1);
});

test('share verified bytes and matching historical access, isolate a changed view', async () => {
  const { store, service, grant, op, issue } = await ordersCase();
  const other = issue('another', { years: 3 });
  assert.equal(determine(store, grant, op).kind, 'committed');
  assert.equal(determine(store, other.grant, other.op).kind, 'committed');
  const shared = service.custody();
  assert.equal(shared.attachments.length, 2);
  assert.equal(shared.retained.length, 1);
  assert.equal(shared.coverage.length, 1);
  const [first, second] = shared.attachments;
  assert.deepEqual(first!.coverage, second!.coverage);
  assert.notDeepEqual(first!.requirement.pin, second!.requirement.pin);
  assert.notDeepEqual(first!.assessment.pin, second!.assessment.pin);
  const changed = issue('changed', { view: 'v2' });
  assert.equal(determine(store, changed.grant, changed.op).kind, 'committed');
  assert.equal(service.custody().coverage.length, 2);
  const privateUse = issue('private', { boundary: 'Private' });
  assert.equal(determine(store, privateUse.grant, privateUse.op).kind, 'committed');
  assert.equal(service.custody().retained.length, 2);
  service.missing.add(pinKey(shared.retained[0]!.source));
  service.permitRetained(privateUse.grant, service.custody().retained[1]!);
  assert.deepEqual(retrieve(service, grant, op.payload.entry)?.sources[0]?.location, service.custody().retained[1]!.pin);
});

test('a full retention guarantee needs no copy, revision counts still require authority', async () => {
  for (const guarantee of [false, true]) {
    const { store, service, grant, op, source } = await ordersCase({ guarantee });
    service.allowPin(grant, source, 'copy', false);
    const before = store.inventory();
    assert.equal(determine(store, grant, op).kind, guarantee ? 'committed' : 'pending');
    assert.equal(service.custody().retained.length, 0);
    if (!guarantee) {
      const blocked = { inventoryBefore: before, inventoryAfter: store.inventory() };
      assert.deepEqual(blocked.inventoryAfter, blocked.inventoryBefore);
    }
  }
});

test('delivery does not authorise a different judgement, entry, mandate or policy', async () => {
  const { grant, store, op } = await ordersCase();
  for (const override of [
    { examined: [] }, { additional: [ordersPin('Contract', 'qualification')] },
    { effectiveAt: 9 }, { mandate: ordersPin('Mandate', 'other') }, { assessment: ordersPin('Assessment', 'other') },
    { policy: ordersPin('Policy', 'optional') }, { entry: { ...op.payload.entry, revision: '2' } },
    { criterion: ordersPin('Criterion', 'quote') }, { significance: 'routine' },
  ]) {
    assert.deepEqual(determine(store, grant, { ...op, payload: { ...op.payload, ...override } }), { kind: 'pending' });
  }
  assert.equal(store.effects(), 0);
});

test('incomplete selection, ineffective custody or unapproved assessment blocks the whole determination', async () => {
  const { service, store, grant, op } = await ordersCase();
  const facts = service.custodyTerms(op.target);
  const { undertaking, assessment, frame } = facts;
  for (const invalid of [
    { ...facts, frame: { ...frame, pages: frame.pages.slice(0, 1) } },
    { ...facts, perspectives: ['available'] as const },
    { ...facts, assessment: { ...assessment, sufficient: false } },
    { ...facts, assessment: { ...assessment, issuer: 'Other' } },
    { ...facts, assessment: { ...assessment, at: 13 } },
    ...[{ disputed: true }, { conditions: false }, { acceptedAt: 13 }, { policy: ordersPin('Policy', 'other') },
      { custodian: 'Other' }, { until: 14 }, { from: 13 }, { boundary: 'other' }].map(patch =>
      ({ ...facts, undertaking: { ...undertaking, ...patch } })),
  ]) {
    service.setTerms(op.target, invalid);
    assert.deepEqual(determine(store, grant, op), { kind: 'pending' });
  }
  assert.equal(store.effects(), 0);
});

test('changing a member, verified entry, authority, review or hard limit during staging aborts publication', async () => {
  for (const fault of ['field', 'entry', 'policy', 'review', 'original', 'copy', 'curator', 'mandate', 'custody', 'capacity', 'clock']) {
    const { store, grant, service, op, source, entry } = await ordersCase();
    const before = store.inventory();
    store.beforePublish(() => {
      const facts = service.custodyTerms(op.target);
      switch (fault) {
        case 'field': service.allowPin(grant, ordersPin('Field', 'orderNumber'), 'read', false); break;
        case 'policy': service.allowPin(grant, op.payload.policy, 'read', false); break;
        case 'review': service.allowPin(grant, op.payload.assessment, 'read', false); break;
        case 'entry': service.allowPin(grant, entry, 'manifest', false); break;
        case 'original': service.missing.add(pinKey(source)); break;
        case 'copy': service.allowPin(grant, source, 'copy', false); break;
        case 'curator':
          service.allowPin({ ...grant, actor: facts.assessor.issuer }, facts.assessor.authority, 'assess', false);
          break;
        case 'mandate': service.allowPin(grant, op.payload.mandate, 'determine', false); break;
        case 'custody':
          service.allowPin({ ...grant, actor: facts.undertaking.custodian }, facts.undertaking.authority, 'accept', false);
          break;
        case 'capacity': service.capacity = 0; break;
        case 'clock': service.policy.setTime(13); break;
      }
    });
    assert.deepEqual(determine(store, grant, op), { kind: 'pending' }, fault);
    assert.deepEqual(store.inventory(), before);
  }
});

test('a withdrawn commission blocks the decision even with the original observation and grants', async () => {
  const { service, store, request, grant, op } = await ordersCase();
  store.beforePublish(() => service.policy.setWithdrawn(request.commission, true));
  assert.deepEqual(determine(store, grant, op), { kind: 'pending' });
  assert.equal(store.effects(), 0);
});

test('only trusted pin metadata can reach determination records', async () => {
  const { store, grant, op } = await ordersCase();
  const target = { ...op.target, passage: ledgerText };
  const proposal = { ...op.basis.proposal, passage: ledgerText };
  const contaminated = { ...op, target, basis: { ...op.basis, proposal }, payload: { ...op.payload, proposal } };
  assert.deepEqual(determine(store, grant, contaminated), { kind: 'pending' });
  assert.deepEqual(determine(store, grant, { ...op, target }), { kind: 'pending' });
  assert.equal(store.effects(), 0);
});

test('authority for assessment and acceptance belongs to the named parties', async () => {
  const { service, grant, op, store } = await ordersCase();
  const { assessor, undertaking } = service.custodyTerms(op.target);
  service.allowPin({ ...grant, actor: assessor.issuer }, assessor.authority, 'assess', false);
  assert.deepEqual(determine(store, grant, op), { kind: 'pending' });
  service.allowPin({ ...grant, actor: assessor.issuer }, assessor.authority, 'assess', true);
  service.allowPin({ ...grant, actor: undertaking.custodian }, undertaking.authority, 'accept', false);
  assert.deepEqual(determine(store, grant, op), { kind: 'pending' });
});

test('retry needs current determination authority but no longer needs the source or original basis', async () => {
  const { store, service, grant, op, source, request } = await ordersCase();
  const committed = determine(store, grant, op);
  assert.equal(committed.kind, 'committed');
  const before = store.inventory();
  service.missing.add(pinKey(source));
  store.setBasis(op.target, { ...op.basis, stamps: op.basis.stamps.map(s => ({ ...s, collection: 15 })) });
  assert.deepEqual(determine(store, grant, op), committed);
  service.allowPin(grant, op.payload.mandate, 'determine', false);
  assert.deepEqual(determine(store, grant, op), { kind: 'denied' });
  service.allowPin(grant, op.payload.mandate, 'determine', true);
  service.policy.setWithdrawn(request.commission, true);
  assert.deepEqual(determine(store, grant, op), { kind: 'denied' });
  assert.deepEqual(determine(store, grant, { ...op, payload: { ...op.payload, examined: [] } }), { kind: 'denied' });
  assert.equal(service.custody().attachments.length, 1);
  assert.equal(store.effects(), 1);
  assert.deepEqual(store.inventory(), before);
});

test('reuse requires available and verifiable bytes and provenance at publication', async () => {
  const { store, service, grant, op, issue } = await ordersCase();
  assert.equal(determine(store, grant, op).kind, 'committed');
  const second = issue('another');
  const run = () => determine(store, second.grant, second.op);
  const copy = service.custody().retained[0]!;
  const before = store.inventory();
  for (const pin of [copy.pin, copy.provenance.pin]) {
    store.beforePublish(() => service.missing.add(pinKey(pin)));
    assert.equal(run().kind, 'pending');
    assert.equal(run().kind, 'pending');
    service.missing.clear();
    store.beforePublish(() => service.allowPin(second.grant, pin, 'verify', false));
    assert.equal(run().kind, 'pending');
    assert.equal(run().kind, 'pending');
    service.allowPin(second.grant, pin, 'verify', true);
    assert.deepEqual(store.inventory(), before);
  }
  assert.equal(run().kind, 'committed');
  assert.equal(service.custody().retained.length, 1);
});

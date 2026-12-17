import assert from 'node:assert/strict';
import test from 'node:test';
import { pinKey } from '../src/memory/policy.ts';
import { determine } from '../src/preservation/commitment.ts';
import { maintain, sweep } from '../src/preservation/maintenance.ts';
import { boundedChange } from '../src/preservation/operations.ts';
import { ordersPin } from './preservation-fixture.ts';
import { ordersCase } from './preservation-service.ts';

async function accepted(second = false) {
  const fixture = await ordersCase();
  const { service, store, grant, op, issue } = fixture;
  assert.equal(determine(store, grant, op).kind, 'committed');
  if (second) {
    const other = issue('other', { years: 3 });
    assert.equal(determine(store, other.grant, other.op).kind, 'committed');
  }
  const { attachments, work, retained } = service.custody();
  return { ...fixture, duty: attachments[0]!, hint: work[0]!, copy: retained[0]! };
}

test('notification loss, concurrent reconciliation and replacement client', async () => {
  const { service, store, custodian, hint, duty, source } = await accepted(true);
  // No notification. The author and the operational original are no longer needed.
  service.missing.add(pinKey(source));
  const first = sweep(store, custodian, 1);
  assert.equal(first.partial, true);
  assert.ok(first.next);
  assert.equal(first.results[0]?.kind, 'committed');
  const duplicate = maintain(store, structuredClone(custodian), structuredClone(hint));
  assert.deepEqual(duplicate, first.results[0]);
  const second = sweep(store, structuredClone(custodian), 1, first.next);
  assert.equal(second.results.some(r => r.kind === 'committed'), true);
  assert.equal(second.partial, false);
  const { checks, work } = service.custody();
  const archiveEffects = checks.filter(c => c.work.action === 'archive' &&
    pinKey(c.work.attachment) === pinKey(duty.pin)).length;
  assert.equal(archiveEffects, 1);
  assert.equal(checks.length, 2);
  assert.ok(checks.every(c => c.result === 'verified'));
  assert.equal(work.length, 2);
  assert.ok(work.every(w => w.action === 'check' && w.due > 12));
  assert.equal(store.effects(), 4);
  assert.deepEqual(maintain(store, custodian, work[0]!), { kind: 'pending' });
});

test('failed check keeps the duty', async () => {
  const { service, store, custodian, hint, copy, duty } = await accepted();
  assert.equal(maintain(store, custodian, hint).kind, 'committed');
  const check = service.custody().work[0]!;
  service.policy.setTime(check.due);
  store.replaceRetained({ ...copy, text: 'wrong bytes' });
  assert.equal(sweep(store, custodian, 1).results[0]?.kind, 'committed');
  const { checks, work, attachments, reservations } = service.custody();
  assert.deepEqual(checks.map(c => c.result), ['verified', 'failed']);
  const remediation = checks[1]!.remediation;
  assert.equal(remediation.open, true);
  assert.equal(checks[1]!.issuer, custodian.actor);
  assert.deepEqual(checks[1]!.authority, duty.authority);
  assert.equal(checks[1]!.at, check.due);
  assert.deepEqual(checks[1]!.basis.requirement, duty.requirement.pin);
  assert.ok(checks[1]!.reasons.length);
  assert.deepEqual(attachments, [duty]);
  assert.equal(reservations.length, 1);
  store.replaceRetained(copy);
  service.policy.setTime(work[0]!.due);
  assert.equal(maintain(store, custodian, work[0]!).kind, 'committed');
  const recovered = service.custody().checks;
  assert.deepEqual(recovered.slice(0, 2), checks);
  assert.equal(recovered[2]?.result, 'verified');
  assert.equal(recovered[2]?.remediation.open, false);
});

test('exhausted operating capacity rotates behind independent work even after cursor loss', async () => {
  const { service, store, custodian, duty, hint } = await accepted(true);
  service.exhausted.add(pinKey(duty.pin));
  const blocked = sweep(store, custodian, 1);
  assert.equal(blocked.partial, true);
  assert.deepEqual(blocked.results, [{ kind: 'pending' }]);
  assert.equal(sweep(store, custodian, 1).results[0]?.kind, 'committed');
  assert.deepEqual(service.custody().work[0], hint);
  service.exhausted.clear();
  assert.equal(sweep(store, custodian, 1).results[0]?.kind, 'committed');
  assert.equal(service.custody().checks.length, 2);
});

test('current custody authority gates continuations, publication and receipt recovery', async () => {
  const { service, store, custodian, duty, hint } = await accepted(true);
  const grant = (allowed: boolean) => service.allowPin(custodian, duty.authority, 'maintain', allowed);
  store.beforePublish(() => grant(false));
  assert.deepEqual(maintain(store, custodian, hint), { kind: 'denied' });
  assert.equal(service.custody().checks.length, 0);
  grant(true);
  const first = sweep(store, custodian, 1);
  assert.ok(first.next);
  assert.deepEqual(sweep(store, { ...custodian, recipient: 'other' }, 1, first.next).results, []);
  grant(false);
  assert.deepEqual(sweep(store, custodian, 1, first.next).results, []);
  assert.deepEqual(maintain(store, custodian, hint), { kind: 'denied' });
  assert.equal(service.custody().checks.length, 1);
  grant(true);
  assert.deepEqual(maintain(store, custodian, hint), first.results[0]);
  assert.equal(store.effects(), 3);
});

test('recheck operating capacity, destination access and independent provenance under the barrier', async () => {
  for (const change of ['location', 'provenance', 'capacity', 'bytes']) {
    const { service, store, custodian, duty, hint, copy } = await accepted();
    store.beforePublish(() => {
      if (change === 'capacity') service.exhausted.add(pinKey(duty.pin));
      else if (change === 'bytes') store.replaceRetained({ ...copy, text: 'corrupt' });
      else service.allowPin(custodian, change === 'location' ? copy.pin : copy.provenance.pin, 'verify', false);
    });
    assert.notEqual(maintain(store, custodian, hint).kind, 'committed', change);
    assert.deepEqual(service.custody().work, [hint]);
    assert.equal(service.custody().checks.length, 0);
  }
});

test('insufficient period, broken provenance or missing guaranteed evidence cannot archive the use', async () => {
  for (const change of ['period', 'provenance', 'missing']) {
    const { service, store, custodian, hint, copy, duty } = await accepted();
    if (change === 'period') service.protectedUntil = 20;
    if (change === 'provenance') store.replaceRetained({ ...copy, provenance: { ...copy.provenance, start: 1 } });
    if (change === 'missing') service.missing.add(pinKey(duty.protection.find(p => p.kind === 'existing')!.source));
    assert.equal(maintain(store, custodian, hint).kind, 'committed');
    const { checks, work } = service.custody();
    assert.equal(checks[0]?.result, 'failed', change);
    assert.equal(work[0]?.action, 'archive');
    assert.equal(checks[0]?.remediation.open, true);
  }
});

test('a new sufficiency question requires a renewed authorised judgement for this requirement', async () => {
  const { service, store, op, custodian, hint } = await accepted();
  const original = service.custodyTerms(op.target);
  const { assessment } = original;
  service.policy.setTime(20);
  service.reassessSince.set(pinKey(op.target), 19);
  assert.equal(maintain(store, custodian, hint).kind, 'committed');
  const renew = { ...assessment, pin: ordersPin('Assessment', 'renewed'), at: 20 };
  service.setTerms(op.target, { ...original, assessment: renew });
  const curator = { ...custodian, actor: assessment.issuer };
  service.allowPin(curator, assessment.authority, 'assess', false);
  for (const allowed of [false, true]) {
    service.allowPin(curator, assessment.authority, 'assess', allowed);
    const next = service.custody().work[0]!;
    service.policy.setTime(next.due);
    assert.equal(maintain(store, custodian, next).kind, 'committed');
  }
  const { checks, attachments } = service.custody();
  assert.deepEqual(checks.map(c => c.result), ['failed', 'failed', 'verified']);
  assert.deepEqual(checks[2]!.basis.assessment, renew.pin);
  assert.deepEqual(attachments[0]!.assessment.pin, assessment.pin);
});

test('reuse requires verification grants on both the retained location and its provenance', async () => {
  for (const what of ['location', 'provenance']) {
    const { service, store, copy, issue } = await accepted();
    const other = issue('other');
    const pin = what === 'location' ? copy.pin : copy.provenance.pin;
    service.allowPin(other.grant, pin, 'verify', false);
    assert.deepEqual(determine(store, other.grant, other.op), { kind: 'pending' });
    assert.equal(service.custody().attachments.length, 1);
  }
});

test('publication budgets reject non-enumerable collection accessors before reading them', () => {
  const effect = ordersPin('Effect', 'effect');
  const batch = { effect, records: [] };
  let invoked = false;
  Object.defineProperty(batch, 'work', { get() { invoked = true; return []; } });
  assert.equal(boundedChange(batch), false);
  assert.equal(invoked, false);
});

test('the stored work determines operation identity and a retry survives a later basis change', async () => {
  const { store, op, custodian, hint, service } = await accepted();
  assert.notEqual(maintain(store, custodian, { ...hint, cycle: 2 }).kind, 'committed');
  const completed = maintain(store, custodian, hint);
  assert.equal(completed.kind, 'committed');
  store.setBasis(hint.pin, { ...op.basis, stamps: op.basis.stamps.map(s => ({ ...s, collection: 20 })) });
  assert.deepEqual(maintain(store, custodian, hint), completed);
  assert.deepEqual(maintain(store, custodian, { ...hint, cycle: 2 }), { kind: 'conflict' });
  assert.equal(service.custody().checks.length, 1);
});

test('a failed check near expiry cannot drop the last opportunity for remediation', async () => {
  const { service, store, custodian, hint, duty, copy } = await accepted();
  service.policy.setTime(duty.requirement.period.until - 1);
  store.replaceRetained({ ...copy, text: 'corrupt' });
  assert.equal(maintain(store, custodian, hint).kind, 'committed');
  assert.equal(service.custody().checks[0]?.result, 'failed');
  assert.equal(service.custody().work.length, 1);
  store.replaceRetained(copy);
  assert.equal(sweep(store, custodian, 1).results[0]?.kind, 'committed');
  assert.equal(service.custody().checks[1]?.result, 'verified');
});

test('a later adverse Curator assessment cannot be displaced by the original assessment', async () => {
  const { service, store, custodian, hint, op } = await accepted();
  const current = service.custodyTerms(op.target);
  service.policy.setTime(19);
  service.setTerms(op.target, { ...current, assessment: {
    ...current.assessment, at: 19, pin: ordersPin('Assessment', 'adverse'), sufficient: false,
  } });
  assert.equal(maintain(store, custodian, hint).kind, 'committed');
  assert.equal(service.custody().checks[0]?.result, 'failed');
  assert.equal(service.custody().checks[0]?.renewal?.sufficient, false);

  const recheck = (assessment: typeof current.assessment) => {
    service.setTerms(op.target, { ...current, assessment });
    assert.equal(sweep(store, custodian, 1).results[0]?.kind, 'committed');
    return service.custody().checks.at(-1)!;
  };
  service.policy.setTime(20);
  const rollback = recheck(current.assessment);
  assert.equal(rollback.result, 'failed');
  assert.deepEqual(rollback.basis.assessment, ordersPin('Assessment', 'adverse'));
  assert.equal(rollback.remediation.open, true);
  const renewed = { ...current.assessment, at: 20, pin: ordersPin('Assessment', 'renewed') };
  assert.equal(recheck({ ...renewed, at: 19 }).remediation.open, true);
  assert.equal(recheck({ ...renewed, pin: ordersPin('Assessment', 'adverse') }).remediation.open, true);
  const recovered = recheck(renewed);
  assert.equal(recovered.result, 'verified');
  assert.equal(recovered.remediation.open, false);
  assert.deepEqual(recovered.basis.assessment, renewed.pin);
  service.policy.setTime(service.custody().work[0]!.due);
  assert.equal(recheck(current.assessment).result, 'failed');
});

test('a grant lost during the scan releases neither continuation nor receipts', async () => {
  const { service, store, custodian, duty } = await accepted(true);
  for (const limit of [0, -1, 2.5, 1000000]) {
    assert.deepEqual(sweep(store, custodian, limit), { results: [], partial: true });
  }
  store.beforePublish(() => service.allowPin(custodian, duty.authority, 'maintain', false));
  assert.deepEqual(sweep(store, custodian, 1), { results: [], partial: true });
  assert.equal(service.custody().checks.length, 0);
});

test('a changed requirement cannot reuse a judgement on the old retention purpose', async () => {
  const { service, store, custodian, hint, op } = await accepted();
  const terms = service.custodyTerms(op.target);
  service.setTerms(op.target, { ...terms, requirement: { ...terms.requirement, purpose: 'verify quotation' } });
  assert.equal(maintain(store, custodian, hint).kind, 'committed');
  assert.equal(service.custody().checks[0]?.result, 'failed');
  assert.equal(service.custody().checks[0]?.remediation.open, true);
});

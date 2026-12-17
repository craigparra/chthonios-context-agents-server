import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { pinKey } from '../src/memory/policy.ts';
import { retrieve } from '../src/memory/read.ts';
import { determine } from '../src/preservation/commitment.ts';
import { maintain } from '../src/preservation/maintenance.ts';
import { apply } from '../src/preservation/operations.ts';
import { eligible, prune } from '../src/preservation/pruning.ts';
import { protect } from '../src/preservation/protection.ts';
import { ledgerText as original, ordersPin, preservationEvidence } from './preservation-fixture.ts';
import { ordersCase } from './preservation-service.ts';

async function shared() {
  const fixture = await ordersCase({ years: 3, purpose: 'verify quotation' });
  const { service, store, grant, op, issue, source, custodian } = fixture;
  const terms = service.custodyTerms(op.target);
  const digest = createHash('sha256').update('reads').digest('hex');
  const extract = { source, start: 7, end: 12, digest };
  const requirement = { ...terms.requirement, extract };
  const assessment = { ...terms.assessment, requirement: { ...terms.assessment.requirement, extract } };
  service.setTerms(op.target, { ...terms, requirement, assessment });
  assert.equal(determine(store, grant, op).kind, 'committed');
  const long = issue('dependency');
  assert.equal(determine(store, long.grant, long.op).kind, 'committed');
  const { attachments, retained, work } = service.custody();
  assert.equal(retained.length, 1);
  const request = service.schedulePruning(source, op.basis, { classification: 'ambiguous' });
  const candidate = () => eligible(store, custodian, 1).items[0]!;
  return { ...fixture, long, request, candidate, assessment, extract, short: attachments[0]!, copy: retained[0]!, hint: work[1]! };
}

test('three years end while seven remain', async () => {
  const { service, store, source, custodian, reviewer, entry, request, candidate, copy, short, hint } = await shared();
  service.exhausted.add(pinKey(short.pin));
  service.policy.setTime(12 + 3 * 365 - 1);
  const operation = { ...request, payload: service.approvePruning(candidate()) };
  assert.equal(prune(store, custodian, operation).kind, 'pending');
  service.policy.setTime(12 + 3 * 365);
  store.failNextPublish();
  assert.equal(prune(store, custodian, operation).kind, 'pending');
  assert.equal(retrieve(service, reviewer, entry)?.sources[0]?.text, original);
  const pruned = prune(store, custodian, operation);
  assert.equal(pruned.kind, 'committed');
  assert.deepEqual(retrieve(service, reviewer, entry)?.gaps, [source]);
  service.permitRetained(reviewer, copy);
  assert.equal(retrieve(service, reviewer, entry)?.sources[0]?.text, original);
  assert.deepEqual(retrieve(service, reviewer, entry)?.sources[0]?.location, copy.pin);
  assert.equal(maintain(store, custodian, hint).kind, 'committed');
  assert.equal(service.custody().checks[0]?.result, 'verified');
  assert.deepEqual(eligible(store, custodian, 1).items, []);
  assert.deepEqual(prune(store, custodian, operation), pruned);
  service.allowPin(custodian, source, 'prune', false);
  assert.deepEqual(prune(store, custodian, operation), { kind: 'denied' });
});

test('new dependent prevents stale pruning', async () => {
  const { service, store, source, custodian, issue, long, candidate, request, copy, assessment, extract } = await shared();
  const run = (payload = candidate()) => prune(store, custodian, { ...request, payload });
  const ambiguous = run();
  const approved = service.approvePruning(candidate());
  const key = pinKey(source);
  service.incomplete.add(key);
  const unknownDependants = run(approved);
  service.incomplete.delete(key);

  const quotation = { ...copy, text: 'reads', provenance: { ...copy.provenance, ...extract } };
  const candidateCopy = { location: quotation.pin, text: quotation.text, provenance: quotation.provenance };
  const evidence = preservationEvidence(assessment.requirement, source, original, candidateCopy);
  assert.equal(protect(assessment.requirement, { ...evidence, assessment })?.kind, 'copy');
  const dependency = service.custodyTerms(long.op.target).assessment;
  const sameExtract = preservationEvidence(dependency.requirement, source, original, candidateCopy);
  assert.equal(protect(dependency.requirement, { ...sameExtract, assessment: dependency }), undefined);
  store.replaceRetained(quotation);
  const inadequateCopy = run(approved);
  store.replaceRetained(copy);
  service.protectedUntil = 12 + 3 * 365;
  assert.equal(run(approved).kind, 'pending');
  service.protectedUntil = 10000;
  store.beforePublish(() => service.allowPin(custodian, copy.provenance.pin, 'verify', false));
  const lostGrant = run(approved);
  service.allowPin(custodian, copy.provenance.pin, 'verify', true);

  const other = issue('another');
  assert.equal(determine(store, other.grant, other.op).kind, 'committed');
  const newUse = run(approved);
  for (const r of [unknownDependants, inadequateCopy, lostGrant, ambiguous, newUse])
    assert.notEqual(r.kind, 'committed');
  assert.equal(run({ ...approved, revision: candidate().revision }).kind, 'pending');
  const approvedException = run(service.approvePruning(candidate()));
  assert.equal(approvedException.kind, 'committed');
});

test('a protected original cannot be removed even with Curator approval', async () => {
  const { service, store, custodian, source, grant, op } = await ordersCase({ guarantee: true });
  assert.equal(determine(store, grant, op).kind, 'committed');
  const request = service.schedulePruning(source, op.basis);
  const payload = service.approvePruning(eligible(store, custodian, 1).items[0]!);
  assert.equal(prune(store, custodian, { ...request, payload }).kind, 'pending');
});

test('bounded selection binds the versioned policy, current mandate and outstanding exceptions', async () => {
  const { service, store, custodian, request, candidate, source, op, copy, hint } = await shared();
  service.schedulePruning(ordersPin('Field', 'orderNumber'), op.basis);
  assert.deepEqual(eligible(store, custodian, 65), { items: [] });
  const first = eligible(store, custodian, 1);
  assert.ok(first.next);
  assert.deepEqual(first.items.map(item => item.source), [source]);
  assert.deepEqual(eligible(store, { ...custodian, recipient: 'other' }, 1, first.next), { items: [] });
  assert.equal(eligible(store, custodian, 1, first.next).items[0]?.source.kind, 'Field');
  const payload = service.approvePruning(candidate());
  const run = () => prune(store, custodian, { ...request, payload });
  service.schedulePruning(source, op.basis, { classification: 'significant', policy: { ...payload.policy, revision: '2' } });
  assert.equal(run().kind, 'pending');
  assert.equal(prune(store, custodian, { ...request, payload: candidate() }).kind, 'pending');
  const current = { ...request, payload: service.approvePruning(candidate()) };
  const attempt = () => prune(store, custodian, current);
  store.beforePublish(() => service.holds.add(pinKey(source)));
  assert.equal(attempt().kind, 'pending');
  service.holds.clear();
  const curator = { ...custodian, actor: 'Curator' };
  const mandate = ordersPin('Mandate', 'curation');
  store.beforePublish(() => service.allowPin(curator, mandate, 'prune', false));
  assert.equal(attempt().kind, 'pending');
  service.allowPin(curator, mandate, 'prune', true);
  service.missing.add(pinKey(copy.pin));
  assert.equal(maintain(store, custodian, hint).kind, 'committed');
  service.missing.clear();
  assert.equal(attempt().kind, 'pending');
  assert.equal(maintain(store, custodian, service.custody().work.at(-1)!).kind, 'committed');
  assert.equal(attempt().kind, 'committed');
});

test('routine removal and receipt recovery need current grants', async () => {
  const { service, store, custodian, op, grant, source } = await ordersCase();
  assert.equal(determine(store, grant, op).kind, 'committed');
  const request = service.schedulePruning(source, op.basis, { due: 13 });
  const list = () => eligible(store, custodian, 1).items;
  assert.deepEqual(list(), []);
  service.policy.setTime(13);
  const payload = list()[0]!;
  assert.ok(payload);
  assert.equal(payload.decision, undefined);
  const run = () => prune(store, custodian, { ...request, payload });
  store.beforePublish(() => service.allowPin(custodian, source, 'prune', false));
  assert.equal(run().kind, 'pending');
  assert.deepEqual(list(), []);
  service.allowPin(custodian, source, 'prune', true);
  assert.equal(run().kind, 'committed');
  service.allowPin(custodian, ordersPin('Mandate', 'custody'), 'maintain', false);
  assert.equal(run().kind, 'denied');
});

test('unknown index links remain inconclusive after adding a known dependent', async () => {
  const { service, store, custodian, op, source, issue } = await shared();
  const effect = ordersPin('Effect', 'unknown');
  store.grant(custodian, custodian.actor, effect);
  store.grantEffect(custodian, custodian.actor, effect);
  store.setBasis(effect, op.basis);
  const operation = { id: 'unknown', target: effect, owner: custodian.actor, basis: op.basis, payload: {} };
  const unknown = apply(store, custodian, operation, () => ({
    effect, records: [{ tag: 'effect', pin: effect }],
    index: [{ pin: ordersPin('Dependency', 'unclassified'), subject: source }],
  }));
  assert.equal(unknown.kind, 'committed');
  const known = issue('another');
  assert.equal(determine(store, known.grant, known.op).kind, 'committed');
  service.schedulePruning(source, op.basis);
  assert.deepEqual(eligible(store, custodian, 1), { items: [] });
});

test('attachment and requirement holds on any use block pruning, even after expiry', async () => {
  const { service, store, custodian, request, candidate, short } = await shared();
  service.policy.setTime(short.requirement.period.until);
  const operation = { ...request, payload: service.approvePruning(candidate()) };
  for (const duty of service.custody().attachments) {
    for (const pin of [duty.pin, duty.requirement.pin]) {
      store.beforePublish(() => service.holds.add(pinKey(pin)));
      assert.equal(prune(store, custodian, operation).kind, 'pending');
      assert.equal(prune(store, custodian, operation).kind, 'pending');
      service.holds.clear();
    }
  }
  assert.equal(prune(store, custodian, operation).kind, 'committed');
});

test('rescheduling cannot reinstate revoked pruning permissions', async () => {
  const { service, store, custodian, source, op, request, candidate } = await shared();
  const payload = candidate();
  const attempt = () => {
    service.schedulePruning(source, op.basis);
    assert.notEqual(prune(store, custodian, { ...request, payload }).kind, 'committed');
  };
  service.allowPin(custodian, source, 'prune', false);
  attempt();
  service.allowPin(custodian, source, 'prune', true);
  service.allowPin(custodian, payload.policy, 'read', false);
  attempt();
  service.allowPin(custodian, payload.policy, 'read', true);
  store.revoke(custodian, custodian.actor, source);
  attempt();
});

test('a shared copy cannot release another use that still needs its original', async () => {
  const { service, store, grant, op, issue, source, custodian } = await ordersCase({ guarantee: true, years: 3 });
  assert.equal(determine(store, grant, op).kind, 'committed');
  service.guarantee = false;
  const long = issue('dependency');
  assert.equal(determine(store, long.grant, long.op).kind, 'committed');
  const request = service.schedulePruning(source, op.basis);
  const payload = eligible(store, custodian, 1).items[0]!;
  const run = () => prune(store, custodian, { ...request, payload });
  assert.equal(run().kind, 'pending');
  service.policy.setTime(12 + 3 * 365);
  assert.equal(run().kind, 'committed');
});

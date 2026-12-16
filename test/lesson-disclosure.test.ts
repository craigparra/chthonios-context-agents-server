import assert from 'node:assert/strict';
import test from 'node:test';
import { adopt, continuity } from '../src/lessons/adoption.ts';
import { guidance, release } from '../src/lessons/disclosure.ts';
import { disclosureScenario } from './lesson-fixture.ts';

test('Billing learns the technique only', () => {
  const { store, analyst, billingAccess, decision, adoption, approvedView } = disclosureScenario();
  const alteredText = release(store, decision.access, {
    ...decision.op, payload: { ...decision.op.payload, content: 'Accept mapping-7 as proof.' },
  });
  assert.equal(alteredText.kind, 'denied');
  assert.equal(adopt(store, adoption.access, adoption.op).kind, 'pending');
  const approved = release(store, decision.access, decision.op);
  assert.ok(approved.kind === 'committed');
  assert.equal(store.read(approved.receipt.effect)?.issuer, decision.access.actor);
  assert.equal(adopt(store, adoption.access, adoption.op).kind, 'committed');

  const billing = guidance(store, billingAccess, analyst.pin);
  assert.deepEqual(billing, approvedView);
  assert.doesNotMatch(JSON.stringify(billing), /private-note|mapping-7|Orders-reviewer/);
  assert.equal(guidance(store, { ...billingAccess, purpose: 'certify unreviewed mappings' }, analyst.pin), undefined);
  assert.equal(guidance(store, { ...billingAccess, recipient: 'different appointment' }, analyst.pin), undefined);

  store.setGuidanceAccess(billingAccess, analyst.pin, undefined);
  const afterRevocation = guidance(store, billingAccess, analyst.pin);
  assert.equal(afterRevocation, undefined);
});

test('same visible account during private review', () => {
  const { store, analyst, billingAccess, decision, adoption, approvedView, reader, pin } = disclosureScenario();
  assert.equal(release(store, decision.access, decision.op).kind, 'committed');
  assert.equal(adopt(store, adoption.access, adoption.op).kind, 'committed');
  store.setGuidanceAccess(billingAccess, analyst.pin, { ...reader, clearanceRequired: true });
  const routinePending = guidance(store, billingAccess, analyst.pin);
  store.suspendAdoption(analyst.pin);
  const protectedConditions = {
    ...reader.conditions,
    evidence: [pin('Criterion', 'reviewed-mappings', '2')],
    dependencies: [pin('Resource', 'unique-aliases', '2')],
  };
  store.setBasis(adoption.op.target, {
    ...adoption.op.basis, stamps: [{ scope: analyst.graph, collection: reader.now + 1 }],
  });
  store.setGuidanceAccess(billingAccess, analyst.pin, {
    ...reader, clearanceRequired: true, conditions: protectedConditions,
  });
  assert.equal(continuity(analyst, protectedConditions), 'review');
  const confidentialHold = guidance(store, billingAccess, analyst.pin);
  assert.deepEqual(routinePending, confidentialHold);
  assert.deepEqual(confidentialHold, { ...approvedView, clearance: 'required', alternative: true });
});

test('delivery rechecks audience, limits, purpose and expiry after offer', () => {
  const { store, analyst, billingAccess, decision, adoption, reader, pin } = disclosureScenario();
  assert.equal(release(store, decision.access, decision.op).kind, 'committed');
  assert.equal(adopt(store, adoption.access, adoption.op).kind, 'committed');
  assert.ok(guidance(store, billingAccess, analyst.pin));

  const wrongProgramme = { ...billingAccess, programme: 'orders' };
  store.setGuidanceAccess(wrongProgramme, analyst.pin, reader);
  assert.equal(guidance(store, wrongProgramme, analyst.pin), undefined);
  const wrongPurpose = { ...billingAccess, purpose: 'certify unreviewed mappings' };
  store.setGuidanceAccess(wrongPurpose, analyst.pin, reader);
  assert.equal(guidance(store, wrongPurpose, analyst.pin), undefined);
  store.setGuidanceAccess(billingAccess, analyst.pin, { ...reader, role: 'architect' });
  assert.equal(guidance(store, billingAccess, analyst.pin), undefined);

  for (const conditions of [
    { ...reader.conditions, class: { ...reader.conditions.class, revision: '2' } },
    { ...reader.conditions, skills: [pin('Skill', 'match-alias', '2')] },
  ]) {
    store.setGuidanceAccess(billingAccess, analyst.pin, { ...reader, conditions });
    assert.equal(guidance(store, billingAccess, analyst.pin), undefined);
  }

  store.setGuidanceAccess(billingAccess, analyst.pin, { ...reader, now: analyst.period.until });
  assert.equal(guidance(store, billingAccess, analyst.pin), undefined);
  store.setGuidanceAccess(billingAccess, analyst.pin, reader);
  store.setDisclosureAuthority(decision.op.payload.authority, undefined);
  assert.equal(guidance(store, billingAccess, analyst.pin), undefined);
  assert.equal(release(store, decision.access, decision.op).kind, 'denied');
});

test('a disclosure for a different audience leaves endorsement pending', () => {
  const { store, analyst, adoption, prepareRelease } = disclosureScenario();
  const { access, op } = prepareRelease(analyst, undefined, 'orders');
  assert.equal(release(store, access, op).kind, 'committed');
  assert.equal(adopt(store, adoption.access, adoption.op).kind, 'pending');
});

test('a release expires while adoption and reader permission are still current', () => {
  const { store, analyst, adoption, billingAccess, decision, reader } = disclosureScenario();
  const { access, op } = decision;
  const period = { from: 10, until: 20 };
  const payload = { ...op.payload, period };
  store.setDisclosureAuthority(payload.authority, {
    role: 'discloser', actor: op.owner, approved: payload, period: { from: 1, until: 100 }, now: 10,
  });
  assert.equal(release(store, access, { ...op, payload }).kind, 'committed');
  assert.equal(adopt(store, adoption.access, adoption.op).kind, 'committed');
  assert.ok(guidance(store, billingAccess, analyst.pin));
  store.setGuidanceAccess(billingAccess, analyst.pin, { ...reader, now: period.until });
  assert.equal(guidance(store, billingAccess, analyst.pin), undefined);
});

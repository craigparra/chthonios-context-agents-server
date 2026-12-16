import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { accept } from '../src/memory/acceptance.ts';
import { qualify, type Access } from '../src/memory/policy.ts';
import { scenario } from './execution-fixture.ts';
import { monday, pin } from './memory-fixture.ts';
import { MemoryService } from './memory-service.ts';

const access: Access = {
  actor: 'listener', context: 'orders', programme: 'Orders', purpose: 'formation', recipient: 'Secretariat',
};
const denied = { message: 'Memory operation denied' };

function fixture(ceiling = 2, payer = 'office') {
  const service = new MemoryService();
  const facts = monday();
  const rule = facts.requirements[0]!;
  rule.procedure.ceiling = ceiling;
  rule.funding = { payer, decision: pin('Decision', payer + '-funds') };
  const intent = qualify(facts).intents[0]!;
  service.policy.setTime(30);
  for (const ref of ['office-root', 'office']) {
    service.policy.seedProgrammeGrant('orders', {
      ref, programme: 'Orders', goalRevision: 'goal', issuer: 'Orders', recipient: 'Orders',
      mandate: 'office-root', parent: ref === 'office' ? 'office-root' : undefined,
      inputs: [], tools: [], term: 1000, budget: 500, delegation: true,
    });
  }
  service.seedFacts(facts);
  service.allowMemory(access, intent.key, 'inspect', true);
  service.allowMemory(access, intent.key, 'accept', true);
  service.allowFunding(intent, true);
  return { facts, service, intent, submit: () => accept(service, access, intent) };
}

test('one acceptance despite a lost reply', async () => {
  const { service, submit, intent } = fixture();
  service.acceptanceFault = 'before';
  assert.throws(submit, denied);
  const before = service.acceptanceCounts();
  assert.deepEqual([before.requests, before.formationHolds], [0, 0]);
  assert.equal(service.recover(access, intent.key), undefined);
  service.acceptanceFault = 'after';
  const clients = await Promise.allSettled([submit, submit, submit].map(run => Promise.resolve().then(run)));
  assert.deepEqual(clients.map(c => c.status), ['rejected', 'fulfilled', 'fulfilled']);
  const [, second, third] = clients;
  assert.ok(second?.status === 'fulfilled' && third?.status === 'fulfilled');
  const winner = second.value;
  assert.deepEqual(third.value, winner);
  const recovered = service.recover(access, intent.key);
  assert.deepEqual(recovered, winner);
  const after = service.acceptanceCounts();
  assert.deepEqual([after.requests, after.formationHolds], [1, 1]);
  const original = service.activity(access, winner);
  assert.equal(original.acceptedAt, 30);
  assert.throws(() => accept(service, access, { ...intent, binding: 'different' }), denied);
  const conflict = { overwrites: Number(service.activity(access, winner).intent.binding !== original.intent.binding) };
  assert.equal(conflict.overwrites, 0);
  assert.deepEqual(service.activity(access, winner), original);
  original.intent.scope.owner = 'tampered';
  recovered!.request = 'other';
  assert.equal(service.activity(access, winner).intent.scope.owner, 'Secretariat');
  assert.deepEqual(submit(), winner);
});

test('a depleted ancestor preserves a mandatory gap until the same request can be funded', () => {
  const { service, submit, intent } = fixture(500);
  const { policy } = service;
  assert.ok(policy.reserve('orders', ['office-root'], 'busy', 480));
  const available = policy.balance('orders', 'office-root')!.available;
  const required = intent.procedure.ceiling;
  assert.throws(submit, denied);
  const accepted = !!service.recover(access, intent.key);
  assert.deepEqual([available, required, accepted], [20, 500, false]);
  assert.equal(policy.balance('orders', 'office')!.held, 0);
  const gap = service.shortfall(access, intent.key)!;
  assert.deepEqual([gap.authority, gap.reason, gap.requirement?.id], ['Orders', 'funding', 'continuity']);
  policy.settle('orders', ['office-root'], 'busy', 480, 0);
  const receipt = submit();
  assert.equal(service.shortfall(access, intent.key), undefined);
  assert.equal(policy.balance('orders', 'office-root')!.held, 500);
  service.allowFunding(intent, false);
  assert.deepEqual(submit(), receipt);
});

test('the office must independently authorise the selected delegated allocation', () => {
  const { service, submit, intent } = fixture();
  service.allowFunding(intent, false);
  assert.throws(submit, denied);
  service.allowFunding(intent, true);
  service.policy.setWithdrawn('office-root', true);
  assert.throws(submit, denied);
  assert.equal(service.policy.balance('orders', 'office')!.held, 0);
  service.policy.setWithdrawn('office-root', false);
  const activity = service.activity(access, submit());
  const delegated = activity.intent.funding;
  assert.equal(delegated.payer, 'office');
  assert.deepEqual(activity.chain, ['office', 'office-root']);
});

test('equal attempt and formation IDs settle independently at every account', async () => {
  const { service, submit } = fixture(2, 'C1');
  const { request } = await scenario({ service });
  const receipt = submit();
  const admission = await admit(service, { ...request, attempt: receipt.request });
  assert.equal(admission.kind, 'created');
  const chain = ['C1', 'delegate', 'root'];
  const held = () => chain.map(ref => service.policy.balance('orders', ref)?.held);
  assert.deepEqual(held(), [9, 9, 9]);
  service.finish(admission.handle, { status: 'failed', reporter: 'parent', failure: 'cancelled' });
  const heldAfterAttempt = held();
  assert.deepEqual(heldAfterAttempt, [2, 2, 2]);
  assert.ok(service.policy.holds('orders', chain, receipt.request, 2, 'formation'));
  service.policy.settle('orders', chain, receipt.request, 2, 1, 'formation');
  assert.deepEqual(held(), [0, 0, 0]);
  assert.deepEqual(chain.map(ref => service.policy.balance('orders', ref)?.spent), [1, 1, 1]);
});

test('service history, current permissions and original pins govern acceptance and inspection', () => {
  const { service, submit, intent, facts } = fixture();
  for (const changed of [
    { group: 'forged' }, { scope: { ...intent.scope, owner: 'other' } },
    { subject: { ...intent.subject, identity: 'replacement' } }, { requirements: [] },
    { funding: { ...intent.funding, payer: 'other' } }, { procedure: { ...intent.procedure, ceiling: 1 } },
  ]) assert.throws(() => service.commit(access, { ...intent, ...changed }), denied);
  const deliberate = { ...intent, origin: 'deliberate' as const };
  assert.throws(() => service.commit(access, deliberate), denied);
  assert.throws(() => service.commit(access, deliberate, { context: 'orders', attempt: 'a', sequence: 1 }), denied);
  service.seedFacts({ ...facts, complete: false });
  assert.throws(submit, denied);
  service.seedFacts(facts);
  service.allowMemory(access, intent.key, 'accept', false);
  assert.throws(submit, denied);
  service.allowMemory(access, intent.key, 'accept', true);
  assert.equal(service.acceptanceCounts().requests, 0);
  const receipt = submit();
  for (const field of Object.keys(access)) {
    const invalid = { ...access, [field]: 'other' };
    assert.equal(service.recover(invalid, intent.key), undefined);
    assert.throws(() => service.activity(invalid, receipt), denied);
  }
  service.allowMemory(access, intent.key, 'inspect', false);
  assert.equal(service.recover(access, intent.key), undefined);
  assert.throws(submit, denied);
  assert.throws(() => service.activity(access, receipt), denied);
});

test('additional compatible requirements attach once without replacing the original intent', () => {
  const { service, facts, submit, intent } = fixture();
  const receipt = submit();
  facts.subject.name = 'ORDERSPLAN';
  facts.requirements.push({ ...structuredClone(facts.requirements[0]!), id: 'risk' });
  service.seedFacts(facts);
  const retry = qualify(facts).intents[0]!;
  assert.deepEqual(accept(service, access, retry), receipt);
  const updated = service.activity(access, receipt);
  assert.equal(updated.intent.subject.name, 'OrdersPlan');
  assert.deepEqual(updated.requirements.map(r => r.id), ['continuity', 'risk']);
  assert.deepEqual(submit(), receipt);
  assert.deepEqual(service.activity(access, receipt), updated);
  for (const requirement of facts.requirements) requirement.procedure.constraints = 'new';
  service.seedFacts(facts);
  const changed = qualify(facts).intents[0]!;
  assert.equal(changed.key, intent.key);
  assert.throws(() => accept(service, access, changed), denied);
  assert.deepEqual(service.activity(access, receipt), { ...updated, version: updated.version + 1 });
});

test('an accepted key cannot be rebound to a changed original occurrence or a different programme', () => {
  const { service, facts, submit, intent } = fixture();
  const receipt = submit();
  const original = service.activity(access, receipt);
  facts.occurrence.recordedAt++;
  service.seedFacts(facts);
  assert.throws(() => accept(service, access, qualify(facts).intents[0]!), denied);
  const other = { ...access, programme: 'Billing' };
  service.allowMemory(other, intent.key, 'inspect', true);
  assert.equal(service.recover(other, intent.key), undefined);
  assert.throws(() => service.activity(other, receipt), denied);
  assert.deepEqual(service.activity(access, receipt), original);
});

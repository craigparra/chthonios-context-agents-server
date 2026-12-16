import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import type { ExecutionPolicy } from '../src/execution/terms.ts';
import { accept, type Receipt } from '../src/memory/acceptance.ts';
import { advance } from '../src/memory/formation.ts';
import { pinKey, qualify, type Access } from '../src/memory/policy.ts';
import { submitMemory } from '../src/memory/submission.ts';
import { verify } from '../src/memory/verification.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import { levels, type Delivery, type Gap } from '../src/retrieval/disclosure.ts';
import type { Hit } from '../src/retrieval/discovery.ts';
import { started } from './execution-fixture.ts';
import { discussion, monday, pin, preserved, procedure } from './memory-fixture.ts';
import { orders } from './retrieval-fixture.ts';
import { RetrievalService } from './retrieval-service.ts';

function delivered(result: Delivery | Gap) {
  assert.equal(result.kind, 'delivery');
  return result;
}

async function formed() {
  // Opt this scenario's class and every grant into retrieval.
  const store = new class extends RetrievalService {
    override profile(access: Access, receipt: Receipt) {
      const profile = super.profile(access, receipt);
      profile.properties.refutes.name = 'Refutes';
      return profile;
    }

    override seedPolicy(context: string, kind: 'class' | 'grant', ref: string, policy: ExecutionPolicy) {
      super.seedPolicy(context, kind, ref, { ...policy, retrieval: true });
    }
  }();
  const { request, handle, sibling, mapping7, suspend } = await started({
    service: store, remember: true, terms: { remember: true, retrieval: true, cap: 4 },
  });
  const signal = new AbortController().signal;
  const ops = contextOps(store, signal);
  await ops.assemble(handle);
  const { access } = store.authoriseObservation(request, mapping7);
  const material = await ops.readInput(handle, 'readMapping', mapping7);
  store.acknowledgeDelivery(handle);
  const receipt = submitMemory(store, handle, {
    kind: 'remember', requestId: 'alias', ref: mapping7, interpretation: 'The change is harmless.',
  }, signal);
  const { intent } = store.activity(access, receipt);
  const executor = { ...access, actor: 'specialist', purpose: 'formation' };
  store.authoriseFormation(executor, intent);
  while (advance(store, executor, receipt) === 'progress') {}
  assert.equal(verify(store, executor, receipt)?.result, 'verified');
  const reader = { ...access, purpose: 'review' };
  store.authoriseRead(reader, receipt);
  const outputs = store.outputs(executor, receipt);
  const entry = outputs.find(o => o.role === 'entry')!.pin;
  const claim = outputs.find(o => o.role === 'claim')!.pin;
  const target = intent.subject;
  const { start } = store.inspect(request.actor, request);
  const bindings = orders().bindings.map(b => ({
    ...b, owner: { class: start.classRevision, mandate: start.evidence.authority, commission: start.commission }[b.level],
    ownerRevision: b.level === 'commission' ? start.termsRevision : start.policyRevisions[0]!,
  }));
  const basis: Basis = {
    context: 'orders', proposal: orders().pins.plan, temporal: 'current', policies: bindings.map(b => b.pin),
    stamps: [{ scope: pin('ResourceScope', 'ledger'), collection: 1 }],
  };
  const hit: Hit = {
    entry, origins: [target], routes: ['graph'], reason: 'Ledger finding', perspective: 'migration',
    signals: { proximity: 1, significance: 1, recency: 0, similarity: 0 },
  };
  const record = {
    purpose: reader.purpose, hit, entry, target, levels, bindings, basis,
    synopsis: { basis, dependencies: [claim] }, sensitivity: material.sensitivity, locations: material.locations,
  };
  store.seedRecall(handle, record);
  return { store, handle, sibling, hit, target, record, material, claim, reader, receipt, suspend, ops };
}

test('An old synopsis cannot stand in for mapping 7', async () => {
  const { store, handle, sibling, hit, target, record, material, claim, reader, receipt } = await formed();
  const offer = store.offer(handle, hit);
  const synopsis = delivered(store.open(handle, offer.id, 'synopsis'));
  assert.equal(synopsis.qualified, false);
  assert.match(synopsis.content, /harmless/);
  assert.match(synopsis.content, /candidate/);
  assert.equal(synopsis.content.includes(material.text), false);
  const source = delivered(store.open(handle, offer.id, 'source'));
  assert.equal(source.content, material.text);
  const [, correction] = discussion(claim);
  correction.reason = 'An alias still points to Ledger.';
  store.seedResponses(receipt, [correction]);
  for (const p of [correction.graph, correction.source, correction.pin]) store.allowPin(reader, p, 'read', true);
  const basis = { ...record.basis, stamps: [{ ...record.basis.stamps[0]!, collection: 2 }] };
  const revised = { ...record, basis, requiredResponses: [correction.pin] };
  store.seedRecall(handle, revised);
  const aged = delivered(store.open(handle, offer.id, 'synopsis'));
  assert.match(aged.content, /harmless/);
  assert.match(aged.content, /alias still points/);
  assert.equal(aged.content.includes('collection'), false);
  store.allowPin(reader, correction.source, 'read', false);
  const hidden = store.open(handle, offer.id, 'synopsis');
  assert.deepEqual(store.open(handle, offer.id, 'inspection'), { kind: 'gap' });
  store.allowPin(reader, correction.source, 'read', true);
  store.seedMaterial({ ...material, ref: { ...material.ref, revision: '8' }, text: 'Today’s mapping' });
  store.missing.add(pinKey(target));
  const missing7 = store.open(handle, offer.id, 'source');
  const extract = preserved(target, material.text, 7, 12);
  store.seedProvenance(extract.provenance);
  store.seedCopy(target, extract);
  for (const p of [extract.location, extract.provenance.pin]) store.allowPin(reader, p, 'read', true);
  const historical = delivered(store.open(handle, offer.id, 'source'));
  assert.equal(historical.content, 'reads');
  assert.deepEqual(historical.range, [7, 12]);
  const other = await admit(store, sibling);
  assert.equal(other.kind, 'created');
  const stolen = store.open(other.handle, offer.id, 'source');
  const replacement = { ...target, identity: 'recreated' };
  store.allowPin(reader, replacement, 'read', true);
  store.seedRecall(handle, { ...revised, target: replacement });
  const recreated = store.open(handle, offer.id, 'source');

  assert.equal(aged.qualified, true)
  assert.notDeepEqual(synopsis.ref, source.ref)
  assert.deepEqual([hidden, missing7, recreated, stolen].map(x => x.kind), Array(4).fill('gap'))
  assert.equal(historical.pin.revision, '7')
});

test('Offers and each disclosure require the current hit, reader, policy and level', async () => {
  const { store, handle, hit, reader, ops, record, target, claim, suspend, receipt } = await formed();
  assert.throws(() => store.offer(handle, { ...hit, reason: 'Invented' }), /Unavailable/);
  const offer = store.offer(handle, hit);
  const awareness = delivered(store.open(handle, offer.id, 'awareness'));
  assert.match(awareness.content, /Ledger finding/);
  assert.doesNotMatch(awareness.content, /harmless|orderNumber/);
  const inspection = delivered(store.open(handle, offer.id, 'inspection'));
  assert.match(inspection.content, /harmless/);
  assert.match(inspection.content, /interpretation/);
  assert.doesNotMatch(inspection.content, /orderNumber/);
  await assert.rejects(ops.readInput(handle, 'readMapping', { ...inspection.ref, name: offer.id }), /denied/);
  await assert.rejects(ops.readInput(handle, 'readMapping', inspection.ref), /denied/);
  inspection.pin.identity = 'mutated';
  assert.deepEqual(delivered(store.open(handle, offer.id, 'inspection')).pin, target);
  store.allowPin(reader, claim, 'read', false);
  assert.equal(store.open(handle, offer.id, 'synopsis').kind, 'gap');
  store.allowPin(reader, target, 'read', false);
  assert.equal(store.open(handle, offer.id, 'source').kind, 'gap');
  assert.throws(() => store.offer(handle, hit), /Unavailable/);
  store.authoriseRead(reader, receipt);
  store.seedRecall(handle, { ...record, levels: ['awareness'] });
  assert.equal(store.open(handle, offer.id, 'source').kind, 'gap');
  const narrow = store.offer(handle, hit);
  store.seedRecall(handle, record);
  assert.equal(store.open(handle, narrow.id, 'source').kind, 'gap');
  store.seedRecall(handle, { ...record, bindings: record.bindings.slice(1) });
  assert.equal(store.open(handle, offer.id, 'source').kind, 'gap');
  store.seedRecall(handle, record);
  assert.equal(store.open(handle, offer.id, 'source').kind, 'delivery');
  await suspend();
  assert.equal(store.open(handle, offer.id, 'source').kind, 'gap');
});

test('A foreign scope or malformed identifier cannot obtain a disclosure offer', async () => {
  const { store, handle, hit, record } = await formed();
  assert.throws(() => store.offer(handle, { ...hit, entry: { ...hit.entry, identity: '' } }), /^Error: Unavailable$/);
  store.seedRecall(handle, { ...record, basis: { ...record.basis, context: 'elsewhere' } });
  assert.throws(() => store.offer(handle, hit), /^Error: Unavailable$/);
});

test('A verified Refutes link qualifies a current synopsis even without responses', async () => {
  const { store, handle, reader, record } = await formed();
  store.policy.setTime(30);
  store.policy.seedProgrammeGrant('orders', {
    ref: 'office', programme: 'Orders', goalRevision: 'goal', issuer: 'Orders', recipient: 'Orders',
    mandate: 'office', inputs: [], tools: [], term: 1000, budget: 10, delegation: true,
  });
  const facts = monday();
  const executor = { ...reader, actor: 'specialist', purpose: 'formation' };
  const reviewer = { ...reader, actor: 'reviewer', purpose: 'oversight' };
  const rule = facts.requirements[0]!;
  rule.procedure = procedure('investigate');
  rule.scope.author = executor.actor;
  const intent = qualify(facts).intents[0]!;
  store.seedFacts(facts);
  store.allowFunding(intent, true);
  store.authoriseFormation(executor, intent);
  store.authoriseVerification(reviewer, intent);
  store.allowMemory(executor, intent.key, 'accept', true);
  const receipt = accept(store, executor, intent);
  while (advance(store, executor, receipt) === 'progress') {}
  assert.equal(verify(store, reviewer, receipt)?.result, 'verified');
  store.authoriseRead(reader, receipt);
  const outputs = store.outputs(executor, receipt);
  const entry = outputs.find(o => o.role === 'entry')!.pin;
  const dependencies = outputs.filter(o => o.role === 'claim').map(o => o.pin);
  const hit = { ...record.hit, entry, origins: [intent.subject] };
  store.seedRecall(handle, {
    ...record, hit, entry, target: intent.subject, synopsis: { basis: record.basis, dependencies },
  });
  const offer = store.offer(handle, hit);
  const synopsis = delivered(store.open(handle, offer.id, 'synopsis'));
  assert.match(synopsis.content, /The plan check has been closed/);
  assert.match(synopsis.content, /"evidence":"Refutes"/);
  assert.equal(synopsis.qualified, true);
});

test('An unreadable synopsis claim withholds the initial offer reason', async () => {
  const { store, handle, hit, reader, claim } = await formed();
  store.allowPin(reader, claim, 'read', false);
  assert.throws(() => store.offer(handle, hit), /Unavailable/);
  store.allowPin(reader, claim, 'read', true);
  assert.equal(store.offer(handle, hit).reason, 'Ledger finding');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextOps } from '../src/execution/context.ts';
import { accept } from '../src/memory/acceptance.ts';
import { assess } from '../src/memory/assessment.ts';
import { advance } from '../src/memory/formation.ts';
import { pinKey, qualify, type Access, type Pin } from '../src/memory/policy.ts';
import { inspect, retrieve } from '../src/memory/read.ts';
import { submitMemory } from '../src/memory/submission.ts';
import { verify } from '../src/memory/verification.ts';
import { started } from './execution-fixture.ts';
import { discussion, monday, pin, preserved, procedure } from './memory-fixture.ts';
import { MemoryService } from './memory-service.ts';

const reader: Access = {
  actor: 'reader', context: 'orders', programme: 'Orders', purpose: 'reason', recipient: 'Orders',
};
const executor = { ...reader, actor: 'specialist', purpose: 'formation' };
const reviewer = { ...reader, actor: 'reviewer', purpose: 'oversight' };

function investigation(complete = true, shared = false) {
  const store = new MemoryService();
  store.policy.setTime(30);
  store.policy.seedProgrammeGrant('orders', {
    ref: 'office', programme: 'Orders', goalRevision: 'goal', issuer: 'Orders', recipient: 'Orders',
    mandate: 'office', inputs: [], tools: [], term: 1000, budget: 10, delegation: true,
  });
  const facts = monday();
  const rule = facts.requirements[0]!;
  rule.procedure = procedure('investigate');
  rule.scope.author = executor.actor;
  if (shared) facts.requirements.push({ ...rule, perspective: 'office-second', assessment: { claims: 4 } });
  const intent = qualify(facts).intents[0]!;
  store.seedFacts(facts);
  store.allowFunding(intent, true);
  store.authoriseFormation(executor, intent);
  store.authoriseVerification(reviewer, intent);
  store.allowMemory(executor, intent.key, 'accept', true);
  const receipt = accept(store, executor, intent);
  for (let i = 0; i < 3; i++) assert.equal(advance(store, executor, receipt), 'progress');
  if (complete) {
    assert.equal(advance(store, executor, receipt), 'progress');
    assert.equal(verify(store, reviewer, receipt)?.result, 'verified');
  }
  const outputs = store.outputs(executor, receipt);
  const entry = outputs.find(o => o.role === 'entry')!.pin;
  const claim = outputs.find(o => o.role === 'claim')!;
  const read = (access = reader, ref = entry) => retrieve(store, access, ref);
  return { store, receipt, intent, facts, rule, outputs, entry, claim, read };
}

test('a reference never reveals a restricted target', () => {
  const { store, receipt, entry, read, outputs, intent } = investigation();
  const denied = read();
  const unknown = read(reader, pin('Recollection', 'unknown'));
  assert.equal(denied, undefined);
  assert.deepEqual(denied, unknown);
  assert.equal(inspect(store, reader, receipt), undefined);
  store.authoriseRead(reader, receipt);
  assert.deepEqual(inspect(store, reader, receipt), { state: 'verified', completed: entry });
  assert.ok(read(reader, { ...entry, name: entry.name.toUpperCase() }));
  for (const patch of [{ identity: 'other' }, { revision: '2' }, { context: 'elsewhere' }]) {
    assert.equal(read(reader, { ...entry, ...patch }), undefined);
  }
  const hidden = [entry, intent.scope.graph, outputs.find(o => o.role === 'recalls')!.pin, intent.subject];
  for (const target of hidden) {
    store.allowPin(reader, target, 'read', false);
    const hiddenOriginal = read();
    assert.equal(hiddenOriginal, undefined);
    assert.equal(store.resolve(reader, entry), undefined);
    assert.equal(store.view(reader, entry), undefined);
    assert.equal(inspect(store, reader, receipt), undefined);
    store.allowPin(reader, target, 'read', true);
  }
  store.allowPin(reader, entry, 'manifest', false);
  assert.equal(read(), undefined);
  assert.equal(inspect(store, reader, receipt), undefined);
});

test('unfinished work requires current permission for this purpose and recipient', () => {
  const { store, receipt, read, entry } = investigation(false);
  store.authoriseRead(reader, receipt);
  const ordinaryPartial = read();
  assert.equal(ordinaryPartial, undefined);
  assert.equal(inspect(store, reader, receipt), undefined);
  for (const purpose of ['formation', 'recovery', 'oversight', 'investigation']) {
    const access = { ...reader, purpose };
    assert.equal(inspect(store, access, receipt), undefined);
    store.authoriseRead(access, receipt);
    assert.deepEqual(inspect(store, access, receipt), { state: 'forming' });
    assert.ok(read(access)?.provisional);
  }
  const incident = { ...reader, purpose: 'incident', recipient: 'responder' };
  const other = { ...incident, recipient: 'other' };
  store.authoriseRead(incident, receipt, true);
  store.authoriseRead(other, receipt);
  const provisional = read(incident)!;
  assert.equal(provisional.provisional, true);
  assert.equal(provisional.outputs.filter(o => o.role === 'claim').length, 2);
  const otherRecipient = read(other);
  assert.equal(otherRecipient, undefined);
  assert.equal(read({ ...incident, purpose: 'reason' }), undefined);
  store.allowPin(incident, entry, 'provisional', false);
  assert.equal(read(incident), undefined);
});

test('a partial prefix cannot omit the required relationship or a manifest grant', () => {
  const { store, receipt, entry, outputs, read } = investigation(false);
  store.authoriseRead(reviewer, receipt);
  assert.equal(verify(store, reviewer, receipt)?.result, 'failed');
  store.allowPin(reviewer, entry, 'manifest', false);
  assert.equal(read(reviewer), undefined);
  assert.equal(inspect(store, reviewer, receipt), undefined);
  store.allowPin(reviewer, entry, 'manifest', true);
  assert.equal(inspect(store, reviewer, receipt)?.exception, 'verification failed');
  const recalls = outputs.find(o => o.role === 'recalls')!;
  recalls.pin.revision = 'new';
  store.changeOutput(receipt, 'recalls', 0, recalls);
  assert.equal(read(reviewer), undefined);
});

test('a dispute and a subsequent termination each prevent ordinary use', () => {
  const { store, receipt, read, facts, rule, intent } = investigation();
  store.authoriseRead(reader, receipt);
  store.authoriseRead(reviewer, receipt);
  assert.ok(read());
  const late = { ...rule, id: 'late', procedure: procedure('record') };
  store.seedFacts({ ...facts, requirements: [rule, late] });
  assert.equal(read(), undefined);
  assert.equal(inspect(store, reviewer, receipt)?.exception, 'disputed');
  const recalls = store.outputs(executor, receipt).find(o => o.role === 'recalls')!;
  store.allowPin(reviewer, recalls.pin, 'read', false);
  assert.equal(inspect(store, reviewer, receipt), undefined);
  store.allowPin(reviewer, recalls.pin, 'read', true);
  store.allowMemory(executor, intent.key, 'terminate', true);
  store.terminate(executor, receipt, store.activity(executor, receipt).version);
  assert.equal(store.disputed(executor, receipt), false);
  assert.equal(read(), undefined);
  assert.deepEqual(inspect(store, reviewer, receipt), { state: 'terminated' });
});

test('private responses, candidate status and contrary evidence remain tied to precise claims', () => {
  const { store, receipt, read, claim, outputs, intent } = investigation();
  store.authoriseRead(reader, receipt);
  const before = read()!;
  const responses = discussion(claim.pin);
  const [challenge, correction, refutation] = responses;
  const privateReason = challenge.reason;
  store.seedResponses(receipt, responses);
  const publicView = read()!;
  assert.equal(JSON.stringify(publicView).includes(privateReason), false);
  assert.deepEqual(publicView, before);
  for (const row of responses) {
    for (const ref of [row.pin, row.graph, row.source]) store.allowPin(reader, ref, 'read', true);
  }
  const visible = read()!;
  assert.deepEqual(visible.responses, responses);
  const reply = { ...challenge, target: correction.source };
  store.seedResponses(receipt, [reply, correction]);
  assert.deepEqual(read()!.responses, [reply, correction]);
  store.allowPin(reader, correction.pin, 'read', false);
  assert.deepEqual(read()!.responses, []);
  store.allowPin(reader, correction.pin, 'read', true);
  const cycle = { ...correction, source: { ...correction.source, name: 'second', identity: 'second' },
    pin: { ...correction.pin, name: 'second-link', identity: 'second-link' }, target: correction.source };
  store.allowPin(reader, cycle.source, 'read', true);
  store.allowPin(reader, cycle.pin, 'read', true);
  store.seedResponses(receipt, [reply, cycle, { ...correction, target: cycle.source }]);
  assert.deepEqual(read()!.responses, []);
  assert.notDeepEqual(correction.source, claim.pin);
  assert.deepEqual(refutation.target, claim.pin);
  assert.deepEqual(visible.outputs.find(o => o.role === 'claim')!.resource, claim.resource);
  assert.ok(visible.statuses.every(o => o.resource.spec.object.name === 'candidate'));
  assert.equal(visible.statuses.length, 10);
  assert.equal(visible.outputs.filter(o => o.role === 'evidence' && o.resource.spec.predicate.name === 'refutes').length, 1);
  store.seedResponses(receipt, [
    { ...challenge, target: { ...claim.pin, revision: '8' } },
    { ...refutation, source: correction.source },
    { ...correction, target: correction.source },
  ]);
  assert.deepEqual(read()!.responses, []);
  store.seedResponses(receipt, responses);
  store.allowPin(reader, claim.pin, 'read', false);
  const redacted = JSON.stringify(read());
  for (const item of [...responses, ...outputs.filter(o => o.ordinal === 1)]) {
    assert.equal(redacted.includes(item.pin.name), false);
  }
  assert.equal(redacted.includes(intent.procedure.inputs[0]!.identity), false);
  assert.equal(redacted.includes('"ordinal"'), false);
  const evidence = intent.procedure.inputs[1]!;
  store.allowPin(reader, evidence, 'read', false);
  assert.equal(JSON.stringify(read()).includes(evidence.identity), false);
});

test('responses cannot reintroduce a restricted branch as another claim’s correction or evidence', () => {
  const { store, receipt, claim, read, outputs, intent } = investigation();
  store.authoriseRead(reader, receipt);
  const other = outputs.find(o => o.role === 'claim' && o.ordinal === 2)!;
  const [challenge, replacement, refutation] = discussion(other.pin);
  for (const row of [challenge, replacement, refutation]) {
    for (const pin of [row.graph, row.pin, row.source]) store.allowPin(reader, pin, 'read', true);
  }
  const evidence = intent.procedure.inputs[0]!;
  const link = outputs.find(o => o.role === 'interpretation' && o.ordinal === 1)!.pin;
  store.allowPin(reader, evidence, 'read', false);
  assert.ok(store.permitted(reader, claim.pin, 'read'));
  const before = read()!;
  assert.equal(JSON.stringify(before).includes(claim.pin.identity), false);
  store.seedResponses(receipt, [
    { ...replacement, source: claim.pin }, { ...challenge, target: claim.pin }, { ...refutation, pin: link },
  ]);
  assert.deepEqual(read(), before);
  store.seedResponses(receipt, [
    { ...replacement, pin: link }, { ...challenge, target: replacement.source },
  ]);
  assert.deepEqual(read(), before);
  store.allowPin(reader, evidence, 'read', true);
  store.allowPin(reader, link, 'read', false);
  store.seedResponses(receipt, [{ ...refutation, source: evidence }, { ...replacement, source: claim.pin }]);
  assert.deepEqual(read(), before);
  store.allowPin(reader, link, 'read', true);
  store.seedResponses(receipt, [{ ...replacement, source: claim.pin }]);
  assert.deepEqual(read()!.responses, []);
});

test('decisions for a shared act retain the perspective of each requirement', () => {
  const { store, receipt, facts, intent, read } = investigation(true, true);
  store.authoriseAssessment(reviewer, intent);
  for (const rule of facts.requirements) assess(store, reviewer, rule, receipt);
  store.authoriseRead(reviewer, receipt);
  assert.deepEqual(read(reviewer)!.determinations.map(d => [d.perspective, d.result]), [
    ['office', 'satisfied'], ['office-second', 'unmet'],
  ]);
});

test('a repaired group is provisional until its own verification', () => {
  const { store, receipt, claim, intent, read } = investigation(false);
  assert.equal(advance(store, executor, receipt), 'progress');
  claim.resource.spec.object.literal = 'damaged';
  store.changeOutput(receipt, 'claim', 1, claim);
  assert.equal(verify(store, reviewer, receipt)?.result, 'failed');
  store.authoriseRead(reviewer, receipt);
  assert.equal(inspect(store, reviewer, receipt)?.exception, 'verification failed');
  store.allowMemory(executor, intent.key, 'repair', true);
  store.repair(executor, receipt, 1);
  store.authoriseRead(reviewer, receipt);
  store.authoriseRead(reader, receipt);
  assert.equal(read(), undefined);
  const repaired = read(reviewer);
  assert.ok(repaired?.provisional);
  assert.deepEqual(inspect(store, reviewer, receipt), { state: 'forming' });
  const claims = repaired.outputs.filter(o => o.role === 'claim');
  assert.equal(claims.length, 3);
  assert.equal(claims.find(o => o.pin.identity === claim.pin.identity)?.pin.revision, '2');
  assert.equal(verify(store, reviewer, receipt)?.result, 'verified');
  assert.equal(read()!.provisional, false);
});

test('assessment history and verification require current access and exact contents', () => {
  const { store, receipt, claim, read, intent, rule } = investigation();
  store.authoriseAssessment(reviewer, intent);
  const original = assess(store, reviewer, rule, receipt);
  store.authoriseRead(reader, receipt);
  assert.deepEqual(read()!.determinations, []);
  store.authoriseAssessment(reader, intent);
  assert.deepEqual(read()!.determinations.map(d => d.result), [original.result]);
  store.allowPin(reader, intent.procedure.inputs[0]!, 'read', false);
  assert.deepEqual(read()!.determinations, []);
  store.authoriseRead(reader, receipt);
  store.allowMemory(reader, intent.key, 'assess', false);
  assert.deepEqual(read()!.determinations, []);
  claim.resource.spec.object.literal = 'changed after verification';
  store.changeOutput(receipt, 'claim', 1, claim);
  assert.equal(read(), undefined);
  assert.equal(inspect(store, reader, receipt), undefined);
});

test('past and current determinations use their own evidence grants', () => {
  const { store, receipt, facts, intent, rule, read } = investigation();
  store.authoriseAssessment(reviewer, intent);
  store.authoriseRead(reviewer, receipt);
  const january = pin('Evidence', 'custody');
  const june = { ...january, revision: '2' };
  for (const ref of [january, june]) {
    const intact = ref === january;
    if (!intact) store.policy.setTime(180);
    store.seedFacts({ ...facts, preservation: { pin: ref, subject: facts.subject, intact } });
    assess(store, reviewer, rule, receipt);
  }
  const history = () => read(reviewer)!.determinations.map(d => d.at);
  assert.deepEqual(history(), []);
  store.allowPin(reviewer, june, 'read', true);
  assert.deepEqual(history(), [180]);
  store.allowPin(reviewer, january, 'read', true);
  assert.deepEqual(history(), [30, 180]);
  store.allowMemory(reviewer, intent.key, 'source', false);
  assert.deepEqual(history(), []);
});

test('a permitted preserved copy recovers only the pinned mapping revision', async () => {
  const store = new MemoryService();
  const { request, handle, mapping7 } = await started({ service: store, remember: true, terms: { remember: true } });
  const signal = new AbortController().signal;
  const ops = contextOps(store, signal);
  await ops.assemble(handle);
  const { access } = store.authoriseObservation(request, mapping7);
  const material = await ops.readInput(handle, 'readMapping', mapping7);
  store.acknowledgeDelivery(handle);
  const receipt = submitMemory(store, handle, {
    kind: 'remember', requestId: 'ledger-alias', ref: mapping7, interpretation: 'Ledger consumes this alias.',
  }, signal);
  const { intent } = store.activity(access, receipt);
  store.authoriseFormation(executor, intent);
  while (advance(store, executor, receipt) === 'progress') {}
  assert.equal(verify(store, executor, receipt)?.result, 'verified');
  store.authoriseRead(reader, receipt);
  const entry = inspect(store, reader, receipt)!.completed!;
  const read = () => retrieve(store, reader, entry)!;
  const source = intent.subject;
  assert.equal(read().sources[0]!.text, material.text);
  store.seedMaterial({ ref: { ...mapping7, revision: '8' }, text: 'replacement', locations: ['AU'], sensitivity: 'public' });
  store.missing.add(pinKey(source));
  const missing = read();
  assert.equal(missing.gaps.length, 1);
  assert.equal(JSON.stringify(missing).includes('replacement'), false);
  const direct = preserved(source, material.text);
  const allow = (pin: Pin) => store.allowPin(reader, pin, 'read', true);
  store.seedProvenance(direct.provenance);
  store.seedCopy(source, direct);
  assert.deepEqual(read(), missing);
  allow(direct.location);
  assert.deepEqual(read(), missing);
  allow(direct.provenance.pin);
  for (const corrupt of [
    { ...direct, text: 'corrupt' }, { ...direct, location: source },
    { ...direct, provenance: { ...direct.provenance, start: -1 } },
    { ...direct, provenance: { ...direct.provenance, end: 4 } },
    { ...direct, provenance: { ...direct.provenance, source: { ...source, identity: 'another' } } },
    { ...direct, provenance: { ...direct.provenance, source: { ...source, revision: '8' } } },
  ]) {
    store.seedCopy(source, corrupt);
    assert.deepEqual(read(), missing);
  }
  store.seedCopy(source, direct);
  const restored = read();
  const distinctSources = new Set(restored.sources.map(s => pinKey(s.pin))).size;
  const recalledRevision = restored.sources[0]!.pin.revision;
  assert.deepEqual([distinctSources, recalledRevision], [1, '7']);
  assert.deepEqual(restored.gaps, []);
  assert.equal(restored.sources[0]!.text, material.text);
  store.authoriseRead(reviewer, receipt);
  assert.deepEqual(retrieve(store, reviewer, entry), missing);
  for (const pin of [direct.location, direct.provenance.pin]) store.allowPin(reviewer, pin, 'read', true);
  assert.deepEqual(retrieve(store, reviewer, entry), restored);
  const extract = preserved(source, material.text, 7, 12);
  store.seedCopy(source, extract);
  allow(extract.location);
  allow(extract.provenance.pin);
  assert.deepEqual(read(), missing);
  store.seedProvenance(extract.provenance);
  assert.equal(read().sources[0]!.text, 'reads');
  assert.deepEqual(read().sources[0]!.range, [7, 12]);
  store.seedCopy(source, { ...extract, text: 'other' });
  assert.deepEqual(read(), missing);
  store.seedCopy(source, extract);
  store.allowPin(reader, source, 'read', false);
  assert.equal(retrieve(store, reader, entry), undefined);
});

test('later evidence loss preserves the verdict and earlier decision but prevents fresh satisfaction', () => {
  const { store, intent, receipt, rule, read } = investigation();
  store.authoriseAssessment(reviewer, intent);
  store.authoriseRead(reviewer, receipt);
  const original = assess(store, reviewer, rule, receipt);
  const before = store.verification(reviewer, receipt);
  const missing = intent.procedure.inputs[0]!;
  store.missing.add(pinKey(missing));
  assert.deepEqual(read(reviewer)?.gaps, [missing]);
  assert.equal(assess(store, reviewer, rule, receipt).result, 'indeterminate');
  assert.deepEqual(store.history(reviewer, rule).map(d => d.result), ['satisfied', 'indeterminate']);
  assert.deepEqual(store.history(reviewer, rule)[0], original);
  assert.deepEqual(store.verification(reviewer, receipt), before);
});

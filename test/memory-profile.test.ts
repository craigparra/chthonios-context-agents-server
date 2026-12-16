import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextOps } from '../src/execution/context.ts';
import type { Activity } from '../src/memory/acceptance.ts';
import { qualify } from '../src/memory/policy.ts';
import { buildOutputs, validateOutputs, type Output } from '../src/memory/profile.ts';
import { started } from './execution-fixture.ts';
import { monday, pin, procedure, profile as vocabulary } from './memory-fixture.ts';
import { MemoryService } from './memory-service.ts';

function profile(...args: Parameters<typeof vocabulary>) {
  return { ...vocabulary(...args), subjectRecord: monday().occurrence };
}

function policy(kind: 'record' | 'investigate', failed = false): Activity {
  const facts = monday();
  const rule = facts.requirements[0]!;
  rule.procedure = procedure(kind);
  if (failed) {
    facts.occurrence.trigger = rule.trigger = 'failed';
    facts.occurrence.source = facts.subject = pin('Outcome', 'failed');
  }
  if (kind === 'investigate') {
    rule.scope.author = 'specialist';
    facts.occurrence.source = pin('Acceptance', 'review');
    facts.commission = {
      trigger: facts.occurrence.source, subject: facts.subject, mandate: rule.scope.mandate, from: 10, until: 20,
    };
  }
  const intent = qualify(facts).intents[0]!;
  return {
    receipt: { request: kind + '-' + failed }, intent, requirements: intent.requirements,
    version: 1, acceptedAt: 30, chain: ['office'], ceiling: intent.procedure.ceiling, state: 'accepted', steps: [],
  };
}

function entry(outputs: readonly Output[]) {
  return outputs.find(o => o.role === 'entry')!.resource.spec;
}

test('one pinned original, individually contestable claims', async () => {
  const service = new MemoryService();
  const { request, handle, mapping7 } = await started({ service, remember: true, terms: { remember: true } });
  const { access, facts } = service.authoriseObservation(request, mapping7);
  const signal = new AbortController().signal;
  const ops = contextOps(service, signal);
  await ops.assemble(handle);
  const material = await ops.readInput(handle, 'readMapping', mapping7);
  service.acknowledgeDelivery(handle);
  const interpretation = 'Ledger consumes the order number through this alias.';
  const receipt = service.submit(handle, {
    kind: 'remember', requestId: '[]//,?!#別":.-+', ref: mapping7, interpretation,
  }, signal);
  const analyst = service.activity(access, receipt);
  const terms = profile(service.identity.graphs, [facts.subject]);
  const activity = policy('investigate');
  const sets = [policy('record', true), policy('record'), analyst, activity].map(act => {
    const outputs = buildOutputs(act, terms, 50);
    validateOutputs(act, terms, outputs);
    return outputs;
  });
  const interpretationCounts = sets.map(set => set.filter(o => o.role === 'interpretation').length);
  const acceptanceTypes = entry(sets[1]!).memory.memoryType.map(type => type.name);
  const outputs = sets[3]!;
  const originalLinks = outputs.filter(o => o.role === 'recalls');
  const claims = outputs.filter(o => o.role === 'claim');
  const relationships = outputs.filter(o => ['recalls', 'interpretation', 'evidence'].includes(o.role));
  const candidateStatuses = outputs.filter(o => o.role.endsWith('-status') &&
    o.role !== 'claim' && o.role !== 'entry' && o.role !== 'activity' && o.resource.spec.object.name === 'candidate');
  const names = sets.flat().map(o => o.pin.name);
  const wrongIdentity = structuredClone(outputs);
  entry(wrongIdentity).memory.sourceIdentity = 'recreated';
  assert.deepEqual(interpretationCounts, [0, 0, 1, 3]);
  assert.deepEqual(acceptanceTypes, ['episodic', 'prospective']);
  assert.equal(originalLinks.length, 1);
  assert.equal(candidateStatuses.length, claims.length + relationships.length);
  assert.ok(names.every(name => /^[a-zA-Z0-9]([-_a-zA-Z0-9]*[a-zA-Z0-9])?$/.test(name)));
  assert.throws(() => validateOutputs(activity, terms, wrongIdentity));
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(entry(sets[0]!).memory.memoryType.map(t => t.name), ['episodic']);
  const observation = sets[2]!;
  const { memory, prov } = entry(observation);
  assert.deepEqual(memory.memoryType.map(t => t.name), ['semantic']);
  assert.equal(memory.sourceRevision, '7');
  assert.equal(memory.sourceIdentity, facts.subject.identity);
  assert.equal(prov.wasAttributedTo.name, request.appointment);
  assert.equal(prov.generatedAtTime, 50);
  const formation = observation.find(o => o.role === 'activity')!;
  assert.equal(prov.wasGeneratedBy.name, formation.pin.name);
  assert.equal(formation.resource.spec.prov.wasAssociatedWith.name, 'memory-service');
  assert.deepEqual(formation.resource.spec.delivered, [{ input: facts.subject, digest: material.digest, sequence: 2 }]);
  assert.deepEqual(observation.find(o => o.role === 'claim')!.resource.spec.object, { literal: interpretation });
  const investigation = outputs.find(o => o.role === 'activity')!.resource.spec;
  for (const input of [activity.intent.occurrence.source, activity.intent.subject, activity.intent.procedure.pin,
    activity.requirements[0]!.policy, ...activity.intent.procedure.inputs]) {
    assert.ok(investigation.prov.used.some(p => p.identity === input.identity));
  }
  assert.equal(activity.ceiling, claims.length);
  assert.deepEqual(claims.map(o => o.ordinal), [1, 2, 3]);
  for (const claim of claims) {
    const group = outputs.filter(o => o.ordinal === claim.ordinal);
    for (const role of ['interpretation', 'evidence'] as const) {
      const link = group.find(o => o.role === role)!;
      assert.ok(link.role === 'interpretation' || link.role === 'evidence');
      assert.equal(link.resource.spec.object.name, claim.pin.name);
    }
  }
});

test('graph ownership, targets, templates and evidence are checked against the frozen act', () => {
  const activity = policy('investigate');
  const terms = profile();
  const outputs = buildOutputs(activity, terms, 40);
  const reject = (changed: readonly Output[]) => assert.throws(() => validateOutputs(activity, terms, changed));
  reject([...outputs, outputs.find(o => o.role === 'recalls')!]);
  reject(outputs.filter(o => o.role !== 'evidence'));
  reject(outputs.filter(o => o.ordinal !== 3));
  const forged = structuredClone(outputs);
  entry(forged).prov.wasAttributedTo.name = 'policy-service';
  reject(forged);
  const parent = structuredClone(outputs);
  parent.find(o => o.role === 'claim')!.resource.metadata.annotations['iac.chthonios.org/parent-resource'] = 'other';
  reject(parent);
  const wrongGroup = structuredClone(outputs);
  wrongGroup.find(o => o.role === 'interpretation')!.resource.spec.object.apiVersion = 'other/v1';
  reject(wrongGroup);
  for (const patch of [
    { identity: 'different' }, { revision: '8' }, { apiVersion: 'other/v1' }, { namespace: 'elsewhere' },
  ]) {
    const changed = profile();
    Object.assign(changed.targets.find(t => t.name === activity.intent.subject.name)!, patch);
    assert.throws(() => validateOutputs(activity, changed, outputs));
  }
  const alias = profile();
  alias.targets.find(t => t.name === activity.intent.subject.name)!.name = 'ORDERSPLAN';
  validateOutputs(activity, alias, outputs);
  const other = profile();
  other.graphs[0]!.owner = 'elsewhere';
  assert.throws(() => validateOutputs(activity, other, outputs));
  const scheme = profile();
  scheme.types.find(t => t.concept.name === 'semantic')!.scheme.name = 'Other';
  assert.throws(() => buildOutputs(activity, scheme, 40));
  const wrongTemplate = profile();
  wrongTemplate.claim.predicate.namespace = 'eval';
  wrongTemplate.claim.predicate.name = 'supports';
  assert.throws(() => buildOutputs(activity, wrongTemplate, 40));
  const missing = profile();
  missing.investigation.pop();
  assert.throws(() => buildOutputs(activity, missing, 40));
  const citation = policy('investigate');
  const evidence = citation.intent.procedure.inputs[0]!;
  evidence.apiVersion = 'other/v1';
  const foreign = profile();
  foreign.targets.push(evidence);
  foreign.investigation[0]!.evidence = evidence;
  assert.throws(() => buildOutputs(citation, foreign, 40));
});

test('vocabulary names match without case and preserve the service spelling', () => {
  const activity = policy('investigate');
  const alias = profile();
  const semantic = alias.types.find(t => t.concept.name === 'semantic')!;
  semantic.concept.name = 'Semantic';
  semantic.scheme.name = 'memorytypescheme';
  alias.properties.recalls.name = 'Recalls';
  alias.candidate.name = 'Candidate';
  alias.claim.predicate.name = 'Description';
  const outputs = buildOutputs(activity, alias, 40);
  validateOutputs(activity, alias, outputs);
  assert.equal(entry(outputs).memory.memoryType[0]!.name, 'Semantic');
  assert.equal(outputs.find(o => o.role === 'recalls')!.resource.spec.predicate.name, 'Recalls');
  assert.equal(outputs.find(o => o.role === 'claim')!.resource.spec.predicate.name, 'Description');
  assert.equal(outputs.find(o => o.role === 'claim-status')!.resource.spec.object.name, 'Candidate');
  for (const field of ['apiVersion', 'kind', 'namespace'] as const) {
    const wrong = structuredClone(alias);
    wrong.candidate[field] = alias.candidate[field]!.toUpperCase();
    assert.throws(() => buildOutputs(activity, wrong, 40));
  }
});

test('formation time and names survive recovery and detached snapshots', () => {
  const activity = { ...policy('record'), formedAt: 50 };
  const terms = profile();
  const original = buildOutputs(activity, terms, 50);
  const retry = buildOutputs({ ...activity, version: 4 }, terms, 50);
  assert.deepEqual(retry, original);
  entry(retry).prov.generatedAtTime = 51;
  assert.throws(() => validateOutputs(activity, terms, retry));
  assert.throws(() => validateOutputs(policy('record'), terms, retry));
  assert.equal(entry(original).prov.generatedAtTime, 50);
  assert.throws(() => buildOutputs(policy('record'), terms, 10));
});

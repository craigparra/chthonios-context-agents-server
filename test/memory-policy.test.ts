import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliberateKey, pinKey, qualify, type Requirement } from '../src/memory/policy.ts';
import { started } from './execution-fixture.ts';
import { monday, pin } from './memory-fixture.ts';

test('Monday attaches before delivery', () => {
  function check(patch: Partial<NonNullable<Requirement['acceptance']>>) {
    const facts = monday();
    const rule = facts.requirements[0]!;
    Object.assign(rule.acceptance!, patch);
    return qualify(facts);
  }
  const won = check({ recordedAt: 30, until: 11 });
  assert.equal(won.intents.length, 1);
  const lost = check({ reservation: { winner: 'other' } });
  const missing = check({ reservation: {} });
  const dispute = check({ disputed: true });
  const coverage = [won.intents[0]!, lost.gaps[0]!, missing.gaps[0]!, dispute.gaps[0]!].map(r => r.coverage);
  assert.deepEqual(coverage, ['covered', 'excluded', 'unknown', 'disputed']);
  for (const result of [lost, missing, dispute, check({ conditions: false }), check({ mandate: false }),
    check({ until: 10 }), check({ from: 11 }), check({ mandate: undefined })]) {
    assert.equal(result.intents.length, 0);
    assert.equal(result.gaps[0]!.authority, 'Orders');
  }
  const shortfall = check({ operational: false }).gaps[0]!;
  assert.equal(shortfall.coverage, 'covered');
  assert.equal(shortfall.reason, 'capacity');
});

test('complete sharing groups agree before deriving an act key', () => {
  const facts = monday();
  const first = facts.requirements[0]!;
  const second = { ...structuredClone(first), id: 'governance', revision: '2' };
  facts.requirements.push(second);
  const shared = qualify(facts);
  facts.requirements.reverse();
  const reversed = qualify(facts);
  second.procedure.pin.revision = '2';
  const conflict = qualify(facts);
  second.share = 'other';
  const independent = qualify(facts);
  const restricted = qualify({ ...facts, complete: false });
  const ordinary = qualify({ ...facts, occurrence: { ...facts.occurrence, trigger: 'mutation' } });
  assert.equal(shared.intents.length, 1);
  assert.equal(shared.intents[0]!.requirements.length, 2);
  assert.equal(reversed.intents[0]!.key, shared.intents[0]!.key);
  assert.equal(independent.intents.length, 2);
  assert.deepEqual([conflict.intents.length, restricted.intents.length, ordinary.intents.length], [0, 0, 0]);
  assert.equal(conflict.gaps[0]!.reason, 'conflict');
  assert.equal(conflict.gaps[0]!.group, shared.intents[0]!.group);
  assert.equal(restricted.gaps[0]!.reason, 'incomplete');
  assert.equal(ordinary.gaps.length, 0);
  const original = qualify(monday()).intents[0]!;
  assert.equal(original.key, shared.intents[0]!.key);
  assert.equal(original.binding, reversed.intents[0]!.binding);
  assert.equal(shared.intents[0]!.requirements[1]!.procedure.pin.revision, '1');
  assert.notEqual(independent.intents[0]!.key, independent.intents[1]!.key);
});

test('sharing is explicit and cannot override incompatible instructions', () => {
  for (const change of [
    (r: Requirement) => { r.scope.owner = 'other'; },
    (r: Requirement) => { r.scope.author = 'other'; },
    (r: Requirement) => { r.scope.graph.identity = 'other'; },
    (r: Requirement) => { r.scope.mandate.revision = '2'; },
    (r: Requirement) => { r.procedure.inputs.push(pin('Evidence', 'extra')); },
    (r: Requirement) => { r.procedure.assurance = 'independent'; },
    (r: Requirement) => { r.funding.payer = 'other'; },
  ]) {
    const facts = monday();
    const first = facts.requirements[0]!;
    const second = { ...structuredClone(first), id: 'risk' };
    change(second);
    facts.requirements.push(second);
    assert.equal(qualify(facts).intents.length, 0);
    delete first.share;
    delete second.share;
    assert.equal(qualify(facts).intents.length, 2);
  }
});

test('qualified pins preserve spelling, address scope, identity and revision', () => {
  const facts = monday();
  const original = facts.subject;
  const caseVariant = { ...original, name: original.name.toUpperCase() };
  const recreated = { ...original, identity: 'next' };
  assert.equal(pinKey(caseVariant), pinKey(original));
  assert.notEqual(pinKey(recreated), pinKey(original));
  const intent = qualify(facts).intents[0]!;
  const retry = qualify({ ...facts, subject: caseVariant }).intents[0]!;
  assert.equal(retry.subject.name, 'ORDERSPLAN');
  assert.equal(retry.key, intent.key);
  assert.equal(retry.binding, intent.binding);
  for (const field of ['context', 'apiVersion', 'namespace', 'kind', 'identity', 'revision']) {
    const changed = { ...original, [field]: 'different' };
    assert.notEqual(pinKey(changed), pinKey(original));
    assert.notEqual(qualify({ ...facts, subject: changed }).intents[0]?.key, intent.key);
  }
  facts.subject.identity = '';
  assert.throws(() => pinKey(facts.subject));
  assert.equal(qualify(facts).intents.length, 0);
  assert.equal(qualify(facts).gaps[0]!.coverage, 'unknown');
});

test('committed outcomes and a later review use the applicable historical rule and original subject', () => {
  const facts = monday();
  const rule = facts.requirements[0]!;
  const original = qualify(facts).intents[0]!;
  facts.occurrence = { ...facts.occurrence, id: 'friday', source: pin('Acceptance', 'review'), effectiveAt: 50, recordedAt: 51 };
  assert.equal(qualify(facts).intents.length, 0);
  rule.until = rule.acceptance!.until = 60;
  assert.equal(qualify(facts).intents.length, 0);
  facts.commission = {
    trigger: facts.occurrence.source, subject: facts.subject, mandate: rule.scope.mandate, from: 50, until: 60,
  };
  const review = qualify(facts).intents[0]!;
  assert.deepEqual(review.subject, original.subject);
  assert.notEqual(review.key, original.key);
  for (const trigger of ['succeeded', 'failed'] as const) {
    facts.occurrence.trigger = trigger;
    assert.equal(qualify(facts).intents.length, 0);
    rule.trigger = trigger;
    assert.equal(qualify(facts).intents.length, 1);
  }
});

test('opaque request IDs are local to the authenticated attempt and appointment generation', async () => {
  const { service, request } = await started();
  const { start } = service.inspect(request.actor, request);
  const id = 'a",/]';
  const key = deliberateKey(start, id);
  for (const field of ['actor', 'principal', 'programme', 'context', 'commission', 'appointment', 'attempt']) {
    assert.notEqual(deliberateKey({ ...start, [field]: 'different' }, id), key);
  }
  assert.notEqual(deliberateKey({ ...start, generation: start.generation + 1 }, id), key);
  assert.notEqual(deliberateKey(start, id.toUpperCase()), key);
  assert.throws(() => deliberateKey(start, ' '));
  assert.throws(() => deliberateKey({ ...start, generation: NaN }, id));
});

test('absence of reservation history cannot waive the allocation check', () => {
  const facts = monday();
  const rule = facts.requirements[0]!;
  rule.acceptance!.reservation = undefined;
  assert.equal(qualify(facts).gaps[0]?.coverage, 'unknown');
  rule.acceptance!.reservation = 'none-required';
  assert.equal(qualify(facts).intents.length, 1);
  delete rule.acceptance;
  assert.equal(qualify(facts).gaps[0]?.coverage, 'unknown');
});

test('independent obligations with local rule identifiers keep their governing policy identity', () => {
  const facts = monday();
  const rule = facts.requirements[0]!;
  delete rule.share;
  facts.requirements.push({ ...rule, policy: pin('Policy', 'Risk') });
  assert.equal(qualify(facts).intents.length, 2);
});

test('an operational shortage cannot hide a conflicting covered procedure in either order', () => {
  const facts = monday();
  const original = qualify(facts).intents[0]!;
  const second = { ...structuredClone(facts.requirements[0]!), id: 'governance' };
  second.acceptance!.operational = false;
  second.procedure.pin.revision = '2';
  facts.requirements.push(second);
  const forward = qualify(facts);
  const reverse = qualify({ ...facts, requirements: facts.requirements.toReversed() });
  for (const result of [forward, reverse]) {
    assert.equal(result.intents.length, 0);
    assert.deepEqual(result.gaps.map(g => g.reason).sort(), ['capacity', 'conflict']);
    assert.ok(result.gaps.every(g => g.group === original.group && g.coverage === 'covered'));
  }
});

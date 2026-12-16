import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resourceKey, validTerms } from '../src/execution/terms.ts';
import { pinKey } from '../src/memory/policy.ts';
import { mandatory, resolve } from '../src/retrieval/policy.ts';
import { orders } from './retrieval-fixture.ts';

test('The duty survives a missing recollection', () => {
  const { start, terms, policies, bindings, facts, pins } = orders();
  const { acceptanceMemory: _missing, ...committed } = facts;
  const effective = resolve(start, terms, policies, bindings)!;
  const brief = mandatory(effective, committed);
  const reversed = resolve(start, terms, policies, bindings.toReversed());
  const noGrant = resolve(start, terms, policies.slice(0, -1), bindings);
  const commission = bindings.find(b => b.level === 'commission')!;
  const conflict = resolve(start, terms, policies, [...bindings, { ...commission, ranking: { name: 'other' } }]);
  const links = new Map(facts.links);
  links.delete(pinKey(pins.mapping7));
  const incomplete = mandatory(effective, { ...committed, links });

  assert.deepEqual(brief.obligations.map(o => o.id), ['check-ledger'])
  assert.deepEqual(reversed, effective)
  assert.equal(effective.ranking.name, 'commission')
  assert.deepEqual([noGrant, conflict, incomplete.complete], [undefined, undefined, false])
  assert.equal(brief.complete, true);
  assert.deepEqual(new Set(brief.required.map(pinKey)), new Set(Object.values(pins).map(pinKey)));
  assert.equal(brief.required.length, Object.keys(pins).length);
  assert.ok(incomplete.gaps.length);
  const overflow = mandatory({ ...effective, limits: { ...effective.limits, mandatory: 2 } }, facts);
  assert.equal(overflow.complete, false);
  assert.ok(overflow.required.length <= 2 && overflow.gaps.length);
});

test('Only the admitted class, programme, mandate, commission and exact policy chain can opt in', () => {
  const { start, terms, policies, bindings } = orders();
  for (const change of [
    { classRevision: 'other' }, { programme: 'Billing' }, { goalRevision: 'other' }, { commission: 'other' },
    { context: 'elsewhere' }, { termsRevision: 'other' }, { chain: [start.commission, 'other'] },
    { policyRevisions: start.policyRevisions.toReversed() },
  ]) assert.equal(resolve({ ...start, ...change }, terms, policies, bindings), undefined);
  for (const binding of bindings) {
    assert.equal(resolve(start, terms, policies, bindings.filter(b => b !== binding)), undefined);
    const stale = bindings.map(b => b === binding ? { ...b, ownerRevision: 'stale' } : b);
    assert.equal(resolve(start, terms, policies, stale), undefined);
  }
  assert.equal(resolve(start, { ...terms, retrieval: undefined }, policies, bindings), undefined);
  for (const policy of policies) {
    const disabled = policies.map(p => p === policy ? { ...p, retrieval: undefined } : p);
    assert.equal(resolve(start, terms, disabled, bindings), undefined);
  }
  const issued = {
    ref: start.commission, recipient: start.appointment, issuer: start.programme, programme: start.programme,
    goalRevision: start.goalRevision, mandate: start.evidence.authority, grant: start.chain[1]!,
    inputs: terms.inputs.map(resourceKey), tools: [], term: terms.deadline, budget: terms.cap, delegation: true,
  };
  assert.equal(validTerms(start.context, issued, terms, policies, 0), true);
  const invalid = false as unknown as true;
  assert.equal(validTerms(start.context, issued, { ...terms, retrieval: invalid }, policies, 0), false);
  assert.equal(validTerms(start.context, issued, terms, policies.map(p => ({ ...p, retrieval: invalid })), 0), false);
});

test('Requirements accumulate while permissions and limits narrow independently of ranking', () => {
  const { start, terms, policies, bindings } = orders();
  const constrained = bindings.map(b => b.level === 'commission'
    ? { ...b, ranking: undefined, requirements: ['another'], routes: ['graph'] as const,
      limits: { ...b.limits, pages: 1 } } : b);
  const effective = resolve(start, terms, policies, constrained)!;
  assert.deepEqual(effective.requirements, ['another', 'check-ledger']);
  assert.deepEqual(effective.routes, ['graph']);
  assert.equal(effective.limits.pages, 1);
  assert.equal(effective.ranking.name, 'mandate');
  assert.equal(resolve(start, terms, policies, constrained.map(b => ({ ...b, routes: [] }))), undefined);
  assert.equal(resolve(start, terms, policies, constrained.map(b => ({
    ...b, limits: { ...b.limits, pages: NaN },
  }))), undefined);
});

test('Missing grants, incomplete pages and foreign obligations cannot establish a complete brief', () => {
  const { start, terms, policies, bindings, facts, pins } = orders();
  const sparse = [...policies];
  delete sparse[1];
  assert.equal(resolve(start, terms, sparse, bindings), undefined);
  const profile = resolve(start, terms, policies, bindings)!;
  assert.equal(mandatory(profile, { ...facts, complete: false }).complete, false);
  const foreign = { id: 'check-ledger', duty: { ...pins.duty, context: 'other' } };
  const brief = mandatory(profile, { ...facts, acceptance: [foreign] });
  assert.equal(brief.complete, false);
  assert.deepEqual(brief.obligations, []);
  const view = mandatory(profile, facts);
  view.obligations[0]!.duty.identity = 'recreated';
  assert.equal(mandatory(profile, facts).complete, true);
});

test('A complete set of links cannot substitute another trigger or revision for the commissioned plan', () => {
  const { start, terms, policies, bindings, facts, pins } = orders();
  const profile = resolve(start, terms, policies, bindings)!;
  for (const trigger of [pins.mapping8, { ...pins.plan, revision: '2' }]) {
    const links = new Map(facts.links).set(pinKey(trigger), []);
    const brief = mandatory(profile, { ...facts, trigger, links });
    assert.equal(brief.complete, false);
    assert.ok(brief.gaps.length);
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { damage, measure, misses, score, type Case } from '../examples/tasks/corpus-damage.ts';
import { readSnapshot } from '@chthonios/context-agents/src/checks/snapshot.js';
import { writeClaim, writeUnit } from '@chthonios/context-agents/src/checks/write.js';
import { handbookReader, member, ns } from './handbook-fixture.ts';

const snapshot = () => readSnapshot(handbookReader(), ns);
const text = (w: ReturnType<typeof writeClaim>) => ('text' in w ? w.text : JSON.stringify(w));

test('a set edit changes what the judge reads, and leaves the snapshot it came from alone', async () => {
  const s = await snapshot();
  const name = s.statements.find((x) => x.claim === 's02-c01' && x.predicate.name === 'timeLimit')!.name;
  const changed = damage(s, [{ set: name, object: { value: 'P5D' } }]);
  assert.match(text(writeClaim(changed, member, 's02-c01')), /\| time limit \| P5D$/m);
  assert.match(text(writeClaim(s, member, 's02-c01')), /\| time limit \| P2D$/m);
});

test('a dropped claim leaves no trace in the unit the judge reads', async () => {
  const s = await snapshot();
  const out = text(writeUnit(damage(s, [{ dropClaim: 's01-c01' }]), member, 'u2-cfa2'));
  assert.doesNotMatch(out, /Claim s01-c01:/);
  assert.match(out, /^Claim s01-c02:\n- \(no Statements\)$/m, 'the handbook\'s own merged claim stays');
  assert.match(out, /^Claim s01-c03:$/m);
});

test('a drop edit removes one Statement, and an add edit adds one to a claim', async () => {
  const s = await snapshot();
  const name = s.statements.find((x) => x.claim === 's02-c01' && x.predicate.name === 'exceptWhen')!.name;
  assert.doesNotMatch(text(writeClaim(damage(s, [{ drop: name }]), member, 's02-c01')), /except when/);
  const added = damage(s, [{ add: { ...s.statements.find((x) => x.name === name)!, name: 'extra', object: { value: 'subcontractors too' } } }]);
  assert.match(text(writeClaim(added, member, 's02-c01')), /\| except when \| subcontractors too$/m);
});

const cases: Case[] = [
  { kind: 'exception', about: 'a', claim: 's02-c01', unit: 'u6-de25', edits: [] },
  { kind: 'exception', about: 'b', claim: 's02-c01', unit: 'u6-de25', edits: [] },
  { kind: 'correct', about: 'c', claim: 's02-c01', unit: 'u6-de25', edits: [] },
];
const withBase: Case[] = [{ kind: 'baseline', about: 'unchanged', claim: 's02-c01', unit: 'u6-de25', edits: [] }, ...cases];

test('a case is caught when either judge rejects it, and each judge is also counted alone', async () => {
  const verdicts: Record<string, string[]> = { faithful: ['entailed', 'overstated', 'entailed', 'entailed'], complete: ['complete', 'complete', 'incomplete', 'complete'] };
  const results = await measure(await snapshot(), member, withBase, {
    judge: async (which) => ({ verdict: verdicts[which]!.shift()!, cost: 0 }),
    worst: () => 0, budget: Infinity,
  });
  const rows = score(results, { damageCaughtPerKind: 0.9, correctRejectedAtMost: 0.1 });
  assert.deepEqual(rows.exception, { cases: 2, unmeasured: 0, caught: 2, faithful: 1, complete: 1, unsure: 0, failed: 0, pass: true });
  assert.deepEqual(rows.correct, { cases: 1, unmeasured: 0, caught: 0, faithful: 0, complete: 0, unsure: 0, failed: 0, pass: true });
});

test('unsure counts as missed damage and as a rejected correct graph', async () => {
  const seen = new Set<string>();
  const results = await measure(await snapshot(), member, withBase, {
    judge: async (which) => (seen.has(which) ? { verdict: 'unsure', cost: 0 } : (seen.add(which), { verdict: which === 'faithful' ? 'entailed' : 'complete', cost: 0 })),
    worst: () => 0, budget: Infinity,
  });
  const rows = score(results, { damageCaughtPerKind: 0.9, correctRejectedAtMost: 0.1 });
  assert.equal(rows.exception!.caught, 0);
  assert.equal(rows.exception!.pass, false);
  assert.equal(rows.correct!.caught, 1);
  assert.equal(rows.correct!.pass, false);
});

test('a budget that covers two cases runs two, and says the third was left unrun', async () => {
  let calls = 0;
  const results = await measure(await snapshot(), member, cases, {
    judge: async () => (calls++, { verdict: 'entailed', cost: 1 }), worst: () => 2, budget: 7,
  });
  assert.equal(results.filter((r) => r.unrun).length, 1);
  assert.equal(results[2]!.unrun, true);
  assert.equal(calls, 4);
});

test('a judge counts only where it accepted the unchanged graph, so an old gap is not taken for new damage', async () => {
  const set: Case[] = [
    { kind: 'baseline', about: 'unchanged', claim: 's02-c01', unit: 'u6-de25', edits: [] },
    { kind: 'exception', about: 'x', claim: 's02-c01', unit: 'u6-de25', edits: [] },
    { kind: 'correct', about: 'y', claim: 's02-c01', unit: 'u6-de25', edits: [] },
  ];
  // The unchanged unit is already judged incomplete, so the complete judge's verdicts on this unit don't count.
  const answers: Record<string, string[]> = { faithful: ['entailed', 'overstated', 'entailed'], complete: ['incomplete', 'incomplete', 'incomplete'] };
  const results = await measure(await snapshot(), member, set, {
    judge: async (which) => ({ verdict: answers[which]!.shift()!, cost: 0 }), worst: () => 0, budget: Infinity, parallel: 1,
  });
  const rows = score(results, { damageCaughtPerKind: 0.9, correctRejectedAtMost: 0.1 });
  assert.deepEqual(rows.exception, { cases: 1, unmeasured: 0, caught: 1, faithful: 1, complete: 0, unsure: 0, failed: 0, pass: true });
  assert.equal(rows.correct!.caught, 0);
  assert.deepEqual(rows.baseline, { cases: 1, unmeasured: 0, caught: 0, faithful: 0, complete: 1, unsure: 0, failed: 0, pass: true });
});

test('a case neither judge can measure is left out of the rate, and counted as unmeasured', async () => {
  const set: Case[] = [
    { kind: 'baseline', about: 'unchanged', claim: 's02-c01', unit: 'u6-de25', edits: [] },
    { kind: 'party', about: 'both judges already doubted the unchanged text', claim: 's02-c01', unit: 'u6-de25', edits: [] },
    { kind: 'claim', about: 'only the unit judge, which accepted it', unit: 'u7-84f2', edits: [] },
    { kind: 'baseline', about: 'unchanged', unit: 'u7-84f2', edits: [] },
  ];
  const answers: Record<string, string[]> = { faithful: ['unsure', 'contradicted'], complete: ['incomplete', 'incomplete', 'incomplete', 'complete'] };
  const results = await measure(await snapshot(), member, set, {
    judge: async (which) => ({ verdict: answers[which]!.shift()!, cost: 0 }), worst: () => 0, budget: Infinity, parallel: 1,
  });
  const rows = score(results, { damageCaughtPerKind: 0.9, correctRejectedAtMost: 0.1 });
  assert.deepEqual(rows.party, { cases: 0, unmeasured: 1, caught: 0, faithful: 0, complete: 0, unsure: 0, failed: 0, pass: false });
  assert.deepEqual(rows.claim, { cases: 1, unmeasured: 0, caught: 1, faithful: 0, complete: 1, unsure: 0, failed: 0, pass: true });
  assert.deepEqual(misses(results), []);
});

test('a judge that throws is charged its worst cost, so the budget still holds', async () => {
  const results = await measure(await snapshot(), member, cases, {
    judge: async () => { throw new Error('rate limited'); }, worst: () => 2, budget: 9,
  });
  assert.equal(results[0]!.faithful && 'verdict' in results[0]!.faithful ? results[0]!.faithful.verdict : '', 'failed');
  assert.equal(results[2]!.unrun, true);
});

test('a claim or unit with no baseline in the set is unmeasured, not taken as accepted', async () => {
  const results = await measure(await snapshot(), member, cases, {
    judge: async () => ({ verdict: 'overstated', cost: 0 }), worst: () => 0, budget: Infinity,
  });
  const rows = score(results, { damageCaughtPerKind: 0.9, correctRejectedAtMost: 0.1 });
  assert.equal(rows.exception!.unmeasured, 2);
  assert.equal(rows.exception!.pass, false);
});

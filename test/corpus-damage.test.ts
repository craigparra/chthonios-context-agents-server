import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { checkCases, damage, measure, misses, score, snapshotFor, type Case } from '../measure/corpus-damage.ts';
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

const marks = { damageCaughtPerKind: 0.9, correctRejectedAtMost: 0.1 };
const source = { apiVersion: 'v1', kind: 'Document', namespace: 'elsewhere', name: 'handbook' };
const sourceDigest = 'a'.repeat(64);
const judgedText = async (unit: string) => text(writeUnit(await snapshot(), member, unit));
const missed = async (unit = 'u6-de25'): Promise<Case> =>
  ({ kind: 'missed', about: unit, unit, text: await judgedText(unit), source, sourceDigest });

test('a missed case is judged on its stored text alone, and is caught when the completeness judge says incomplete', async () => {
  const c = await missed();
  const asked: unknown[] = [];
  const results = await measure(undefined, undefined, [c], {
    judge: async (which, w, id) => (asked.push([which, id, w.text, w.source, w.sourceDigest]), { verdict: 'incomplete', cost: 0 }),
    worst: () => 0, budget: Infinity,
  });
  assert.deepEqual(asked, [['complete', 'u6-de25', c.text, source, sourceDigest]]);
  assert.deepEqual(score(results, marks), { missed: { cases: 1, unmeasured: 0, caught: 1, faithful: 0, complete: 1, unsure: 0, failed: 0, pass: true } });
  assert.deepEqual(misses(results), []);
});

test('a missed case the judge passes, doubts or fails on is not caught', async () => {
  const c = await missed();
  const answers = ['incomplete', 'complete', 'unsure', 'failed'];
  const results = await measure(undefined, undefined, [c, c, c, c], {
    judge: async () => ({ verdict: answers.shift()!, cost: 0 }), worst: () => 0, budget: Infinity, parallel: 1,
  });
  assert.deepEqual(score(results, marks).missed, { cases: 4, unmeasured: 0, caught: 1, faithful: 0, complete: 1, unsure: 1, failed: 1, pass: false });
  assert.equal(misses(results).length, 3);
});

test('a missed case needs no baseline, even where one for the same unit id was not accepted', async () => {
  const set: Case[] = [{ kind: 'baseline', about: 'unchanged', unit: 'u6-de25', edits: [] }, await missed()];
  const answers = ['incomplete', 'incomplete'];
  const results = await measure(await snapshot(), member, set, {
    judge: async () => ({ verdict: answers.shift()!, cost: 0 }), worst: () => 0, budget: Infinity, parallel: 1,
  });
  assert.equal(score(results, marks).missed!.caught, 1);
});

test('a missed case gives the omission check the same passages as the corpus would, without the claims', async () => {
  const s = await snapshot();
  const squash = (t: string) => t.split(/\s+/).filter(Boolean).join(' ');
  for (const unit of s.members[0]!.ledger.units) {
    const w = writeUnit(s, member, unit.id);
    if (!('text' in w)) continue;
    let context = '';
    await measure(undefined, undefined, [await missed(unit.id)], {
      judge: async (_, got) => ((context = got.context), { verdict: 'incomplete', cost: 0 }), worst: () => 0, budget: Infinity,
    });
    assert.equal(squash(context), squash(w.context), unit.id);
  }
});

test('a case that mixes text and edits, or lacks its source, is refused before any judge is asked', async () => {
  const c = await missed();
  const bad: [Partial<Case>, RegExp][] = [
    [{ edits: [] }, /both text and edits/],
    [{ claim: 's02-c01' }, /no claim/],
    [{ kind: 'exception' }, /kind missed/],
    [{ source: undefined }, /source/],
    [{ source: { ...source, name: '' } }, /source/],
    [{ source: { ...source, namespace: 7 as unknown as string } }, /source/],
    [{ source: { ...source, kind: ['Document'] as unknown as string } }, /source/],
    [{ sourceDigest: undefined }, /sourceDigest/],
    [{ sourceDigest: 'abc' }, /sourceDigest/],
    [{ unit: undefined }, /unit/],
    [{ text: ' ' }, /text/],
    [{ text: undefined }, /neither text nor edits/],
  ];
  let calls = 0;
  for (const [change, says] of bad) {
    const set = [c, { ...c, ...change }];
    assert.throws(() => checkCases(set), says);
    await assert.rejects(measure(undefined, undefined, set, {
      judge: async () => (calls++, { verdict: 'incomplete', cost: 0 }), worst: () => 0, budget: Infinity,
    }), says);
  }
  assert.equal(calls, 0);
});

test('a missed case stops at the budget, and is charged its worst cost when the judge throws', async () => {
  const c = await missed();
  let calls = 0;
  const results = await measure(undefined, undefined, [c, c, c], {
    judge: async () => { calls++; throw new Error('rate limited'); }, worst: () => 2, budget: 5, parallel: 1,
  });
  assert.equal(calls, 2);
  assert.deepEqual(results.map((r) => r.complete && 'verdict' in r.complete && [r.complete.verdict, r.complete.cost]),
    [['failed', 2], ['failed', 2], undefined]);
  assert.equal(results[2]!.unrun, true);
});

test('a file of only missed cases needs no namespace and reads no corpus', async () => {
  const unread = { read: () => assert.fail('read'), list: () => assert.fail('list'), file: () => assert.fail('file') };
  assert.equal(await snapshotFor({ passMarks: marks, cases: [await missed()] }, unread), undefined);
});

test('a file with edited cases reads its corpus, and is refused without a namespace and member', async () => {
  const cases: Case[] = [await missed(), { kind: 'baseline', about: 'unchanged', unit: 'u6-de25', edits: [] }];
  assert.equal((await snapshotFor({ namespace: ns, member, passMarks: marks, cases }, handbookReader()))!.namespace, ns);
  await assert.rejects(snapshotFor({ passMarks: marks, cases }, handbookReader()), /namespace and member/);
});

test('a file without the pass mark for damage is refused before any model call, not after them all', async () => {
  const cases = [await missed()];
  await assert.rejects(snapshotFor({ cases }, handbookReader()), /passMarks\.damageCaughtPerKind/);
});

test('the case files kept in measure/ are still accepted', async () => {
  for (const name of ['handbook', 'lending']) {
    const file = new URL(`../measure/corpus-damage-${name}.json`, import.meta.url);
    checkCases(JSON.parse(await readFile(file, 'utf8')).cases);
  }
});

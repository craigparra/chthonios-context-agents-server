import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readSnapshot, writeClaim, writeUnit, type CorpusReader, type Snapshot } from '../src/live/claims.ts';

const ns = 'context-bench-supplier-handbook-r4';
const member = 'supplier-handbook';
const load = (name: string) => JSON.parse(readFileSync(new URL('fixtures/handbook/' + name, import.meta.url), 'utf8'));

// A reader over the handbook as the demo stack held it on 21 December 2026.
export function handbookReader(change: (files: Record<string, Buffer>) => void = () => {}): CorpusReader {
  const records: Record<string, unknown> = load('records.json');
  const lists: Record<string, unknown[]> = load('lists.json');
  const files = Object.fromEntries(
    Object.entries(load('files.json') as Record<string, string>).map(([k, v]) => [k, Buffer.from(v, 'base64')])
  );
  change(files);
  return {
    async read(api, at, kind, name) {
      return records[[api, at, kind, name].join('/')];
    },
    async list(api, at, kind) {
      return lists[[api, at, kind].join('/')] ?? [];
    },
    async file(at, name) {
      return at === ns ? files[name] : undefined;
    },
  };
}

const snapshot = () => readSnapshot(handbookReader(), ns);
const text = (w: ReturnType<typeof writeClaim>) => {
  assert.ok('text' in w, JSON.stringify(w));
  return w.text;
};

test('a claim is written out by code, beside the unit and the lead-in it depends on', async () => {
  const out = text(writeClaim(await snapshot(), member, 's02-c01'));
  assert.match(out, /^Section: Duties$/m);
  assert.match(out, /^Unit u6-de25, lines 7-7: notify the Trust within 2 days$/m);
  assert.match(out, /^Context u5-fe1a, lines 7-7: Except in emergencies, suppliers must:$/m);
  assert.match(out, /^Claim s02-c01:$/m);
  assert.match(out, /^- Entity 1 \| except when \| /m);
});

test("a subject's label that isn't one run of words in one unit isn't shown", async () => {
  const out = text(writeClaim(await snapshot(), member, 's02-c01'));
  assert.doesNotMatch(out, /Suppliers must notify the Trust within 2 days/i);
});

test('the result names each Statement judged, with its revision, and the source digest', async () => {
  const w = writeClaim(await snapshot(), member, 's02-c01');
  assert.ok('statements' in w);
  assert.equal(w.statements.length, 7);
  assert.ok(w.statements.every((s) => /^[1-9][0-9]*$/.test(s.revision)));
  assert.equal(w.sourceDigest, '3218befee5edd57335b4ca274d5961d176cba707f377fe96c47fcef1353b56a2');
  assert.match(w.context, /Except in emergencies, suppliers must:/);
});

test('a merged claim with no Statements is not judged', async () => {
  assert.deepEqual(writeClaim(await snapshot(), member, 's01-c02'), { unchecked: 'no statements' });
});

test('a claim made only of types is not judged', async () => {
  assert.deepEqual(writeClaim(await snapshot(), member, 's01-c03'), { unchecked: 'types only' });
});

test('an unknown claim or unit is reported, not judged', async () => {
  const s = await snapshot();
  assert.deepEqual(writeClaim(s, member, 's99-c01'), { unchecked: 'unknown claim' });
  assert.deepEqual(writeUnit(s, member, 'u999-0000'), { unchecked: 'unknown unit' });
});

test('unit text is cut by code points, so text after a £ sign is exact', async () => {
  const out = text(writeUnit(await snapshot(), member, 'u13-56e5'));
  assert.match(out, /^Unit u13-56e5, lines \d+-\d+: public liability, for at least £5m$/m);
});

test('a unit check shows every claim the ledger links to it', async () => {
  const out = text(writeUnit(await snapshot(), member, 'u9-33de'));
  for (const c of ['s02-c04', 's02-c05', 's02-c06', 's02-c07', 's02-c08', 's02-c09'])
    assert.match(out, new RegExp('^Claim ' + c + ':$', 'm'));
});

test('background Statements of other claims about an object appear one step away', async () => {
  const s = await snapshot();
  const w = writeClaim(s, member, 's02-c01');
  assert.ok('text' in w);
  const background = w.text.split('Background, about objects of this claim:\n')[1] ?? '';
  for (const line of background.split('\n').filter(Boolean)) assert.match(line, /^- .+ \| .+ \| .+$/);
});

test('a background subject is named as the claim names the same thing as an object', async () => {
  const out = text(writeClaim(await snapshot(), member, 's02-c05'));
  const background = out.split('Background, about objects of this claim:\n')[1]!;
  assert.match(out, /\| except when \| supplier-paid-under-1000-gbp$/m);
  assert.match(background, /^- supplier-paid-under-1000-gbp \| /m);
  assert.doesNotMatch(background, /^- Concept 1 /m);
});

test('a unit check also sees the units its claims cite as context', async () => {
  const out = text(writeUnit(await snapshot(), member, 'u11-6e75'));
  assert.match(out, /^Context u9-33de, /m);
  assert.match(out, /^Context u10-afc2, lines 11-11: keep a named contact$/m);
});

test('an input over 8 KB is unchecked, never cut short', async () => {
  const big = await readSnapshot(
    handbookReader(() => {}),
    ns
  );
  const m = big.members[0]!;
  const long = 'x '.repeat(4600);
  const unit = m.ledger.units.find((u) => u.id === 'u6-de25')!;
  const points = Array.from(m.source);
  m.source = points.slice(0, unit.range[0]).join('') + long + points.slice(unit.range[1]).join('');
  unit.range = [unit.range[0], unit.range[0] + long.length];
  assert.deepEqual(writeClaim(big, member, 's02-c01'), { unchecked: 'over 8 KB' });
});

test('the same snapshot always gives the same text', async () => {
  const s: Snapshot = await snapshot();
  assert.equal(text(writeClaim(s, member, 's02-c07')), text(writeClaim(s, member, 's02-c07')));
  assert.equal(text(writeUnit(s, member, 'u9-33de')), text(writeUnit(s, member, 'u9-33de')));
});

test('a namespace without a corpus or a ledger fails as eval words it', async () => {
  await assert.rejects(readSnapshot(handbookReader(), 'elsewhere'), /no corpus/);
  await assert.rejects(
    readSnapshot(handbookReader((f) => delete f['handbook.md.3218befe.ledger.json']), ns),
    /no ledger for supplier-handbook/
  );
});

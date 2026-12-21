// Checks that the toolkit writes claims, units and Statements out exactly as the agent server's own code did, for
// every case in step 2's two damage sets, so the measurements made with the agent server's code still stand.
//   node examples/tasks/compare-written.ts --base http://127.0.0.1:18080/iac
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { parseArgs } from 'node:util';
import { readSnapshot as kitSnapshot } from '@chthonios/context-agents/src/checks/snapshot.js';
import { writeClaim as kitClaim, writeUnit as kitUnit } from '@chthonios/context-agents/src/checks/write.js';
import { writeStatement } from '@chthonios/context-agents/src/checks/statement.js';
import { connect, readClaim } from '../../src/live/chthonios.ts';
import { readSnapshot, writeClaim, writeUnit } from '../../src/live/claims.ts';
import { damage, type Case } from './corpus-damage.ts';

const { values } = parseArgs({ options: { base: { type: 'string', default: 'http://127.0.0.1:18080/iac' } } });
const store = connect(values.base!);
const bare = (w: object) => {
  const { source, ...rest } = w as Record<string, unknown>;
  return rest;
};
let compared = 0;
let mismatches = 0;
const same = (label: string, ours: unknown, theirs: unknown) => {
  compared++;
  if (!isDeepStrictEqual(ours, theirs)) {
    mismatches++;
    console.log('MISMATCH ' + label);
  }
};

for (const file of ['corpus-damage-handbook.json', 'corpus-damage-lending.json']) {
  const set = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8')) as { namespace: string; member: string; cases: Case[] };
  const ours = await readSnapshot(store, set.namespace);
  const theirs = await kitSnapshot(store, set.namespace);
  same(file + ' snapshot', JSON.parse(JSON.stringify(ours)), JSON.parse(JSON.stringify(theirs)));
  for (const [i, c] of set.cases.entries()) {
    const a = damage(ours, c.edits);
    const b = damage(theirs, c.edits);
    if (c.claim) same(`${file} case ${i} claim ${c.claim}`, writeClaim(a, set.member, c.claim), bare(kitClaim(b, set.member, c.claim)));
    if (c.unit) same(`${file} case ${i} unit ${c.unit}`, writeUnit(a, set.member, c.unit), bare(kitUnit(b, set.member, c.unit)));
  }
  for (const s of (await store.list('context.chthonios.org/v1', set.namespace, 'Statement')) as { metadata: { name: string; annotations?: Record<string, unknown> } }[]) {
    if (!s.metadata.annotations?.['context.chthonios.org/evidence']) continue;
    same(`${file} statement ${s.metadata.name}`, (await readClaim(store, set.namespace, s.metadata.name)).text, writeStatement(s).text);
  }
}
console.log(`${compared} compared, ${mismatches} mismatches`);
process.exitCode = mismatches ? 1 : 0;

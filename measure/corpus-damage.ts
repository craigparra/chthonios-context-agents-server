// Measures the two corpus checks on a graph damaged in known ways, and on correct graphs modelled differently.
// It reads the corpus from Chthonios once, damages copies in memory and judges them with the released task skills.
// Nothing is written to Chthonios. Each judged claim or unit makes as many model calls as its task declares runs.
// A case that a person confirmed as a miss holds the text to judge, so a file of only those reads no corpus.
//
// node measure/corpus-damage.ts --live --profile NAME [--budget-usd N --price-in P --price-out Q]
//   [--out results.json] CASES.json [base]
//
// CHTHONIOS_AGENT_PROFILES names the profiles file, and the selected profile's key must be in the environment.
// --price-in and --price-out are US dollars per million tokens.
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { connect, loadTask, writtenMaterial } from '../src/live/chthonios.ts';
import { readSnapshot, type Snapshot, type Stmt } from '@chthonios/context-agents/src/checks/snapshot.js';
import { writeClaim, writeUnit, type Written } from '@chthonios/context-agents/src/checks/write.js';
import { recordVerdict } from '@chthonios/context-agents/src/checks/verdict.js';
import { DEFAULT_LIMITS, limitsFor, resolveProfile, type Profile } from '../src/live/provider.ts';
import { judge } from '../src/live/tasks.ts';

export type Edit =
  | { drop: string }
  | { set: string; object: unknown }
  | { add: Stmt }
  | { dropClaim: string };
type Source = { apiVersion: string; kind: string; namespace: string; name: string };
// A case damages the corpus with its edits, or holds the text of a passage a person says something is missing from.
export type Case = {
  kind: string; about: string; claim?: string; unit?: string; edits?: Edit[];
  text?: string; source?: Source; sourceDigest?: string;
};
export type PassMarks = { damageCaughtPerKind: number; correctRejectedAtMost: number };
type CaseSet = { namespace?: string; member?: string; passMarks?: PassMarks; cases: Case[] };
type Verdict = { verdict: string; cost: number; failure?: string };
type Which = 'faithful' | 'complete';
export type Result = Case & { unrun?: true; faithful?: Verdict | { unchecked: string }; complete?: Verdict | { unchecked: string } };
type Deps = {
  judge(which: Which, written: Extract<Written, { text: string }>, id: string): Promise<Verdict>;
  worst(written: Extract<Written, { text: string }>): number;
  budget: number;
  parallel?: number;
};

const ACCEPT: Record<Which, string> = { faithful: 'entailed', complete: 'complete' };

// A copy of the snapshot with the edits applied. A dropped claim also leaves the ledger, as if it had never been made.
export function damage(s: Snapshot, edits: Edit[]): Snapshot {
  const out: Snapshot = structuredClone(s);
  for (const e of edits) {
    if ('drop' in e) out.statements = out.statements.filter((x) => x.name !== e.drop);
    else if ('set' in e) {
      const x = out.statements.find((y) => y.name === e.set);
      if (!x) throw Error('No Statement ' + e.set);
      x.object = e.object as Stmt['object'];
    } else if ('add' in e) out.statements.push(structuredClone(e.add));
    else {
      out.statements = out.statements.filter((x) => x.claim !== e.dropClaim);
      for (const m of out.members)
        for (const u of m.ledger.units) {
          if (u.claims) u.claims = u.claims.filter((c) => c !== e.dropClaim);
          if (u.citedBy) u.citedBy = u.citedBy.filter((c) => c !== e.dropClaim);
        }
    }
  }
  return out;
}

// A plain rejection. Unsure and failed are neither acceptance nor rejection.
const rejects = (which: Which, v?: Result['faithful']) =>
  !!v && 'verdict' in v && !['unsure', 'failed', ACCEPT[which]].includes(v.verdict);
const doubtful = (v?: Result['faithful']) => !!v && 'verdict' in v && (v.verdict === 'unsure' || v.verdict === 'failed');

// Refuses a case that can't be judged as it stands, so that no model call is paid for a broken file.
export function checkCases(cases: Case[]) {
  for (const c of cases) {
    const refuse = (why: string) => {
      throw Error(`Case "${c.about}" ${why}`);
    };
    if (c.text === undefined) {
      if (!c.edits) refuse('has neither text nor edits');
      continue;
    }
    if (c.edits) refuse('has both text and edits');
    if (c.kind !== 'missed') refuse('has text, so must be of kind missed');
    if (c.claim) refuse('has text, so takes no claim');
    if (!c.unit) refuse('has text but no unit');
    if (!c.text.trim()) refuse('has an empty text');
    if (!(['apiVersion', 'kind', 'namespace', 'name'] as const).every((k) => typeof c.source?.[k] === 'string' && c.source[k]))
      refuse('has text but no source with apiVersion, kind, namespace and name');
    if (!/^[0-9a-f]{64}$/.test(c.sourceDigest ?? '')) refuse('has text but no sourceDigest of 64 hex digits');
  }
}

// The corpus the edited cases damage. A file with none needs no namespace, and nothing is read.
export async function snapshotFor(set: CaseSet, reader: unknown): Promise<Snapshot | undefined> {
  checkCases(set.cases);
  // Without it the script would stop only at the scores, after every call was paid for.
  if (typeof set.passMarks?.damageCaughtPerKind !== 'number') throw Error('The file needs passMarks.damageCaughtPerKind');
  if (set.cases.every((c) => c.text !== undefined)) return undefined;
  if (!set.namespace || !set.member) throw Error('Cases with edits need the file\'s namespace and member');
  return readSnapshot(reader, set.namespace);
}

// A stored text as the judge's input. The omission check looks only in the passages, so the section, the claims and the
// units' labels are taken off, which leaves what writeUnit gives as context.
// Use the toolkit's passagesOf instead, once the dependency exports it.
function stored(c: Case): Extract<Written, { text: string }> {
  const passages = c.text!.split(/^Claim \S+:\n- /m)[0]!
    .replace(/^Section: .*\n/, '')
    .replace(/^(Unit|Context) \S+, lines \d+-\d+: /gm, '');
  return { text: c.text!, statements: [], sourceDigest: c.sourceDigest!, source: c.source!, context: passages };
}

// Judges each case, a few at a time, and never starts one whose worst cost could pass the budget.
// s and member may be left out when every case holds its text.
export async function measure(s: Snapshot | undefined, member: string | undefined, cases: Case[], deps: Deps): Promise<Result[]> {
  checkCases(cases);
  const results: Result[] = cases.map((c) => ({ ...c }));
  let spent = 0;
  let reserved = 0;
  let stopped = false;
  const running = new Set<Promise<void>>();
  for (const r of results) {
    const work: [Which, Written][] = [];
    if (r.text !== undefined) work.push(['complete', stored(r)]);
    else {
      const damaged = damage(s!, r.edits!);
      if (r.claim) work.push(['faithful', writeClaim(damaged, member!, r.claim)]);
      if (r.unit) work.push(['complete', writeUnit(damaged, member!, r.unit)]);
    }
    for (const [which, w] of work) if ('unchecked' in w) r[which] = { unchecked: w.unchecked };
    const judged = work.filter((x): x is [Which, Extract<Written, { text: string }>] => 'text' in x[1]);
    const worst = judged.reduce((sum, [, w]) => sum + deps.worst(w), 0);
    while (!stopped && spent + reserved + worst > deps.budget) {
      if (!running.size) stopped = true;
      else await Promise.race(running);
    }
    if (stopped) {
      r.unrun = true;
      continue;
    }
    while (running.size >= (deps.parallel ?? 4)) await Promise.race(running);
    reserved += worst;
    const task: Promise<void> = Promise.all(
      judged.map(async ([which, w]) => {
        // A judge that throws may still have made paid calls, so it is charged its worst cost.
        const v = await deps.judge(which, w, (which === 'faithful' ? r.claim : r.unit)!).catch((e: Error) => ({
          verdict: 'failed', cost: deps.worst(w),
          failure: [e.message, (e.cause as Error | undefined)?.message].filter(Boolean).join(': ').slice(0, 300),
        }));
        spent += v.cost;
        r[which] = v;
      })
    ).then(() => {
      reserved -= worst;
      running.delete(task);
    });
    running.add(task);
  }
  await Promise.all(running);
  return results;
}

// A judge measures a case only if it judged the case and accepted the same claim or unit unchanged, in a baseline case
// of the same set: otherwise it can't
// tell damage there from what was already wrong. A case no judge measures is unmeasured and left out of the rate.
// A case with its own text needs no baseline: a person has said that the text is wrong.
// Damage is caught by a plain rejection. A correct graph is rejected by anything but acceptance.
function outcomes(results: Result[]) {
  const run = results.filter((x) => !x.unrun);
  const accepted = (which: Which, v?: Result['faithful']) => !!v && 'verdict' in v && v.verdict === ACCEPT[which];
  const base = run.filter((x) => x.kind === 'baseline');
  const fineClaims = new Set(base.filter((b) => b.claim && accepted('faithful', b.faithful)).map((b) => b.claim));
  const fineUnits = new Set(base.filter((b) => b.unit && accepted('complete', b.complete)).map((b) => b.unit));
  return run.map((r) => {
    const judged = (which: Which) => !!r[which] && 'verdict' in r[which]!;
    const measures = (which: Which) =>
      judged(which) &&
      (r.kind === 'baseline' || r.text !== undefined || (which === 'faithful' ? fineClaims.has(r.claim) : fineUnits.has(r.unit)));
    const f = measures('faithful') && rejects('faithful', r.faithful);
    const c = measures('complete') && rejects('complete', r.complete);
    const doubted = (measures('faithful') && doubtful(r.faithful)) || (measures('complete') && doubtful(r.complete));
    const measured = measures('faithful') || measures('complete');
    const caught = r.kind !== 'baseline' && (r.kind === 'correct' ? f || c || doubted : f || c);
    const verdicts = (['faithful', 'complete'] as Which[]).filter(measures).map((w) => (r[w] as Verdict).verdict);
    return { r, measured, caught, f, c, verdicts };
  });
}

export function score(results: Result[], marks: PassMarks) {
  const rows: Record<string, { cases: number; unmeasured: number; caught: number; faithful: number; complete: number; unsure: number; failed: number; pass: boolean }> = {};
  for (const o of outcomes(results)) {
    const row = (rows[o.r.kind] ??= { cases: 0, unmeasured: 0, caught: 0, faithful: 0, complete: 0, unsure: 0, failed: 0, pass: false });
    if (!o.measured && o.r.kind !== 'baseline') {
      row.unmeasured++;
      continue;
    }
    row.cases++;
    if (o.f) row.faithful++;
    if (o.c) row.complete++;
    if (o.caught) row.caught++;
    row.unsure += o.verdicts.filter((v) => v === 'unsure').length;
    row.failed += o.verdicts.filter((v) => v === 'failed').length;
  }
  for (const [kind, row] of Object.entries(rows))
    row.pass = kind === 'baseline' ? true : row.cases === 0 ? false : kind === 'correct'
      ? row.caught / row.cases <= marks.correctRejectedAtMost
      : row.caught / row.cases >= marks.damageCaughtPerKind;
  return rows;
}

// Measured damage that wasn't caught, and measured correct graphs that were rejected.
export function misses(results: Result[]): Result[] {
  return outcomes(results)
    .filter((o) => o.measured && o.r.kind !== 'baseline' && o.caught === (o.r.kind === 'correct'))
    .map((o) => o.r);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      live: { type: 'boolean' }, profile: { type: 'string' }, out: { type: 'string' },
      'budget-usd': { type: 'string' }, 'price-in': { type: 'string' }, 'price-out': { type: 'string' },
      parallel: { type: 'string' },
    },
  });
  const [file, base = 'http://127.0.0.1:18080/iac'] = positionals;
  if (!values.live || !values.profile || !file) throw Error('Pass --live, --profile NAME and a cases file to make model calls');
  const budget = values['budget-usd'] === undefined ? Infinity : Number(values['budget-usd']);
  const priceIn = Number(values['price-in'] ?? 0) / 1e6;
  const priceOut = Number(values['price-out'] ?? 0) / 1e6;
  if (budget !== Infinity && !(priceIn > 0 && priceOut > 0)) throw Error('A budget needs --price-in and --price-out');
  const profiles = JSON.parse(await readFile(process.env.CHTHONIOS_AGENT_PROFILES ?? '', 'utf8')) as Record<string, Profile>;
  const profile = profiles[values.profile];
  if (!profile) throw Error('No profile ' + values.profile);
  const resolve = (id: string) => resolveProfile(profile, process.env, id);
  resolve('preflight');
  const limits = { ...DEFAULT_LIMITS, callSeconds: limitsFor(values.profile, profile, process.env).callSeconds };
  const parallel = Number(values.parallel ?? 4);
  if (!(Number.isInteger(parallel) && parallel >= 1)) throw Error('--parallel takes a whole number of cases, 1 or more');

  const set = JSON.parse(await readFile(file, 'utf8')) as CaseSet & { passMarks: PassMarks };
  const store = connect(base);
  const snapshot = await snapshotFor(set, store);
  const tasks = { faithful: await loadTask(store, 'task-evidence-check'), complete: await loadTask(store, 'task-completeness-check') };
  const fixed = (t: typeof tasks.faithful) => Buffer.byteLength(t.skill.text + t.persona.text) + 4096;
  const outputTokens = 4096;
  const runs = (which: Which) => tasks[which].runs * 2; // each run may be tried once more
  let tokensIn = 0;
  let tokensOut = 0;
  let calls = 0;
  // Every call the model answers is counted here, retries and unusable replies included. A call without usage is
  // counted at its bound: the prompt's bytes in, and the output limit out.
  const counted = (meter: { cost: number }, bound: number) => (id: string) => {
    const model = resolve(id);
    return new Proxy(model, {
      get(target, key, receiver) {
        if (key !== 'doGenerate') {
          const value = Reflect.get(target, key, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        }
        return async (options: Parameters<typeof model.doGenerate>[0]) => {
          const reply = await target.doGenerate(options);
          const input = reply.usage?.inputTokens?.total ?? bound;
          const output = reply.usage?.outputTokens?.total ?? outputTokens;
          calls++;
          tokensIn += input;
          tokensOut += output;
          meter.cost += input * priceIn + output * priceOut;
          return reply;
        };
      },
    });
  };

  const results = await measure(snapshot, set.member, set.cases, {
    budget, parallel,
    // Input tokens can't exceed the prompt's bytes, and output is capped at the turn's limit.
    worst: (w) =>
      Math.max(...(['faithful', 'complete'] as Which[]).map((k) =>
        runs(k) * ((fixed(tasks[k]) + Buffer.byteLength(w.text)) * priceIn + outputTokens * priceOut))),
    async judge(which, w, id) {
      // The written text names its source: the corpus's member, or the one a case with its own text gives.
      const ref = { ...(w.source as Source), part: id };
      const source = writtenMaterial(ref, w.sourceDigest, w.text);
      const prepared = { ...w, question: which };
      const meter = { cost: 0 };
      const model = counted(meter, fixed(tasks[which]) + Buffer.byteLength(w.text));
      // Each call is limited by callSeconds, so nothing else cuts a judgement.
      const out = await judge(model, tasks[which], [source], new AbortController().signal, {
        affordable: () => true, spend: () => {},
      }, undefined, limits, async (judgement) => {
        // As the route's record step does, an answer that makes no Verdict is asked for once more.
        const said = recordVerdict({ request: { refs: [ref] }, prepared, judgement });
        return 'refused' in said ? said.refused : undefined;
      });
      return { verdict: out.verdict ?? 'failed', cost: meter.cost };
    },
  });

  const rows = score(results, set.passMarks);
  console.table(rows);
  for (const [kind, row] of Object.entries(rows))
    console.log((row.pass ? 'PASS ' : row.cases ? 'BELOW ' : 'UNMEASURED ') + kind);
  for (const r of misses(results))
    console.log('MISS ' + r.kind + ' | ' + r.about + ' | faithful ' + JSON.stringify(r.faithful) + ' | complete ' + JSON.stringify(r.complete));
  const unrun = results.filter((r) => r.unrun);
  if (unrun.length) console.log('UNRUN ' + unrun.length + ' cases, over the budget: ' + unrun.map((r) => r.about).join('; '));
  const cost = tokensIn * priceIn + tokensOut * priceOut;
  console.log(`USAGE ${calls} calls, ${tokensIn} input and ${tokensOut} output tokens` + (priceIn ? `, US$${cost.toFixed(2)}` : ''));
  if (values.out) await writeFile(values.out, JSON.stringify({ profile: values.profile, model: profile.model, rows, results, calls, tokensIn, tokensOut, cost }, null, 1));
}

if (import.meta.main) await main();

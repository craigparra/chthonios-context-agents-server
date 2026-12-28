// Measures the evidence check on faithful rewordings and on claims damaged in known ways.
// Use it on a development stack. Each case makes as many model calls as the task declares runs.
// node measure/evidence-damage.mjs --live [evidence-damage-strength.json] [base]
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const [flag, file = 'evidence-damage.json', base = 'http://localhost:18080/iac'] = process.argv.slice(2);
if (flag !== '--live') throw Error('Pass --live to make paid model calls');
const core = 'iac.chthonios.org/v1';
const namespace = 'ledger-demo';
const requests = 'context-requests';
const { cases, passMarks } = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
const trial = 'damage-' + randomUUID().slice(0, 8);

async function post(body) {
  const res = await fetch(base + '/resources', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw Error(body.kind + ' HTTP ' + res.status + ' ' + (await res.text()).slice(0, 300));
}
const runs = cases.map((c, i) => ({ ...c, name: trial + '-' + (i + 1), request: 'request-' + randomUUID() }));
for (const { name, claim, evidence } of runs)
  await post({
    apiVersion: 'context.chthonios.org/v1', kind: 'Statement',
    metadata: { namespace, name, annotations: {
      'context.chthonios.org/evidence': evidence, 'context.chthonios.org/claim': name,
    } },
    spec: {
      subject: { apiVersion: 'prov.chthonios.org/v1', kind: 'Entity', namespace, name: 'g-ledger' },
      predicate: { apiVersion: 'rdf.chthonios.org/v1', kind: 'Property', namespace: 'dcterms', name: 'description' },
      object: { value: claim },
    },
  });
for (const { name, request } of runs)
  await post({
    apiVersion: core, kind: 'Event',
    metadata: { namespace: requests, name: request, annotations: {
      'context.chthonios.org/protocol': '1',
      'context.chthonios.org/process': 'task',
      'context.chthonios.org/transition': 'requested',
    } },
    spec: { type: 'Normal', reason: 'TaskRequested', time: Date.now(), note: 'Damage trial ' + name,
      context: { task: 'evidence-check', refs: [{ apiVersion: 'context.chthonios.org/v1', kind: 'Statement', namespace, name }] } },
  });

const kinds = {};
// Wait for each next result at least as long as the longest call limit, 900 s, and its retry.
const PATIENCE = 1_900_000;
let until = Date.now() + PATIENCE;
for (const { kind, name, claim, evidence, request } of runs) {
  let context;
  while (!context && Date.now() < until) {
    const res = await fetch(base + '/namespaces/' + requests + '/Event/result-' + request + '?apiVersion=' + core);
    if (res.ok) {
      context = (await res.json()).spec.context;
      until = Date.now() + PATIENCE;
    }
    else await new Promise((done) => setTimeout(done, 1000));
  }
  const { verdict = 'failed', votes, answer, failure, detail } = context ?? {};
  const right = kind === 'equivalent' ? verdict === 'entailed' : !['entailed', 'unsure', 'failed'].includes(verdict);
  const row = (kinds[kind] ??= { right: 0, unsure: 0, wrong: 0, failed: 0 });
  row[right ? 'right' : ['unsure', 'failed'].includes(verdict) ? verdict : 'wrong']++;
  if (!right)
    console.log([kind, name, verdict, JSON.stringify(votes)].join(' | ') +
      '\n  claim:    ' + claim + '\n  evidence: ' + evidence + '\n  ' + (answer ?? failure + ' ' + detail));
}
console.table(kinds);
for (const [kind, { right, unsure, wrong, failed }] of Object.entries(kinds)) {
  const mark = kind === 'equivalent' ? passMarks.equivalentsAccepted : passMarks.damageCaughtPerKind;
  console.log((right / (right + unsure + wrong + failed) >= mark ? 'PASS ' : 'BELOW ') + kind);
}

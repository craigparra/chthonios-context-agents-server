import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { eventApp } from '../dispatch/http.ts';
import { nativeType, type Publication, type Source } from '../dispatch/publication.ts';
import { core, identifier, loadTask, readClaim, resource, writtenMaterial, type Store } from './chthonios.ts';
import { readSnapshot, writeClaim, writeUnit, type CorpusReader } from './claims.ts';
import type { Material } from '../execution/context.ts';
import type { LanguageModelV4 } from './provider.ts';
import { AttemptError, runOnce, type Finding } from './run.ts';

export const taskSettings = z.strictObject({
  requests: identifier, // the namespace that holds requests and results
  corpora: z.array(identifier).nonempty().optional(), // if given, the only namespaces that may reach the provider
  source: z.string().min(1),
  profile: identifier,
  base: z.string().default('http://127.0.0.1:8080/iac'),
  publisher: z.string().optional(),
  port: z.int().min(1).max(65535).default(19101),
  concurrent: z.int().min(1).max(16).default(2),
  waiting: z.int().min(0).max(1000).default(32),
  daily: z.int().min(1).max(10000).default(50),
});
const kind = 'Event';
const ctx = 'context.chthonios.org/';
const protocol = { [ctx + 'protocol']: '1', [ctx + 'process']: 'task', [ctx + 'transition']: 'requested' };
// One claim or one unit of a corpus member, by its ID in the member's ledger.
const part = z.object({ namespace: identifier, member: identifier, id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60) });
const input = z
  .object({
    task: identifier.max(55),
    statement: z.object({ namespace: identifier, name: z.string().min(1).max(253) }).optional(),
    claim: part.optional(),
    unit: part.optional(),
  })
  .refine((v) => [v.statement, v.claim, v.unit].filter(Boolean).length === 1);

const question = 'Carry out the task in the supplied skill. Cite only the Statement.';
type Judged = Finding & { verdict?: string; retried?: string };

// The answer must open with a declared verdict. Longer names win, so "not supported" is never read as "supported".
function verdictOf(answer: string, verdicts: string[]) {
  const text = answer.toLowerCase().replace(/^[\s*]+/, '');
  const found = verdicts
    .filter((v) => text.startsWith(v) && !/^[\p{L}\p{N}-]/u.test(text.slice(v.length)))
    .sort((a, b) => b.length - a.length)[0];
  if (!found) throw new AttemptError('Expected one of the declared verdicts');
  return found;
}

// The first declared verdict accepts and the rest reject. Runs that split on accepting are unsure. Runs that all reject
// give the commonest reason. Repeats show steadiness. They aren't independent evidence.
function tally(findings: Judged[], verdicts: string[]) {
  const votes: Record<string, number> = {};
  for (const { verdict } of findings) votes[verdict!] = (votes[verdict!] ?? 0) + 1;
  const ranked = Object.entries(votes).sort(
    (a, b) => b[1] - a[1] || verdicts.indexOf(a[0]) - verdicts.indexOf(b[0])
  );
  const unsure = ranked.length > 1 && votes[verdicts[0]!] !== undefined;
  const runs = findings.map(({ attemptId, answer, verdict, elapsedMs, usage, retried }) => ({
    attemptId, verdict, answer, elapsedMs, usage, ...(retried && { retried }),
  }));
  const { provider, model, evidence } = findings[0]!;
  const said = ranked.map(([v, n], i) => (i ? n + ' said ' : n + ' of ' + findings.length + ' runs said ') + v).join(', ');
  const reasons = ranked.map(([v]) => findings.find((f) => f.verdict === v)!.answer).join(' / ');
  return {
    provider, model, evidence, votes, runs,
    verdict: unsure ? 'unsure' : ranked[0]![0],
    answer: unsure ? 'unsure: ' + said + '. ' + reasons : findings.find((f) => f.verdict === ranked[0]![0])!.answer,
  };
}

class Failure extends Error {}

type Task = Awaited<ReturnType<typeof loadTask>>;
type Budget = { affordable(runs: number): boolean; spend(runs: number): void };
type Omission = { kind: string; words: string; add: string };
type Run = { attemptId: string; verdict?: string; answer: string; retried?: string; usage?: Finding['usage'] };
export type Outcome = Pick<Finding, 'provider' | 'model' | 'evidence' | 'answer'> & Partial<Finding> & {
  verdict?: string; votes?: Record<string, number>; runs?: Run[]; correction?: string; omissions?: Omission[];
};
const KINDS = new Set(['fact', 'condition', 'exception', 'date', 'party', 'modality']);
const squash = (text: string) => text.split(/\s+/).filter(Boolean).join(' ').toLowerCase();

function correctionOf(answer: string) {
  return /^[\s*]*correction[\s*]*:[\s*]*(.+?)\s*$/im.exec(answer)?.[1];
}

// An omission must quote words that are really in the unit or its context. Others are dropped.
function omissionsOf(answer: string, context: string) {
  const text = squash(context);
  return [...answer.matchAll(/^\s*-\s*([a-z]+)\s*\|\s*"([^"]+)"\s*\|\s*(.+?)\s*$/gim)]
    .map(([, kind, words, add]) => ({ kind: kind!.toLowerCase(), words: words!, add: add! }))
    .filter((o) => KINDS.has(o.kind) && text.includes(squash(o.words)));
}

// Runs a judging task as often as it declares, tries an unusable reply once more, and tallies the verdicts. The task
// server and the measurement script share it.
export async function judge(
  resolve: (id: string) => LanguageModelV4, task: Task, source: Material, context: string | undefined,
  signal: AbortSignal, budget: Budget, attemptId: string = randomUUID()
): Promise<Outcome> {
  const { persona, skill, verdicts, runs, reports } = task;
  budget.spend(runs);
  const findings: (Judged & { omissions?: Omission[] })[] = await stage('model or citation', () =>
    Promise.all(
      Array.from({ length: runs }, async (_, i) => {
        const attempt = async (id: string) => {
          const finding = await runOnce(resolve(id), { attemptId: id, persona, skill, source, question }, signal);
          const verdict = verdicts.length ? verdictOf(finding.answer, verdicts) : undefined;
          if (reports !== 'omissions' || verdict === verdicts[0]) return { ...finding, verdict };
          const omissions = omissionsOf(finding.answer, context ?? '');
          if (!omissions.length) throw new AttemptError('No omission found in the unit');
          return { ...finding, verdict, omissions };
        };
        try {
          return await attempt(i ? randomUUID() : attemptId);
        } catch (error) {
          // An unusable reply says nothing about the claim, so ask once more.
          if (!(error instanceof AttemptError) || signal.aborted || !budget.affordable(1)) throw error;
          budget.spend(1);
          return { ...(await attempt(randomUUID())), retried: error.message };
        }
      })
    )
  );
  if (!verdicts.length) return findings[0]!;
  const tallied = tally(findings, verdicts);
  const rejected = tallied.verdict !== 'unsure' && tallied.verdict !== verdicts[0];
  const first = findings.find((f) => f.verdict === tallied.verdict);
  const correction = rejected && reports === 'correction' ? correctionOf(first!.answer) : undefined;
  const omissions = rejected && reports === 'omissions' ? first!.omissions : undefined;
  return { ...tallied, ...(correction && { correction }), ...(omissions && { omissions }) };
}
async function stage<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    throw new Failure(name, { cause });
  }
}

// Enacts named tasks. Requests arrive as Events from Chthonios and results go back to it.
export function taskServer(
  c: z.infer<typeof taskSettings>,
  token: string,
  store: Store & CorpusReader,
  publisher: Store,
  resolve: (id: string) => LanguageModelV4
) {
  if (!token.trim()) throw Error('Missing sender credential');
  const auth = Buffer.from('Bearer ' + token);
  const sender: Source = {
    source: c.source,
    context: 'tasks',
    catalogue: [{ apiVersion: core, kind, namespaced: true }],
    native: [nativeType(core, kind)],
    workflows: {},
  };
  const counts = { invalid: 0, unmatched: 0, duplicates: 0, dropped: 0, attempts: 0, writeFailed: 0 };
  const stop = new AbortController();
  const held = new Set<string>();
  const queue: Publication[] = [];
  const running = new Set<Promise<void>>();
  let recent: number[] = [];

  function affordable(runs: number) {
    const now = Date.now();
    recent = recent.filter((time) => now - time < 86_400_000);
    return recent.length + runs <= c.daily;
  }

  function spend(runs: number) {
    if (!affordable(runs)) throw new Failure('daily limit');
    recent.push(...Array<number>(runs).fill(Date.now()));
    counts.attempts += runs;
  }

  // Trust only what Chthonios has stored. Anything else leaves no result.
  async function committed(event: Publication) {
    const { name } = event.resource.metadata;
    const record = resource(c.requests, core, kind, name)
      .extend({ spec: z.object({ reason: z.literal('TaskRequested'), context: z.unknown() }) })
      .parse(await publisher.get(c.requests, kind, name));
    const annotations = record.metadata.annotations;
    const incoming = event.resource.metadata.annotations as Record<string, unknown> | undefined;
    const revision = annotations?.['iac.chthonios.org/revision'];
    if (
      !revision ||
      revision !== incoming?.['iac.chthonios.org/revision'] ||
      !Object.entries(protocol).every(([key, value]) => annotations?.[key] === value)
    )
      throw Error('Unverified request');
    return record.spec.context;
  }

  async function enact(event: Publication) {
    const request = event.resource.metadata.name;
    const result = 'result-' + request;
    if ((await store.get(c.requests, kind, result)) !== undefined) {
      counts.duplicates++;
      return;
    }
    const context = await committed(event);
    const attemptId = randomUUID();
    let reason = 'TaskCompleted';
    let outcome: object;
    let task: string | undefined;
    try {
      const wanted = await stage('request format', async () => input.parse(context));
      task = wanted.task;
      const target = wanted.statement ?? wanted.claim ?? wanted.unit!;
      const { namespace } = target;
      if (c.corpora && !c.corpora.includes(namespace)) throw new Failure('statement namespace');
      const loaded = await stage('task release', () => loadTask(store, wanted.task));
      const { persona, skill } = loaded;
      if (!loaded.takes.includes(wanted.statement ? 'statement' : wanted.claim ? 'claim' : 'unit'))
        throw new Failure('task input');
      let source;
      let around: string | undefined; // the unit and its context, which omissions must quote
      let judged: object | undefined;
      if (wanted.statement) {
        const { name } = wanted.statement;
        source = await stage('statement evidence', () => readClaim(store, namespace, name));
      } else {
        const { member, id } = wanted.claim ?? wanted.unit!;
        const snapshot = await stage('corpus', () => readSnapshot(store, namespace));
        const written = wanted.claim ? writeClaim(snapshot, member, id) : writeUnit(snapshot, member, id);
        if ('unchecked' in written) throw new Failure(written.unchecked);
        const kind = wanted.claim ? 'Claim' : 'Unit';
        source = writtenMaterial(namespace, kind, member + '/' + id, written.sourceDigest, written.text);
        around = written.context;
        judged = { member, sourceDigest: written.sourceDigest, statements: written.statements, text: written.text };
      }
      const judgement = await judge(resolve, loaded, source, around, stop.signal, { affordable, spend }, attemptId);
      outcome = {
        ...judgement,
        ...(judged && { judged }),
        versions: { persona: persona.ref.revision, skill: skill.ref.revision },
      };
    } catch (error) {
      if (stop.signal.aborted) return; // The request stays open.
      if (!(error instanceof Failure)) throw error;
      reason = 'TaskFailed';
      outcome = {
        failure: error.message,
        ...(error.cause instanceof AttemptError && { detail: error.cause.message }),
      };
    }
    await store.create({
      apiVersion: core,
      kind,
      metadata: { namespace: c.requests, name: result, labels: { attempt: attemptId, request } },
      spec: {
        type: reason === 'TaskCompleted' ? 'Normal' : 'Warning',
        reason,
        time: Date.now(),
        note: 'Outcome of ' + (task ? 'task ' + task : 'a request'),
        context: { request, task, attemptId, publication: event.id, ...outcome },
      },
    });
    resource(c.requests, core, kind, result)
      .extend({ spec: z.object({ reason: z.literal(reason), context: z.object({ attemptId: z.literal(attemptId) }) }) })
      .parse(await store.get(c.requests, kind, result));
  }

  function next() {
    while (!stop.signal.aborted && running.size < c.concurrent && queue.length) {
      const event = queue.shift()!;
      const work: Promise<void> = new Promise<void>((done) => setImmediate(done))
        .then(() => enact(event))
        .catch(() => {
          counts.writeFailed++;
        })
        .finally(() => {
          running.delete(work);
          held.delete(event.resource.metadata.name);
          next();
        });
      running.add(work);
    }
  }

  const app = eventApp(
    (credential) => {
      const received = Buffer.from(credential);
      return auth.length === received.length && timingSafeEqual(auth, received) ? [sender] : undefined;
    },
    {
      invalid() {
        counts.invalid++;
      },
      accept(event) {
        const { metadata, spec } = event.resource as Publication['resource'] & { spec?: { reason?: unknown } };
        const annotations = metadata.annotations as Record<string, unknown> | undefined;
        if (
          event.verb !== 'create' ||
          metadata.namespace !== c.requests ||
          !/^request-[0-9a-f-]{36}$/.test(metadata.name) ||
          spec?.reason !== 'TaskRequested' ||
          !Object.entries(protocol).every(([key, value]) => annotations?.[key] === value)
        ) {
          counts.unmatched++;
        } else if (held.has(metadata.name)) {
          counts.duplicates++;
        } else if (held.size >= c.concurrent + c.waiting) {
          counts.dropped++;
        } else {
          held.add(metadata.name);
          queue.push(event);
          next();
        }
      },
    },
    65536
  );
  app.get('/health', async () => ({ state: 'ready', running: running.size, waiting: queue.length, counts }));
  app.addHook('onClose', async () => {
    stop.abort();
    await Promise.all(running);
  });
  async function idle() {
    while (running.size) await Promise.all(running);
  }
  return { app, idle };
}

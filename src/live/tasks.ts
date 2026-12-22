import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { eventApp } from '../dispatch/http.ts';
import { nativeType, type Publication, type Source } from '../dispatch/publication.ts';
import { core, identifier, loadTask, readRef, RefError, resource, textMaterial, writtenMaterial, type CorpusReader, type Ref, type Store } from './chthonios.ts';
import { ToolError, type Kit } from './kit.ts';
import { AGENT, argsFor, Failure, matchRoute, parseRoute, type Input, type Route } from './routes.ts';
import { verdictFor } from './verdict.ts';
import type { Material } from '../execution/context.ts';
import type { LanguageModelV4, Limits } from './provider.ts';
import { AttemptError, fits, runOnce, type Finding } from './run.ts';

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
  poll: z.int().min(1).max(3600).default(30), // seconds between looks for open requests
  pending: z.int().min(1).max(720).default(168), // hours a request stays open to be taken
});
const kind = 'Event';
// A request a person or agent made, one item of a check, or a check's summary. An item is named by a digest of its entry,
// 10 hex digits so that its result's name stays within the Chthonios server's 63 characters.
const REQUEST = /^request-[0-9a-f-]{36}(-(summary|[0-9a-f]{10}))?$/;
// How far back a pull looks past the previous one, for Events written with a slightly earlier time.
const SKEW = 5 * 60_000;
const ctx = 'context.chthonios.org/';
const protocol = { [ctx + 'protocol']: '1', [ctx + 'process']: 'task', [ctx + 'transition']: 'requested' };
// A request names its task. The route that matches it says what else the request must carry.
const asked = z.looseObject({ task: identifier.max(55) });
const question = 'Carry out the task in the supplied skill. Cite the materials you used.';
// The general inputs a request may carry: up to 8,000 characters of text, and up to 10 refs.
const TEXT = 8000;
const REFS = 10;
const refShape = z.strictObject({
  apiVersion: z.string().regex(/^[a-z0-9]+([.-][a-z0-9]+)*\/v[0-9a-z]+$/).max(253),
  kind: z.string().regex(/^[A-Z][A-Za-z0-9]*$/).max(63),
  namespace: identifier,
  name: z.string().regex(/^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/).max(253),
  part: z.string().min(1).max(253).optional(),
});
const CORPUS: Input[] = ['statement', 'corpus', 'claim', 'unit'];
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


type Task = Awaited<ReturnType<typeof loadTask>>;
// What a kit tool wrote out for a model to judge.
type Prepared = { text?: string; statements?: { name: string; revision: string }[]; sourceDigest?: string; context?: string; source?: object };
type Budget = { affordable(runs: number): boolean; spend(runs: number): void };

// The settings, with the overall daily limit from AGENT_DAILY_CALLS when it is set and not empty.
export function settingsFromEnv(settings: z.infer<typeof taskSettings>, env: NodeJS.ProcessEnv) {
  const value = env.AGENT_DAILY_CALLS ?? '';
  if (value === '') return settings;
  const daily = /^[1-9][0-9]{0,4}$/.test(value) ? Number(value) : NaN;
  if (!(daily <= 10000)) throw Error('Invalid AGENT_DAILY_CALLS');
  return { ...settings, daily };
}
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
  resolve: (id: string) => LanguageModelV4, task: Task, sources: Material[], context: string | undefined,
  signal: AbortSignal, budget: Budget, attemptId: string = randomUUID(), limits?: Limits
): Promise<Outcome> {
  const { persona, skill, skills, verdicts, runs, reports } = task;
  if (!fits(resolve(attemptId), { attemptId, persona, skill, skills, sources, question }, limits))
    throw new Failure('task input', { detail: 'contextBytes' });
  budget.spend(runs);
  const findings: (Judged & { omissions?: Omission[] })[] = await stage('model or citation', () =>
    Promise.all(
      Array.from({ length: runs }, async (_, i) => {
        const attempt = async (id: string) => {
          const finding = await runOnce(resolve(id), { attemptId: id, persona, skill, skills, sources, question }, signal, limits);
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
  store: Store & Pick<CorpusReader, 'read'>,
  publisher: Store,
  models: (profile: string, attemptId: string) => LanguageModelV4,
  kit: Kit,
  limits: (profile: string) => Limits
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
  const counts = { invalid: 0, unmatched: 0, duplicates: 0, dropped: 0, attempts: 0, writeFailed: 0, pullFailed: 0 };
  const stop = new AbortController();
  const held = new Set<string>();
  const queue: Publication[] = [];
  const running = new Set<Promise<void>>();
  // When each model call of the last day was made, in total and for each profile.
  const DAY = 86_400_000;
  let recent: number[] = [];
  const byProfile = new Map<string, number[]>();
  let primed: Promise<void> | undefined;

  // Reads the last day's calls from the results on the Chthonios server, once, so a restart keeps the count. A result
  // records its profile and how many calls it made. An older one without them counts as one call in total.
  function prime() {
    primed ??= (async () => {
      const now = Date.now();
      const since = now - DAY;
      const found = await store.list(core, c.requests, kind, { where: ['time > ' + since] });
      for (const r of found as { metadata?: { name?: unknown }; spec?: { time?: unknown; reason?: unknown; context?: { profile?: unknown; calls?: unknown } } }[]) {
        if (typeof r.metadata?.name !== 'string' || !r.metadata.name.startsWith('result-')) continue;
        if (r.spec?.reason !== 'TaskCompleted' && r.spec?.reason !== 'TaskFailed') continue;
        const time = Number(r.spec.time);
        // Anyone may write a result, so a time outside the last day, or a count out of range, is bounded.
        if (!(time > since && time <= now)) continue;
        const given = r.spec.context?.calls;
        const calls = given === undefined ? 1 : Number.isSafeInteger(given) ? Math.min(Math.max(given as number, 0), c.daily) : 0;
        const times = Array<number>(calls).fill(time);
        recent.push(...times);
        const profile = r.spec.context?.profile;
        if (typeof profile === 'string') byProfile.set(profile, [...(byProfile.get(profile) ?? []), ...times]);
      }
    })().catch((error) => {
      primed = undefined;
      throw error;
    });
    return primed;
  }

  function within(profile: string, runs: number) {
    const now = Date.now();
    recent = recent.filter((time) => now - time < DAY);
    const mine = (byProfile.get(profile) ?? []).filter((time) => now - time < DAY);
    byProfile.set(profile, mine);
    const cap = limits(profile).dailyCalls;
    if (recent.length + runs > c.daily) return 'daily';
    if (cap !== undefined && mine.length + runs > cap) return 'dailyCalls';
    return undefined;
  }

  // A budget for one request on one profile. It counts the calls the request makes.
  function budget(profile: string) {
    const spent = { calls: 0 };
    return {
      spent,
      affordable: (runs: number) => within(profile, runs) === undefined,
      spend(runs: number) {
        const over = within(profile, runs);
        if (over) throw new Failure('daily limit', { detail: over });
        const times = Array<number>(runs).fill(Date.now());
        recent.push(...times);
        byProfile.get(profile)!.push(...times);
        spent.calls += runs;
        counts.attempts += runs;
      },
    };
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

  // The routes, read for each request so that a change on the Chthonios server applies at once. A route that doesn't
  // read is left out, so it matches nothing.
  async function routes(): Promise<Route[]> {
    const found = await store.list(AGENT, c.requests, 'AgentRoute');
    return found.flatMap((r) => {
      try {
        return [parseRoute(r)];
      } catch {
        return [];
      }
    });
  }

  // Each value in the request that names a namespace must name one the settings allow.
  // A ref may also name the requests namespace, where earlier results are.
  function allowed(context: Record<string, unknown>, refs: Ref[] = []) {
    if (!c.corpora) return;
    for (const r of refs) if (r.namespace !== c.requests && !c.corpora.includes(r.namespace)) throw new Failure('namespace');
    for (const value of Object.values(context)) {
      const ns = value && typeof value === 'object' ? (value as { namespace?: unknown }).namespace : undefined;
      if (ns !== undefined && !c.corpora.includes(ns as string)) throw new Failure('namespace');
    }
  }

  async function enact(event: Publication) {
    const request = event.resource.metadata.name;
    const result = 'result-' + request;
    if ((await store.get(c.requests, kind, result)) !== undefined) {
      counts.duplicates++;
      return;
    }
    const context = await committed(event);
    const labels = (event.resource.metadata as { labels?: Record<string, unknown> }).labels;
    const check = typeof labels?.check === 'string' ? labels.check : undefined;
    const attemptId = randomUUID();
    let reason = 'TaskCompleted';
    let outcome: object;
    let task: string | undefined;
    // Every result records its calls, 0 when no model was called, so a restart counts it exactly.
    const used: { profile?: string; calls: number } = { calls: 0 };
    const given: { text?: string; refs?: Ref[] } = {};
    let praxis: string | undefined;
    try {
      const wanted = await stage('request format', async () => asked.parse(context));
      task = wanted.task;
      // A failure to read the routes leaves the request open, to be taken again.
      const route = matchRoute(await routes(), wanted.task);
      praxis = route.praxis;
      const general = route.takes?.some((t) => t.input === 'text' || t.input === 'refs') ?? false;
      if (general) Object.assign(given, inputs(route, wanted));
      const taken = general ? [] : (route.takes ?? []).map((t) => t.input).filter((key) => wanted[key] !== undefined);
      if (route.takes && !general && taken.length !== 1) throw new Failure('task input');
      allowed(wanted, given.refs);
      // A Verdict is about one claim or one unit, so a verdict route needs one before anything is spent.
      if (route.emit === 'verdict' && (!route.skill || (!wanted.claim && !wanted.unit))) throw new Failure('emit');
      const prepared = route.tool ? await prepare(route, { context: wanted }) : undefined;
      if (route.emit === 'requests') outcome = await split(request, prepared);
      else if (!route.skill) outcome = { output: prepared };
      else {
        if (general) outcome = await actOn(route, await sourcesOf(request, route, given, prepared), prepared, attemptId, used);
        else {
          const acted = await act(route, taken[0], wanted, prepared, attemptId, used);
          outcome = route.emit === 'verdict' ? { ...acted, verdict: await stage('emit', () => storeVerdict(wanted, prepared!, acted)) } : acted;
        }
      }
    } catch (error) {
      if (stop.signal.aborted) return; // The request stays open.
      if (!(error instanceof Failure)) throw error;
      reason = 'TaskFailed';
      const detail = error.detail ?? (error.cause instanceof AttemptError || error.cause instanceof ToolError ? error.cause.message : undefined);
      outcome = { failure: error.message, ...(detail && { detail }) };
    }
    await store.create({
      apiVersion: core,
      kind,
      metadata: { namespace: c.requests, name: result, labels: { attempt: attemptId, request, ...(check && { check }), ...(praxis && { praxis }) } },
      spec: {
        type: reason === 'TaskCompleted' ? 'Normal' : 'Warning',
        reason,
        time: Date.now(),
        note: 'Outcome of ' + (task ? 'task ' + task : 'a request'),
        context: { request, task, attemptId, publication: event.id, ...given, ...used, ...outcome },
      },
    });
    resource(c.requests, core, kind, result)
      .extend({ spec: z.object({ reason: z.literal(reason), context: z.object({ attemptId: z.literal(attemptId) }) }) })
      .parse(await store.get(c.requests, kind, result));
  }

  // Writes one request for each entry in the tool's requests list, and returns the record the check's results are
  // counted against. Each item is named by a digest of its entry, so the same entry always gets the same name. A write
  // that fails leaves the request open, and running it again never gives a written name to another entry.
  async function split(request: string, prepared: unknown) {
    const { requests: entries, items: _items, ...rest } = (prepared ?? {}) as { requests?: unknown; items?: unknown };
    if (!Array.isArray(entries) || !entries.every((e) => e && typeof e === 'object' && !Array.isArray(e))) throw new Failure('emit');
    const items = entries.map((e) => `${request}-${createHash('sha256').update(JSON.stringify(e)).digest('hex').slice(0, 10)}`);
    if (new Set(items).size !== items.length) throw new Failure('emit', { detail: 'the tool listed one entry twice' });
    for (const [i, entry] of entries.entries())
      await store.create({
        apiVersion: core,
        kind,
        metadata: { namespace: c.requests, name: items[i], labels: { check: request }, annotations: protocol },
        spec: { type: 'Normal', reason: 'TaskRequested', time: Date.now(), note: 'Part of check ' + request, context: entry },
      });
    return { output: rest, items };
  }

  // Stores the Verdict on a judged claim or unit, and returns where it is.
  async function storeVerdict(wanted: Record<string, unknown>, prepared: Prepared, acted: Awaited<ReturnType<typeof act>>) {
    const verdict = verdictFor(wanted, prepared, acted, acted.versions, new Date()) as { metadata: { namespace: string; name: string } };
    await store.create(verdict);
    return { namespace: verdict.metadata.namespace, name: verdict.metadata.name };
  }

  // Calls the route's kit tool. A tool that answers {unchecked} has said why the input can't be judged.
  async function prepare(route: Route, spec: object) {
    const answer = await stage('prepare', () => kit.call(route.tool!, argsFor(route, spec), stop.signal));
    const unchecked = (answer as { unchecked?: unknown } | null)?.unchecked;
    if (typeof unchecked === 'string') throw new Failure(unchecked);
    return answer as Prepared;
  }

  // Enacts the route's skill on what the tool wrote. The material is named after the input the request carries.
  // used records the profile and the calls made, whether the request completes or fails.
  async function act(route: Route, key: string | undefined, wanted: Record<string, unknown>, prepared: Prepared | undefined, attemptId: string,
    used: { profile?: string; calls: number }) {
    if (!key || typeof prepared?.text !== 'string') throw new Failure('task input');
    const input = wanted[key] as { namespace?: unknown; name?: unknown; member?: unknown; id?: unknown };
    const revision = prepared.sourceDigest ?? prepared.statements?.[0]?.revision;
    const source = await stage('prepare', async () =>
      writtenMaterial(String(input.namespace), key[0]!.toUpperCase() + key.slice(1),
        typeof input.name === 'string' ? input.name : `${input.member}/${input.id}`, String(revision), prepared.text!));
    const acted = await actOn(route, [source], prepared, attemptId, used);
    const { text, statements, sourceDigest } = prepared;
    return { ...acted, judged: { text, ...(statements && { statements }), ...(sourceDigest && { sourceDigest }) } };
  }

  // Enacts the route's skill on the sources, with the persona and craft skills its release requires.
  async function actOn(route: Route, sources: Material[], prepared: Prepared | undefined, attemptId: string,
    used: { profile?: string; calls: number }) {
    const loaded = await stage('task release', () => loadTask(store, route.skill!, route.persona));
    const profile = route.profile ?? c.profile;
    await stage('profile', async () => models(profile, 'preflight'));
    const resolve = (id: string) => models(profile, id);
    // A failure to read the last day's results leaves the request open, to be taken again.
    await prime();
    const allowance = budget(profile);
    used.profile = profile;
    const judgement = await judge(resolve, loaded, sources, prepared?.context, stop.signal, allowance, attemptId, limits(profile))
      .finally(() => { used.calls = allowance.spent.calls; });
    return {
      ...judgement,
      versions: { persona: loaded.persona.ref.revision, skill: loaded.skill.ref.revision,
        ...(loaded.skills.length && { skills: loaded.skills.map((m) => m.ref.revision) }) },
    };
  }

  // Checks the text and refs a request carries against what its route takes. Nothing is read or spent first.
  function inputs(route: Route, wanted: Record<string, unknown>) {
    const fail = (detail: string) => new Failure('task input', { detail });
    const takes = new Map(route.takes!.map((t) => [t.input, t]));
    for (const key of CORPUS) if (wanted[key] !== undefined) throw fail(`the task doesn't take ${key}`);
    const out: { text?: string; refs?: Ref[] } = {};
    for (const key of ['text', 'refs'] as const) {
      const take = takes.get(key);
      if (wanted[key] === undefined) {
        if (take && !take.optional) throw fail(`the task needs ${key}`);
      } else if (!take) throw fail(`the task doesn't take ${key}`);
    }
    if (wanted.text === undefined && wanted.refs === undefined) throw fail('the request carries neither text nor refs');
    if (wanted.text !== undefined) {
      const text = wanted.text;
      if (typeof text !== 'string' || !text.trim() || [...text].length > TEXT) throw fail(`text must be 1 to ${TEXT} characters`);
      out.text = text;
    }
    if (wanted.refs !== undefined) {
      const parsed = z.array(refShape).min(1).max(REFS).safeParse(wanted.refs);
      if (!parsed.success) throw fail(`refs must be 1 to ${REFS} links, each with apiVersion, kind, namespace and name`);
      for (const r of parsed.data) {
        if (route.refKinds && !route.refKinds.includes(r.apiVersion + '/' + r.kind)) throw fail(`a ref may not be a ${r.kind}`);
        if (r.part !== undefined && !route.tool) throw fail('only a task with a tool reads part of a resource');
      }
      out.refs = parsed.data;
    }
    return out;
  }

  // The materials a general request gives the model: its text, then each ref, or what the route's tool wrote.
  async function sourcesOf(request: string, route: Route, given: { text?: string; refs?: Ref[] }, prepared: Prepared | undefined) {
    if (route.tool) {
      if (typeof prepared?.text !== 'string') throw new Failure('task input');
      return [await stage('prepare', async () => textMaterial(c.requests, request, prepared.text!))];
    }
    const sources = given.text === undefined ? [] : [textMaterial(c.requests, request, given.text)];
    for (const r of given.refs ?? []) {
      try {
        sources.push(await readRef(store, r));
      } catch (error) {
        if (error instanceof RefError) throw new Failure('refs', { detail: error.message });
        throw error; // The request stays open, to be taken again.
      }
    }
    return sources;
  }

  // Queues a request if it is one, unless it is already held or there is no place for it. A request with no place is
  // taken later from the Chthonios server.
  function offer(event: Publication) {
    const { metadata, spec } = event.resource as Publication['resource'] & { spec?: { reason?: unknown } };
    const annotations = metadata.annotations as Record<string, unknown> | undefined;
    if (
      event.verb !== 'create' ||
      metadata.namespace !== c.requests ||
      !REQUEST.test(metadata.name) ||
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
  }

  // Takes open requests from the Chthonios server, oldest first, while there are places for them. The first look lists
  // the Events of the last c.pending hours; later looks list only those since the one before, and remember which
  // requests are open and which are answered. A request without a result is open.
  let pulling: Promise<void> | undefined;
  let again = false;
  let looked: number | undefined;
  const open = new Map<string, Publication['resource']>();
  const answered = new Map<string, number>();
  const timeOf = (r: Publication['resource']) => Number((r as { spec?: { time?: unknown } }).spec?.time) || 0;
  async function look() {
    const now = Date.now();
    const since = looked === undefined ? now - c.pending * 3_600_000 : looked - SKEW;
    const events = (await store.list(core, c.requests, kind, { where: ['time > ' + since], sort: 'time' })) as Publication['resource'][];
    for (const e of events) {
      const { name } = e.metadata;
      if (name.startsWith('result-')) {
        answered.set(name.slice(7), now);
        open.delete(name.slice(7));
      } else if (REQUEST.test(name) && !answered.has(name) && (e as { spec?: { reason?: unknown } }).spec?.reason === 'TaskRequested') {
        open.set(name, e);
      }
    }
    looked = now;
    const oldest = now - c.pending * 3_600_000;
    for (const [name, e] of open) if (timeOf(e) <= oldest) open.delete(name);
    for (const [name, time] of answered) if (time <= oldest) answered.delete(name);
  }
  function pull() {
    if (stop.signal.aborted) return;
    if (pulling) {
      again = true;
      return;
    }
    pulling = (async () => {
      do {
        again = false;
        if (held.size >= c.concurrent + c.waiting) return;
        await look();
        for (const resource of [...open.values()].sort((a, b) => timeOf(a) - timeOf(b))) {
          const { name } = resource.metadata;
          if (stop.signal.aborted || held.size >= c.concurrent + c.waiting) return;
          if (held.has(name)) continue;
          if ((tried.get(name) ?? 0) > Date.now() - c.poll * 1000) continue; // left open lately: wait for the next poll
          pulled++;
          offer({ context: 'tasks', source: c.source, id: 'pulled-' + name, type: nativeType(core, kind), verb: 'create', resource });
        }
      } while (again && !stop.signal.aborted);
    })()
      .catch(() => {
        counts.pullFailed++;
      })
      .finally(() => {
        pulling = undefined;
      });
  }
  let pulled = 0;
  // When each request was last run, so one that is left open is tried again only at the next poll. Old entries go.
  const tried = new Map<string, number>();
  setInterval(() => {
    for (const [name, time] of tried) if (time < Date.now() - c.pending * 3_600_000) tried.delete(name);
  }, 3_600_000).unref();

  function next() {
    while (!stop.signal.aborted && running.size < c.concurrent && queue.length) {
      const event = queue.shift()!;
      const work: Promise<void> = new Promise<void>((done) => setImmediate(done))
        .then(() => enact(event))
        .catch(() => {
          counts.writeFailed++;
        })
        .finally(() => {
          tried.set(event.resource.metadata.name, Date.now());
          running.delete(work);
          held.delete(event.resource.metadata.name);
          next();
          if (!queue.length) pull();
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
        offer(event);
      },
    },
    65536
  );
  app.get('/health', async () => ({ state: 'ready', running: running.size, waiting: queue.length, pulled, counts }));
  const timer = setInterval(pull, c.poll * 1000);
  timer.unref();
  setImmediate(pull);
  app.addHook('onClose', async () => {
    clearInterval(timer);
    stop.abort();
    await pulling;
    await Promise.all(running);
  });
  // Waits until nothing runs and no pull is under way.
  async function idle() {
    while (running.size || pulling) await Promise.all([...running, pulling]);
  }
  return { app, idle };
}

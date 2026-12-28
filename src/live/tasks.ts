import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { eventApp } from '../dispatch/http.ts';
import { nativeType, type Publication, type Source } from '../dispatch/publication.ts';
import { core, identifier, loadTask, readRef, RefError, resource, textMaterial, writtenMaterial, type ResourceReader, type Ref, type Store } from './chthonios.ts';
import { ToolError, type Kit } from './kit.ts';
import { AGENT, argsFor, Failure, matchRoute, parseRoute, refsRead, type Route } from './routes.ts';
import type { Material } from '../execution/context.ts';
import type { LanguageModelV4, Limits } from './provider.ts';
import { AttemptError, fits, RefusedRequest, runOnce, type Finding } from './run.ts';

export const taskSettings = z.strictObject({
  requests: identifier, // the namespace that holds requests and results
  namespaces: z.array(identifier).nonempty().optional(), // if given, the only namespaces that may reach the provider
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
// A request a person or agent made, one part of a request that split, or the follow-up once every part has a result. A
// part is named by a digest of its entry, 10 hex digits so that its result's name stays within the Chthonios server's 63 characters.
const REQUEST = /^request-[0-9a-f-]{36}(-(final|[0-9a-f]{10}))?$/;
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
// A resource that a record tool returned to be stored.
const recorded = z.looseObject({ apiVersion: refShape.shape.apiVersion, kind: refShape.shape.kind,
  metadata: z.looseObject({ namespace: refShape.shape.namespace, name: refShape.shape.name }) });
const CARRIED = new Set(['task', 'text', 'refs']);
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
// What a route's kit tool returned. text is what the model reads, and revision that of the resource it came from.
// Anything else is for the record tool.
type Prepared = { text?: string; revision?: string };
// Says why an answer can't be used, or undefined when it can.
type Accept = (finding: Judged) => Promise<string | undefined>;
// An answer that the route's record tool refused.
class Refused extends AttemptError {}
type Budget = { affordable(runs: number): boolean; spend(runs: number): void };

// The settings, with the overall daily limit from AGENT_DAILY_CALLS when it is set and not empty.
export function settingsFromEnv(settings: z.infer<typeof taskSettings>, env: NodeJS.ProcessEnv) {
  const value = env.AGENT_DAILY_CALLS ?? '';
  if (value === '') return settings;
  const daily = /^[1-9][0-9]{0,4}$/.test(value) ? Number(value) : NaN;
  if (!(daily <= 10000)) throw Error('Invalid AGENT_DAILY_CALLS');
  return { ...settings, daily };
}
type Run = { attemptId: string; verdict?: string; answer: string; retried?: string; usage?: Finding['usage'] };
export type Outcome = Pick<Finding, 'provider' | 'model' | 'evidence' | 'answer'> & Partial<Finding> & {
  verdict?: string; votes?: Record<string, number>; runs?: Run[];
};
// Runs a judging task as often as it declares, tries a failed call or an unusable reply once more, and tallies the
// verdicts. A request the provider refuses outright is not tried again.
// accept may refuse a reply, which is then unusable. The task server and the scripts in measure/ share it.
export async function judge(
  resolve: (id: string) => LanguageModelV4, task: Task, sources: Material[],
  signal: AbortSignal, budget: Budget, attemptId: string = randomUUID(), limits?: Limits, accept?: Accept
): Promise<Outcome> {
  const { persona, skill, skills, verdicts, runs } = task;
  if (!fits(resolve(attemptId), { attemptId, persona, skill, skills, sources, question }, limits))
    throw new Failure('task input', { detail: 'contextBytes' });
  budget.spend(runs);
  // A run that fails for good ends the judgement, so the others are cancelled.
  const failed = new AbortController();
  const stop = AbortSignal.any([signal, failed.signal]);
  let failure: unknown;
  const findings: Judged[] = await stage('model or citation', async () => {
    const settled = await Promise.allSettled(
      Array.from({ length: runs }, async (_, i) => {
        const attempt = async (id: string) => {
          const finding = await runOnce(resolve(id), { attemptId: id, persona, skill, skills, sources, question }, stop, limits);
          const judged = { ...finding, ...(verdicts.length && { verdict: verdictOf(finding.answer, verdicts) }) };
          const refused = await accept?.(judged);
          if (refused !== undefined) throw new Refused(refused);
          return judged;
        };
        try {
          return await attempt(i ? randomUUID() : attemptId);
        } catch (error) {
          // An unusable reply says nothing about the question, so ask once more.
          if (!(error instanceof AttemptError) || error instanceof RefusedRequest || stop.aborted || !budget.affordable(1)) throw error;
          budget.spend(1);
          return { ...(await attempt(randomUUID())), retried: error.message };
        }
      }).map((run) => run.catch((error: unknown) => {
        if (!failed.signal.aborted) {
          failure = error;
          failed.abort();
        }
        throw error;
      }))
    );
    if (failed.signal.aborted) throw failure;
    return settled.map((run) => (run as PromiseFulfilledResult<Judged>).value);
  });
  if (!verdicts.length) return findings[0]!;
  return tally(findings, verdicts);
}
async function stage<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    if (cause instanceof Failure) throw cause;
    throw new Failure(cause instanceof Refused ? 'record' : name, { cause });
  }
}

// An error's status and reason, for the log. Only messages this server or its Chthonios client wrote are repeated:
// another error's message may quote a body, so only its name and code are given.
function whyFailed(error: unknown) {
  const { message = '', name = 'Error', cause } = (error ?? {}) as { message?: string; name?: string; cause?: { code?: unknown } };
  const ours = /^Chthonios \S+ HTTP [0-9]{3}$|^Unverified request$/.test(message);
  const status = (ours && / HTTP ([0-9]{3})$/.exec(message)?.[1]) || 'none';
  const code = typeof cause?.code === 'string' && /^[A-Z0-9_]+$/.test(cause.code) ? ' ' + cause.code : '';
  return `status ${status}: ${ours ? message : name + code}`;
}

// Enacts named tasks. Requests arrive as Events from Chthonios and results go back to it.
export function taskServer(
  c: z.infer<typeof taskSettings>,
  token: string,
  store: Store & Pick<ResourceReader, 'read'>,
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

  // A ref, or a resource to store, must be in a namespace the settings allow. A ref may also name the requests
  // namespace, where earlier results are.
  function allowed(namespaces: string[]) {
    if (c.namespaces && !namespaces.every((ns) => c.namespaces!.includes(ns))) throw new Failure('namespace');
  }

  // at.step says what was being done, for the log line of a failure.
  async function enact(event: Publication, at: { step: string }) {
    const request = event.resource.metadata.name;
    const result = 'result-' + request;
    at.step = 'looking for a result';
    if ((await store.get(c.requests, kind, result)) !== undefined) {
      counts.duplicates++;
      return;
    }
    at.step = 'reading the request';
    const context = await committed(event);
    const labels = (event.resource.metadata as { labels?: Record<string, unknown> }).labels;
    // A part of a request that split keeps its label, and the follow-up its step.
    const kept = Object.fromEntries(['part-of', 'step'].flatMap((key) => (typeof labels?.[key] === 'string' ? [[key, labels[key]]] : [])));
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
      at.step = 'enacting it';
      const route = matchRoute(await routes(), wanted.task);
      praxis = route.praxis;
      Object.assign(given, inputs(route, wanted));
      allowed((given.refs ?? []).map((r) => r.namespace).filter((ns) => ns !== c.requests));
      const prepared = route.tool ? await prepare(route, { context: wanted }) : undefined;
      if (route.emit === 'requests') outcome = await split(request, prepared);
      // A tool's text is the answer, as a model's would be.
      else if (!route.skill) outcome = { output: prepared, ...(typeof prepared?.text === 'string' && { answer: prepared.text }) };
      else outcome = await act(route, await sourcesOf(request, route, given, prepared), prepared, wanted, attemptId, used);
    } catch (error) {
      if (stop.signal.aborted) return; // The request stays open.
      if (!(error instanceof Failure)) throw error;
      reason = 'TaskFailed';
      const detail = error.detail ?? (error.cause instanceof AttemptError || error.cause instanceof ToolError ? error.cause.message : undefined);
      outcome = { failure: error.message, ...(detail && { detail }) };
    }
    at.step = 'writing the result';
    await store.create({
      apiVersion: core,
      kind,
      metadata: { namespace: c.requests, name: result, labels: { ...kept, attempt: attemptId, request, ...(praxis && { praxis }) } },
      spec: {
        type: reason === 'TaskCompleted' ? 'Normal' : 'Warning',
        reason,
        time: Date.now(),
        note: 'Outcome of ' + (task ? 'task ' + task : 'a request'),
        context: { request, task, attemptId, publication: event.id, ...given, ...used, ...outcome },
      },
    });
    at.step = 'reading back the result';
    resource(c.requests, core, kind, result)
      .extend({ spec: z.object({ reason: z.literal(reason), context: z.object({ attemptId: z.literal(attemptId) }) }) })
      .parse(await store.get(c.requests, kind, result));
  }

  // Writes one request for each entry in the tool's requests list, and returns the record its results are
  // counted against. Each part is named by a digest of its entry, so the same entry always gets the same name. A write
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
        metadata: { namespace: c.requests, name: items[i], labels: { 'part-of': request }, annotations: protocol },
        spec: { type: 'Normal', reason: 'TaskRequested', time: Date.now(), note: 'Part of ' + request, context: entry },
      });
    return { output: rest, items };
  }

  // Calls the route's kit tool. A tool that answers {unchecked} has said why the input can't be judged.
  async function prepare(route: Route, spec: object): Promise<Prepared | undefined> {
    const answer = await stage('prepare', () => kit.call(route.tool!, argsFor(route, spec), stop.signal,
      route.timeout === undefined ? undefined : route.timeout * 1000));
    const unchecked = (answer as { unchecked?: unknown } | null)?.unchecked;
    if (typeof unchecked === 'string') throw new Failure(unchecked);
    return answer as Prepared | undefined;
  }

  // Enacts the route's skill on the sources, with the persona and craft skills its release requires. used records the
  // profile and the calls made, whether the request completes or fails.
  async function act(route: Route, sources: Material[], prepared: Prepared | undefined, wanted: object, attemptId: string,
    used: { profile?: string; calls: number }) {
    const loaded = await stage('task release', () => loadTask(store, route.skill!, route.persona));
    const profile = route.profile ?? c.profile;
    await stage('profile', async () => models(profile, 'preflight'));
    const resolve = (id: string) => models(profile, id);
    // A failure to read the last day's results leaves the request open, to be taken again.
    await prime();
    const allowance = budget(profile);
    used.profile = profile;
    const versions = { persona: loaded.persona.ref.revision, skill: loaded.skill.ref.revision,
      ...(loaded.skills.length && { skills: loaded.skills.map((m) => m.ref.revision) }) };
    // The record tool sees each answer as it comes, so one it refuses is asked for again, and then the final judgement.
    const record = async (judgement: Outcome) => {
      const { verdict, votes, answer, model, provider } = judgement;
      const ask = () => kit.call(route.record!, { request: wanted, prepared: prepared ?? {},
        judgement: { verdict, votes: votes ?? (verdict ? { [verdict]: 1 } : {}), answer, model, provider }, versions }, stop.signal);
      // The tool stores nothing, and the answer is already paid for, so a call that fails is made once more.
      const said = await stage('record', () => ask().catch((error) => {
        if (stop.signal.aborted || !(error instanceof ToolError)) throw error;
        return ask();
      }));
      return (said ?? {}) as { refused?: unknown; resource?: unknown };
    };
    const refusal = (said: { refused?: unknown }) => (typeof said.refused === 'string' ? said.refused : undefined);
    const accept = route.record ? async (finding: Judged) => refusal(await record(finding)) : undefined;
    const judgement = await judge(resolve, loaded, sources, stop.signal, allowance, attemptId, limits(profile), accept)
      .finally(() => { used.calls = allowance.spent.calls; });
    const outcome = { ...judgement, versions, ...(prepared && { judged: prepared }) };
    if (!route.record) return outcome;
    const said = await record(judgement);
    const refused = refusal(said);
    if (refused !== undefined) throw new Failure('record', { detail: refused });
    return { ...outcome, record: await keep(said.resource) };
  }

  // Stores what the record tool returned, and says where it is.
  async function keep(record: unknown) {
    const parsed = recorded.safeParse(record);
    if (!parsed.success) throw new Failure('record', { detail: 'the tool returned no resource' });
    const { apiVersion, kind, metadata: { namespace, name } } = parsed.data;
    allowed([namespace]);
    await stage('record', () => store.create(parsed.data));
    return { apiVersion, kind, namespace, name };
  }

  // Checks the text and refs a request carries against what its route takes. Nothing is read or spent first.
  function inputs(route: Route, wanted: Record<string, unknown>) {
    const fail = (detail: string) => new Failure('task input', { detail });
    const takes = new Map((route.takes ?? []).map((t) => [t.input, t]));
    for (const key of Object.keys(wanted)) if (!CARRIED.has(key)) throw fail(`the task doesn't take ${key}`);
    const out: { text?: string; refs?: Ref[] } = {};
    for (const key of ['text', 'refs'] as const) {
      const take = takes.get(key);
      if (wanted[key] === undefined) {
        if (take && !take.optional) throw fail(`the task needs ${key}`);
      } else if (!take) throw fail(`the task doesn't take ${key}`);
    }
    if (route.takes && wanted.text === undefined && wanted.refs === undefined) throw fail('the request carries neither text nor refs');
    if (wanted.text !== undefined) {
      const text = wanted.text;
      if (typeof text !== 'string' || !text.trim() || [...text].length > TEXT) throw fail(`text must be 1 to ${TEXT} characters`);
      out.text = text;
    }
    if (wanted.refs !== undefined) {
      const parsed = z.array(refShape).min(1).max(REFS).safeParse(wanted.refs);
      if (!parsed.success) throw fail(`refs must be 1 to ${REFS} links, each with apiVersion, kind, namespace and name`);
      const reads = route.tool ? refsRead(route) : undefined;
      if (reads && parsed.data.length > reads.count)
        throw fail(`the task reads ${reads.count} ${reads.count === 1 ? 'ref' : 'refs'}, not ${parsed.data.length}`);
      for (const [i, r] of parsed.data.entries()) {
        if (route.refKinds && !route.refKinds.includes(r.apiVersion + '/' + r.kind)) throw fail(`a ref may not be a ${r.kind}`);
        if (r.part !== undefined && !reads?.part(i)) throw fail("the task doesn't read part of a ref");
      }
      out.refs = parsed.data;
    }
    return out;
  }

  // The materials a general request gives the model: its text, then each ref, or what the route's tool wrote.
  async function sourcesOf(request: string, route: Route, given: { text?: string; refs?: Ref[] }, prepared: Prepared | undefined) {
    if (route.tool) {
      if (typeof prepared?.text !== 'string') throw new Failure('prepare', { detail: 'the tool wrote no text' });
      const [first] = given.refs ?? [];
      const { text, revision } = prepared;
      return [await stage('prepare', async () => first
        ? writtenMaterial(first, revision ?? createHash('sha256').update(text).digest('hex'), text)
        : textMaterial(c.requests, request, text))];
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
  // Whether the last look failed, so that a long outage is logged once.
  let lost = false;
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
        lost = false;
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
      .catch((error) => {
        counts.pullFailed++;
        if (!lost) console.error(`Looking for open requests failed, ${whyFailed(error)}`);
        lost = true;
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
      const at = { step: 'starting' };
      const work: Promise<void> = new Promise<void>((done) => setImmediate(done))
        .then(() => enact(event, at))
        .catch((error) => {
          counts.writeFailed++;
          console.error(`Event ${event.resource.metadata.name}: failed while ${at.step}, ${whyFailed(error)}`);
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

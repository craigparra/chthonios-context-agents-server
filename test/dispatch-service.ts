import { isDeepStrictEqual as same } from 'node:util';
import type { ConfigSource } from '../src/dispatch/cache.ts';
import type { Effect, Notice } from '../src/dispatch/delegation.ts';
import type { ResponseStore } from '../src/dispatch/responses.ts';
import { compileConfiguration, type Binding, type Configuration } from '../src/dispatch/subscriptions.ts';
import { resourceKey, validText, type ResourceRef } from '../src/execution/terms.ts';
import { startPermit } from '../src/identity.ts';
import type { ExecutionFixture } from './execution-service.ts';

type Grant = { binding: Binding; principal: string; expiresAt: number };
type Contributors = Map<Effect['contributors'][number], Grant>;
type Subject = Binding['subject'];
type Proof = { notice: Notice; subject: Subject; occurrence?: string };
type Scope = Pick<Binding, 'context' | 'appointment' | 'programme' | 'mandate' | 'subject' | 'commission'>;
type RecordScope = Scope & { principal: string; notice: Notice; subscriptions: ResourceRef[] };
export type Handoff = RecordScope & { attempt: string; wait: string };
type Wait = { id: string; token: symbol; scope: Scope; expected: Expected; attempt: string; active: boolean };
type Expected = { revision: Notice['resource']; resourceId?: string } | { occurrence: string };
type Opportunity = { id: string; scope: Scope; policy: string; expected: Expected; expiresAt: number };

// A JSON round trip omits undefined optional fields.
function defined(value: object) {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
}

function sameResource(a: Notice['resource'], b: Notice['resource']) {
  return same(defined(a), defined(b));
}

function pin(expected: Expected, { notice }: Effect): Expected {
  if ('occurrence' in expected || notice.resourceId === undefined) return expected;
  if (expected.resourceId !== undefined && expected.resourceId !== notice.resourceId) throw Error('Conflicting identity');
  return { ...expected, resourceId: notice.resourceId };
}

function scope({ context, appointment, programme, mandate, subject, commission }: Scope): Scope {
  return { context, appointment, programme, mandate, subject, commission };
}

function accessKey({ context, appointment, programme, mandate, subject, commission }: Scope, principal: string) {
  const { apiVersion, namespace, kind, name } = subject;
  return JSON.stringify([context, appointment, programme, mandate, commission, apiVersion, namespace, kind, name, principal]);
}

function revisionKey({ context, resource }: Notice) {
  const { apiVersion, namespace, kind, name, revision } = resource;
  return JSON.stringify([context, apiVersion, namespace, kind, name, revision]);
}

function publicationKey({ context, source, id }: Notice) {
  return JSON.stringify([context, source, id]);
}

function attribution(effect: Effect, principal: string): RecordScope {
  const { context, source, id, type, verb, correlation, cause, timestamp, resourceId, occurrenceTime } = effect.notice;
  const { apiVersion, namespace, kind, name, revision } = effect.notice.resource;
  const notice = { context, source, id, type, verb, correlation, cause, timestamp, resourceId, occurrenceTime,
    resource: { apiVersion, namespace, kind, name, revision } };
  const references = new Map<string, ResourceRef>();
  for (const { subscription } of effect.contributors) {
    const { context, apiVersion, namespace, kind, name, revision } = subscription;
    references.set(resourceKey(subscription), { context, apiVersion, namespace, kind, name, revision });
  }
  return { ...scope(effect), principal, notice, subscriptions: [...references.values()] };
}

function register(records: Map<string, Proof[]>, key: string, proof: Proof) {
  const known = records.get(key) ?? [];
  const canonical = (p: Proof) => ({ ...p, notice: { ...defined(p.notice), resource: defined(p.notice.resource) } });
  const incoming = canonical(proof);
  if (!known.some(existing => same(canonical(existing), incoming))) known.push(structuredClone(proof));
  records.set(key, known);
}

function agrees({ subject, notice }: Effect, proof: Proof) {
  const trusted = proof.notice;
  return same(proof.subject, subject) && sameResource(trusted.resource, notice.resource) &&
    (trusted.graphHint === undefined || same(trusted.graphHint, subject)) &&
    (!trusted.resourceId || !notice.resourceId || trusted.resourceId === notice.resourceId) &&
    trusted.occurrenceTime === notice.occurrenceTime;
}

export class DispatchService implements ResponseStore, ConfigSource {
  readonly execution: ExecutionFixture;
  readonly observations: (RecordScope & { graph: string })[] = [];
  readonly requests: (RecordScope & { opportunity: string; policy: string })[] = [];
  private waits = new Map<string, Wait>();
  private opportunities = new Map<string, Opportunity>();
  beforeCommit?: () => Promise<void>;
  private configs = new Map<string, ReturnType<typeof compileConfiguration>>();
  private subscriptions = new Map<string, Configuration['subscriptions'][number]>();
  private watchers = new Set<(context: string) => void>();
  private readers = new Set<string>();
  private grants = new Map<string, Grant>();
  private revisions = new Map<string, Proof[]>();
  private publications = new Map<string, Proof[]>();
  private incarnations = new Map<string, Set<string>>();

  constructor(execution: ExecutionFixture) {
    this.execution = execution;
  }

  replace(input: Configuration) {
    const compiled = compileConfiguration(input, { depth: 16, predicates: 100, candidates: 1000 });
    const { context, revision, subscriptions } = compiled.config;
    if (revision <= (this.configs.get(context)?.config.revision ?? 0)) throw Error('Stale configuration');
    const additions = subscriptions.map(sub => {
      const { namespace, name } = sub.resource.metadata;
      const key = JSON.stringify([context, namespace, name, sub.revision]);
      const prior = this.subscriptions.get(key);
      if (prior && !same(prior, sub)) throw Error('Immutable subscription');
      return [key, sub] as const;
    });
    for (const [key, sub] of additions) this.subscriptions.set(key, sub);
    this.configs.set(context, compiled);
    for (const changed of this.watchers) changed(context);
  }

  async load(context: string) {
    const entry = this.configs.get(context);
    if (!entry) throw Error('Unknown context');
    return structuredClone(entry.config);
  }

  watch(changed: (context: string) => void) {
    this.watchers.add(changed);
    return () => { this.watchers.delete(changed); };
  }

  access(binding: Binding, principal: string, allowed: boolean) {
    const key = accessKey(binding, principal);
    if (allowed) this.readers.add(key);
    else this.readers.delete(key);
  }

  grant(binding: Binding, principal: string, expiresAt = Infinity) {
    this.grants.set(JSON.stringify([binding.context, binding.grant]), structuredClone({ binding, principal, expiresAt }));
  }

  withdraw(context: string, grant: string) {
    this.grants.delete(JSON.stringify([context, grant]));
  }

  private remember(notice: Notice) {
    if (!notice.resource.revision || !notice.resourceId) return;
    const key = revisionKey(notice);
    const ids = this.incarnations.get(key) ?? new Set<string>();
    ids.add(notice.resourceId);
    this.incarnations.set(key, ids);
  }

  private matches(expected: Expected, proof: Proof) {
    if ('occurrence' in expected) return expected.occurrence === proof.occurrence;
    const { notice } = proof;
    if (!expected.revision.revision || !sameResource(expected.revision, notice.resource)) return false;
    if (expected.resourceId !== undefined) return expected.resourceId === notice.resourceId;
    return (this.incarnations.get(revisionKey(notice))?.size ?? 0) <= 1;
  }

  trustRevision(notice: Notice, subject: Subject) {
    if (!notice.resource.revision) throw Error('Missing revision');
    this.remember(notice);
    register(this.revisions, revisionKey(notice), { notice, subject });
  }

  trustPublication(notice: Notice, subject: Subject, occurrence: string) {
    this.remember(notice);
    register(this.publications, publicationKey(notice), { notice, subject, occurrence });
  }

  offer(id: string, target: Effect, expected: Expected, expiresAt: number) {
    const key = JSON.stringify([target.context, id]);
    if (!target.policy || this.opportunities.has(key)) throw Error('Invalid opportunity');
    this.opportunities.set(key, structuredClone({
      id, scope: scope(target), policy: target.policy, expected: pin(expected, target), expiresAt,
    }));
  }

  wait(id: string, target: Effect, expected: Expected, attempt: string) {
    const key = JSON.stringify([target.context, id]);
    if (!validText(id) || !validText(attempt) || !target.commission || target.response !== 'resume' ||
        this.waits.has(key)) throw Error('Invalid wait');
    this.waits.set(key, {
      ...structuredClone({ id, scope: scope(target), expected: pin(expected, target), attempt }), active: true, token: Symbol(),
    });
  }

  endWait(context: string, id: string) {
    const wait = this.waits.get(JSON.stringify([context, id]));
    if (wait) wait.active = false;
  }

  private proof(effect: Effect) {
    const { notice, context, subject } = effect;
    if (notice.context !== context || (notice.graphHint !== undefined && !same(notice.graphHint, subject))) return;
    const key = revisionKey(notice);
    if (notice.resourceKey !== undefined && notice.resourceKey !== key) return;
    const publications = this.publications.get(publicationKey(notice)) ?? [];
    const [publication] = publications;
    if (publications.length > 1 || (publication && (!agrees(effect, publication) ||
        publication.notice.type !== notice.type || publication.notice.verb !== notice.verb))) return;

    // A name and revision can be reused after deletion. Never let the desired graph
    // or a supplied parent hint choose between otherwise indistinguishable records.
    const revisions = this.revisions.get(key);
    if (!revisions) return publication;
    const id = notice.resourceId ?? publication?.notice.resourceId;
    const candidates = revisions.filter(r => !id || !r.notice.resourceId || r.notice.resourceId === id);
    if (!candidates.length || !candidates.every(r => agrees(effect, r))) return;
    const ids = this.incarnations.get(key);
    if (id && ids && !ids.has(id)) return;
    if (!id && ids && (ids.size > 1 || candidates.some(r => !r.notice.resourceId))) return publication;
    // Only independent evidence can supply a pinned ID. Prefer a specific proof
    // over an anonymous one regardless of registration order.
    const revision = candidates.find(r => r.notice.resourceId) ?? candidates[0]!;
    if (!publication) return revision;
    if (publication.notice.resourceId) return publication;
    return { ...publication, notice: { ...publication.notice, resourceId: revision.notice.resourceId } };
  }

  private authorise(effect: Effect, previous?: Contributors) {
    const { identity, policy } = this.execution;
    const { appointment, context, programme, mandate, commission, response, notice } = effect;
    const current = identity.agents.get(appointment);
    const compiled = this.configs.get(context);
    if (!compiled || current?.context !== context || current.id !== appointment || current.state !== 'active') return;
    const { currentRevision, principal, generation, graph } = current;
    const revision = identity.currentRevision(context, currentRevision);
    if (!revision || !this.readers.has(accessKey(effect, principal))) return;
    if (commission) {
      const permit = startPermit(policy, current, context, principal, appointment, principal, commission, 0);
      if (!permit || permit.issued.programme !== programme || permit.issued.mandate !== mandate) return;
    } else if (revision.lifetime !== 'standing' || response === 'resume' ||
        !policy.standingMandate(current, programme, mandate)) return;
    const proof = this.proof(effect);
    if (!proof) return;
    const complete: Contributors = new Map();
    for (const hit of effect.contributors) {
      const b = hit.binding;
      const grant = this.grants.get(JSON.stringify([context, b.grant]));
      if (!grant || (previous && previous.get(hit) !== grant)) continue;
      if (hit.response === response && same(scope(b), scope(effect)) &&
        (response !== 'initiate' || b.policy === effect.policy) &&
        b.generation === generation && b.classRevision === currentRevision && compiled.selected(notice, hit) &&
        grant.principal === principal && policy.now() < grant.expiresAt && same(grant.binding, b)) {
        complete.set(hit, grant);
      }
    }
    if (complete.size) return { principal, graph, proof, complete };
  }

  private waiting(effect: Effect, previous?: Contributors) {
    const authority = this.authorise(effect, previous);
    if (!authority) return;
    const eligible = [...this.waits.values()].filter(wait => wait.active &&
      same(wait.scope, scope(effect)) && this.matches(wait.expected, authority.proof));
    const [wait] = eligible;
    if (wait && eligible.length === 1) return { ...authority, wait };
  }

  async resolve(input: Effect) {
    const effect = structuredClone(input);
    const { context, appointment, commission } = effect;
    if (effect.response !== 'resume' || !commission) return;
    const selected = this.waiting(effect);
    if (!selected) return;
    const { wait, principal, complete } = selected;
    const request = { context, appointment, commission, actor: principal, attempt: wait.attempt };
    const handoff = { ...attribution(effect, principal), wait: wait.id, attempt: wait.attempt };
    const activation = this.execution.registerActivation(request, wait.token, handoff, () => {
      const current = this.waiting(effect, complete);
      return current?.wait === wait && current.principal === principal;
    });
    if (activation) return { request, activation };
  }

  async commit(input: Effect): Promise<'dispatched' | 'denied'> {
    const effect = structuredClone(input);
    await this.beforeCommit?.();
    // No asynchronous boundary between these checks and the protected write.
    const authority = this.authorise(effect);
    if (!authority) return 'denied';
    const { graph, principal, proof } = authority;
    const record = attribution(effect, principal);
    if (effect.response === 'observe') {
      if (this.execution.identity.graphs.get(graph) !== effect.appointment) return 'denied';
      this.observations.push({ ...record, graph });
    } else if (effect.response === 'initiate') {
      const now = this.execution.policy.now();
      const eligible = [...this.opportunities.values()].filter(o => o.policy === effect.policy &&
        same(o.scope, scope(effect)) && now < o.expiresAt && this.matches(o.expected, proof));
      const [opportunity] = eligible;
      if (!opportunity || eligible.length !== 1 ||
          this.requests.some(r => r.context === effect.context && r.opportunity === opportunity.id)) return 'denied';
      this.requests.push({ ...record, opportunity: opportunity.id, policy: opportunity.policy });
    } else return 'denied';
    return 'dispatched';
  }
}

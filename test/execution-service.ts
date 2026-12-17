import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { startPermit } from '../src/identity.ts';
import type {
  Activation, Admission, AttemptKey, Handle, Proposal, Run, Scope, Snapshot, Start,
} from '../src/execution/admission.ts';
import type { Content, ContextService, ReadQuery } from '../src/execution/context.ts';
import type { Catalogue } from '../src/execution/selection.ts';
import type { DispatchEffect } from '../src/execution/guard.ts';
import { resourceKey, validTerms, validText, type ExecutionPolicy, type ResourceRef, type Terms } from '../src/execution/terms.ts';
import {
  actionRecord, finishRecord, reportRecord, totals, units,
  type Action, type Finish, type Measurement, type Report, type Ticket,
} from '../src/execution/journal.ts';
import type { Handoff } from './dispatch-service.ts';
import { setup } from './service.ts';

const key = ({ context, attempt }: AttemptKey) => JSON.stringify([context, attempt]);
const work = ({ context, commission }: Run) => JSON.stringify([context, commission]);

type Authority = Omit<Start, 'startedAt'>;
type Registration = { request: Run; wait: symbol; handoff: Handoff; current(): boolean };
type Prepared = { request: Run; activation?: Activation; start?: Authority; used: number; balances?: readonly unknown[] };
function scopeKey(scope: Scope) {
  return 'grant' in scope
    ? JSON.stringify([scope.context, 'grant', scope.grant])
    : JSON.stringify([scope.context, 'appointment', scope.appointment, scope.principal]);
}

type Entry = {
  wait?: symbol;
  monotonicStart: number;
  controller: AbortController;
  request: Run;
  snapshot: Snapshot;
  settled?: Finish;
  effectiveAt?: number;
  rejectedDigest?: string;
};

const digest = (input: Finish) => createHash('sha256').update(JSON.stringify(input)).digest('hex');

export class ExecutionFixture implements ContextService {
  protected monotonicNow() { return performance.now(); }

  readonly revision = 'reader-r1';
  readonly identity = setup().service;
  readonly policy = this.identity.policy;
  private terms = new Map<string, Terms>();
  private policies = new Map<string, ExecutionPolicy>();
  private catalogues = new Map<string, Catalogue>();
  private materials = new Map<string, { content: Content; identity: string }>();
  private readers = new Set<string>();
  readonly handoffs: Handoff[] = [];
  private activations = new WeakMap<Activation, Registration>();
  private proposals = new WeakMap<Proposal, Prepared>();
  private owners = new WeakMap<Handle, Entry>();
  private tickets = new WeakMap<Ticket, Entry>();
  private entries = new Map<string, Entry>();
  private openAttempts = new Map<string, string>();
  private counts = new Map<string, number>();

  private indexed = new Map<string, Set<Entry>>();

  constructor() {
    this.identity.onReplacement = (context, appointment) =>
      this.invalidate({ context, appointment }, 'appointment changed');
    // Observe each policy mutation before a second write can restore authority.
    this.policy.onChange = context => {
      const entries = this.indexed.get(JSON.stringify([context])) ?? [];
      this.revoke([...entries].filter(entry => !this.authorised(entry)), 'authority');
    };
  }

  private index(entry: Entry, opening: boolean) {
    const { context, appointment, principal, chain } = entry.snapshot.start;
    const keys = [JSON.stringify([context]), scopeKey({ context, appointment }), scopeKey({ context, appointment, principal }),
      ...chain.map(grant => scopeKey({ context, grant }))];
    for (const id of keys) {
      const entries = this.indexed.get(id) ?? new Set<Entry>();
      if (opening) entries.add(entry);
      else entries.delete(entry);
      if (entries.size) this.indexed.set(id, entries);
      else this.indexed.delete(id);
    }
  }

  private revoke(entries: Iterable<Entry>, reason: string) {
    const revoked: Entry[] = [];
    // Latch every affected attempt before notifying reentrant abort listeners.
    for (const entry of entries) {
      if (entry.snapshot.invalidated) continue;
      entry.snapshot.invalidated = true;
      entry.snapshot.invalidationReason =
        this.policy.now() >= entry.snapshot.start.limits.deadline ? 'deadline' : reason;
      revoked.push(entry);
    }
    for (const entry of revoked) entry.controller.abort();
  }

  invalidate(scope: Scope, reason: string) {
    this.revoke(this.indexed.get(scopeKey(scope)) ?? [], reason);
  }

  private authorised(entry: Entry) {
    const { start, status, invalidated } = entry.snapshot;
    if (status !== 'running' || invalidated) return false;
    const resolved = this.resolveAuthority(entry.request, true);
    return !!resolved && isDeepStrictEqual(start, {
      ...resolved, version: start.version, startedAt: start.startedAt,
    });
  }

  private current(entry: Entry) {
    if (this.authorised(entry)) return true;
    if (entry.snapshot.status === 'running') this.revoke([entry], 'authority');
    return false;
  }

  check(handle: Handle) {
    if (!this.current(this.owner(handle))) throw Error('Authority lost');
  }

  signal(handle: Handle) {
    return this.owner(handle).controller.signal;
  }

  seedTerms(request: Run, terms: Terms) {
    if (this.terms.has(work(request))) throw Error('Immutable commission terms');
    this.terms.set(work(request), structuredClone(terms));
    this.policy.advance(request.context);
  }

  seedPolicy(context: string, kind: 'class' | 'grant', ref: string, policy: ExecutionPolicy) {
    const index = JSON.stringify([context, kind, ref]);
    if (this.policies.has(index)) throw Error('Immutable execution policy');
    this.policies.set(index, structuredClone(policy));
    this.policy.advance(context);
  }

  seedCatalogue(context: string, revision: string, catalogue: Catalogue) {
    const id = JSON.stringify([context, revision]);
    if (this.catalogues.has(id)) throw Error('Immutable catalogue');
    this.catalogues.set(id, structuredClone(catalogue));
  }

  seedMaterial(content: Content, description = false, identity: string = randomUUID()) {
    const id = JSON.stringify([resourceKey(content.ref), description]);
    if (this.materials.has(id)) throw Error('Immutable material');
    this.materials.set(id, { content: structuredClone(content), identity });
  }

  protected executionInventory() {
    return structuredClone({
      materials: [...this.materials.values()],
      journal: [...this.entries.values()].map(({ snapshot, settled }) => ({ snapshot, settled })),
    });
  }

  protected submissionMaterial(ref: ResourceRef) {
    const id = JSON.stringify([resourceKey(ref), false]);
    const material = this.materials.get(id);
    if (material) return { ...structuredClone(material.content), identity: material.identity };
  }

  protected exactMaterial(ref: ResourceRef & { identity: string }) {
    const material = this.submissionMaterial(ref);
    if (material?.identity === ref.identity) return material;
  }

  // An exact revision can occupy both the input and description slots.
  // Observe the same immutable keys that destruction will remove.
  protected materialSlots(ref: ResourceRef & { identity: string }) {
    return [false, true].map(description => JSON.stringify([resourceKey(ref), description]))
      .filter(key => this.materials.get(key)?.identity === ref.identity);
  }

  protected stageDestruction(ref: ResourceRef & { identity: string }) {
    const slots = this.materialSlots(ref);
    return () => { for (const key of slots) this.materials.delete(key); };
  }

  protected stageRemoval(ref: ResourceRef & { identity: string }) {
    const key = JSON.stringify([resourceKey(ref), false]);
    if (this.materials.get(key)?.identity === ref.identity) return () => { this.materials.delete(key); };
  }

  protected submissionContext(handle: Handle): Snapshot {
    return structuredClone(this.owner(handle).snapshot);
  }

  async read({ ref, purpose, limit }: ReadQuery, _signal: AbortSignal, dispatch: DispatchEffect) {
    return dispatch(() => {
      const data = this.materials.get(JSON.stringify([resourceKey(ref), purpose === 'describeSkill']))?.content;
      if (!data || Buffer.byteLength(data.text) > limit) throw Error('Unavailable material');
      return structuredClone(data);
    });
  }

  settings(handle: Handle) {
    this.check(handle);
    const { request, snapshot: { start } } = this.owner(handle);
    const { context, classRevision, personaRevision, chain, appointment, commission } = start;
    const catalogue = this.catalogues.get(JSON.stringify([context, classRevision]));
    if (!catalogue) throw Error('Missing catalogue');
    const { agentClass } = this.identity.currentRevision(context, classRevision)!;
    const current = this.identity.agents.get(appointment)!;
    const { tools } = this.policy.currentCommission(context, commission, current, 0)!.commission;
    return structuredClone({
      terms: this.terms.get(work(request))!, tools, catalogue,
      persona: { ...agentClass, kind: 'Persona', context, revision: personaRevision },
      policies: this.executionPolicies(context, classRevision, chain).map(p => p!),
    });
  }

  allowRead(actor: string, programme: string, attempt: AttemptKey, allowed: boolean) {
    const scope = JSON.stringify([actor, programme, key(attempt)]);
    if (allowed) this.readers.add(scope);
    else this.readers.delete(scope);
  }

  private canRead(actor: string, start: Start) {
    return this.readers.has(JSON.stringify([actor, start.programme, key(start)]));
  }

  attemptsUsed(request: Run) {
    return this.counts.get(work(request)) ?? 0;
  }

  private executionPolicies(context: string, classRevision: string, chain: readonly string[]) {
    return [
      this.policies.get(JSON.stringify([context, 'class', classRevision])),
      ...chain.slice(1).map(ref => this.policies.get(JSON.stringify([context, 'grant', ref]))),
    ];
  }

  private resolveAuthority(request: Run, ongoing = false, now = this.policy.now()): Authority | undefined {
    const { context, actor, appointment, commission, attempt } = request;
    const current = this.identity.agents.get(appointment);
    const terms = this.terms.get(work(request));
    if (!current || !terms) return undefined;
    const { attempts, cap, deadline, turns, actions, messageBytes, contextBytes, outputBytes } = terms;
    const additional = ongoing ? 0 : cap;
    const authority = startPermit(this.policy, current, context, actor, appointment, actor, commission, additional);
    if (!authority || authority.permit.version !== this.policy.version(context)) return undefined;
    const { issued, permit } = authority;
    const { currentRevision: classRevision, currentPersona: personaRevision, generation, principal } = current;
    const revision = this.identity.currentRevision(context, classRevision);
    const chain = this.policy.currentCommission(context, commission, current, additional)?.chain;
    if (!chain || !revision || revision.personaVersion !== personaRevision ||
        !Number.isSafeInteger(revision.limits.budget) || !Number.isSafeInteger(generation) || generation < 0 ||
        (ongoing && !this.policy.holds(context, chain, attempt, cap))) return undefined;
    const policies = this.executionPolicies(context, classRevision, chain);
    if (!policies.every(p => p !== undefined) || !validTerms(context, issued, terms, policies, now)) return undefined;
    return {
      ...request, performer: appointment, principal, programme: issued.programme, goalRevision: issued.goalRevision, generation,
      version: permit.version, evidence: permit.evidence, classRevision, personaRevision,
      termsRevision: terms.revision, policyRevisions: policies.map(policy => policy.revision),
      runtime: process.version, chain, reserved: cap,
      limits: { attempts, cap, deadline, turns, actions, messageBytes, contextBytes, outputBytes },
    };
  }

  private balances(start: Authority) {
    return start.chain.map(ref => this.policy.balance(start.context, ref));
  }

  // Only the controlled dispatch fixture registers a synchronous authority check.
  registerActivation(request: Run, wait: symbol, handoff: Handoff, current: () => boolean) {
    const terms = this.terms.get(work(request));
    if (!terms || (terms.trigger !== undefined &&
        !isDeepStrictEqual(terms.trigger, { ...handoff.notice.resource, context: request.context }))) return;
    const activation = Object.freeze({ activation: Symbol() });
    this.activations.set(activation, { request: { ...request }, wait, handoff, current });
    return activation;
  }

  async prepare(request: Run): Promise<Proposal> {
    return this.propose(request);
  }

  async prepareResume(request: Run, activation: Activation): Promise<Proposal> {
    if (!this.activations.has(activation)) return Object.freeze({ proposal: Symbol() });
    return this.propose(request, activation);
  }

  // Additional service-specific authority can change independently of the
  // account balances and policy revision. Recheck it at the claim boundary.
  protected permitsRun(_request: Run): boolean {
    return true;
  }

  private propose({ context, attempt, actor, appointment, commission }: Run, activation?: Activation) {
    const proposal = Object.freeze({ proposal: Symbol() });
    if ([context, attempt, actor, appointment, commission].every(validText)) {
      const request = { context, attempt, actor, appointment, commission };
      if (!this.permitsRun(request)) return proposal;
      if (activation && !isDeepStrictEqual(request, this.activations.get(activation)?.request)) return proposal;
      const start = this.entries.has(key(request)) ? undefined : this.resolveAuthority(request);
      this.proposals.set(proposal, {
        request, activation, start, used: this.attemptsUsed(request), balances: start && this.balances(start),
      });
    }
    return proposal;
  }

  claim(proposal: Proposal): Admission {
    const denied = { kind: 'denied', reason: 'Admission denied' } as const;
    const prepared = this.proposals.get(proposal);
    if (!prepared || !this.permitsRun(prepared.request)) return denied;
    const { request, start, activation } = prepared;
    const registration = activation && this.activations.get(activation);
    if (activation && !registration?.current()) {
      this.activations.delete(activation);
      return denied;
    }
    const prior = this.entries.get(key(request));
    if (prior) {
      if (prior.wait !== registration?.wait ||
          !isDeepStrictEqual(prior.request, request) || !this.canRead(request.actor, prior.snapshot.start)) return denied;
      return { kind: 'existing', snapshot: structuredClone(prior.snapshot) };
    }

    const used = this.attemptsUsed(request);
    const startedAt = this.policy.now();
    if (!start || !isDeepStrictEqual(start, this.resolveAuthority(request, false, startedAt)) ||
        !isDeepStrictEqual(prepared.balances, this.balances(start)) ||
        this.openAttempts.has(work(request)) || used !== prepared.used || used >= start.limits.attempts) return denied;
    const handle = Object.freeze({ owner: Symbol() });
    const entry: Entry = {
      wait: registration?.wait,
      monotonicStart: this.monotonicNow(),
      request, controller: new AbortController(),
      snapshot: { invalidated: false, actions: [], start: { ...start, startedAt }, status: 'running' },
    };
    if (!this.policy.reserve(request.context, start.chain, request.attempt, start.reserved,
      'attempt', request.commission)) return denied;
    this.counts.set(work(request), used + 1);
    this.openAttempts.set(work(request), key(request));
    this.entries.set(key(request), entry);
    this.owners.set(handle, entry);
    this.index(entry, true);
    if (registration) this.handoffs.push(structuredClone(registration.handoff));
    return { kind: 'created', handle, snapshot: structuredClone(entry.snapshot) };
  }

  private owner(handle: Handle) {
    const entry = this.owners.get(handle);
    if (!entry) throw Error('Invalid owner');
    return entry;
  }

  status(handle: Handle) {
    return this.owner(handle).snapshot.status;
  }

  confirmLoss(handle: Handle) {
    const entry = this.owner(handle);
    const { snapshot } = entry;
    if (snapshot.status !== 'running') throw Error('Already settled');
    this.owners.delete(handle);
    snapshot.status = 'unresolved';
    this.index(entry, false);
    entry.controller.abort();
  }

  inspect(actor: string, attempt: AttemptKey) {
    const snapshot = this.entries.get(key(attempt))?.snapshot;
    if (!snapshot || !this.canRead(actor, snapshot.start)) throw Error('Inspection denied');
    return structuredClone(snapshot);
  }

  remaining(handle: Handle) {
    this.check(handle);
    const { start, actions } = this.owner(handle).snapshot;
    return start.reserved - totals(actions).charged;
  }

  begin(handle: Handle, action: Action): Ticket {
    const entry = this.owner(handle);
    const { snapshot } = entry;
    const { actions, start, status } = snapshot;
    const { context, attempt, reserved, limits } = start;
    if (status !== 'running' || actions.at(-1)?.pending || actions.some(a => a.failure !== undefined) ||
        actions.length >= limits.actions ||
        (action.kind === 'model' && actions.filter(a => a.kind === 'model').length >= limits.turns) ||
        units(action.maximum) > reserved - totals(actions).charged ||
        !this.current(entry)) throw Error('Dispatch denied');
    const sequence = actions.length + 1;
    const ticket = Object.freeze({ context, attempt, sequence });
    snapshot.actions = [...actions, actionRecord(action, sequence)];
    this.tickets.set(ticket, entry);
    return ticket;
  }

  private lookup(ticket: Ticket) {
    const snapshot = this.tickets.get(ticket)?.snapshot;
    const action = snapshot?.actions[ticket.sequence - 1];
    if (!snapshot || !action) throw Error('Invalid ticket');
    return { snapshot, action };
  }

  complete(ticket: Ticket, report: Report) {
    this.prepareCompletion(ticket, report)();
  }

  protected prepareCompletion(ticket: Ticket, report: Report): () => void {
    const { snapshot, action } = this.lookup(ticket);
    if (snapshot.status !== 'running' || !action.pending || ticket.sequence !== snapshot.actions.length) {
      throw Error('No outstanding action');
    }
    const result = reportRecord(report, action.maximum);
    if (result.cost !== 'unknown') units(totals(snapshot.actions).measured + result.cost);
    return () => { Object.assign(action, result, { pending: false }); };
  }

  acknowledgeDelivery(handle: Handle) {
    this.check(handle);
    // The protocol permits one outstanding response. All successful acquisitions
    // since the last acknowledgement belong to that response (possibly init).
    for (const action of this.owner(handle).snapshot.actions) {
      if (!action.pending && !action.failure && action.acquired && !action.delivered) {
        action.delivered = action.acquired;
      }
    }
  }

  appendMeasurement(ticket: Ticket, measurement: Measurement) {
    const { snapshot, action } = this.lookup(ticket);
    if ((!snapshot.finish && action.failure !== 'cancelled') || action.cost !== 'unknown' || !validText(measurement.id)) throw Error('Invalid evidence');
    const item = { id: measurement.id, cost: units(measurement.cost) };
    const existing = action.measurements.find(m => m.id === item.id);
    if (existing && !isDeepStrictEqual(item, existing)) throw Error('Conflicting measurement');
    if (!existing) action.measurements = [...action.measurements, item];
  }

  protected *committedFinishes(context: string, programme: string): Iterable<{ snapshot: Snapshot; effectiveAt: number }> {
    for (const { snapshot, effectiveAt } of this.entries.values()) {
      if (snapshot.start.context === context && snapshot.start.programme === programme &&
          snapshot.finish && effectiveAt !== undefined) yield { snapshot: structuredClone(snapshot), effectiveAt };
    }
  }

  finish(handle: Handle, finish: Finish) {
    const entry = this.owner(handle);
    const { snapshot, request, settled } = entry;
    let input = finishRecord(finish);
    if (settled) {
      if (!this.canRead(request.actor, snapshot.start)) throw Error('Inspection denied');
      if (!isDeepStrictEqual(settled, input) && entry.rejectedDigest !== digest(input)) {
        throw Error('Conflicting finish');
      }
      return structuredClone(snapshot);
    }
    const { start, actions } = snapshot;
    if (snapshot.status !== 'running' || (finish.status === 'succeeded' &&
        actions.some(a => a.pending || a.failure !== undefined))) throw Error('Cannot finish');
    if (input.status === 'succeeded' && !this.current(entry)) {
      entry.rejectedDigest = digest(input);
      input = { status: 'failed', failure: snapshot.invalidationReason ?? 'authority', reporter: input.reporter };
    }
    const charges = totals(actions);
    const record = {
      ...input, ...charges, released: start.reserved - charges.charged,
      performer: start.performer, elapsed: this.monotonicNow() - entry.monotonicStart,
    };
    this.policy.settle(start.context, start.chain, start.attempt, start.reserved, charges.charged);
    snapshot.finish = record;
    snapshot.status = input.status;
    entry.settled = input;
    entry.effectiveAt = this.policy.now();
    this.openAttempts.delete(work(request));
    this.index(entry, false);
    return structuredClone(snapshot);
  }
}

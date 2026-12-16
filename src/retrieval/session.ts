import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Handle, Snapshot } from '../execution/admission.ts';
import type { ContextService } from '../execution/context.ts';
import { lessonAction, lessonCard } from '../execution/lesson-protocol.ts';
import type { Report } from '../execution/journal.ts';
import { allowsLessons, resourceKey, validText, type ResourceRef } from '../execution/terms.ts';
import type { Action, Card } from '../lessons/actions.ts';
import { pinKey, type Pin } from '../memory/policy.ts';
import type { Assessment, Proof, Requirement, ResponsePolicy } from './attention.ts';
import { sameBasis, type Basis } from './basis.ts';
import type { Delivery, Gap, Level, Offer } from './disclosure.ts';
import { discover, type Hit, type Page, type Source } from './discovery.ts';
import { discretionary, fits, type Capacity } from './funding.ts';
import { mandatory, resolve, type Binding, type Brief, type DutyFacts } from './policy.ts';
import { commission, handover, type Handover, type Question, type ResearchReceipt, type ResearchStore } from './research.ts';
import { edit, fit, type Note, type NoteOp, type WindowState } from './window.ts';

export type Command =
  | Readonly<{ kind: 'search'; query: string }>
  | Readonly<{ kind: 'open'; offer: string; level: Level }>
  | Readonly<{ kind: 'release'; ref: ResourceRef }>
  | Readonly<{ kind: 'note'; op: NoteOp }>
  | Readonly<{ kind: 'research'; question: Question }>
  | Readonly<{ kind: 'handover'; receipt: string }>
  | Readonly<{ kind: 'lesson'; request: Action }>
  | Readonly<{ kind: 'proof'; items: readonly Proof[] }>;

export type Shortfall = Readonly<{
  requirement: string; missing: keyof Capacity | 'messageBytes' | 'outputBytes' | 'mandatory'; increase: number;
}>;
type Attention = Readonly<{
  account: ResourceRef; outstanding: readonly string[]; notifications: readonly string[]; response: ResponsePolicy;
}>;
type Restrictions = Pick<Delivery, 'sensitivity' | 'locations'>;
export type Contract = Readonly<{
  lesson?: Card;
  proofs: readonly (Pick<Requirement, 'revision' | 'purpose' | 'material' | 'level' | 'operation' | 'assurance' | 'passage'> &
    { requirement: string; requestId?: string })[];
  research?: Omit<Question, 'requestId' | 'question'>;
  recoverable: readonly (Pick<Note, 'id' | 'commission' | 'investigation'> & { expected: number })[];
}>;
export type Packet = Attention & Contract & Readonly<{
  brief: Brief;
  changes?: readonly Readonly<{ requirement: string; revision: string }>[];
  offers: readonly Offer[];
  routes: readonly Pick<Page, 'route' | 'state'>[];
  active: readonly Pick<Delivery, 'ref' | 'level' | 'content' | 'qualified' | 'digest'>[];
  notes: readonly (Pick<Note, 'id' | 'commission' | 'investigation' | 'version' | 'text'> & { ref: ResourceRef })[];
  operations: readonly Command['kind'][];
  receipts: readonly ResearchReceipt[];
  reports: readonly Handover[];
  assessments: readonly { satisfied: boolean }[];
  gap?: true;
  shortfall?: Shortfall;
}>;

// All fields come from the adapter for this admitted handle. Facts contain
// only the authorised duty projection, never a full or protected scope.
export type Plan = Readonly<{
  bindings: readonly Binding[]; facts: DutyFacts; basis: Basis; purpose: string; authority: string;
  sources: readonly Source[]; operations: readonly Command['kind'][]; expires: number;
  reserve: Capacity; nextCall: Capacity;
}>;
export interface Retrieval extends ResearchStore,
  Pick<ContextService, 'begin' | 'complete' | 'settings' | 'check'> {
  retrieval(handle: Handle): { snapshot: Snapshot; now: number; plan: Plan };
  remaining(handle: Handle): number;
  contract(handle: Handle, outstanding: readonly string[], operations: Packet['operations'],
    active: Packet['active'], limit: number): Contract;
  recordProjection(handle: Handle, packet: Packet): void;
  recordShortfall(handle: Handle, shortage: Shortfall): void;
  attention(handle: Handle): Attention;
  informationalChanges(handle: Handle): NonNullable<Packet['changes']>;
  offer(handle: Handle, hit: Hit): Offer;
  validOffer(handle: Handle, offer: Offer, plan: Plan): boolean;
  open(handle: Handle, id: string, level: Level): Delivery | Gap;
  validateInputs(handle: Handle): Restrictions;
  note(handle: Handle, op: NoteOp): Note | Gap;
  receiptsFor(handle: Handle): readonly ResearchReceipt[];
  requestFor(handle: Handle, receipt: string): string | undefined;
  recordProof(handle: Handle, proof: Proof): Assessment;
  // Resolve request aliases, authority and impact bounds synchronously. Subsequent
  // contract reads must revalidate any page or receipt returned by this effect.
  lesson?(handle: Handle, request: Action): Card;
}

export type Effect = 'commence' | 'reply' | 'disclose' | 'model' | 'substantive' | 'finish';
type Measure = (packet: Packet, frame?: 'lesson-reply') => { bytes: number; messageBytes: number };
export interface Session {
  begin(): Packet;
  apply(command: Command): Packet;
  current(): Packet;
  boundary(effect: Effect): ResponsePolicy | undefined;
  check(effect: Effect): void;
  canCite(ref: ResourceRef): boolean;
  restrictions(): Restrictions;
  measure(size: Measure): void;
}

const action: Capacity = { money: 0, turns: 0, actions: 1, bytes: 0, milliseconds: 0 };
const zero = { ...action, actions: 0 };
function optional(kind: Command['kind'] | 'account') {
  return kind !== 'account' && kind !== 'release' && kind !== 'proof';
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function denied(): never { throw Error('Unavailable'); }

export function session(api: Retrieval, handle: Handle, signal: AbortSignal): Session {
  let size: Measure = packet => ({ bytes: bytes(packet), messageBytes: bytes(packet) });
  let state: WindowState;
  let packet: Packet | undefined;
  let original: Plan | undefined;
  let publishedLesson: Card | undefined;
  let lessonReferences: Card['references'] = [];
  const acquired = new Set<string>();
  const reports = new Map<string, Handover>();
  const noteRefs = new Map<string, ResourceRef>();
  const noteKey = (n: Note) => JSON.stringify([n.commission, n.investigation, n.id, n.version]);
  const same = (a: ResourceRef, b: ResourceRef) => resourceKey(a) === resourceKey(b);

  function blocking(effect: Effect, response: ResponsePolicy) {
    if (response === 'suspend' || response === 'invalidate' ||
        (response === 'reconsider' && (effect === 'substantive' || effect === 'finish'))) return response;
  }

  // Only a blocking response interrupts this operation. Changes that need
  // attention on the next turn remain in the service's account.
  function boundary(effect: Effect) {
    if (signal.aborted) denied();
    api.check(handle);
    return blocking(effect, api.attention(handle).response);
  }

  function scopedLesson(card: Card, response: ResponsePolicy): Card {
    if (response !== 'reconsider') return card;
    return { ...card, actions: card.actions.filter(action => action === 'impact'),
      bindings: card.bindings.filter(binding => binding.action === 'impact') };
  }

  function authority() {
    if (signal.aborted) denied();
    const { snapshot, now, plan } = api.retrieval(handle);
    const { start, actions } = snapshot;
    const { terms, policies } = api.settings(handle);
    const profile = resolve(start, terms, policies, plan.bindings);
    const { trigger } = plan.facts;
    if (!profile || !trigger?.namespace || resourceKey({ ...trigger, namespace: trigger.namespace }) !== profile.triggerKey ||
        !sameBasis(plan.basis, plan.basis) || plan.basis.context !== start.context ||
        !isDeepStrictEqual(plan.basis.policies.map(pinKey), profile.bindings.map(pinKey)) ||
        !validText(plan.purpose) || !validText(plan.authority) ||
        (original && (!isDeepStrictEqual(original.bindings, plan.bindings) ||
          original.purpose !== plan.purpose || original.authority !== plan.authority))) denied();
    const attention = api.attention(handle);
    if (blocking('disclose', attention.response)) denied();
    const { limits } = start;
    const left = { actions: limits.actions - actions.length, money: api.remaining(handle),
      turns: limits.turns - actions.filter(a => a.kind === 'model').length,
      milliseconds: limits.deadline - now, bytes: limits.contextBytes };
    const brief = mandatory(profile, plan.facts);
    const requirement = attention.outstanding[0] ?? brief.obligations[0]?.id ?? profile.requirements[0] ?? 'account';
    return { now, profile, plan, start, actions, left, limits, attention, brief, requirement,
      lessons: !!api.lesson && allowsLessons(terms, policies) && now < plan.expires };
  }
  type Audit = ReturnType<typeof authority>;

  function shortage(a: Audit, missing: Shortfall['missing'], increase: number, record = true) {
    const result = { requirement: a.requirement, missing,
      increase: Number.isSafeInteger(increase) && increase > 0 ? increase : 1 };
    if (record) api.recordShortfall(handle, result);
    return result;
  }

  function room(a: Audit, candidate: Packet, cost: Capacity, reserve: Capacity, record = true,
    frame?: 'lesson-reply') {
    const { bytes, messageBytes } = size(structuredClone(candidate), frame);
    if (!Number.isSafeInteger(bytes) || bytes < 0) denied();
    if (!Number.isSafeInteger(messageBytes) || messageBytes < 0 || messageBytes > a.limits.messageBytes) {
      return shortage(a, 'messageBytes', messageBytes - a.limits.messageBytes, record);
    }
    // Discovery supplies offers only. Every active disclosure was selected
    // explicitly, so the measured packet must fit intact before acquisition.
    const available = a.left.bytes - cost.bytes - reserve.bytes;
    if (!fit(state, () => bytes, available)) return shortage(a, 'bytes', bytes - available, record);
    const needed = { ...cost, bytes: cost.bytes + bytes };
    if (!fits(a.left, needed, reserve)) {
      for (const k of Object.keys(needed) as (keyof Capacity)[]) {
        const deficit = needed[k] + reserve[k] - a.left[k];
        if (deficit > 0) return shortage(a, k, deficit, record);
      }
      denied();
    }
  }

  function allowed(a: Audit, candidate: Packet) {
    const { bytes, messageBytes } = size(structuredClone(candidate));
    const frame = { messageBytes, outputBytes: a.limits.outputBytes };
    const { nextCall, reserve } = a.plan;
    const cost = { ...action, bytes };
    return discretionary(a.left, cost, reserve, nextCall, a.limits, frame);
  }

  function validate() {
    const restrictions = api.validateInputs(handle);
    for (const n of state.notes) {
      const current = api.note(handle, { kind: 'recover', commission: n.commission, investigation: n.investigation,
        id: n.id, expected: n.version });
      if (!isDeepStrictEqual(n, current)) denied();
    }
    for (const report of reports.values()) {
      if (!isDeepStrictEqual(report, handover(api, handle, report.request))) denied();
    }
    if (!restrictions.locations.length || signal.aborted) denied();
    return restrictions;
  }

  function render(a: Audit, base: Packet, sending = true): Packet {
    const current = base.changes ? api.informationalChanges(handle) : [];
    const changes = base.changes?.filter(c =>
      current.some(r => r.requirement === c.requirement && r.revision === c.revision));
    const offers = a.brief.complete && a.now < a.plan.expires && a.plan.operations.includes('open')
      ? base.offers.filter(o => api.validOffer(handle, o, a.plan)) : [];
    const notes = state.notes.map(n => {
      const { id, investigation, commission, text, version } = n;
      return { ref: noteRefs.get(noteKey(n))!, id, investigation, commission, text, version };
    });
    const active = state.active.map(({ ref, level, content, qualified, digest }) =>
      ({ ref, level, content, qualified, digest }));
    let operations = a.plan.operations.filter(kind => (a.brief.complete || !optional(kind)) &&
      (kind !== 'research' || a.attention.response !== 'reconsider') && (kind !== 'lesson' || a.lessons));
    const { shortfall: previous, changes: _changes, research, recoverable, proofs, lesson: previousLesson, ...rest } = base;
    const { lesson: offeredLesson, ...contract } = sending
      ? api.contract(handle, a.attention.outstanding, operations, active, a.profile.limits.mandatory)
      : { proofs, recoverable, ...(research && { research }), lesson: previousLesson };
    const checked = operations.includes('lesson') && lessonCard.safeParse(offeredLesson);
    const lesson = checked && checked.success ? scopedLesson(checked.data, a.attention.response) : undefined;
    if (!lesson?.bindings.length) operations = operations.filter(kind => kind !== 'lesson');
    const shortfall = !a.brief.complete ? shortage(a, 'mandatory', 1)
      : previous?.missing === 'mandatory' ? undefined : previous;
    return { ...rest, ...a.attention, ...contract, ...(lesson && { lesson }), brief: a.brief, operations, offers, active, notes,
      ...(shortfall && { shortfall }), ...(changes?.length && { changes }),
      reports: [...reports.values()].filter(report => base.reports.some(r => same(r.finding, report.finding))),
      receipts: api.receiptsFor(handle) };
  }

  // A successful acquisition is pending until the supervisor accepts the
  // next sequenced turn. Never let a second reply replace it in the interim.
  function ready(a: Audit) {
    if (a.actions.some(row => row.kind === 'retrieval' && (row.pending || row.failure ||
        (row.acquired?.length && !row.delivered)))) denied();
  }

  function dispatch(reason: Command['kind'] | 'account',
    effect: (a: Audit) => { next: Packet; report: Report; lesson?: Card }) {
    const protect = optional(reason);
    const ticket = api.begin(handle, { kind: 'retrieval', maximum: 0, reason });
    try {
      const before = authority();
      if (reason !== 'account' && !before.plan.operations.includes(reason)) denied();
      if (protect && (!before.brief.complete || !packet ||
          room(before, packet, before.plan.nextCall, before.plan.reserve))) denied();
      if (signal.aborted) denied();
      const { next, report, lesson } = effect(before);
      const after = authority();
      const refreshed = render(after, next);
      const cost = protect ? after.plan.nextCall : zero;
      const reserve = protect ? after.plan.reserve : zero;
      const matching = lesson && isDeepStrictEqual(scopedLesson(lesson, after.attention.response), refreshed.lesson);
      const candidate = reserveShortfall(after, releaseLesson(refreshed, !!matching, true));
      const withheld = candidate.lesson ? room(after, candidate, cost, reserve) : undefined;
      const output = withheld ? fitLesson(after, candidate, withheld, cost, reserve) : candidate;
      if (output.lesson && !isDeepStrictEqual(output.lesson, publishedLesson)) {
        const visible = output.lesson.references.map(({ ref }) => ref);
        const existing = new Set((report.acquired ?? []).map(resourceKey));
        const acquired = [...new Map(visible.map(ref => [resourceKey(ref), ref])).values()]
          .filter(ref => !existing.has(resourceKey(ref)) && !lessonReferences.some(previous => same(previous.ref, ref)));
        if (acquired.length) report.acquired = [...(report.acquired ?? []), ...acquired];
        report.digests = [...(report.digests ?? []), digest(output.lesson)];
      }
      validate();
      if ((protect && !after.brief.complete) || !isDeepStrictEqual(output.offers, next.offers) ||
          !same(before.attention.account, after.attention.account) || room(after, output, cost, reserve) ||
          signal.aborted) denied();
      api.check(handle);
      api.recordProjection(handle, output);
      api.complete(ticket, report);
      packet = output;
      publishedLesson = output.lesson;
      if (output.lesson) lessonReferences = output.lesson.references;
      for (const ref of report.acquired ?? []) acquired.add(resourceKey(ref));
      return structuredClone(output);
    } catch {
      packet = undefined;
      api.complete(ticket, { cost: 0, failure: signal.aborted ? 'cancelled' : 'retrieval' });
      denied();
    }
  }

  function reference(a: Audit, kind: string, name: string): ResourceRef {
    return { context: a.start.context, namespace: 'retrieval', apiVersion: 'memory.chthonios.org/v1',
      kind, name, revision: '1' };
  }

  function search(a: Audit, seed: string | Pin, base: Packet) {
    const { profile, start: { actor, appointment: recipient, programme, context }, plan } = a;
    if (a.now >= plan.expires) return { next: { ...base, offers: [], routes: [] }, report: { cost: 0 } };
    const { purpose, authority, sources, basis } = plan;
    const result = discover({ profile, access: { actor, recipient, programme, context, purpose },
      authority, basis, purpose, seed, remaining: { ...profile.limits, hits: profile.limits.fanout } }, sources);
    const offers: Offer[] = [];
    const routes = result.routes.map(({ route, state }) => ({ route, state }));
    // An exact requirement ID selects a change beyond the bounded overview.
    const available = typeof seed === 'string' ? api.informationalChanges(handle) : [];
    const targeted = available.find(c => c.requirement === seed);
    const changes = (targeted ? [targeted] : available).slice(0, profile.limits.fanout);
    const next = { ...base, routes, offers, ...(changes.length && { changes }) };
    const measured = size(structuredClone(next));
    if (measured.messageBytes > a.limits.messageBytes || !fits(a.left,
      { ...plan.nextCall, bytes: plan.nextCall.bytes + measured.bytes }, plan.reserve)) {
      return { next: { ...base, offers: [], routes: [] }, report: { cost: 0 } };
    }
    for (const hit of result.selected) {
      if (signal.aborted) denied();
      if (!plan.operations.includes('open')) break;
      let offer;
      try { offer = api.offer(handle, hit); } catch { continue; }
      if (!api.validOffer(handle, offer, plan)) continue;
      offers.push(offer);
      const measured = size(structuredClone(next));
      if (bytes(offers) > profile.limits.bytes || measured.messageBytes > a.limits.messageBytes ||
          !fits(a.left, { ...plan.nextCall, bytes: plan.nextCall.bytes + measured.bytes }, plan.reserve)) {
        offers.pop();
        break;
      }
    }
    const report = { cost: 0, offered: offers.map(o => reference(a, 'Offer', o.id)), digests: offers.map(digest) };
    return { next, report };
  }

  function begin() {
    if (original) denied();
    const a = authority();
    original = a.plan;
    ready(a);
    state = { brief: a.brief, active: [], notes: [], dependencies: [], history: [],
      sensitivity: 'public', locations: [] };
    const initial = dispatch('account', current => {
      const { account } = current.attention;
      const next: Packet = { ...current.attention, brief: current.brief, proofs: [], recoverable: [], notes: [],
        active: [], offers: [], routes: [], operations: [], reports: [], receipts: [], assessments: [] };
      if (!current.brief.complete) return { next, report: { cost: 0 } };
      return { next, report: { cost: 0, acquired: [account], digests: [digest([current.brief, current.attention])] } };
    });
    const current = authority();
    if (!initial.brief.complete || current.now >= current.plan.expires ||
        !current.plan.operations.includes('search') || !allowed(current, initial)) return initial;
    return dispatch('search', audit => search(audit, audit.plan.facts.trigger, initial));
  }

  function withoutResult(card: Card, impact: boolean, receipt: boolean): Card {
    const { impact: page, receipt: marker, cursor, ...controls } = card;
    if (impact && page) {
      const ids = new Set([...page.adoptions, ...page.uses.map(use => use.id)]);
      return { ...controls, ...(marker && !receipt && { receipt: marker }),
        actions: controls.actions.filter(action => action !== 'review'),
        bindings: controls.bindings.filter(binding => binding.action !== 'review'),
        references: controls.references.filter(ref => !ids.has(ref.id)) };
    }
    return { ...controls, ...(!receipt && marker && { receipt: marker }), ...(page && { impact: page }),
      ...(!impact && cursor !== undefined && { cursor }) };
  }

  function releaseLesson(base: Packet, publishResult: boolean, publishReferences: boolean): Packet {
    if (!base.lesson) return base;
    const { lesson, ...rest } = base;
    const current = publishResult ? lesson : withoutResult(lesson,
      !isDeepStrictEqual([lesson.impact, lesson.cursor], [publishedLesson?.impact, publishedLesson?.cursor]),
      !isDeepStrictEqual(lesson.receipt, publishedLesson?.receipt));
    const references = publishReferences ? current.references : current.references.filter(ref =>
      lessonReferences.some(previous => isDeepStrictEqual(previous, ref)));
    const operations = current.bindings.length ? rest.operations : rest.operations.filter(op => op !== 'lesson');
    return { ...rest, operations, lesson: { ...current, references } };
  }

  function reserveShortfall(a: Audit, candidate: Packet): Packet {
    if (!candidate.operations.includes('lesson')) return candidate;
    const { lesson: _lesson, ...rest } = candidate;
    const shortfall = { requirement: a.requirement, missing: 'messageBytes' as const, increase: Number.MAX_SAFE_INTEGER };
    if (!room(a, { ...rest, shortfall }, zero, zero, false, 'lesson-reply')) return candidate;
    return { ...rest, operations: rest.operations.filter(operation => operation !== 'lesson') };
  }

  function fitLesson(a: Audit, base: Packet, shortfall: Shortfall, cost: Capacity, reserve: Capacity): Packet {
    const { lesson, ...rest } = base;
    if (!lesson) return { ...rest, shortfall };
    const controls = withoutResult(lesson, true, true);
    const operations = controls.bindings.length ? rest.operations : rest.operations.filter(op => op !== 'lesson');
    const reduced = { ...rest, operations, lesson: controls, shortfall };
    if (!room(a, reduced, cost, reserve, false)) return reduced;
    // Keep the operation available for a current, authorised control card on
    // the next model turn, even if this frame has room only for the shortfall.
    return { ...rest, operations, shortfall };
  }

  function visible(a: Audit, base: Packet, sending = true, preview = true) {
    const refreshed = render(a, base, sending);
    if (!sending) return base.shortfall && !base.lesson && base.operations.includes('lesson') && a.lessons
      ? { ...refreshed, operations: base.operations } : refreshed;
    const scoped = releaseLesson(refreshed, false, false);
    const candidate = preview ? reserveShortfall(a, scoped) : scoped;
    return candidate.lesson && candidate.shortfall && room(a, candidate, zero, zero, false)
      ? fitLesson(a, candidate, candidate.shortfall, zero, zero) : candidate;
  }

  function lessonRequest(a: Audit, command: Extract<Command, { kind: 'lesson' }>, base: Packet, released?: Card) {
    const { request } = command;
    const width = bytes({ kind: 'recall', command });
    if (!lessonAction.safeParse(request).success || width > Math.min(a.limits.messageBytes, a.limits.outputBytes)) denied();
    function bound(card: Card | undefined) {
      if (!card?.actions.includes(request.action) || !card.bindings.some(binding =>
        binding.action === request.action && binding.requestId === request.requestId && binding.target === request.target) ||
        (request.action === 'impact' && request.cursor !== card.cursor)) return;
      const refs = request.references.map(id => card.references.find(ref => ref.id === id));
      if (refs.every(ref => ref !== undefined)) return refs;
    }
    const refs = bound(base.lesson);
    if (!refs || !isDeepStrictEqual(refs, bound(released)) ||
        (request.action !== 'impact' && blocking('substantive', a.attention.response))) denied();
  }

  function apply(command: Command) {
    if (!packet) denied();
    const released = packet.lesson;
    let a = authority();
    ready(a);
    validate();
    // A new account needs its own acquisition in the next reply. A
    // supervisor-only refresh for a prompt cannot establish delivery.
    if (!acquired.has(resourceKey(a.attention.account)) && a.brief.complete) {
      const previous = packet;
      dispatch('account', audit => ({
        next: render(audit, previous),
        report: { cost: 0, acquired: [audit.attention.account], digests: [digest([audit.brief, audit.attention])] },
      }));
      a = authority();
    }
    const { gap: _gap, shortfall: _shortfall, changes: _changes, ...previous } = visible(a, packet, true, command.kind !== 'lesson');
    const base = { ...previous, assessments: [] };
    const { kind } = command;
    if (!base.operations.includes(kind) || (kind === 'proof' && (!command.items.length || command.items.length > 8))) denied();
    if (command.kind === 'lesson') {
      lessonRequest(a, command, base, released);
      if (command.request.action === 'impact') {
        const { receipt: _receipt, ...controls } = base.lesson!;
        const minimum = { ...base, lesson: { ...controls,
          impact: { state: 'partial' as const, examined: 0, adoptions: [], uses: [] } } };
        const shortfall = room(a, minimum, { ...a.plan.nextCall, actions: a.plan.nextCall.actions + 1 }, a.plan.reserve);
        if (shortfall) return lessonShortfall(a, base, shortfall);
      }
    }
    if (optional(kind) && !allowed(a, base)) {
      const { nextCall, reserve } = a.plan;
      const shortfall = room(a, base, { ...nextCall, actions: nextCall.actions + 1 }, reserve);
      if (!shortfall) denied();
      if (kind === 'lesson') return lessonShortfall(a, base, shortfall);
      packet = { ...base, shortfall };
      return current();
    }
    return dispatch(kind, audit => {
      const report: Report = { cost: 0 };
      let next: Packet = base;
      switch (command.kind) {
        case 'search': return search(audit, command.query, base);
        case 'open': {
          const offer = base.offers.find(o => o.id === command.offer && o.levels.includes(command.level));
          if (!offer || !api.validOffer(handle, offer, audit.plan)) break;
          const item = api.open(handle, command.offer, command.level);
          if (item.kind === 'gap') break;
          state = edit(state, { kind: 'add', delivery: item });
          report.acquired = [item.ref];
          report.digests = [item.digest];
          return { next, report };
        }
        case 'note': {
          if (command.op.kind !== 'recover' && blocking('substantive', audit.attention.response)) denied();
          const item = api.note(handle, command.op);
          if (item.kind === 'gap') break;
          if (item.discarded) state = edit(state, { kind: 'release', note: item });
          else {
            state = edit(state, { kind: 'select', note: item });
            const ref = reference(audit, 'Note', randomUUID());
            noteRefs.set(noteKey(item), ref);
            report.acquired = [ref];
            report.digests = [digest(item.text)];
          }
          return { next, report };
        }
        case 'release': {
          const note = state.notes.find(n => same(noteRefs.get(noteKey(n))!, command.ref));
          state = edit(state, note ? { kind: 'release', note } : { kind: 'release', ref: command.ref });
          next = { ...base, reports: base.reports.filter(r => !same(r.finding, command.ref)) };
          return { next, report };
        }
        case 'research': {
          if (audit.attention.response === 'reconsider') denied();
          const receipt = commission(api, handle, command.question);
          if (receipt.kind === 'gap') break;
          report.digests = [digest(receipt)];
          return { next, report };
        }
        case 'handover': {
          const id = api.requestFor(handle, command.receipt);
          if (!id) break;
          const item = handover(api, handle, id);
          if (item.kind === 'gap') break;
          reports.set(id, item);
          next = { ...base, reports: [...base.reports, item] };
          report.acquired = [item.finding];
          report.digests = [item.finding.revision];
          return { next, report };
        }
        case 'lesson': {
          lessonRequest(audit, command, visible(audit, base, true, false), released);
          api.check(handle);
          if (signal.aborted || (command.request.action !== 'impact' && boundary('substantive'))) denied();
          const result = lessonCard.safeParse(api.lesson?.(handle, command.request));
          if (!result.success) break;
          return { next, report, lesson: result.data };
        }
        case 'proof': {
          const assessments = command.items.map(proof => {
            if (signal.aborted) denied();
            return { satisfied: api.recordProof(handle, proof).satisfied };
          });
          return { next: { ...base, assessments }, report };
        }
      }
      return { next: { ...next, gap: true }, report };
    });
  }

  function lessonShortfall(a: Audit, base: Packet, shortfall: Shortfall) {
    const candidate = { ...base, shortfall };
    const result = room(a, candidate, zero, zero, false) ? fitLesson(a, candidate, shortfall, zero, zero) : candidate;
    if (room(a, result, zero, zero)) denied();
    api.check(handle);
    api.recordProjection(handle, result);
    packet = result;
    publishedLesson = result.lesson;
    return structuredClone(result);
  }

  function current() {
    if (!packet) denied();
    const a = authority();
    validate();
    const result = visible(a, packet);
    if (room(a, result, zero, zero)) denied();
    api.recordProjection(handle, result);
    packet = result;
    return structuredClone(result);
  }

  function check(effect: Effect) {
    if (!packet) denied();
    const a = authority();
    validate();
    if (blocking(effect, a.attention.response)) denied();
    // A reply can carry a decision from an interrupted generation. Enforce
    // current policy above, but only require a matching account when sending
    // the packet itself. A remedial command acquires the revised account.
    const sending = effect === 'model' || effect === 'disclose';
    const attention = sending ? a.attention : { account: packet.account,
      notifications: packet.notifications, response: packet.response, outstanding: packet.outstanding };
    const { changes: _changes, ...withoutChanges } = packet;
    const checked = sending ? packet : withoutChanges;
    const candidate = visible({ ...a, attention }, checked, sending, effect !== 'disclose' || !checked.shortfall);
    // A shortfall-only frame may retain lesson as an operation for the next
    // turn. Validate its authorised controls without requiring them in the frame.
    if (checked.shortfall && !checked.lesson && candidate.lesson && checked.operations.includes('lesson')) {
      const { lesson: _lesson, ...rest } = candidate;
      if (!isDeepStrictEqual(checked, rest)) denied();
    } else if (!isDeepStrictEqual(checked, candidate)) denied();
    if (effect === 'substantive' || effect === 'finish') {
      ready(a);
      if (!a.brief.complete) denied();
    }
    if (effect === 'substantive') {
      // Once begin() has opened this operation its action and charge
      // already count against the remaining budget.
      const last = a.actions.at(-1);
      if (last?.pending) {
        if (last.kind === 'model' || room(a, packet, a.plan.nextCall, a.plan.reserve)) denied();
      } else if (!allowed(a, packet)) {
        const { nextCall, reserve } = a.plan;
        room(a, packet, { ...nextCall, actions: nextCall.actions + 1 }, reserve);
        denied();
      }
    }
    if (effect === 'model') {
      ready(a);
      const last = a.actions.at(-1);
      const cost = last?.pending && last.kind === 'model' ? zero : a.plan.nextCall;
      if (room(a, packet, cost, a.plan.reserve)) denied();
    }
    api.check(handle);
    if (signal.aborted) denied();
  }

  function canCite(ref: ResourceRef) {
    try {
      if (!packet) return false;
      const { actions } = authority();
      validate();
      return acquired.has(resourceKey(ref)) && (ref.kind === 'Disclosure' || ref.kind === 'Finding') &&
        actions.some(row => row.kind === 'retrieval' && (row.reason === 'open' || row.reason === 'handover') && !row.pending && !row.failure &&
          row.delivered?.some(r => same(r, ref)));
    } catch { return false; }
  }

  function restrictions() {
    if (!original) denied();
    authority();
    return validate();
  }

  return { begin, apply, current, boundary, check, canCite, restrictions, measure: callback => { size = callback; } };
}

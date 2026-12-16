import { isDeepStrictEqual } from 'node:util';
import type { Handle, Run, Snapshot } from '../src/execution/admission.ts';
import { resourceKey, type ResourceRef } from '../src/execution/terms.ts';
import type { Appointment, TerminalOutcome } from '../src/identity.ts';
import { applyLesson, card, type Action, type ActionBinding, type Card, type Inputs } from '../src/lessons/actions.ts';
import type { Adoption } from '../src/lessons/adoption.ts';
import { guidance, type Guidance } from '../src/lessons/disclosure.ts';
import { impact, type Page, type Query } from '../src/lessons/impact.ts';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import type { Requirement } from '../src/retrieval/attention.ts';
import type { Contract, Packet } from '../src/retrieval/session.ts';
import { LessonStore } from './lesson-store.ts';
import { RetrievalService } from './retrieval-service.ts';

export function ref(pin: Pin): ResourceRef {
  const { context, apiVersion, namespace, kind, name, revision } = pin;
  if (!namespace) throw Error('Missing namespace');
  return { context, apiVersion, namespace, kind, name, revision };
}

type Assignment = Readonly<{
  task: string; run: Run; access: Access; materials: readonly { pin: Pin; text: string }[];
  releases: readonly Guidance[];
  authoring: Omit<Inputs['authoring'], 'check'>;
}>;
type Result = { receipt?: Card['receipt']; binding: ActionBinding; page?: Page; query?: Query };
const alias = (pin: Pin) => pin.kind + '/' + pin.name + '/' + pin.revision;
const key = (run: Run) => JSON.stringify([run.context, run.attempt]);

export class LessonService extends RetrievalService {
  protected override monotonicNow() { return this.policy.now(); }

  readonly store = new LessonStore(() => this.policy.now());
  private assignments = new Map<string, Assignment>();
  private lessonResults = new WeakMap<Handle, Result>();
  private pages = new WeakMap<Handle, { query: Query; page: Page }[]>();
  private projected = new WeakMap<Handle, Map<string, Pin>>();

  private replacements = new Map<string, string>();

  recreate(pin: Pin, identity: string) {
    this.replacements.set(resourceKey(ref(pin)), identity);
  }

  protected override submissionMaterial(resource: ResourceRef) {
    const row = super.submissionMaterial(resource);
    const identity = this.replacements.get(resourceKey(resource));
    return row && identity ? { ...row, identity } : row;
  }

  ensureMaterial(pin: Pin, text: string) {
    const resource = ref(pin);
    const current = this.submissionMaterial(resource);
    if (!current) this.seedMaterial({ ref: resource, text, sensitivity: 'public', locations: ['AU'] }, false, pin.identity);
    else if (current.identity !== pin.identity || current.text !== text) throw Error('Immutable material');
  }

  // The commission bounds all attempts. Only the currently admitted subset
  // is offered, including the trigger, and it must fit the immutable terms.
  override settings(handle: Handle) {
    const settings = super.settings(handle);
    const job = this.assignments.get(key(this.submissionContext(handle).start));
    if (!job) return settings;
    const inputs = job.materials.map(m => ref(m.pin));
    if (!inputs.length || inputs.some(r => !settings.terms.inputs.some(p => resourceKey(r) === resourceKey(p)))) {
      throw Error('Unavailable');
    }
    return { ...settings, terms: { ...settings.terms, task: job.task, inputs, initial: inputs, trigger: inputs[0]! } };
  }

  protected override confirmed(snapshot: Snapshot, req: Requirement) {
    const job = this.assignments.get(key(snapshot.start));
    const rows = super.confirmed(snapshot, req);
    if (!job) return rows;
    return rows.flatMap(row => {
      if (row.purpose !== 'initial') return [row];
      if (job.releases.some(view => !isDeepStrictEqual(this.select(job.access, [view.adoption], 1), [view])) ||
          !job.materials.some(m => pinKey(m.pin) === pinKey(row.pin)) ||
          !this.permitted(job.access, row.pin, 'read')) return [];
      return [{ ...row, purpose: job.access.purpose }];
    });
  }

  terminalStatus(agent: Appointment): TerminalOutcome['status'] {
    const { context, commission, request: { programme } } = agent;
    if (!commission || !programme) throw Error('Missing assignment');
    const attempts = this.attemptsUsed({ context, commission, appointment: agent.id, actor: agent.principal, attempt: '' });
    if (!attempts) return 'cancelled';
    let settled = 0;
    let status: TerminalOutcome['status'] = 'failed';
    for (const { snapshot } of this.committedFinishes(context, programme)) {
      const { start, finish } = snapshot;
      if (start.commission !== commission) continue;
      if (start.appointment !== agent.id || start.generation !== agent.generation ||
          finish?.performer !== agent.id || finish.status !== snapshot.status) throw Error('Invalid outcome');
      settled++;
      status = !snapshot.invalidated && finish.status === 'succeeded' ? 'completed' : 'failed';
    }
    if (settled !== attempts) throw Error('Unsettled work');
    return status;
  }

  protected override permitsRun(run: Run) {
    const assigned = this.assignments.get(key(run))?.run;
    return !!assigned && assigned.context === run.context && assigned.attempt === run.attempt &&
      assigned.actor === run.actor && assigned.appointment === run.appointment &&
      assigned.commission === run.commission && super.permitsRun(run);
  }

  assign(input: Assignment) {
    const agent = this.identity.agents.get(input.run.appointment);
    if (agent?.request.programme === 'billing') {
      for (const { pin, text } of input.materials) {
        if (pin.kind !== 'Lesson' && pin.kind !== 'Adoption') continue;
        const approved = input.releases.some(row => pin.kind === 'Lesson'
          ? pinKey(row.lesson) === pinKey(pin) && row.content === text
          : pinKey(row.adoption) === pinKey(pin) && JSON.stringify(row) === text);
        if (!approved) throw Error('Unavailable');
      }
    }
    if (this.assignments.has(key(input.run))) throw Error('Duplicate attempt');
    this.assignments.set(key(input.run), structuredClone(input));
  }

  // Filter before charging a slot. Hidden candidates never enter the reader's index.
  select(access: Access, candidates: readonly Pin[], limit: number) {
    if (candidates.length > 128 || !Number.isSafeInteger(limit) || limit < 0) throw Error('Unavailable');
    const rows = candidates.flatMap(pin => {
      const head = this.store.atomic(tx => {
        const row = tx.read(pin);
        return row?.tag === 'adoption' && tx.adoptionHead?.(row.payload as Adoption);
      });
      if (!head || pinKey(head.adoption.pin) !== pinKey(pin)) return [];
      const view = guidance(this.store, access, pin);
      return view ? [view] : [];
    });
    const priority = { mandatory: 0, presumptive: 1, consider: 2, recommended: 3, informative: 4 };
    rows.sort((a, b) => priority[a.level] - priority[b.level]);
    if (rows[limit]?.level === 'mandatory') throw Error('Mandatory guidance unavailable');
    return rows.slice(0, limit);
  }

  override check(handle: Handle) {
    super.check(handle);
    const { start } = this.submissionContext(handle);
    const assignment = this.assignments.get(key(start));
    if (!assignment) return;
    const { access, run, materials, releases, authoring } = assignment;
    const agent = this.identity.agents.get(start.appointment);
    if (run.appointment !== start.appointment || run.commission !== start.commission || run.actor !== start.actor ||
        access.programme !== start.programme || access.actor !== start.actor || access.recipient !== start.appointment ||
        access.context !== start.context || access.purpose !== authoring.purpose ||
        agent?.graph !== authoring.workGraph.name || this.identity.graphs.get(agent.graph) !== start.appointment ||
        !materials.every(({ pin, text }) => {
          const current = this.submissionMaterial(ref(pin));
          return current?.identity === pin.identity && current.text === text && this.permitted(access, pin, 'read');
        }) || releases.some(row => !isDeepStrictEqual(this.select(access, [row.adoption], 1), [row]))) {
      throw Error('Unavailable');
    }
  }

  private resultsContain(handle: Handle, pin: Pin) {
    return this.pages.get(handle)?.some(({ page }) => page.uses.some(row => pinKey(row.pin) === pinKey(pin)));
  }

  override validateInputs(handle: Handle) {
    const restrictions = super.validateInputs(handle);
    const { start } = this.submissionContext(handle);
    const assignment = this.assignments.get(key(start));
    if (!assignment) return restrictions;
    const { access } = assignment;
    for (const input of this.inputs(handle).values()) {
      if (input.kind === 'brief' && !this.permitted(access, input.pin, 'read') &&
          !this.resultsContain(handle, input.pin)) throw Error('Unavailable');
      if (input.kind === 'offer' && !input.dependencies.every(pin =>
        this.permitted({ ...access, purpose: input.record.purpose }, pin, 'read'))) throw Error('Unavailable');
      if (input.kind === 'material' && this.submissionMaterial(ref(input.pin))?.identity !== input.pin.identity) {
        throw Error('Unavailable');
      }
    }
    for (const { query, page } of this.pages.get(handle) ?? []) {
      if (impact(this.store, access, query).proof !== page.proof) throw Error('Unavailable');
    }
    return restrictions;
  }

  private controls(handle: Handle) {
    const { snapshot, now, plan } = this.retrieval(handle);
    const { start, actions } = snapshot;
    const assignment = this.assignments.get(key(start));
    if (!assignment || now >= plan.expires) return;
    const { access, authoring, materials } = assignment;
    const result = this.lessonResults.get(handle);
    const { terms, policies } = this.settings(handle);
    const bindings = [...authoring.bindings];
    const pins = materials.map(row => row.pin);
    const page = result?.page;
    if (page && result.query) {
      pins.push(...page.uses.map(r => r.pin));
      for (const [i, binding] of bindings.entries()) {
        if (binding.action === 'impact') bindings[i] = { ...binding, query: { ...result.query, cursor: page.next } };
        if (binding.action === 'review') bindings[i] = { ...binding, proof: page.proof,
          query: result.query, references: page.uses.map(r => alias(r.pin)) };
      }
    }
    const confirmed = pins.map(pin => ({ pin, id: alias(pin) }));
    const inputs: Omit<Inputs, 'card'> = {
      snapshot, now, handle, terms, policies, confirmed,
      remaining: { actions: start.limits.actions - actions.length, bytes: start.limits.contextBytes,
        money: this.remaining(handle), milliseconds: start.limits.deadline - now,
        turns: start.limits.turns - actions.filter(a => a.kind === 'model').length },
      authoring: { ...authoring, bindings, check: (owner, current, binding, refs) => {
        super.check(handle);
        return owner === handle && current === start && bindings.includes(binding) &&
          refs.every(pin => this.permitted(access, pin, 'read') ||
            (binding.action === 'review' && page?.uses.some(r => pinKey(pin) === pinKey(r.pin))));
      } },
    };
    const base = card(this.store, inputs);
    if (!base) return;
    const visible = result && base.bindings.some(b => b.requestId === result.binding.requestId);
    const receipt = visible && result.receipt && this.store.atomic(tx => tx.authorised(access, {
      id: result.binding.requestId, owner: start.actor, target: result.binding.pin,
      basis: result.binding.basis, payload: undefined,
    }, { id: result.receipt!.id, effect: result.binding.pin })) ? result.receipt : undefined;
    const view: Card = { ...base, ...(receipt && { receipt }), ...(visible && page && {
      impact: { state: page.state, examined: page.examined, adoptions: page.adoptions.map(a => alias(a.pin)),
        uses: page.uses.map(({ pin, use }) => ({ id: alias(pin), relationship: use.relationship })) },
      ...(page.next && { cursor: page.next }),
    }) };
    return { ...inputs, card: view };
  }

  override contract(handle: Handle, outstanding: readonly string[], operations: Packet['operations'],
    active: Packet['active'], limit: number): Contract {
    const base = super.contract(handle, outstanding, operations, active, limit);
    if (!operations.includes('lesson')) return base;
    this.validateInputs(handle);
    const lesson = this.controls(handle)?.card;
    return { ...base, ...(lesson && { lesson }) };
  }

  override recordProjection(handle: Handle, packet: Packet) {
    super.recordProjection(handle, packet);
    if (!packet.lesson) return;
    const inputs = this.controls(handle);
    if (!inputs) throw Error('Unavailable');
    const result = this.lessonResults.get(handle);
    if (packet.lesson.impact && result?.page?.proof && result.query) {
      const pages = this.pages.get(handle) ?? [];
      if (!pages.some(p => p.page.proof === result.page!.proof)) {
        pages.push({ query: result.query, page: result.page });
        this.pages.set(handle, pages);
      }
    }
    const seen = this.projected.get(handle) ?? new Map<string, Pin>();
    for (const { id, ref: resource } of packet.lesson.references) {
      const pin = inputs.confirmed.find(row => row.id === id)?.pin;
      if (!pin || !isDeepStrictEqual(ref(pin), resource)) throw Error('Unavailable');
      seen.set(id, pin);
      this.inputs(handle).set('lesson:' + id, { kind: 'brief', pin });
    }
    this.projected.set(handle, seen);
  }

  lesson(handle: Handle, request: Action): Card {
    this.validateInputs(handle);
    const inputs = this.controls(handle);
    const binding = inputs?.authoring.bindings.find(b => b.requestId === request.requestId);
    if (!inputs || !binding) throw Error('Unavailable');
    const confirmed = inputs.confirmed.filter(({ pin, id }) =>
      isDeepStrictEqual(this.projected.get(handle)?.get(id), pin) &&
      inputs.snapshot.actions.some(a => !a.pending && !a.failure && a.kind === 'retrieval' &&
        a.delivered?.some(r => resourceKey(r) === resourceKey(ref(pin)))));
    const result = applyLesson(this.store, { ...inputs, confirmed }, request);
    if ('state' in result) {
      this.lessonResults.set(handle, { binding, page: result, query: binding.query });
    } else if (result.kind === 'committed') {
      const prior = this.lessonResults.get(handle);
      this.lessonResults.set(handle, { ...prior, binding, receipt: { kind: 'committed', id: result.receipt.id } });
    } else this.lessonResults.delete(handle);
    return this.controls(handle)?.card ?? inputs.card;
  }
}

export { alias };

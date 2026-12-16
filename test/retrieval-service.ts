import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Handle } from '../src/execution/admission.ts';
import type { Content } from '../src/execution/context.ts';
import { resourceKey, validText } from '../src/execution/terms.ts';
import { pinKey } from '../src/memory/policy.ts';
import { retrieve } from '../src/memory/read.ts';
import { sameBasis } from '../src/retrieval/basis.ts';
import type { Hit } from '../src/retrieval/discovery.ts';
import { levels, project, type Delivery, type Gap, type Level, type Offer, type Review } from '../src/retrieval/disclosure.ts';
import { resolve, type Binding } from '../src/retrieval/policy.ts';
import { inherit, revise, type Note, type NoteOp } from '../src/retrieval/window.ts';
import { MemoryService } from './memory-service.ts';

type Recall = Omit<Review, 'access'> & Readonly<{ purpose: string; bindings: readonly Binding[] }>;
type ExtractBinding = Pick<Delivery, 'digest' | 'location' | 'range'>;
type Issued = Readonly<{ offer: Offer; record: Recall }>;

export class RetrievalService extends MemoryService {
  // Handles are unforgeable and tied to a single admitted attempt, actor,
  // commission, appointment and generation. No worker supplies Access.
  private recalls = new WeakMap<Handle, Map<string, Recall>>();
  private offers = new WeakMap<Handle, Map<string, Issued>>();
  private disclosures = new Map<string, ExtractBinding & { handle: Handle; issued: Issued; level: Level }>();

  seedRecall(handle: Handle, record: Recall) {
    const rows = this.recalls.get(handle) ?? new Map<string, Recall>();
    rows.set(pinKey(record.hit.entry), structuredClone(record));
    this.recalls.set(handle, rows);
  }

  private review(handle: Handle, hit: Hit) {
    const { terms, policies } = this.settings(handle);
    const { start } = this.submissionContext(handle);
    const record = this.recalls.get(handle)?.get(pinKey(hit.entry));
    if (!record || !isDeepStrictEqual(record.hit, hit) || !validText(record.purpose)) return;
    const profile = resolve(start, terms, policies, record.bindings);
    if (!profile || record.basis.context !== start.context || !sameBasis(record.basis, record.basis) ||
        !hit.routes.length || !hit.routes.every(route => profile.routes.includes(route)) ||
        !isDeepStrictEqual(profile.bindings.map(pinKey), record.basis.policies.map(pinKey))) return;
    const { context, actor, programme, appointment: recipient } = start;
    const access = { context, actor, programme, recipient, purpose: record.purpose };
    const { entry, target } = record;
    if (![hit.entry, ...hit.origins, target, entry].every(pin =>
      pin.context === context && this.permitted(access, pin, 'read'))) return;
    const view = retrieve(this, access, entry);
    if (!view || view.provisional || !view.sources.some(s => pinKey(s.pin) === pinKey(target))) return;
    const original = target.namespace && this.submissionMaterial({ ...target, namespace: target.namespace });
    if (original && original.identity !== target.identity) return;
    const sensitivity = original && original.sensitivity === 'restricted' ? 'restricted' : record.sensitivity;
    const locations = record.locations.filter(l => (!original || original.locations.includes(l)) &&
      policies.every(policy => policy.locations.includes(l)));
    if (!locations.length || (sensitivity === 'restricted' && policies.some(p => p.sensitivity !== 'restricted'))) return;
    return { record, view, checked: { ...record, access, sensitivity, locations } };
  }

  offer(handle: Handle, hit: Hit): Offer {
    let result;
    try {
      result = this.review(handle, hit);
    } catch {
      throw Error('Unavailable');
    }
    if (!result || !validText(hit.reason)) throw Error('Unavailable');
    const { record } = result;
    const permitted = levels.filter(level => record.levels.includes(level) &&
      (level !== 'synopsis' || record.synopsis));
    if (!permitted.length) throw Error('Unavailable');
    const offer = { id: randomUUID(), reason: record.hit.reason, levels: permitted };
    const issued = this.offers.get(handle) ?? new Map<string, Issued>();
    issued.set(offer.id, { offer, record });
    this.offers.set(handle, issued);
    return structuredClone(offer);
  }

  open(handle: Handle, id: string, level: Level): Delivery | Gap {
    const gap = { kind: 'gap' } as const;
    try {
      const issued = this.offers.get(handle)?.get(id);
      if (!issued?.offer.levels.includes(level)) return gap;
      const { record } = issued;
      const current = this.review(handle, record.hit);
      if (!current || current.record.purpose !== record.purpose ||
          pinKey(current.record.entry) !== pinKey(record.entry) ||
          pinKey(current.record.target) !== pinKey(record.target) ||
          !isDeepStrictEqual(current.record.bindings, record.bindings) ||
          !isDeepStrictEqual(current.record.synopsis, record.synopsis)) return gap;
      const delivery = project(current.view, level, current.checked);
      if (delivery.kind === 'delivery') {
        const ref = resourceKey(delivery.ref);
        const { digest, location, range } = delivery;
        this.disclosures.set(ref, { handle, issued, level, ...structuredClone({ digest, location, range }) });
        this.inputs(handle).set(ref, { kind: 'disclosure', ref,
          pin: structuredClone(delivery.pin), sensitivity: delivery.sensitivity, locations: [...delivery.locations] });
      }
      return delivery;
    } catch {
      return gap;
    }
  }

  // Only the controlled service supplies dependencies, including material
  // since released from a prompt and earlier notes read by this attempt.
  private seen = new WeakMap<Handle, Map<string, Input>>();
  private notes = new Map<string, { note: Note; inputs: Map<string, Input> }>();
  private closed = new Set<string>();
  private reuse = new Set<string>();
  private descriptions = new Map<string, Content & { identity: string }>();

  override seedMaterial(content: Content, description = false, identity: string = randomUUID()) {
    super.seedMaterial(content, description, identity);
    if (description) this.descriptions.set(resourceKey(content.ref), structuredClone({ ...content, identity }));
  }

  private inputs(handle: Handle) {
    let inputs = this.seen.get(handle);
    if (!inputs) this.seen.set(handle, inputs = new Map());
    return inputs;
  }

  closeInvestigation(note: Note) {
    this.closed.add(investigationKey(note));
  }

  housekeeping(note: Note) {
    return this.closed.has(investigationKey(note));
  }

  // Controlled fixture check. Archival preserves the exact private version
  // without putting note text or a new read capability into the closure.
  preservedNote(note: Note) {
    const owner = this.identity.agents.get(note.owner);
    const row = this.notes.get(JSON.stringify([investigationKey(note), note.id]));
    return owner?.context === note.context && owner.state === 'archived' &&
      !note.discarded && isDeepStrictEqual(row?.note, note);
  }

  allowNoteReuse(note: Note, commission: string, allowed: boolean) {
    const key = reuseKey(note, commission);
    if (allowed) this.reuse.add(key);
    else this.reuse.delete(key);
  }

  note(handle: Handle, request: NoteOp): Note | Gap {
    const gap = { kind: 'gap' } as const;
    try {
      request = structuredClone(request);
      const { terms, policies, persona } = this.settings(handle);
      const { start, actions } = this.submissionContext(handle);
      const { context, appointment: owner, actor, programme } = start;
      const { investigation, id, expected } = request;
      const commission = request.kind === 'recover' ? request.commission ?? start.commission : start.commission;
      if (!terms.retrieval || !policies.every(p => p.retrieval)) return gap;
      const investigationId = investigationKey({ context, owner, commission, investigation });
      if (this.closed.has(investigationId)) return gap;
      const key = JSON.stringify([investigationId, id]);
      const row = this.notes.get(key);
      const prior = row?.note;
      const inputs = new Map(row?.inputs);
      if (prior && commission !== start.commission) {
        const grant = reuseKey(prior, start.commission);
        inputs.set(grant, { kind: 'reuse', grant });
      }
      if (request.kind === 'save' && expected === (prior?.version ?? 0)) {
        for (const [k, input] of this.inputs(handle)) inputs.set(k, input);
        for (const action of actions) {
          if (!['context', 'read', 'loadSkill'].includes(action.kind)) continue;
          for (const ref of action.acquired ?? []) {
            const material = action.reason === 'describeSkill'
              ? this.descriptions.get(resourceKey(ref)) : this.submissionMaterial(ref);
            if (!material) return gap;
            const pin = { ...ref, identity: material.identity };
            inputs.set(pinKey(pin), { kind: 'material', pin, sensitivity: material.sensitivity,
              locations: material.locations, purpose: action.reason });
          }
        }
      }

      const access = { context, actor, recipient: owner, programme, purpose: 'note' };
      let restrictions: Pick<Note, 'locations' | 'dependencies' | 'sensitivity'> = {
        locations: policies[0]!.locations.filter(l => policies.every(p => p.locations.includes(l))),
        sensitivity: 'public', dependencies: [],
      };
      if (prior) restrictions = inherit(restrictions, prior);
      for (const input of inputs.values()) {
        if (input.kind === 'reuse') {
          if (!this.reuse.has(input.grant)) return gap;
          continue;
        }
        if (input.kind === 'note') {
          restrictions = inherit(restrictions, input);
          continue;
        }
        const { pin } = input;
        restrictions = inherit(restrictions, { ...input, dependencies: [pin] });
        if (input.kind === 'material') {
          if (!pin.namespace) return gap;
          const resource = resourceKey({ ...pin, namespace: pin.namespace });
          const matches = (ref: Content['ref']) => resourceKey(ref) === resource;
          if (input.purpose === 'persona') {
            if (!matches(persona)) return gap;
          } else if (input.purpose === 'describeSkill' || input.purpose === 'loadSkill') {
            if (!terms.skills.some(matches) || !policies.every(p => p.skills.some(matches))) return gap;
          } else if (!terms.inputs.some(matches) || !this.permitted(access, pin, 'read')) return gap;
        } else {
          const { issued, level, digest, location, range } = this.disclosures.get(input.ref)!;
          const current = this.review(handle, issued.record.hit);
          if (!current || current.record.purpose !== issued.record.purpose ||
              pinKey(current.record.entry) !== pinKey(issued.record.entry) ||
              pinKey(current.record.target) !== pinKey(pin)) return gap;
          const projected = project(current.view, level, current.checked);
          if (projected.kind !== 'delivery' || projected.digest !== digest ||
              !isDeepStrictEqual(projected.location, location) || !isDeepStrictEqual(projected.range, range)) return gap;
          const dependencies = [pin, ...(location ? [location] : [])];
          restrictions = inherit(restrictions, { ...projected, dependencies });
        }
      }
      if (!restrictions.locations.length ||
          (restrictions.sensitivity === 'restricted' && policies.some(p => p.sensitivity !== 'restricted'))) return gap;

      const note = revise(start, request, prior, restrictions);
      if (!note) return gap;
      if (note.version !== prior?.version) this.notes.set(key, { note, inputs });
      if (!note.discarded) {
        const seen = this.inputs(handle);
        for (const [k, input] of inputs) seen.set(k, input);
        seen.set(key, { kind: 'note', ...restrictions });
      }
      return structuredClone(note);
    } catch {
      return gap;
    }
  }
}

type Input =
  | Pick<Note, 'kind' | 'sensitivity' | 'locations' | 'dependencies'>
  | { kind: 'reuse'; grant: string }
  | (Pick<Delivery, 'pin' | 'sensitivity' | 'locations'> & (
    | { kind: 'disclosure'; ref: string }
    | { kind: 'material'; purpose?: string }
  ));

type Investigation = Pick<Note, 'context' | 'owner' | 'commission' | 'investigation'>;

function investigationKey({ context, owner, commission, investigation }: Investigation) {
  return JSON.stringify([context, owner, commission, investigation]);
}

function reuseKey(note: Note, commission: string) {
  return JSON.stringify([investigationKey(note), note.id, note.version, commission]);
}

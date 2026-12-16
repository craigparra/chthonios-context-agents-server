import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Handle } from '../src/execution/admission.ts';
import { resourceKey, validText } from '../src/execution/terms.ts';
import { pinKey } from '../src/memory/policy.ts';
import { retrieve } from '../src/memory/read.ts';
import { sameBasis } from '../src/retrieval/basis.ts';
import type { Hit } from '../src/retrieval/discovery.ts';
import { levels, project, type Delivery, type Gap, type Level, type Offer, type Review } from '../src/retrieval/disclosure.ts';
import { resolve, type Binding } from '../src/retrieval/policy.ts';
import { MemoryService } from './memory-service.ts';

type Recall = Omit<Review, 'access'> & Readonly<{ purpose: string; bindings: readonly Binding[] }>;
type Issued = Readonly<{ offer: Offer; record: Recall }>;

export class RetrievalService extends MemoryService {
  // Handles are unforgeable and tied to a single admitted attempt, actor,
  // commission, appointment and generation. No worker supplies Access.
  private recalls = new WeakMap<Handle, Map<string, Recall>>();
  private offers = new WeakMap<Handle, Map<string, Issued>>();
  private disclosures = new Map<string, { handle: Handle; issued: Issued; level: Level; digest: string }>();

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
        this.disclosures.set(resourceKey(delivery.ref), { handle, issued, level, digest: delivery.digest });
      }
      return delivery;
    } catch {
      return gap;
    }
  }
}

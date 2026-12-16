import { createHash, randomUUID } from 'node:crypto';
import { validText, type ExecutionPolicy, type ResourceRef } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import type { View } from '../memory/read.ts';
import { sameBasis, type Basis } from './basis.ts';
import type { Hit } from './discovery.ts';

export const levels = ['awareness', 'synopsis', 'inspection', 'source'] as const;
export type Level = typeof levels[number];
export type Offer = Readonly<{ id: string; reason: string; levels: readonly Level[] }>;
export type Gap = Readonly<{ kind: 'gap' }>;
type Restrictions = Readonly<{ sensitivity: ExecutionPolicy['sensitivity']; locations: readonly string[] }>;
export type Delivery = Restrictions & Readonly<{
  kind: 'delivery'; ref: ResourceRef; pin: Pin; level: Level; digest: string; content: string;
  qualified: boolean; location?: Pin; range?: readonly number[];
}>;

// Private, checked afresh by the service. Only the visible basis is relevant
// to dating a synopsis. Internal scope stamps never enter a projection.
export type Review = Restrictions & Readonly<{
  access: Access; hit: Hit; entry: Pin; target: Pin; levels: readonly Level[]; basis: Basis;
  synopsis?: Readonly<{ basis: Basis; dependencies: readonly Pin[] }>;
  requiredResponses?: readonly Pin[];
}>;

const gap = Object.freeze({ kind: 'gap' } as const);

// Kept by the service, never embedded in the worker's delivery or journal.
// Re-project under the recipient's authority too: the reader can suppress
// a branch or a determination on the basis of additional private inputs.
export function offerDependencies({ entry, target, hit, synopsis, requiredResponses }: Omit<Review, 'access'>) {
  return [entry, hit.entry, target, ...hit.origins, ...(synopsis?.dependencies ?? []), ...(requiredResponses ?? [])];
}

export function dependencies(view: View, level: Level, checked: Review, delivery: Delivery): Pin[] {
  const pins = offerDependencies(checked);
  if (delivery.location) pins.push(delivery.location);
  if (level === 'inspection' || level === 'synopsis') {
    for (const output of [...view.outputs, ...view.statuses]) {
      pins.push(output.pin);
      if (output.role === 'activity') pins.push(...output.resource.spec.offered, ...output.resource.spec.prov.used);
    }
    for (const r of view.responses) pins.push(r.pin, r.graph, r.target, r.source);
    if (level === 'inspection') for (const d of view.determinations) pins.push(d.policy);
  }
  return structuredClone([...new Map(pins.map(pin => [pinKey(pin), pin])).values()]);
}

export function project(view: View, level: Level, checked: Review): Delivery | Gap {
  const { access, hit, target, basis, synopsis, sensitivity, locations } = checked;
  const { outputs, responses, determinations, statuses } = view;
  const key = pinKey(target);
  const entry = outputs.find(o => o.role === 'entry');
  if (view.provisional || !entry || pinKey(entry.pin) !== pinKey(checked.entry) ||
      !checked.levels.includes(level) || !levels.includes(level) || access.context !== target.context ||
      entry.pin.context !== access.context || basis.context !== access.context || !sameBasis(basis, basis) ||
      !locations.length || !locations.every(validText) || !validText(hit.reason)) return gap;
  const source = view.sources.find(s => pinKey(s.pin) === key);
  if (!source || view.gaps.some(p => pinKey(p) === key)) return gap;

  let content: string;
  let qualified = false;
  if (level === 'source') {
    if (!validText(source.text)) return gap;
    content = source.text;
  } else if (level === 'awareness') {
    content = JSON.stringify({ subject: target.name, reason: hit.reason, significance: hit.signals.significance });
  } else {
    // The reader suppresses the formation activity when any claim branch
    // is incomplete. Don't reconstruct an account from just what survived.
    const activity = outputs.find(o => o.role === 'activity');
    if (view.gaps.length || !activity ||
        checked.requiredResponses?.some(p => !responses.some(r => pinKey(r.pin) === pinKey(p)))) return gap;
    if (level === 'inspection') {
      const records = [...outputs, ...statuses].filter(o => o.role !== 'activity')
        .map(({ role, pin, resource }) => ({ role, pin, spec: resource.spec }));
      content = JSON.stringify({ records, inputs: activity.resource.spec.offered, responses, determinations });
    } else {
      if (!synopsis || !synopsis.dependencies.length || !sameBasis(synopsis.basis, synopsis.basis) ||
          synopsis.basis.context !== basis.context) return gap;
      const claims = outputs.filter(o => o.role === 'claim');
      if (!claims.length || synopsis.dependencies.some(p =>
        !claims.some(c => pinKey(c.pin) === pinKey(p)))) return gap;
      const { wasAttributedTo: author, generatedAtTime: at } = entry.resource.spec.prov;
      const aged = !sameBasis(synopsis.basis, basis);
      const claimsWithStatus = claims.map(({ pin, resource }) => {
        const status = statuses.find(s => s.role === 'claim-status' && s.resource.spec.subject.name === pin.name);
        const evidence = outputs.find(o => o.role === 'evidence' && o.resource.spec.object.name === pin.name);
        return { name: pin.name, claim: resource.spec.object.literal, status: status?.resource.spec.object.name,
          evidence: evidence?.role === 'evidence' ? evidence.resource.spec.predicate.name : undefined };
      });
      qualified = aged || responses.length > 0 || claimsWithStatus.some(c => c.evidence?.toLowerCase() === 'refutes');
      content = JSON.stringify({
        author, at, claims: claimsWithStatus,
        disputes: responses.map(({ author, at, reason, role, status, target }) =>
          ({ author, at, reason, role, status, target: target.name })),
        ...(aged && { qualification: 'The evidence basis has changed. Recheck before relying on this account.' }),
      });
    }
  }
  const ref = {
    context: access.context, apiVersion: 'memory.chthonios.org/v1', namespace: 'disclosures',
    kind: 'Disclosure', name: randomUUID(), revision: '1',
  };
  return structuredClone({
    kind: 'delivery', ref, pin: target, level, content, qualified, sensitivity, locations,
    digest: createHash('sha256').update(content).digest('hex'),
    ...(level === 'source' && source.location && { location: source.location, range: source.range }),
  });
}

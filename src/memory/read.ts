import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { inScope, matches, type Activity, type Receipt } from './acceptance.ts';
import type { Determination } from './assessment.ts';
import { pinKey, type Access, type Pin } from './policy.ts';
import { buildOutputs, type Output, type Profile } from './profile.ts';
import type { Observation } from './submission.ts';
import { manifestFor, type VerificationHistory } from './verification.ts';

export type Progress = {
  state: Activity['state']; exception?: 'disputed' | 'verification failed' | 'uncertain'; completed?: Pin;
};

export type Response = {
  role: 'challenges' | 'replaces' | 'refutes'; pin: Pin; graph: Pin; target: Pin; source: Pin;
  author: string; at: number; reason: string; status: 'candidate';
};
export type Copy = {
  location: Pin; text: string;
  provenance: {
    pin: Pin; location: Pin; source: Pin; size: number; sourceDigest: string;
    start: number; end: number; digest: string;
  };
};

type Status = Extract<Output, { role: `${string}-status` }>;
// Ordinals and whole manifests can disclose the size of a hidden branch.
type Visible<T> = T extends Output ? Omit<T, 'ordinal'> : never;
type Decision = Pick<Determination, 'at' | 'interval' | 'assessor' | 'result'> &
  Pick<Determination['requirement'], 'id' | 'revision' | 'policy' | 'obligation' | 'perspective'>;
export type View = {
  outputs: Visible<Exclude<Output, Status>>[]; statuses: Visible<Status>[];
  responses: Response[]; determinations: Decision[]; provisional: boolean;
  sources: { pin: Pin; text?: string; location?: Pin; range?: number[] }[]; gaps: Pin[];
};

export interface ReadStore {
  progress(access: Access, receipt: Receipt): Progress | undefined;
  resolve(access: Access, pin: Pin): Output | undefined;
  permitted(access: Access, pin: Pin, operation: string): boolean;
  view(access: Access, entry: Pin): View | undefined;
}

export function inspect(store: ReadStore, access: Access, receipt: Receipt): Progress | undefined {
  try {
    return store.progress(access, receipt);
  } catch {
    return;
  }
}

export function retrieve(store: ReadStore, access: Access, entry: Pin): View | undefined {
  try {
    if (!store.permitted(access, entry, 'read')) return;
    const record = store.resolve(access, entry);
    if (record?.role !== 'entry' || pinKey(record.pin) !== pinKey(entry)) return;
    return store.view(access, record.pin);
  } catch {
    return;
  }
}

// Private adapter snapshot. Only the projections below cross the read boundary.
type Snapshot = {
  activity: Activity; disputed: boolean; outputs: Output[]; profile: Profile; history: VerificationHistory;
  determinations: Determination[]; responses: Response[]; missing: ReadonlySet<string>;
  material?: { pin: Pin; text: string }; copy?: Copy; provenance?: Copy['provenance'];
};
type Allowed = (pin: Pin, operation?: string) => boolean;

function digest(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

function sourceFor({ activity: { intent }, material, missing, copy, provenance }: Snapshot, allowed: Allowed) {
  const pin = intent.subject;
  const absent = missing.has(pinKey(pin));
  if (intent.origin !== 'deliberate') return absent ? undefined : { pin };

  const original = (intent as Observation).observation.digest;
  if (!absent && material && pinKey(material.pin) === pinKey(pin) && digest(material.text) === original) {
    return { pin, text: material.text };
  }
  if (!copy || !provenance || !allowed(copy.location) || !allowed(provenance.pin) ||
      !matches(provenance, copy.provenance)) return;
  const { location, text } = copy;
  const { source, start, end, size, sourceDigest } = provenance;
  const address = (p: Pin) => pinKey({ ...p, revision: '1', identity: 'address' });
  // The service's independently retained provenance binds an exact byte
  // interval to the original delivery, even when only that extract survives.
  if (address(pin) === address(location) || pin.identity === location.identity ||
      pinKey(provenance.location) !== pinKey(location) || pinKey(source) !== pinKey(pin) ||
      ![start, end, size].every(Number.isSafeInteger) || start < 0 || start >= end || end > size ||
      end - start !== Buffer.byteLength(text) || sourceDigest !== original ||
      provenance.digest !== digest(text) || (end - start === size && provenance.digest !== original)) return;
  return { pin, text, location, range: [start, end] };
}

// A revision of an existing claim retains its identity.
function incarnation(pin: Pin) {
  return pinKey({ ...pin, revision: '*' });
}

function responsesFor(records: Response[], outputs: Output[], allowed: Allowed) {
  const claims = outputs.filter(o => o.role === 'claim');
  const originals = new Set(claims.map(o => incarnation(o.pin)));
  const roots = new Set(claims.filter(o => allowed(o.pin)).map(o => pinKey(o.pin)));
  const replacements = new Map(records.filter(r => r.role === 'replaces').map(r => [pinKey(r.source), r]));
  function visible(row: Response, visited: Set<string>): boolean {
    const { graph, pin, target, source, role } = row;
    const key = pinKey(pin);
    if (visited.has(key) || !allowed(graph) || !allowed(pin) || !allowed(source) || !allowed(target)) return false;
    visited.add(key);
    const group = { challenges: 'memory', replaces: 'context', refutes: 'eval' }[role];
    const kind = { challenges: 'Recollection', replaces: 'Statement', refutes: 'Evidence' }[role];
    if (source.kind !== kind || source.apiVersion !== group + '.chthonios.org/v1' ||
        pinKey(source) === pinKey(target) || (role === 'replaces' && originals.has(incarnation(source)))) return false;
    if (roots.has(pinKey(target))) return true;
    const previous = replacements.get(pinKey(target));
    return !!previous && visible(previous, visited);
  }
  return records.filter(row => visible(row, new Set()));
}

function decisionsFor(facts: Snapshot, allowed: Allowed): Decision[] {
  const decisions: Decision[] = [];
  for (const { at, interval, assessor, result, requirement, preservation, occurrence, manifest } of facts.determinations) {
    const { policy, id, revision, obligation, perspective, criteria, scope, assessment } = requirement;
    const dependencies = [policy, criteria, scope.graph, occurrence.source, ...(assessment?.evidence ?? []),
      ...(manifest?.inputs ?? []).map(i => i.pin), ...(manifest?.outputs ?? []).map(o => o.pin)];
    if (preservation) dependencies.push(preservation.pin, preservation.subject);
    if (dependencies.every(pin => allowed(pin))) {
      decisions.push({ at, interval, assessor, result, policy, id, revision, obligation, perspective });
    }
  }
  return decisions;
}

function status(o: Output): o is Status {
  return o.role.endsWith('-status');
}

function project(facts: Snapshot, allowed: Allowed, provisional: boolean): View {
  const { outputs, activity: { intent }, missing } = facts;
  const source = sourceFor(facts, allowed);
  const view: View = {
    outputs: [], statuses: [], responses: [], determinations: [], provisional,
    sources: source ? [source] : [], gaps: source ? [] : [intent.subject],
  };
  // A claim, its interpretation, evidence link and statuses are one branch.
  // Never present an interpretation stripped of its contrary evidence.
  const hidden = new Set(outputs.filter(o => !allowed(o.pin)).map(o => o.ordinal));
  for (const [index, evidence] of facts.profile.investigation.entries()) {
    if (!allowed(evidence.evidence)) hidden.add(index + 1);
  }
  // A pin can be readable in isolation but reveal a suppressed branch through
  // another response, including a response to a replacement. Guard every edge.
  const restricted = new Set(outputs.filter(o => hidden.has(o.ordinal)).map(o => incarnation(o.pin)));
  for (const ordinal of hidden) {
    const evidence = facts.profile.investigation[ordinal - 1]?.evidence;
    if (evidence) restricted.add(incarnation(evidence));
  }
  const disclosed = (pin: Pin) => !restricted.has(incarnation(pin)) && allowed(pin);
  for (const output of outputs) {
    if (hidden.has(output.ordinal)) continue;
    // Offered and used pin lists can otherwise reveal hidden claims by index.
    if (output.role === 'activity' && (hidden.size || !output.resource.spec.prov.used.every(pin => allowed(pin)))) continue;
    if (output.role === 'evidence') {
      const pin = intent.procedure.inputs[output.ordinal - 1]!;
      if (missing.has(pinKey(pin))) view.gaps.push(pin);
    }
    if (status(output)) {
      const { ordinal, ...record } = output;
      view.statuses.push(record);
    } else {
      const { ordinal, ...record } = output;
      view.outputs.push(record);
    }
  }
  view.responses = responsesFor(facts.responses, outputs, disclosed);
  view.determinations = decisionsFor(facts, disclosed);
  return view;
}

type Projection = { progress: Progress; view?: View; entry?: Output };

export function projectRead(facts: Snapshot, access: Access, allowed: Allowed): Projection | undefined {
  const { activity, outputs, profile, history, disputed } = facts;
  const { intent, state, formedAt } = activity;
  if (!inScope(access, intent.occurrence) || !allowed(intent.scope.graph) || !allowed(intent.subject)) return;
  const oversight = ['formation', 'recovery', 'oversight', 'investigation'].includes(access.purpose);
  const progress: Progress = { state };
  const entry = outputs.find(o => o.role === 'entry');
  const manifest = history.manifests.at(-1);
  if (outputs.some(o => !o.ordinal && !allowed(o.pin)) || (manifest && (!entry || !allowed(entry.pin, 'manifest')))) return;
  if (disputed) progress.exception = 'disputed';
  else if (activity.steps.some(step => step.uncertain)) progress.exception = 'uncertain';
  if (disputed || state === 'terminated' || !entry) return oversight ? { progress } : undefined;
  if (formedAt === undefined) return;
  const verdict = history.verdicts.at(-1);
  const provisional = state !== 'verified';
  if (provisional && !oversight && !allowed(entry.pin, 'provisional')) return;
  // Check both positive and negative verdicts against the exact current
  // outputs and historical delivery. Availability is a separate question.
  const sourceDigest = (intent as Observation).observation?.digest;
  const current = manifest && verdict && verdict.manifest === manifest.version &&
    isDeepStrictEqual(manifest, manifestFor({
      activity, outputs, profile, history: { ...history, now: verdict.at, sourceDigest },
    }, verdict.authority));
  if (provisional) {
    if (current && verdict.result === 'failed') progress.exception = 'verification failed';
    const expected = buildOutputs(activity, profile, formedAt)
      .filter(o => activity.steps[o.ordinal]?.cost !== undefined);
    if (outputs.length !== expected.length || !expected.every(item =>
      outputs.some(o => o.role === item.role && o.ordinal === item.ordinal && isDeepStrictEqual(o, item)))) {
      return oversight ? { progress } : undefined;
    }
  } else {
    if (!current || verdict.result !== 'verified') return;
    progress.completed = entry.pin;
  }
  return structuredClone({ progress, entry, view: project(facts, allowed, provisional) });
}

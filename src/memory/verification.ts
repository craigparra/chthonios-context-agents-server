import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { denied, type Activity, type Receipt } from './acceptance.ts';
import type { FormationStore, InvocationResult } from './formation.ts';
import { pinKey, type Access, type Pin } from './policy.ts';
import { availableInputs, buildOutputs, validateOutputs, type Output, type Profile } from './profile.ts';
import type { Observation } from './submission.ts';

type Item = { pin: Pin; digest: string };
export type Manifest = {
  activity: Receipt; version: number; procedure: Pin; criteria: Pin;
  inputs: Item[]; evidence: Item[];
  outputs: (Item & Pick<Output, 'role' | 'ordinal'>)[];
};
export type Verdict = {
  activity: Receipt; manifest: number; verifier: string; authority: Access; at: number;
  reasons: string[]; result: 'failed' | 'verified';
};
export type VerificationHistory = {
  manifests: Manifest[]; verdicts: Verdict[];
  settlement?: { charged: number; at: number; authority: Access };
  termination?: { at: number; authority: Access };
};
type Snapshot = VerificationHistory & { now: number; sourceDigest?: string };
export interface VerificationStore extends FormationStore {
  outputs(access: Access, receipt: Receipt): readonly Output[];
  verification(access: Access, receipt: Receipt): Snapshot;
  recordManifest(access: Access, manifest: Manifest, version: number): Manifest;
  recordVerdict(access: Access, verdict: Verdict, version: number): Verdict;
  settle(access: Access, receipt: Receipt, version: number): boolean;
}

type Review = {
  activity: Activity; profile: Profile; outputs: readonly Output[]; history: Snapshot;
};

// Controlled records are JSON. Sort object keys recursively, never arrays.
// Delivered material already has a digest over the exact UTF-8 text.
function item(pin: Pin, record: unknown): Item {
  const bytes = JSON.stringify(record, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return { pin, digest: createHash('sha256').update(bytes).digest('hex') };
}

export function manifestFor(review: Review, access: Access): Manifest {
  const { intent: { procedure }, steps, state } = review.activity;
  if (state !== 'forming' && state !== 'verified') denied();
  if (procedure.assurance === 'independent' && (procedure.executor === access.actor ||
      steps.some(s => s.claimedBy.actor === access.actor))) denied();

  return currentManifest(review);
}

function currentManifest({ activity, profile, outputs, history }: Review): Manifest {
  const { intent, state } = activity;
  const { procedure, subject, occurrence } = intent;
  if (!availableInputs(activity, profile)) denied();
  const inputs = [item(procedure.pin, procedure)];
  if (intent.origin === 'deliberate') {
    inputs.push({ pin: subject, digest: history.sourceDigest ?? denied() });
  } else {
    inputs.push(item(occurrence.source, occurrence));
    if (pinKey(subject) !== pinKey(occurrence.source)) inputs.push(item(subject, profile.subjectRecord ?? denied()));
    for (const rule of intent.requirements) inputs.push(item(rule.policy, rule));
  }
  const evidence = profile.investigation.map(record => item(record.evidence, record));
  inputs.push(...evidence);
  // A known target address does not prove the service retained its contents.
  const retained = new Set(inputs.map(input => pinKey(input.pin)));
  if (procedure.inputs.some(pin => !retained.has(pinKey(pin)))) denied();
  const previous = history.manifests.at(-1);
  const manifest: Manifest = {
    activity: activity.receipt, version: previous?.version ?? 0, procedure: procedure.pin,
    criteria: procedure.criteria, inputs, evidence,
    outputs: outputs.map(({ role, ordinal, pin, resource }) => ({ role, ordinal, ...item(pin, resource) })),
  };
  if (previous && isDeepStrictEqual(previous, manifest)) return previous;
  if (state === 'verified') denied();
  return { ...manifest, version: activity.version };
}

export function verdictFor(review: Review, access: Access): Verdict {
  const { activity, profile, outputs, history } = review;
  const manifest = manifestFor(review, access);
  if (!isDeepStrictEqual(history.manifests.at(-1), manifest)) denied();
  const previous = history.verdicts.find(v => v.manifest === manifest.version);
  if (previous) return previous;
  const { intent, steps } = activity;
  const reasons: string[] = [];
  if (activity.formedAt === undefined || steps.some(s => s.cost === undefined)) reasons.push('unfinished');
  if (intent.origin === 'deliberate' && (intent as Observation).observation.digest !== history.sourceDigest) {
    reasons.push('source integrity');
  }
  try {
    validateOutputs(activity, profile, outputs);
  } catch {
    reasons.push('output contract');
  }
  return {
    activity: activity.receipt, manifest: manifest.version, verifier: access.actor, authority: access, at: history.now,
    reasons: reasons.length ? reasons : ['contract satisfied'], result: reasons.length ? 'failed' : 'verified',
  };
}

// A client proposes a decision. The service repeats the same check on its
// own current snapshot at each conditional commit.
export function verify(store: VerificationStore, access: Access, receipt: Receipt): Verdict | undefined {
  const read = (): Review => ({
    activity: store.activity(access, receipt), profile: store.profile(access, receipt),
    outputs: store.outputs(access, receipt), history: store.verification(access, receipt),
  });
  try {
    const before = read();
    const manifest = store.recordManifest(access, manifestFor(before, access), before.activity.version);
    const current = read();
    if (!isDeepStrictEqual(manifest, current.history.manifests.at(-1))) return;
    return store.recordVerdict(access, verdictFor(current, access), current.activity.version);
  } catch {
    return;
  }
}

export function checkTermination(activity: Activity, disputed = false) {
  // Disposition ends use of a disputed act without reversing completed checks or charges.
  if (disputed && activity.state === 'verified') return;
  if (activity.state !== 'forming' && activity.state !== 'accepted') denied();
}

export function prepareSettlement(review: Review & { results: ReadonlyMap<string, InvocationResult> }) {
  const { activity, history, profile, results } = review;
  if (activity.state === 'terminated') {
    if (!history.termination) denied();
  } else {
    const verdict = history.verdicts.at(-1);
    if (activity.state !== 'verified' || verdict?.result !== 'verified' ||
        verdict.manifest !== currentManifest(review).version) denied();
  }
  let charged = 0;
  const steps = structuredClone(activity.steps);
  for (const step of steps) {
    // Termination fences publication. Late proof resolves accounting only.
    if (step.uncertain && activity.state === 'terminated') {
      const result = results.get(step.id);
      const expected = buildOutputs(activity, profile, activity.formedAt ?? step.at)
        .filter(o => o.ordinal === step.ordinal);
      if (!result || result.cost !== step.maximum || !isDeepStrictEqual(result.outputs, expected)) denied();
      step.cost = result.cost;
      delete step.uncertain;
    }
    if (step.uncertain || step.cost === undefined) denied();
    charged += step.cost;
  }
  return { charged, steps };
}

export function settleFormation(store: VerificationStore, access: Access, receipt: Receipt): boolean {
  try {
    return store.settle(access, receipt, store.activity(access, receipt).version);
  } catch {
    return false;
  }
}

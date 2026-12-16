import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Content } from '../execution/context.ts';
import { denied, matches as sameTerms, type AcceptanceStore, type Activity, type Receipt } from './acceptance.ts';
import type { Access, Intent } from './policy.ts';
import { buildOutputs, type Output, type Profile } from './profile.ts';
import type { ObservationFacts } from './submission.ts';

export type Step = {
  request: string; role: 'base' | 'claim'; ordinal: number;
  id: string; fence: number; maximum: number; claimedBy: Access; at: number;
};
export type InvocationResult = { outputs: readonly Output[]; cost: number };

export interface FormationStore extends AcceptanceStore {
  activity(access: Access, receipt: Receipt): Activity;
  profile(access: Access, receipt: Receipt): Profile;
  claim(access: Access, receipt: Receipt): Step | undefined;
  publish(access: Access, step: Step, outputs: readonly Output[], cost: number): void;
}

export function advance(store: FormationStore, access: Access, receipt: Receipt): 'progress' | 'ready' | 'blocked' {
  try {
    const step = store.claim(access, receipt);
    if (!step) return 'ready';
    const activity = store.activity(access, receipt);
    const outputs = buildOutputs(activity, store.profile(access, receipt), activity.formedAt ?? step.at);
    store.publish(access, step, outputs.filter(o => o.ordinal === step.ordinal), step.maximum);
    return 'progress';
  } catch {
    return 'blocked';
  }
}

// Recheck permission to retain the accepted material without reactivating
// the worker or treating its past delivery as current authority.
export function checkRetention(intent: Intent, facts: ObservationFacts, material: Content & { identity: string }) {
  const rule = facts.requirements[0];
  if (!facts.complete || !rule || facts.requirements.length !== 1 ||
      !sameTerms(facts.occurrence, intent.occurrence) || !sameTerms(facts.subject, intent.subject) ||
      !sameTerms(rule.scope, intent.scope) || !sameTerms(rule.procedure, intent.procedure) ||
      !sameTerms(rule.funding, intent.funding) || material.identity !== intent.subject.identity ||
      !material.locations.includes(facts.location) ||
      (material.sensitivity === 'restricted' && facts.sensitivity !== 'restricted')) denied();
}

function matches(actual: readonly Output[], expected: readonly Output[]) {
  return actual.length === expected.length && expected.every(item =>
    actual.some(o => o.role === item.role && o.ordinal === item.ordinal && isDeepStrictEqual(o, item)));
}

type Work = {
  activity: Activity; profile: Profile; outputs: readonly Output[]; now: number;
  results: ReadonlyMap<string, InvocationResult>;
};

// Reconstruct the same next group at both conditional boundaries. A matching
// durable prefix needs no execution, even if the writer lost its reply.
function missing({ activity, profile, outputs, now, results }: Work) {
  const { steps, formedAt, intent, ceiling } = activity;
  const ordinal = steps.filter(s => s.cost !== undefined).length;
  const pending = steps[ordinal];
  // Delayed proof confirms the original invocation, including its timestamp.
  const at = pending?.uncertain ? pending.at : now;
  const expected = buildOutputs(activity, profile, formedAt ?? at);
  if (!matches(outputs, expected.filter(o => o.ordinal < ordinal))) denied();
  const group = expected.filter(o => o.ordinal === ordinal);
  if (!group.length) return;
  if (activity.state !== 'accepted' && activity.state !== 'forming') denied();
  const maximum = Number(intent.procedure.kind === 'investigate' ? ordinal > 0 : ordinal === 0);
  const exposure = steps.reduce((sum, step) => sum + (step.cost ?? step.maximum), 0);
  if (exposure + (pending ? 0 : maximum) > ceiling) denied();
  if (pending?.uncertain) {
    const proof = results.get(pending.id);
    if (!proof || proof.cost !== maximum || !matches(proof.outputs, group)) denied();
  }
  return { pending, ordinal, group, maximum, at };
}

export function claimStep(work: Work, access: Access): Step | undefined {
  const next = missing(work);
  if (!next) return;
  const { pending, ordinal, maximum } = next;
  const { receipt, version } = work.activity;
  return {
    request: receipt.request, role: ordinal ? 'claim' : 'base', ordinal, maximum, at: next.at,
    id: pending?.id ?? randomUUID(), claimedBy: access, fence: version + 1,
  };
}

export function checkPublication(work: Work, access: Access, step: Step, result: InvocationResult) {
  const next = missing(work);
  if (!next?.pending) denied();
  const { uncertain, ...claimed } = next.pending;
  if (work.activity.version !== step.fence || !isDeepStrictEqual(access, claimed.claimedBy) ||
      !isDeepStrictEqual(claimed, step) || result.cost !== next.maximum || !matches(result.outputs, next.group)) denied();
  return { recovered: !!uncertain, group: next.group, at: next.at };
}

// Only version a previously measured group. Repair restores the frozen
// payload and cannot commission a new act, change its inputs or charge again.
export function repairGroup({ activity, profile, outputs }: Work, ordinal: number, history: readonly Output[]) {
  const step = activity.steps[ordinal];
  if (activity.state !== 'forming' || !step || step.cost === undefined || activity.formedAt === undefined) denied();
  const current = outputs.filter(o => o.ordinal === ordinal);
  const original = buildOutputs(activity, profile, activity.formedAt).filter(o => o.ordinal === ordinal);
  if (matches(current, original) || current.some(o => !original.some(expected =>
    o.role === expected.role && isDeepStrictEqual(o.pin, expected.pin)))) denied();
  const revision = String(Number(activity.outputRevisions?.[ordinal] ?? '1') + 1);
  const outputRevisions = { ...activity.outputRevisions, [ordinal]: revision };
  const repaired = buildOutputs({ ...activity, outputRevisions }, profile, activity.formedAt);
  const group = repaired.filter(o => o.ordinal === ordinal);
  // A damaged pin can be absent from the current view but still occupy the version.
  if (history.some(o => o.pin.revision === revision &&
      (o.ordinal === ordinal || group.some(item => item.pin.identity === o.pin.identity)))) denied();
  return { outputRevisions, group };
}

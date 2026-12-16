import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Handle, Snapshot, Start } from '../execution/admission.ts';
import type { Content } from '../execution/context.ts';
import { resourceKey, validText, type ResourceRef, type Terms } from '../execution/terms.ts';
import { denied, type Receipt } from './acceptance.ts';
import { deliberateKey, pinKey, type Access, type Facts, type Intent } from './policy.ts';

export type Remember = { kind: 'remember'; requestId: string; ref: ResourceRef; interpretation: string };
export interface Submission {
  enabled(handle: Handle): boolean;
  canInspect(handle: Handle, receipt: Receipt): boolean;
  submit(handle: Handle, input: Remember, signal: AbortSignal): Receipt;
}

export function submitMemory(service: Submission, handle: Handle, input: Remember, signal: AbortSignal): Receipt {
  signal.throwIfAborted();
  return service.submit(handle, input, signal);
}

export type ObservationFacts = Facts & { sensitivity: Content['sensitivity']; location: string };
export type Observation = Intent & {
  observation: { interpretation: string; digest: string; sequence: number };
};

export function submissionAccess({ actor, context, programme, appointment }: Start): Access {
  return { actor, context, programme, recipient: appointment, purpose: 'remember' };
}

export function submissionKey(start: Start, input: Remember) {
  const { requestId, interpretation, ref } = input;
  const { context, apiVersion, namespace, name, revision } = ref;
  const bytes = Buffer.byteLength(JSON.stringify(input));
  if (!isDeepStrictEqual(input, {
    kind: 'remember', requestId, interpretation, ref: { context, apiVersion, namespace, kind: ref.kind, name, revision },
  }) || context !== start.context ||
      ![requestId, interpretation, apiVersion, namespace, name, revision, ref.kind].every(validText) ||
      Buffer.byteLength(requestId) > 128 || bytes > Math.min(start.limits.outputBytes, start.limits.messageBytes)) denied();
  return deliberateKey(start, requestId);
}

// Approval can predate the judgement. Bind the allocation to the exact
// destination, source, procedure and cost before the worker supplies any text.
export function observationAllocation(
  grant: string, { scope, procedure, funding }: Pick<Intent, 'scope' | 'procedure' | 'funding'>,
) {
  return JSON.stringify([grant, pinKey(scope.graph), pinKey(scope.mandate), pinKey(scope.decision),
    pinKey(procedure.pin), procedure.inputs.map(pinKey), procedure.ceiling, funding.payer, pinKey(funding.decision)]);
}

export function makeObservation(start: Start, input: Remember, facts: Facts): Intent {
  const key = submissionKey(start, input);
  const { occurrence, subject, requirements } = structuredClone(facts);
  const rule = requirements[0];
  if (!facts.complete || !rule || requirements.length !== 1 || occurrence.programme !== start.programme ||
      pinKey(occurrence.source) !== pinKey(subject) || pinKey({ ...input.ref, identity: subject.identity }) !== pinKey(subject)) denied();
  const { scope, procedure, funding } = rule;
  if (scope.participant !== start.appointment || scope.owner !== start.appointment ||
      scope.principal !== start.principal || scope.author !== start.appointment || scope.graph.context !== start.context ||
      procedure.kind !== 'retain' || procedure.inputs.length !== 1 || pinKey(procedure.inputs[0]!) !== pinKey(subject)) denied();
  const binding = JSON.stringify([observationAllocation(key, rule), input.interpretation, start.termsRevision,
    start.classRevision, start.personaRevision, start.policyRevisions]);
  // Retention is discretionary. It cannot satisfy any historical policy requirement.
  return { origin: 'deliberate', key, binding, group: key, occurrence, subject, scope, procedure, funding,
    coverage: 'covered', requirements: [] };
}

export function deliveredObservation(
  snapshot: Snapshot, input: Remember, facts: ObservationFacts, terms: Terms,
  material: Content & { identity: string }, graphOwner: string | undefined,
): Observation {
  const { start, actions } = snapshot;
  const intent = makeObservation(start, input, facts);
  const ref = resourceKey(input.ref);
  if (snapshot.status !== 'running' || snapshot.invalidated || graphOwner !== intent.scope.owner ||
      material.identity !== intent.subject.identity || resourceKey(material.ref) !== ref ||
      !terms.inputs.some(item => resourceKey(item) === ref) || !material.locations.includes(facts.location) ||
      (material.sensitivity === 'restricted' && facts.sensitivity !== 'restricted')) denied();
  const digest = createHash('sha256').update(material.text).digest('hex');
  const delivery = actions.find(action =>
    ((action.kind === 'context' && action.reason === 'initial') || (action.kind === 'read' && action.reason === 'read')) &&
    action.toolRevision === terms.readerRevision && !action.pending && !action.failure &&
    action.resource && resourceKey(action.resource) === ref &&
    action.acquired?.length === 1 && resourceKey(action.acquired[0]!) === ref &&
    action.delivered?.length === 1 && resourceKey(action.delivered[0]!) === ref &&
    action.digests?.length === 1 && action.digests[0] === digest);
  if (!delivery) denied();
  return { ...intent, observation: { interpretation: input.interpretation, digest, sequence: delivery.sequence } };
}

export function checkRetry(intent: Intent, input: Remember, identity: string | undefined) {
  if (intent.origin !== 'deliberate' || (intent as Observation).observation.interpretation !== input.interpretation ||
      !identity || pinKey({ ...input.ref, identity }) !== pinKey(intent.subject)) denied();
}

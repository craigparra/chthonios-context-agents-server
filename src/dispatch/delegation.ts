import { resourceKey, validText } from '../execution/terms.ts';
import type { Publication } from './publication.ts';
import type { Binding, Hit } from './subscriptions.ts';

type Graph = Binding['subject'];
export type Notice = Omit<Publication, 'resource'> & {
  resource: Omit<Graph, 'namespace'> & { namespace?: string; revision?: string };
  resourceKey?: string;
  graphHint?: Graph | null; // null means a supplied hint was malformed or contradicted another.
  occurrenceTime?: number;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function graph(value: unknown): Graph | null {
  const { apiVersion, namespace, kind, name } = record(value);
  if (!validText(apiVersion) || !/^[^/\s]+\/[^/\s]+$/.test(apiVersion) ||
      !validText(namespace) || !validText(kind) || !validText(name)) return null;
  return { apiVersion, namespace, kind, name };
}

function hint(parent: unknown, context: unknown) {
  const statement = context === undefined ? undefined : graph(context);
  if (parent === undefined) return statement;
  if (typeof parent !== 'string') return null;
  const [group, version, namespace, kind, name, extra] = parent.split('/');
  if (extra !== undefined) return null;
  const ref = graph({ apiVersion: group + '/' + version, namespace, kind, name });
  if (statement !== undefined && JSON.stringify(ref) !== JSON.stringify(statement)) return null;
  return ref;
}

function project(event: Publication): Notice {
  const { context, source, id, type, verb, correlation, cause, timestamp, resourceId } = event;
  const { apiVersion, kind, metadata } = event.resource;
  const { namespace, name } = metadata;
  const annotations = record(metadata.annotations);
  const spec = record(event.resource.spec);
  const raw = annotations['iac.chthonios.org/revision'];
  const revision = validText(raw) ? raw :
    typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? String(raw) : undefined;
  const statement = apiVersion === 'context.chthonios.org/v1' && kind === 'Statement';
  const occurrence = apiVersion === 'iac.chthonios.org/v1' && kind === 'Event' ? spec.time : undefined;
  return {
    context, source, id, type, verb, correlation, cause, timestamp, resourceId,
    resource: { apiVersion, kind, name, ...(namespace && { namespace }), ...(revision && { revision }) },
    resourceKey: namespace && revision ? resourceKey({ context, apiVersion, namespace, kind, name, revision }) : undefined,
    graphHint: hint(annotations['iac.chthonios.org/parent-resource'], statement ? spec.context : undefined),
    occurrenceTime: typeof occurrence === 'number' && Number.isSafeInteger(occurrence) ? occurrence : undefined,
  };
}

export type Effect = Pick<Binding, 'context' | 'appointment' | 'programme' | 'mandate' | 'subject' |
  'commission' | 'response' | 'policy'> & { notice: Notice; contributors: Hit[] };
export type Delegation = { context: string; appointment: string; effects: Effect[] };

function ordered(hit: Hit) {
  const { binding: b, subscription, response } = hit;
  const { apiVersion, namespace, kind, name } = b.subject;
  const recipient = JSON.stringify([b.context, b.appointment]);
  const effect = JSON.stringify([b.programme, b.mandate, apiVersion, namespace, kind, name,
    b.commission, response, response === 'initiate' ? b.policy : undefined]);
  const proof = JSON.stringify([b.id, b.revision, b.generation, b.classRevision, b.grant,
    b.response, b.policy, resourceKey(subscription)]);
  return { hit, recipient, effect, key: recipient + effect + proof };
}

export function delegate(event: Publication, hits: readonly Hit[], maxEffects: number): Delegation[] | 'overflow' {
  const notice = project(event);
  const groups: Delegation[] = [];
  let previous: ReturnType<typeof ordered> | undefined;
  let count = 0;
  for (const current of hits.map(ordered).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) {
    if (previous?.key === current.key) continue;
    const { binding, response } = current.hit;
    const { context, appointment, programme, mandate, subject, commission } = binding;
    const newRecipient = previous?.recipient !== current.recipient;
    if (newRecipient) groups.push({ context, appointment, effects: [] });
    const effects = groups.at(-1)!.effects;
    if (newRecipient || previous?.effect !== current.effect) {
      if (++count > maxEffects) return 'overflow';
      effects.push({ notice, context, appointment, programme, mandate, subject, commission, response,
        policy: response === 'initiate' ? binding.policy : undefined, contributors: [] });
    }
    effects.at(-1)!.contributors.push(current.hit);
    previous = current;
  }
  return groups;
}

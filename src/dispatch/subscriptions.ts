import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { validText, type ResourceRef } from '../execution/terms.ts';
import { nativeType, type Publication, type Source } from './publication.ts';

const text = z.string().refine(validText);
const positive = z.int().positive();
const response = z.enum(['observe', 'resume', 'initiate']);

// Reject non-records and keys that would otherwise disappear during parsing.
const plain = z.custom<Record<string, unknown>>(value =>
  !!value && typeof value === 'object' &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
  !Object.hasOwn(value, '__proto__') && Reflect.ownKeys(value).length === Object.keys(value).length);

function record<T extends z.ZodType>(schema: T) {
  return plain.pipe(z.record(text, schema));
}

const strings = record(z.string());
const version = text.regex(/^[^./\s]+(?:\.[^./\s]+)*\/[^./\s]+$/);
const pair = z.strictObject({ apiVersion: version, kind: text });
const subject = pair.extend({ namespace: text, name: text });
const source: z.ZodType<Source> = z.strictObject({
  source: text, context: text, catalogue: z.array(pair.extend({ namespaced: z.boolean() })),
  native: z.array(text), workflows: record(z.array(pair)),
});

const matchSpec = pair.extend({
  verbs: z.array(text).nonempty(), ceType: text.optional(), namespace: text.optional(), name: text.optional(),
  annotations: strings.optional(), labels: strings.optional(),
  fields: record(z.union([z.string(), z.boolean(), z.int()])).optional(),
});
const subscription = z.strictObject({
  revision: text,
  resource: z.strictObject({
    apiVersion: z.literal('agent.chthonios.org/v1'), kind: z.literal('AgentSubscription'),
    metadata: z.strictObject({ namespace: text, name: text, labels: strings }),
    spec: z.strictObject({ match: plain.pipe(matchSpec), response: z.strictObject({ type: response }) }),
  }),
});
const binding = z.strictObject({
  id: text, revision: text, context: text, appointment: text, generation: positive, classRevision: text,
  programme: text, mandate: text, subject, response, grant: text, commission: text.optional(), policy: text.optional(),
});
const configuration = z.strictObject({
  context: text, revision: positive, sources: z.array(source),
  classes: z.array(z.strictObject({
    revision: text, namespace: text, lifetime: z.enum(['standing', 'temporary']),
    subscriptionSelector: z.strictObject({ matchLabels: strings.optional() }).optional(),
  })),
  subscriptions: z.array(subscription),
  approvals: z.array(z.strictObject({
    context: text, classRevision: text, subscription,
    level: z.enum(['configuration', 'responsibility', 'commissioning-policy']),
  })),
  appointments: z.array(z.strictObject({
    id: text, context: text, currentRevision: text, generation: z.int().nonnegative(),
    state: z.enum(['pending', 'active', 'suspended', 'archived']), programme: text.optional(), commission: text.optional(),
  })),
  bindings: z.array(binding),
});
const bounds = z.strictObject({ depth: positive, predicates: positive, candidates: positive });

export type MatchLimits = z.infer<typeof bounds>;
export type Configuration = z.infer<typeof configuration>;
export type Subscription = z.infer<typeof subscription>;
export type Binding = z.infer<typeof binding>;
export type Response = z.infer<typeof response>;
export type Hit = { subscription: ResourceRef; response: Response; binding: Binding };
export type Index = { match(event: Publication): { hits: Hit[]; examined: number } };

type Match = z.infer<typeof matchSpec>;
type Candidate = { order: string; match: Match; hit: Hit; accepts: (resource: Publication['resource']) => boolean };

function invalid(): never { throw Error('Invalid routing configuration'); }

function valueAt(root: unknown, path: string[]) {
  let value = root;
  for (const key of path) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key)) return;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function checkTerms(fields: NonNullable<Match['fields']>) {
  for (const term of ['subject', 'predicate', 'object', 'context']) {
    const key = 'spec.' + term + '.';
    const api = fields[key + 'apiVersion'];
    const kind = fields[key + 'kind'];
    const name = fields[key + 'name'];
    const namespace = fields[key + 'namespace'];
    if (name === undefined && namespace === undefined && api === undefined && kind === undefined) continue;
    if (!version.safeParse(api).success || !validText(kind)) invalid();
    if ((name !== undefined || namespace !== undefined) && (!validText(name) || !validText(namespace))) invalid();
  }
}

const forbidden = new Set(['constructor', 'prototype', '__proto__']);

function conditions(match: Match, limits: MatchLimits): Candidate['accepts'] {
  const prefix = 'context.chthonios.org/';
  const annotations = match.annotations ?? {};
  if (['process', 'transition', 'workflow'].some(key => Object.hasOwn(annotations, prefix + key)) &&
      annotations[prefix + 'protocol'] !== '1') invalid();
  if (match.kind === 'Statement') checkTerms(match.fields ?? {});
  const predicates: [string[], unknown][] = [];
  for (const field of ['name', 'namespace'] as const) {
    if (match[field] !== undefined) predicates.push([['metadata', field], match[field]]);
  }
  for (const field of ['labels', 'annotations'] as const) {
    for (const [key, value] of Object.entries(match[field] ?? {})) {
      predicates.push([['metadata', field, key], value]);
    }
  }
  for (const [key, value] of Object.entries(match.fields ?? {})) {
    const path = key.split('.');
    if (path.length < 2 || path.length > limits.depth || path[0] !== 'spec' ||
        path.some(k => forbidden.has(k) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k))) invalid();
    predicates.push([path, value]);
  }
  if (predicates.length > limits.predicates) invalid();
  return resource => predicates.every(([path, expected]) => valueAt(resource, path) === expected);
}

function bucket(context: string, source: string, type: string, { apiVersion, kind }: z.infer<typeof pair>,
  verb: string, namespaced: boolean) {
  return JSON.stringify([context, source, type, apiVersion, kind, verb, namespaced]);
}

function unique<T>(items: T[], key: (item: T) => string) {
  const map = new Map(items.map(item => [key(item), item]));
  if (map.size !== items.length) invalid();
  return map;
}

function identity({ resource: { metadata } }: Subscription) {
  return JSON.stringify([metadata.namespace, metadata.name]);
}

const requiredLevel = { observe: 'configuration', resume: 'responsibility', initiate: 'commissioning-policy' };

function interests(config: Configuration, limits: MatchLimits) {
  const { context } = config;
  const classes = unique(config.classes, c => c.revision);
  const appointments = unique(config.appointments, a => a.id);
  const subscriptions = unique(config.subscriptions, identity);
  const bindings = unique(config.bindings, b => b.id);
  unique(config.sources, s => s.source);

  const byClass = new Map<string, Binding[]>();
  for (const b of bindings.values()) {
    const agent = appointments.get(b.appointment);
    const definition = classes.get(b.classRevision);
    if (b.context !== context || !definition || agent?.context !== context ||
        agent.state !== 'active' || agent.generation !== b.generation || agent.currentRevision !== b.classRevision) continue;
    if (definition.lifetime === 'temporary' && (!b.commission || b.commission !== agent.commission ||
        b.programme !== agent.programme)) continue;
    if ((b.response === 'resume' && !b.commission) || (b.response === 'initiate' && !b.policy)) continue;
    const key = JSON.stringify([b.classRevision, b.response]);
    const list = byClass.get(key) ?? [];
    list.push(b);
    byClass.set(key, list);
  }

  // Compare the whole approved revision, including labels and predicates, before joining any grants.
  // Share each class's binding list across approvals until the bucket has capacity.
  const active = new Map<Subscription, Set<Binding[]>>();
  for (const approval of config.approvals) {
    conditions(approval.subscription.resource.spec.match, limits);
    const current = subscriptions.get(identity(approval.subscription));
    const definition = classes.get(approval.classRevision);
    const labels = Object.entries(definition?.subscriptionSelector?.matchLabels ?? {});
    if (approval.context !== context || !current || !definition || !labels.length ||
        !isDeepStrictEqual(current, approval.subscription)) continue;
    const { metadata, spec: { response } } = current.resource;
    if (definition.namespace !== metadata.namespace || approval.level !== requiredLevel[response.type] ||
        !labels.every(([k, v]) => Object.hasOwn(metadata.labels, k) && metadata.labels[k] === v)) continue;
    const group = byClass.get(JSON.stringify([approval.classRevision, response.type]));
    if (!group) continue;
    const selected = active.get(current) ?? new Set<Binding[]>();
    selected.add(group);
    active.set(current, selected);
  }
  return active;
}

function permissions(context: string, source: Source) {
  if (source.context !== context) invalid();
  const catalogue = unique(source.catalogue, p => nativeType(p.apiVersion, p.kind));
  const permitted = new Set<string>();
  for (const type of source.native) {
    if (!catalogue.has(type)) invalid();
    permitted.add(JSON.stringify([type, type]));
  }
  for (const [type, pairs] of Object.entries(source.workflows)) {
    if (catalogue.has(type)) invalid();
    for (const { apiVersion, kind } of pairs) {
      const native = nativeType(apiVersion, kind);
      const entry = catalogue.get(native);
      if (entry?.apiVersion !== apiVersion || entry.kind !== kind) invalid();
      permitted.add(JSON.stringify([type, native]));
    }
  }
  return (match: Match, type: string) => {
    const native = nativeType(match.apiVersion, match.kind);
    const entry = catalogue.get(native);
    if (entry?.apiVersion === match.apiVersion && entry.kind === match.kind &&
        permitted.has(JSON.stringify([type, native]))) return entry;
  };
}

export function compile(config: Configuration, limits: MatchLimits): Index {
  return compileConfiguration(config, limits).index;
}

export function compileConfiguration(config: Configuration, limits: MatchLimits) {
  const parsed = configuration.safeParse(config);
  if (!parsed.success || !bounds.safeParse(limits).success) invalid();
  const { context, subscriptions, sources } = parsed.data;
  const active = interests(parsed.data, limits);
  const allowed = sources.map(s => ({ source: s.source, permits: permissions(context, s) }));
  const buckets = new Map<string, Candidate[]>();
  for (const current of subscriptions) {
    const { resource, revision } = current;
    const { apiVersion, kind, metadata: { namespace, name }, spec: { match, response } } = resource;
    const subscription = { context, apiVersion, kind, namespace, name, revision };
    const accepts = conditions(match, limits);
    const selected = active.get(current);
    if (!selected) continue;
    let count = 0;
    for (const group of selected) count += group.length;
    const type = match.ceType ?? nativeType(match.apiVersion, match.kind);
    for (const { source, permits } of allowed) {
      const entry = permits(match, type);
      if (!entry) continue;
      for (const verb of new Set(match.verbs)) {
        const key = bucket(context, source, type, match, verb, entry.namespaced);
        const candidates = buckets.get(key) ?? [];
        if (candidates.length + count > limits.candidates) invalid();
        for (const group of selected) {
          for (const binding of group) {
            const order = JSON.stringify([namespace, name, binding.id]);
            candidates.push({ order, match, accepts, hit: { subscription, response: response.type, binding } });
          }
        }
        buckets.set(key, candidates);
      }
    }
  }
  for (const list of buckets.values()) {
    list.sort((a, b) => a.order < b.order ? -1 : a.order > b.order ? 1 : 0);
  }
  const index: Index = {
    match({ context, source, type, resource, verb }) {
      const key = bucket(context, source, type, resource, verb, resource.metadata.namespace !== undefined);
      const candidates = buckets.get(key) ?? [];
      const hits = candidates.filter(c => c.accepts(resource)).map(c => structuredClone(c.hit));
      return { hits, examined: candidates.length };
    },
  };
  // Recheck current membership without retaining or re-reading the historical body.
  function selected(event: Pick<Publication, 'context' | 'source' | 'type' | 'verb'> & {
    resource: Pick<Publication['resource'], 'apiVersion' | 'kind'> & { namespace?: string; name: string };
  }, hit: Hit) {
    const { context, source, type, resource, verb } = event;
    const key = bucket(context, source, type, resource, verb, resource.namespace !== undefined);
    const candidates = buckets.get(key) ?? [];
    return candidates.some(c => (c.match.name === undefined || c.match.name === resource.name) &&
      (c.match.namespace === undefined || c.match.namespace === resource.namespace) && isDeepStrictEqual(c.hit, hit));
  }
  return { config: parsed.data, index, selected };
}

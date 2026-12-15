import { validText } from '../execution/terms.ts';
import { parseUnique } from '../json.ts';

type Pair = { apiVersion: string; kind: string };
export type Source = {
  source: string;
  context: string;
  catalogue: (Pair & { namespaced: boolean })[];
  native: string[];
  workflows: Record<string, Pair[]>;
};
export type Verify = (credential: string) => readonly Source[] | undefined;
type ObjectFields = Record<string, unknown>;
type Resource = Pair & ObjectFields & {
  metadata: ObjectFields & { name: string; namespace?: string };
};
export type Publication = {
  context: string;
  source: string;
  id: string;
  type: string;
  verb: string;
  resource: Resource;
  correlation?: string;
  cause?: string;
  timestamp?: number;
  resourceId?: string;
};

type Status = 400 | 401 | 403 | 415;
export class InputError extends Error {
  readonly status: Status;
  constructor(status: Status) {
    super('Publication rejected');
    this.status = status;
  }
}

export function nativeType(apiVersion: string, kind: string): string {
  const [group, version, extra] = apiVersion.split('/');
  if (!group || !version || extra !== undefined) throw new InputError(400);
  return [...group.split('.').reverse(), version, kind].join('.');
}

const prefix = 'x-chth-iac-event-';
const contract = new Set([
  'authorization', 'content-type', 'ce-specversion', 'ce-source', 'ce-id', 'ce-type', 'ce-verb',
  'ce-cid', 'x-chth-correlation-id', 'x-chth-causation-id',
  ...['api-version', 'kind', 'namespace', 'name', 'id', 'verb', 'timestamp', 'resource-id'].map(k => prefix + k),
]);

function headers(raw: readonly string[]) {
  const values = new Map<string, string>();
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i]!.toLowerCase();
    const value = raw[i + 1];
    if (value === undefined) throw new InputError(400);
    if (!contract.has(name)) continue;
    if (values.has(name)) throw new InputError(400);
    values.set(name, value);
  }
  const media = values.get('content-type') ?? '';
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(media)) throw new InputError(415);
  if (!validText(values.get('authorization'))) throw new InputError(401);
  if (values.get('ce-specversion') !== '1.0' || ![...values.values()].every(validText)) throw new InputError(400);
  return {
    get: (key: string) => values.get(key),
    require(key: string) {
      const value = values.get(key);
      if (!value) throw new InputError(400);
      return value;
    },
    compare(key: string, expected: unknown) {
      if (values.has(key) && values.get(key) !== expected) throw new InputError(400);
    },
  };
}

function authenticate(verify: Verify, credential: string, source: string) {
  let allowed;
  try { allowed = verify(credential); }
  catch { throw new InputError(401); }
  if (!allowed) throw new InputError(401);
  const matching = allowed.filter(entry => entry.source === source);
  const selected = matching[0];
  if (matching.length !== 1 || !selected || !validText(selected.context)) throw new InputError(403);
  return selected;
}

function object(value: unknown): value is ObjectFields {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readResource(body: Uint8Array): Resource {
  let value;
  try { value = parseUnique(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
  catch { throw new InputError(400); }
  if (!object(value) || !validText(value.apiVersion) || !validText(value.kind) ||
      !object(value.metadata) || !validText(value.metadata.name) ||
      ('namespace' in value.metadata && !validText(value.metadata.namespace))) throw new InputError(400);
  return value as Resource;
}

function permit(source: Source, type: string, resource: Resource) {
  const { catalogue, native, workflows } = source;
  const same = (a: Pair, b: Pair) => a.apiVersion === b.apiVersion && a.kind === b.kind;
  const types = new Set(catalogue.map(k => nativeType(k.apiVersion, k.kind)));
  if (types.size !== catalogue.length || native.some(t => !types.has(t)) ||
      Object.entries(workflows).some(([t, pairs]) =>
        types.has(t) || pairs.some(pair => !catalogue.some(k => same(k, pair))))) throw new InputError(403);

  const entry = catalogue.find(k => same(k, resource));
  if (!entry) throw new InputError(403);
  if (entry.namespaced !== (resource.metadata.namespace !== undefined)) throw new InputError(400);
  if (type === nativeType(entry.apiVersion, entry.kind) && native.includes(type)) return;
  if (Object.hasOwn(workflows, type) && workflows[type]!.some(pair => same(pair, resource))) return;
  throw new InputError(403);
}

export function readPublication(rawHeaders: readonly string[], body: Uint8Array, verify: Verify): Publication {
  const h = headers(rawHeaders);
  const source = h.require('ce-source');
  const id = h.require('ce-id');
  const type = h.require('ce-type');
  const verb = h.require('ce-verb');
  const sender = authenticate(verify, h.require('authorization'), source);
  const resource = readResource(body);
  h.compare(prefix + 'id', id);
  h.compare(prefix + 'verb', verb);
  h.compare(prefix + 'api-version', resource.apiVersion);
  h.compare(prefix + 'kind', resource.kind);
  h.compare(prefix + 'namespace', resource.metadata.namespace);
  h.compare(prefix + 'name', resource.metadata.name);
  let resourceId = h.get(prefix + 'resource-id');
  if ('id' in resource) {
    if (!validText(resource.id)) throw new InputError(400);
    h.compare(prefix + 'resource-id', resource.id);
    resourceId = resource.id;
  }

  const event: Publication = { context: sender.context, source, id, type, verb, resource };
  const correlation = h.get('ce-cid') ?? h.get('x-chth-correlation-id');
  const cause = h.get('x-chth-causation-id');
  const timestamp = h.get(prefix + 'timestamp');
  h.compare('x-chth-correlation-id', correlation);
  if (cause === id) throw new InputError(400);
  if (correlation) event.correlation = correlation;
  if (cause) event.cause = cause;
  if (resourceId) event.resourceId = resourceId;
  if (timestamp) {
    if (!/^\d+$/.test(timestamp) || !Number.isSafeInteger(Number(timestamp))) throw new InputError(400);
    event.timestamp = Number(timestamp);
  }
  permit(sender, type, resource);
  return event;
}

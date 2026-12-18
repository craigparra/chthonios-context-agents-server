import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseUnique } from '../json.ts';
import type { Material } from '../execution/context.ts';

export const core = 'iac.chthonios.org/v1';
const kit = 'kit.chthonios.org/v1';
const ctx = 'context.chthonios.org/v1';
export const identifier = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(60);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export interface Store {
  events?(namespace: string, reason: 'LedgerRequested' | 'IntentOpened'): Promise<unknown[]>;
  get(namespace: string, kind: string, name: string): Promise<unknown>;
  document(name: string): Promise<string>;
  create(record: object): Promise<void>;
}

export function connect(url: string, authorization?: string): Store {
  const base = new URL(url);
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !(
      base.protocol === 'https:' ||
      (base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
    )
  )
    throw Error('Invalid service URL');
  async function request(path: string, body?: object) {
    const response = await fetch(url.replace(/\/$/, '') + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      method: body ? 'POST' : 'GET',
      headers: {
        ...(authorization && { authorization }),
        ...(body && { 'content-type': 'application/json' }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!body && response.status === 404) return undefined;
    if (!response.ok) throw Error('Chthonios ' + path + ' HTTP ' + response.status);
    return new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(await response.arrayBuffer());
  }
  return {
    async events(ns, reason) {
      const query = new URLSearchParams({ apiVersion: core, where: 'reason=' + reason, limit: '32' });
      const rows = new Map<string, unknown>();
      let total: number | undefined;
      for (let page = 0; page < 4; page++) {
        query.set('offset', String(rows.size));
        const text = await request('/namespaces/' + encodeURIComponent(ns) + '/Event?' + query);
        if (!text) break;
        const { metadata, spec } = z
          .object({
            metadata: z.object({ count: z.int().nonnegative() }),
            spec: z.object({ items: z.array(z.unknown()).max(32) }),
          })
          .parse(parseUnique(text));
        total ??= metadata.count;
        if (total !== metadata.count || total > 128) break;
        for (const item of spec.items) {
          const name = z.object({ metadata: z.object({ name: z.string() }) }).parse(item).metadata.name;
          resource(ns, core, 'Event', name)
            .extend({ spec: z.object({ reason: z.literal(reason) }) })
            .parse(item);
          if (rows.has(name)) throw Error('Repeated Event');
          rows.set(name, item);
        }
        if (rows.size === total) return [...rows.values()];
        if (!spec.items.length || rows.size > total) break;
      }
      throw Error('Incomplete Event list');
    },
    async get(ns, kind, name) {
      const api = kind === 'Event' ? core : kind === 'Statement' ? ctx : kit;
      const text = await request(
        '/namespaces/' +
          [ns, kind, name].map(encodeURIComponent).join('/') +
          '?apiVersion=' +
          encodeURIComponent(api)
      );
      return text === undefined ? undefined : parseUnique(text);
    },
    async document(name) {
      const text = await request('/documents/context-kit/' + encodeURIComponent(name));
      if (!text) throw Error('Missing kit document');
      return text;
    },
    async create(body) {
      await request('/resources', body);
    },
  };
}

function ref(namespace: string, apiVersion: string, kind: string, name: string) {
  return { namespace, apiVersion, kind, name };
}
export function resource(namespace: string, apiVersion: string, kind: string, name: string) {
  return z.object({
    apiVersion: z.literal(apiVersion),
    kind: z.literal(kind),
    metadata: z.object({
      namespace: z.literal(namespace),
      name: z.literal(name),
      annotations: z.record(z.string(), z.unknown()).optional(),
    }),
  });
}
function material(
  purpose: Material['purpose'],
  reference: Omit<Material['ref'], 'context'>,
  text: string
): Material {
  const bytes = Buffer.byteLength(text);
  if (!text.trim() || bytes > 8192) throw Error('Invalid material size');
  return {
    purpose,
    ref: { ...reference, context: 'chthonios' },
    text,
    bytes,
    digest: sha(text),
    sensitivity: 'public',
    locations: ['external'],
  };
}

// This demo accepts the kit's single-document format only. No scripts or dependencies.
export async function loadItem(store: Store, kind: 'PersonaProfile' | 'Skill', name: string) {
  const ns = 'context-kit';
  const main = kind === 'PersonaProfile' ? 'PERSONA.md' : 'SKILL.md';
  const link = (kind: string, name: z.ZodString | z.ZodLiteral<string>) =>
    z.object({
      apiVersion: z.literal(kit),
      namespace: z.literal(ns),
      kind: z.literal(kind),
      name,
    });
  const read = (kind: string, key: string) => store.get(ns, kind, key);
  resource(ns, kit, kind, name).parse(await read(kind, name));
  const release = resource(ns, kit, 'Release', name)
    .extend({
      spec: z.object({
        owl: z.object({ deprecated: z.union([z.literal(false), z.literal('false')]).optional() }).optional(),
        kit: z.object({ releases: link('Version', z.string().regex(/^[a-z0-9-]+-[a-f0-9]{12}$/)) }),
      }),
    })
    .parse(await read('Release', name));
  const version = release.spec.kit.releases.name;
  const { spec } = resource(ns, kit, 'Version', version)
    .extend({
      spec: z.object({
        dcterms: z.object({
          description: z.object({ value: z.string().min(1) }),
          isVersionOf: link(kind, z.literal(name)),
        }),
        kit: z
          .object({
            main: z.literal(main),
            contentHash: z.string(),
            manifest: z.string(),
            sequence: z.number().optional(),
            change: z.string().optional(),
            revises: z.unknown().optional(),
          })
          .strict(),
      }),
    })
    .parse(await read('Version', version));
  const document = version + '--' + main;
  const {
    files: [file],
  } = z
    .strictObject({
      files: z.tuple([
        z.strictObject({
          path: z.literal(main),
          document: z.literal(document),
          sha256: z.string(),
        }),
      ]),
    })
    .parse(parseUnique(spec.kit.manifest));
  const hash = sha(
    JSON.stringify({
      description: spec.dcterms.description.value,
      files: [{ path: main, sha256: file.sha256 }],
      main,
    })
  );
  if (spec.kit.contentHash !== hash || version !== name + '-' + hash.slice(0, 12))
    throw Error('Kit version mismatch');
  const text = await store.document(document);
  if (sha(text) !== file.sha256) throw Error('Kit document mismatch');
  return material(
    kind === 'Skill' ? 'loadSkill' : 'persona',
    { ...ref(ns, kit, kind, name), revision: version },
    text
  );
}

export async function readStatement(store: Store, ns: string, name: string, revision: string) {
  const item = resource(ns, ctx, 'Statement', name)
    .extend({ spec: z.object({ object: z.unknown() }) })
    .parse(await store.get(ns, 'Statement', name));
  const annotations = item.metadata.annotations;
  if (String(annotations?.['iac.chthonios.org/revision']) !== revision)
    throw Error('Statement revision changed');
  const evidence = z.string().min(1).parse(annotations?.['context.chthonios.org/evidence']);
  return material('initial', { ...ref(ns, ctx, 'Statement', name), revision }, evidence);
}

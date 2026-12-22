import { createHash } from 'node:crypto';
import { stringify } from 'yaml';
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
// Reads a corpus's records and files, as the toolkit's readSnapshot needs.
export interface CorpusReader {
  read(apiVersion: string, ns: string, kind: string, name: string): Promise<unknown>;
  list(apiVersion: string, ns: string, kind: string): Promise<unknown[]>;
  file(ns: string, name: string): Promise<Uint8Array | undefined>;
}
export interface Store {
  get(namespace: string, kind: string, name: string): Promise<unknown>;
  document(name: string): Promise<string>;
  create(record: object): Promise<void>;
  // where holds filters such as 'time > 1797808466001', which must all hold. sort names a field to sort by.
  list(apiVersion: string, ns: string, kind: string, query?: { where?: string[]; sort?: string }): Promise<unknown[]>;
}

export function connect(url: string, authorization?: string): Store & CorpusReader {
  const base = new URL(url);
  // Plain HTTP relies on the host or cluster network for protection (docs/container.md).
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !['https:', 'http:'].includes(base.protocol)
  )
    throw Error('Invalid service URL');
  async function fetchPath(path: string, body?: object) {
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
    return new Uint8Array(await response.arrayBuffer());
  }
  async function request(path: string, body?: object) {
    const bytes = await fetchPath(path, body);
    return bytes && new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(bytes);
  }
  const at = (ns: string, kind: string, name?: string) =>
    '/namespaces/' + [ns, kind, ...(name === undefined ? [] : [name])].map(encodeURIComponent).join('/');
  return {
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
    async read(apiVersion, ns, kind, name) {
      const text = await request(at(ns, kind, name) + '?apiVersion=' + encodeURIComponent(apiVersion));
      return text === undefined ? undefined : parseUnique(text);
    },
    // Follows the pages to the end.
    async list(apiVersion: string, ns: string, kind: string, query?: { where?: string[]; sort?: string }) {
      const items: unknown[] = [];
      const filters = (query?.where ?? []).map((w) => '&w=' + encodeURIComponent(w)).join('') +
        (query?.sort ? '&s=' + encodeURIComponent(query.sort) : '');
      for (let offset = 0; ; offset += 500) {
        const text = await request(
          at(ns, kind) + '?apiVersion=' + encodeURIComponent(apiVersion) + filters + '&offset=' + offset + '&limit=500'
        );
        if (text === undefined) return items;
        const page = parseUnique(text) as { metadata?: { continue?: boolean }; spec?: { items?: unknown[] } };
        items.push(...(page.spec?.items ?? []));
        if (!page.metadata?.continue || !page.spec?.items?.length) return items;
      }
    },
    async file(ns, name) {
      return fetchPath('/documents/' + encodeURIComponent(ns) + '/' + name.split('/').map(encodeURIComponent).join('/'));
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
  // A material has no size limit of its own. The whole call must fit the profile's contextBytes.
  if (!text.trim()) throw Error('Invalid material size');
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

// Accepts the kit's single-document format only. No scripts.
export async function loadItem(store: Store, kind: 'PersonaProfile' | 'Skill', name: string) {
  return (await loadRelease(store, kind, name)).material;
}

async function loadRelease(store: Store, kind: 'PersonaProfile' | 'Skill', name: string) {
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
            requires: z.unknown().optional(),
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
  const requires = [spec.kit.requires ?? []]
    .flat()
    .map((item) => {
      const { kind, name } = z
        .object({ apiVersion: z.literal(kit), namespace: z.literal(ns), kind: z.string(), name: identifier })
        .parse(item);
      return kind + '/' + name;
    })
    .sort();
  const hash = sha(
    JSON.stringify({
      description: spec.dcterms.description.value,
      files: [{ path: main, sha256: file.sha256 }],
      main,
      ...(requires.length && { requires }),
    })
  );
  if (spec.kit.contentHash !== hash || version !== name + '-' + hash.slice(0, 12))
    throw Error('Kit version mismatch');
  const text = await store.document(document);
  if (sha(text) !== file.sha256) throw Error('Kit document mismatch');
  return {
    requires,
    material: material(
      kind === 'Skill' ? 'loadSkill' : 'persona',
      { ...ref(ns, kit, kind, name), revision: version },
      text
    ),
  };
}

// A task that judges lists its verdicts in the frontmatter, and may ask for several independent runs.
function judgement(text: string) {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
  const field = (name: string) => new RegExp('^' + name + ': *(.+)$', 'm').exec(front)?.[1]?.trim();
  const verdicts = field('verdicts')?.split(/ *, */).map((v) => v.toLowerCase()) ?? [];
  const runs = z.coerce.number().int().min(1).max(5).parse(field('runs') ?? 1);
  if (runs > 1 && !verdicts.length) throw Error('Several runs need declared verdicts');
  // A judge may also report how to fix what it rejects: a corrected claim, or what a unit's claims leave out.
  const reports = z.enum(['correction', 'omissions']).optional().parse(field('reports'));
  if (reports && !verdicts.length) throw Error('Reports need declared verdicts');
  // What a request may name for the task to work on. Without takes, one Statement.
  const takes = z.array(z.enum(['statement', 'claim', 'unit'])).nonempty()
    .parse(field('takes')?.split(/ *, */) ?? ['statement']);
  return { verdicts, runs, reports, takes };
}

// A task is a released Skill named task-<name>. It requires the persona of the agent that enacts it.
// A task's released skill and the one persona it requires. A route that names the persona must name that one.
// It may also require craft skills, which are given to the model after it, in the order the release lists them.
export async function loadTask(store: Store, skillName: string, personaName?: string) {
  const { requires, material: skill } = await loadRelease(store, 'Skill', skillName);
  const split = requires.map((r) => r.split('/') as [string, string]);
  const personas = split.filter(([kind]) => kind === 'PersonaProfile').map(([, name]) => name);
  const crafts = split.filter(([kind]) => kind === 'Skill').map(([, name]) => name);
  if (personas.length !== 1 || personas.length + crafts.length !== split.length) throw Error('A task requires exactly one persona');
  const agent = personas[0]!;
  if (personaName !== undefined && personaName !== agent) throw Error('The route names another persona');
  const skills = await Promise.all(crafts.map((name) => loadItem(store, 'Skill', name)));
  return { skill, skills, persona: await loadItem(store, 'PersonaProfile', agent), ...judgement(skill.text) };
}

// A link from a request to a resource on the Chthonios server. part names a piece of it, which only a tool can cut.
export type Ref = { apiVersion: string; kind: string; namespace: string; name: string; part?: string };

// The text a request carries, as a material named after the request.
export function textMaterial(ns: string, request: string, text: string) {
  return material('initial', { ...ref(ns, 'local/v1', 'Text', request), revision: sha(text) }, text);
}

// What a ref points at, as the model reads it. A finished result gives its answer. Anything else gives its kind, name
// and spec as YAML. The revision is the resource's own.
export async function readRef(store: Store & Pick<CorpusReader, 'read'>, r: Ref): Promise<Material> {
  // A 4xx, such as an unknown kind, won't change by asking again, so it fails the ref. Anything else is thrown, and
  // the request stays open.
  const found = (await store.read(r.apiVersion, r.namespace, r.kind, r.name).catch((error: unknown) => {
    const status = / HTTP (4[0-9][0-9])$/.exec(String((error as Error)?.message))?.[1];
    if (status) throw new RefError(`${r.kind} ${r.namespace}/${r.name} refused: HTTP ${status}`);
    throw error;
  })) as
    | { metadata?: { annotations?: Record<string, unknown> }; spec?: { reason?: unknown; context?: { answer?: unknown } } }
    | undefined;
  if (!found || typeof found !== 'object') throw new RefError(`${r.kind} ${r.namespace}/${r.name} not found`);
  const revision = String(found.metadata?.annotations?.['iac.chthonios.org/revision'] ?? '0');
  const result = r.apiVersion === core && r.kind === 'Event' && /^result-/.test(r.name);
  if (result && found.spec?.reason === 'TaskFailed') throw new RefError(`${r.name} failed`);
  const answer = found.spec?.context?.answer;
  const text = result && found.spec?.reason === 'TaskCompleted' && typeof answer === 'string' ? answer
    : stringify({ apiVersion: r.apiVersion, kind: r.kind, metadata: { namespace: r.namespace, name: r.name }, spec: found.spec ?? null });
  return material('initial', { ...ref(r.namespace, r.apiVersion, r.kind, r.name), revision }, text);
}

// A ref that can't be read: missing, or a result that failed.
export class RefError extends Error {}

async function statement(store: Store, ns: string, name: string, revision?: string) {
  const item = resource(ns, ctx, 'Statement', name)
    .extend({ spec: z.object({ subject: z.unknown(), predicate: z.unknown(), object: z.unknown() }).partial({ subject: true, predicate: true }) })
    .parse(await store.get(ns, 'Statement', name));
  const annotations = item.metadata.annotations;
  const current = String(annotations?.['iac.chthonios.org/revision']);
  if (revision ? current !== revision : !/^[1-9][0-9]*$/.test(current)) throw Error('Statement revision changed');
  const evidence = z.string().min(1).parse(annotations?.['context.chthonios.org/evidence']);
  return { spec: item.spec, evidence, ref: { ...ref(ns, ctx, 'Statement', name), revision: current } };
}

// What a kit tool wrote out for a model: a claim or unit of a corpus, whose revision is the digest of the source it
// was cut from, or a Statement at its revision.
export function writtenMaterial(ns: string, kind: string, name: string, revision: string, text: string) {
  return material('initial', { ...ref(ns, ctx, kind, name), revision }, text);
}

export async function readStatement(store: Store, ns: string, name: string, revision?: string) {
  const { evidence, ref } = await statement(store, ns, name, revision);
  return material('initial', ref, evidence);
}

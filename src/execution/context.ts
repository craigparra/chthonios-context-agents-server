import { createHash } from 'node:crypto';
import type { Receipt } from '../memory/acceptance.ts';
import type { Submission } from '../memory/submission.ts';
import type { Packet } from '../retrieval/session.ts';
import type { ExecutionService, Handle } from './admission.ts';
import { guard, type DispatchEffect } from './guard.ts';
import type { Catalogue, ModelPolicy } from './selection.ts';
import { allowsRemember, resourceKey, validText, type ExecutionPolicy, type ResourceRef, type Terms } from './terms.ts';

type Purpose = 'persona' | 'initial' | 'read' | 'describeSkill' | 'loadSkill';
export type ReadQuery = { ref: ResourceRef; purpose: Purpose; limit: number; tool?: string };
export type Content = {
  ref: ResourceRef; text: string; sensitivity: ExecutionPolicy['sensitivity']; locations: readonly string[];
};
export type Material = Content & { purpose: Purpose; bytes: number; digest: string };
export interface Reader {
  readonly revision: string;
  read(query: ReadQuery, signal: AbortSignal, dispatch: DispatchEffect): Promise<Content>;
}

export interface ContextService extends ExecutionService, Reader {
  settings(handle: Handle): {
    terms: Terms; policies: readonly ExecutionPolicy[]; catalogue: Catalogue;
    persona: ResourceRef; tools: readonly string[];
  };
}

export type Projection = {
  recall?: Packet;
  remember?: true; receipts?: readonly Receipt[];
  task: string; result: Terms['result']; tools: readonly string[]; offered: readonly ResourceRef[];
  skills: readonly ResourceRef[]; trigger?: ResourceRef; persona: Material; materials: readonly Material[];
};

export type Context = {
  projection: Projection; delivered: readonly ResourceRef[]; bytes: number;
  locations: readonly string[]; sensitivity: Content['sensitivity']; policy: ModelPolicy; current?: string;
};

function pin({ context, apiVersion, namespace, kind, name, revision }: ResourceRef): ResourceRef {
  return { context, apiVersion, namespace, kind, name, revision };
}

function includes(refs: readonly ResourceRef[], ref: ResourceRef) {
  return refs.some(r => resourceKey(r) === resourceKey(ref));
}

export function contextOps(service: ContextService, supervisor: AbortSignal, reader: Reader = service, memory?: Submission) {
  const { deferred, check } = guard(service, supervisor);
  const contexts = new WeakMap<Handle, Context>();

  function current(handle: Handle) {
    check(handle);
    const context = contexts.get(handle);
    if (!context) throw Error('Context unavailable');
    return structuredClone(context);
  }

  // Controlled reads are free. Each still consumes a protected action.
  async function resolve(
    handle: Handle, query: ReadQuery, build: (material: Material) => Context, offered?: readonly ResourceRef[],
  ) {
    const { purpose, ref, tool, limit } = query;
    const skill = purpose === 'describeSkill' || purpose === 'loadSkill';
    const kind = skill ? 'loadSkill' : purpose === 'read' ? 'read' : 'context';
    const toolRevision = skill ? undefined : service.settings(handle).terms.readerRevision;
    function checkReader() {
      if (!skill && (!validText(toolRevision) || reader.revision !== toolRevision)) throw Error('Reader revision denied');
    }
    checkReader();
    const result = await deferred(handle,
      { kind, resource: ref, maximum: 0, tool, toolRevision, offered, reason: purpose },
      async (signal, dispatch) => {
        const data = await reader.read(structuredClone(query), signal, effect => {
          checkReader();
          return dispatch(effect);
        });
        if (resourceKey(data.ref) !== resourceKey(ref) || !validText(data.text) ||
            !['public', 'restricted'].includes(data.sensitivity) ||
            !Array.isArray(data.locations) || !data.locations.every(validText)) throw Error('Invalid material');
        const bytes = Buffer.byteLength(data.text);
        if (bytes > limit) throw Error('Material too large');
        const material: Material = {
          purpose, ref, bytes, digest: createHash('sha256').update(data.text).digest('hex'),
          text: data.text, sensitivity: data.sensitivity, locations: [...data.locations],
        };
        const context = build(material);
        if (material.sensitivity === 'restricted') context.sensitivity = 'restricted';
        context.locations = context.locations.filter(l => material.locations.includes(l));
        context.bytes = Buffer.byteLength(JSON.stringify(context.projection));
        if (!context.locations.length || (context.sensitivity === 'restricted' && context.policy.sensitivity !== 'restricted') ||
            context.bytes > context.policy.contextBytes) throw Error('Context denied');
        return { material, context };
      },
      ({ material }) => ({ cost: 0, acquired: [ref], digests: [material.digest] }));
    check(handle);
    return result;
  }

  async function extend(handle: Handle, context: Context, purpose: Purpose, request: ResourceRef, tool?: string) {
    const ref = pin(request);
    const { projection } = context;
    const evidence = purpose === 'read' || purpose === 'initial';
    if (!includes(evidence ? projection.offered : projection.skills, ref) ||
        (purpose === 'read' && (!tool || !projection.tools.includes(tool)))) throw Error('Resource denied');
    const limit = context.policy.contextBytes - context.bytes;
    const { material } = await resolve(handle, { ref, purpose, tool, limit }, item => {
      projection.materials = [...projection.materials, item];
      if (evidence && !includes(context.delivered, ref)) context.delivered = [...context.delivered, ref];
      return context;
    });
    return material;
  }

  async function assemble(handle: Handle) {
    check(handle);
    if (contexts.has(handle)) throw Error('Already assembled');
    const { persona, terms, policies, tools, catalogue } = service.settings(handle);
    const first = policies[0]!;
    const { task, result, trial, deadline, contextBytes } = terms;
    const offered = terms.inputs.map(pin);
    const skills = terms.skills.filter(ref => policies.every(p => includes(p.skills, ref))).map(pin);
    const policy: ModelPolicy = {
      ...catalogue, revision: first.revision, deadline, trial, contextBytes,
      models: terms.models.filter(m => policies.every(p => p.models.includes(m))),
      providers: first.providers.filter(v => policies.every(p => p.providers.includes(v))),
      locations: first.locations.filter(v => policies.every(p => p.locations.includes(v))),
      sensitivity: policies.every(p => p.sensitivity === 'restricted') ? 'restricted' : 'public',
    };
    const trigger = terms.trigger && pin(terms.trigger);
    const remember = allowsRemember(terms, policies) && memory?.enabled(handle);
    const { context } = await resolve(handle, { purpose: 'persona', ref: pin(persona), limit: contextBytes },
      item => ({
        policy, delivered: [], bytes: 0, sensitivity: 'public', locations: policy.locations,
        projection: { task, result, tools, offered, skills, persona: item, materials: [],
          ...(trigger && { trigger }), ...(remember && { remember }) },
      }), offered);
    for (const ref of [...terms.initial, ...(trigger ? [trigger] : [])]) {
      if (!includes(context.delivered, ref)) await extend(handle, context, 'initial', ref);
    }
    check(handle);
    contexts.set(handle, context);
    return current(handle);
  }

  async function supply(handle: Handle, purpose: Purpose, ref: ResourceRef, tool?: string) {
    const context = current(handle);
    const material = await extend(handle, context, purpose, ref, tool);
    check(handle);
    contexts.set(handle, context);
    return structuredClone(material);
  }

  return {
    assemble, current,
    describeSkill: (handle: Handle, ref: ResourceRef) => supply(handle, 'describeSkill', ref),
    loadSkill: (handle: Handle, ref: ResourceRef) => supply(handle, 'loadSkill', ref),
    readInput: (handle: Handle, tool: string, ref: ResourceRef) => supply(handle, 'read', ref, tool),
  };
}

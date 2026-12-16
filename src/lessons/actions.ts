import { isDeepStrictEqual } from 'node:util';
import type { Handle, Snapshot, Start } from '../execution/admission.ts';
import type { Journal } from '../execution/journal.ts';
import { allowsLessons, resourceKey, validText, type ExecutionPolicy, type ResourceRef, type Terms } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import type { Basis } from '../retrieval/basis.ts';
import type { Capacity } from '../retrieval/funding.ts';
import { contribute, propose } from './contributions.ts';
import { challenge, impact, recordUse, type Page, type Query, type UseDraft } from './impact.ts';
import { commit, type Entry, type Operation, type Result, type Store, type Transaction } from './operations.ts';
import type { Assertion, Contribution, Lesson, Use } from './records.ts';

type Relationship = Exclude<Use['relationship'], 'encountered'>;
type Request = Readonly<{ requestId: string; target: string; references: readonly string[] }>;
export type Action = Request & Readonly<
  | { action: 'contribute'; observation: string; outcome: string }
  | { action: 'propose'; guidance: string; purpose: string; conditions: readonly string[]; limits: readonly string[]; predecessor?: string }
  | { action: 'use'; relationship: Relationship; reason: string }
  | { action: 'challenge'; counterexample: string; reason: string }
  | { action: 'impact'; cursor?: string }
  | { action: 'review'; reason: string }
>;

type Binding = Pick<Action, 'action' | 'requestId' | 'target'>;
export type Card = Readonly<{
  task: string;
  actions: readonly Action['action'][];
  bindings: readonly Binding[];
  references: readonly Readonly<{ id: string; ref: ResourceRef }>[];
  impact?: Readonly<{ state: Page['state']; examined: number; adoptions: readonly string[];
    uses: readonly Readonly<{ id: string; relationship: Use['relationship'] }>[] }>;
  cursor?: string;
  receipt?: Readonly<{ kind: 'committed'; id: string }>;
}>;

// These bindings and the exact delivered pins stay on the service. A review
// binding refers to an authorised page whose use handles the worker received.
export type ActionBinding = Readonly<Binding & {
  pin: Pin;
  basis: Basis;
  references: readonly string[];
  query?: Query;
  proof?: string;
}>;
export type Inputs = Readonly<{
  handle: Handle;
  snapshot: Snapshot;
  terms: Terms;
  policies: readonly ExecutionPolicy[];
  card: Card;
  confirmed: readonly Readonly<{ id: string; pin: Pin }>[];
  now: number;
  remaining: Capacity;
  authoring: Readonly<{
    purpose: string;
    graph: Pin;
    workGraph: Pin;
    work: Pin;
    authority: Pin;
    bindings: readonly ActionBinding[];
    // Revalidate the admitted owner, policy, binding and current visibility
    // synchronously. The service resolves the exact pins behind the handles.
    check(handle: Handle, basis: Start, binding: ActionBinding, pins: readonly Pin[]): boolean;
  }>;
}>;

const denied = { kind: 'denied' } as const;
const relationships: ReadonlySet<string> = new Set<Relationship>([
  'investigated', 'applied', 'relied-upon', 'rejected', 'challenged',
]);
const same = (a: Pin, b: Pin) => pinKey(a) === pinKey(b);
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const boundedText = (value: unknown) => validText(value) && Buffer.byteLength(value) <= 2048;
const list = (value: readonly string[]) => Array.isArray(value) && value.length <= 32 && value.every(boundedText);

function bindingMatches(binding: Binding, request: Action) {
  return binding.action === request.action && binding.requestId === request.requestId && binding.target === request.target;
}

const fields: Record<Action['action'], readonly string[]> = {
  contribute: ['observation', 'outcome'],
  propose: ['guidance', 'purpose', 'conditions', 'limits', 'predecessor'],
  use: ['relationship', 'reason'],
  challenge: ['counterexample', 'reason'],
  impact: ['cursor'],
  review: ['reason'],
};

function validAction(request: Action): boolean {
  const { action, requestId, target, references } = request;
  if (!Object.hasOwn(fields, action) || !boundedText(requestId) || !boundedText(target) ||
      !list(references) || new Set(references).size !== references.length ||
      !Object.keys(request).every(key => ['action', 'requestId', 'target', 'references', ...fields[action]].includes(key))) {
    return false;
  }
  switch (action) {
    case 'contribute': return boundedText(request.observation) && boundedText(request.outcome);
    case 'propose': return boundedText(request.guidance) && boundedText(request.purpose) &&
      list(request.conditions) && list(request.limits) &&
      (request.predecessor === undefined || references.includes(request.predecessor));
    case 'use': return relationships.has(request.relationship) && boundedText(request.reason);
    case 'challenge': return references.includes(request.counterexample) && boundedText(request.reason);
    case 'impact': return request.cursor === undefined || boundedText(request.cursor);
    case 'review': return boundedText(request.reason);
  }
}

type UseProposal = Readonly<{ start: Start; use: UseDraft }>;
type ImpactProposal = Readonly<{ query: Query; proof: string; uses: readonly Pin[]; reason: string }>;

export function applyLesson(store: Store, inputs: Inputs, request: Exclude<Action, { action: 'impact' }>): Result;
export function applyLesson(store: Store, inputs: Inputs, request: Action): Result | Page;
export function applyLesson(store: Store, inputs: Inputs, request: Action): Result | Page {
  const { snapshot, terms, policies, card, now, remaining, authoring } = inputs;
  const { start } = snapshot;
  const { graph, authority, work, workGraph, purpose } = authoring;
  if (snapshot.status !== 'running' || snapshot.invalidated || !allowsLessons(terms, policies) ||
      terms.revision !== start.termsRevision || start.chain.length !== policies.length ||
      !isDeepStrictEqual(start.policyRevisions, policies.map(policy => policy.revision)) ||
      !Number.isFinite(now) || now < start.startedAt || now >= start.limits.deadline ||
      !Number.isSafeInteger(remaining.actions) || remaining.actions < 1 || remaining.milliseconds <= 0 ||
      !validText(purpose) || !validAction(request) ||
      bytes(request) > Math.min(start.limits.messageBytes, remaining.bytes) ||
      !card.actions.includes(request.action) || !card.bindings.some(binding => bindingMatches(binding, request))) return denied;
  const binding = authoring.bindings.find(binding => bindingMatches(binding, request));
  if (!binding || !same(binding.pin, binding.basis.proposal) || binding.basis.temporal !== 'current') return denied;
  const { pin: target, basis } = binding;
  const resolved = request.references.map(id => {
    if (!binding.references.includes(id)) return undefined;
    const visible = card.references.find(reference => reference.id === id);
    const confirmed = inputs.confirmed.find(reference => reference.id === id);
    return visible && confirmed?.pin.namespace &&
      resourceKey(visible.ref) === resourceKey({ ...confirmed.pin, namespace: confirmed.pin.namespace }) ? confirmed.pin : undefined;
  });
  if (!resolved.every(pin => pin !== undefined) || new Set(resolved.map(pinKey)).size !== resolved.length ||
      ![target, graph, authority, work, workGraph, ...resolved].every(pin => pin.context === start.context)) return denied;
  const allowed = () => authoring.check(inputs.handle, start, binding, resolved);
  const access: Access = { context: start.context, actor: start.actor, recipient: start.appointment,
    programme: start.programme, purpose };
  const id = JSON.stringify(['worker-lesson', start.appointment, start.generation, start.commission, start.attempt,
    request.requestId]);
  const op = <T>(payload: T, owner = access.actor): Operation<T> => ({ id, owner, target, basis, payload });
  let sameAdmission: (tx: Transaction) => boolean = () => true;
  const scoped: Store = { atomic: run => store.atomic(tx => run(new Proxy(tx, {
    get(original, key) {
      if (key === 'authorised') {
        const authorised: Transaction['authorised'] = (caller, operation, receipt) =>
          allowed() && sameAdmission(tx) && tx.authorised(caller, operation, receipt);
        return authorised;
      }
      const value = Reflect.get(original, key, original);
      return typeof value === 'function' ? value.bind(original) : value;
    },
  }))) };
  const admission = () => scoped.atomic(tx => tx.lessonAdmission?.(access, target));
  const read = (pin: Pin) => store.atomic(tx => tx.read(pin));
  const ref = (alias: string) => resolved[request.references.indexOf(alias)]!;
  const entry = <T>(tag: string, payload: T, destination = graph): Entry<T> => ({
    tag, pin: target, graph: destination, issuer: start.appointment, authority, effectiveAt: now, recordedAt: now, payload,
  });
  const inScope = (grant: { graph: Pin; authority: Pin } | undefined, destination = graph) =>
    !!grant && same(grant.graph, destination) && same(grant.authority, authority);

  if (!allowed()) return denied;
  switch (request.action) {
    case 'contribute': {
      const grant = admission();
      const [sourcePin] = resolved;
      const source = sourcePin && resolved.length === 1 ? read(sourcePin) : undefined;
      if (grant?.kind !== 'deliberate' || !inScope(grant) || !sourcePin || !source || source.tag !== 'assertion' ||
          grant.instance !== start.appointment || grant.classRevision.revision !== start.classRevision ||
          grant.personaRevision.revision !== start.personaRevision ||
          !same(grant.sourceGraph, workGraph) || !same(source.graph, workGraph) || !same(source.pin, sourcePin)) return denied;
      sameAdmission = tx => isDeepStrictEqual(grant, tx.lessonAdmission?.(access, target));
      return contribute(scoped, access, op<Contribution>({
        pin: target, assertion: source.payload as Assertion, instance: grant.instance, class: grant.class,
        classRevision: grant.classRevision, personaRevision: grant.personaRevision, circumstances: request.observation,
        outcome: request.outcome, authority, effectiveAt: grant.effectiveAt, recordedAt: grant.recordedAt, mode: 'deliberate',
      }, grant.owner));
    }
    case 'propose': {
      const grant = admission();
      if (grant?.kind !== 'curator' || !inScope(grant)) return denied;
      const prior = request.predecessor === undefined ? undefined : ref(request.predecessor);
      const supports = prior ? resolved.filter(pin => !same(pin, prior)) : resolved;
      if (!supports.length) return denied;
      sameAdmission = tx => isDeepStrictEqual(grant, tx.lessonAdmission?.(access, target));
      return propose(scoped, access, op<Lesson>({ pin: target, ...(prior && { prior }), supports,
        author: grant.author, steward: grant.steward, guidance: request.guidance, purpose: request.purpose,
        conditions: request.conditions, limits: request.limits }, grant.owner));
    }
    case 'use': {
      const grant = scoped.atomic(tx => tx.impact?.useAdmission(access, target));
      if (!grant?.delivered || !inScope(grant, workGraph) || grant.source !== 'agent' ||
          grant.actor !== access.actor || !same(grant.work, work) ||
          (request.relationship === 'relied-upon' && !grant.cleared)) return denied;
      const { lesson, adoption } = grant.delivered;
      const expected = new Set([lesson, adoption, ...grant.evidence].map(pinKey));
      if (resolved.length !== expected.size || resolved.some(pin => !expected.has(pinKey(pin)))) return denied;
      const use: UseDraft = { actor: grant.actor, source: 'agent', work, lesson, adoption, evidence: grant.evidence,
        relationship: request.relationship, reasons: [request.reason] };
      return commit(scoped, access, op<UseProposal>({ start, use }), (tx, current) =>
        resolved.every(pin => {
          const source = tx.read(pin);
          return source && same(source.pin, pin);
        }) ? [entry('lesson-use-proposal', current.payload, workGraph)] : denied,
      tx => isDeepStrictEqual(grant, tx.impact?.useAdmission(access, target)));
    }
    case 'challenge': {
      const grant = scoped.atomic(tx => tx.impact?.challengeAdmission(access, target));
      if (!grant || !inScope(grant) || !resolved.some(pin => same(pin, grant.subject))) return denied;
      const counterevidence = resolved.filter(pin => !same(pin, grant.subject));
      if (!counterevidence.some(pin => same(pin, ref(request.counterexample)))) return denied;
      sameAdmission = tx => isDeepStrictEqual(grant, tx.impact?.challengeAdmission(access, target));
      return challenge(scoped, access, op({ subject: grant.subject, scope: grant.scope, authority,
        counterevidence, reasons: [request.reason] }));
    }
    case 'impact': {
      const query = binding.query;
      const [challengePin] = resolved;
      if (!query || !challengePin || !same(query.challenge, target) || resolved.length !== 1 || !same(challengePin, target) ||
          query.cursor !== request.cursor || card.cursor !== request.cursor || query.bytes > remaining.bytes) return denied;
      const page = impact(store, access, query);
      return allowed() && bytes(page) <= remaining.bytes ? page : denied;
    }
    case 'review': {
      const { query, proof } = binding;
      if (!query || !proof || !resolved.length || resolved.length > 32 || query.bytes > remaining.bytes) return denied;
      const permit = (tx: Transaction) => {
        const grant = tx.impact?.impactAccess(access, query.challenge);
        return !!grant?.reviewGraph && same(grant.reviewGraph, graph) && same(grant.authority, authority);
      };
      return commit(scoped, access, op<ImpactProposal>({ query, proof, uses: resolved, reason: request.reason }),
        (tx, current) => {
          const page = impact({ atomic: run => run(tx) }, access, query);
          return page.proof === proof && resolved.every(pin => page.uses.some(row => same(row.pin, pin)))
            ? [entry('impact-review-proposal', current.payload)] : { kind: 'stale' };
        }, permit);
    }
  }
}

// The service uses this after the journal has settled. The declaration is
// inspectable in its own right while the attempt runs or if it is abandoned.
export function finishLessonUse(store: Store, journal: Pick<Journal, 'inspect'>, access: Access,
  declaration: Pin, target: Pin, basis: Basis): Result {
  const row = store.atomic(tx => tx.read(declaration)) as Entry<UseProposal> | undefined;
  if (row?.tag !== 'lesson-use-proposal' || !same(row.pin, declaration)) return denied;
  const { start, use } = row.payload;
  if (start.context !== access.context || start.appointment !== access.recipient ||
      start.actor !== access.actor || start.programme !== access.programme || row.issuer !== access.recipient) return denied;
  let snapshot: Snapshot;
  try {
    snapshot = journal.inspect(access.actor, { context: start.context, attempt: start.attempt });
  } catch {
    return denied;
  }
  if (snapshot.invalidated || snapshot.status !== 'succeeded' || snapshot.finish?.status !== 'succeeded' ||
      !isDeepStrictEqual(start, snapshot.start)) return denied;
  const evidence = new Set(snapshot.finish.result.evidence.map(resourceKey));
  if (evidence.size !== use.evidence.length || use.evidence.some(pin => !pin.namespace ||
      !evidence.has(resourceKey({ ...pin, namespace: pin.namespace })))) return denied;
  return recordUse(store, access, { id: JSON.stringify(['finished-lesson-use', pinKey(declaration)]),
    owner: access.actor, target, basis, payload: use }, (tx, grant) => {
    const finding = tx.read(use.work);
    const payload = finding?.payload as { attempt?: string; appointment?: string; evidence?: readonly Pin[] } | undefined;
    return same(grant.graph, row.graph) && same(grant.authority, row.authority) &&
      isDeepStrictEqual(tx.read(declaration), row) &&
      finding?.tag === 'finding' && same(finding.pin, use.work) && same(finding.graph, row.graph) &&
      same(finding.authority, row.authority) && finding.issuer === access.actor &&
      payload?.attempt === start.attempt && payload.appointment === start.appointment &&
      isDeepStrictEqual(payload.evidence?.map(pinKey).sort(), use.evidence.map(pinKey).sort());
  });
}

// Only service-resolved aliases can become visible. A projected alias still
// needs a journal acknowledgement before applyLesson will accept it.
export function card(store: Store, inputs: Omit<Inputs, 'card'>): Card | undefined {
  const { handle, snapshot, authoring, confirmed, terms, policies, remaining, now } = inputs;
  const { start } = snapshot;
  if (snapshot.invalidated || snapshot.status !== 'running' || !allowsLessons(terms, policies) ||
      start.termsRevision !== terms.revision || !isDeepStrictEqual(start.policyRevisions, policies.map(p => p.revision)) ||
      now < start.startedAt || now >= start.limits.deadline || remaining.actions < 1 ||
      remaining.milliseconds <= 0 || confirmed.length > 128 || authoring.bindings.length > 128) return;
  const access = { actor: start.actor, recipient: start.appointment, context: start.context,
    programme: start.programme, purpose: authoring.purpose };
  const bindings: Binding[] = [];
  const visible = new Set<string>();
  for (const binding of authoring.bindings) {
    const { action, target, requestId, pin, basis } = binding;
    const refs = confirmed.filter(r => binding.references.includes(r.id));
    if (!refs.length || refs.length !== binding.references.length || !same(pin, basis.proposal) ||
        pin.context !== start.context || basis.temporal !== 'current' ||
        !authoring.check(handle, start, binding, refs.map(r => r.pin))) continue;
    const allowed = store.atomic(tx => {
      if (action === 'impact' || action === 'review') {
        if (!binding.query || !tx.impact?.impactAccess(access, binding.query.challenge)) return false;
        if (action === 'impact') return true;
        if (!binding.proof) return false;
      }
      if (action === 'use' && !tx.impact?.useAdmission(access, pin)) return false;
      if (action === 'challenge' && !tx.impact?.challengeAdmission(access, pin)) return false;
      const admission = tx.lessonAdmission?.(access, pin);
      if ((action === 'contribute' && admission?.kind !== 'deliberate') ||
          (action === 'propose' && admission?.kind !== 'curator')) return false;
      return tx.authorised(access, { owner: access.actor, id: requestId, target: pin, basis, payload: undefined });
    });
    if (!allowed) continue;
    bindings.push({ action, target, requestId });
    for (const ref of refs) visible.add(ref.id);
  }
  if (!bindings.length) return;
  const references = confirmed.filter(r => visible.has(r.id)).map(({ id, pin }) => {
    const { context, apiVersion, namespace, kind, name, revision } = pin;
    return { id, ref: { context, apiVersion, namespace: namespace!, kind, name, revision } };
  });
  if (references.some(r => !r.ref.namespace || r.ref.context !== start.context)) return;
  const result = { task: terms.task, actions: [...new Set(bindings.map(b => b.action))], bindings, references };
  if (bytes(result) <= remaining.bytes) return result;
}

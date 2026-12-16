import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Run, Snapshot } from '../execution/admission.ts';
import { resourceKey, validText, type ExecutionPolicy, type ResourceRef, type Terms } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import type { Assessment, Requirement } from './attention.ts';
import { reconcile, sameBasis, type Basis, type ScopePage } from './basis.ts';
import type { Gap } from './disclosure.ts';
import { resolve, type Binding } from './policy.ts';

export type Proposal = Readonly<{
  proposal: Pin; criterion: string; recommendation: 'approve' | 'amendment'; proofs: readonly string[];
}>;
export type Determination = Proposal & Readonly<{
  kind: 'determination'; id: string; actor: string; run: Run; finding: ResourceRef;
  policy: readonly Pin[]; temporal: 'current'; basis: Basis; cited: readonly ResourceRef[];
}>;
export type Operation = Readonly<{ id: string; determination: Determination; expected: Basis }>;
export type Outcome =
  | Readonly<{ kind: 'approved' | 'amendment'; id: string }>
  | Readonly<{ kind: 'stale' | 'pending' | 'denied' }>;

type View = 'visible' | 'full';
type Facts = Readonly<{
  snapshot: Snapshot; terms: Terms; policies: readonly ExecutionPolicy[]; bindings: readonly Binding[];
  requirements: readonly Requirement[]; assessments: readonly Extract<Assessment, { satisfied: true }>[];
  duty: Pin; criterion: string; exceptions: readonly Pin[];
}>;
export type Review = Readonly<{
  role: 'independent' | 'protected'; reviewer: string; determination: Determination;
  requirements: readonly Requirement[]; basis: Basis; verdict: 'satisfied' | 'insufficient' | 'disputed';
}>;
export type Attempt = Readonly<{ operation: Operation; outcome: Outcome; reviews: readonly Review[] }>;

// Trusted, synchronous service interface. No worker can read the full
// snapshot, private reviewer records or operation journal.
export interface DecisionStore {
  facts(access: Access, run: Run, action: 'determine' | 'decide'): Facts | undefined;
  snapshot(view: View): Basis;
  page(view: View, cursor?: string): ScopePage;
  determination(finding: ResourceRef): Determination | undefined;
  save(determination: Determination): void;
  reviews(id: string): readonly Review[];
  prior(id: string): Attempt | undefined;
  committed(id: string): boolean;
  record(attempt: Attempt): void;
}

function complete(store: DecisionStore, view: View, expected: Basis) {
  const pages: ScopePage[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = store.page(view, cursor);
    if (!page.ready || !sameBasis(expected, page.basis)) return;
    pages.push(page);
    cursor = page.next;
    if (cursor !== undefined) {
      if (seen.has(cursor)) return;
      seen.add(cursor);
    }
  } while (cursor !== undefined);
  const check = reconcile(pages, store.snapshot(view));
  if (check.kind === 'complete') return check.members;
}

function finding(snapshot: Snapshot) {
  const { start, invalidated, status, finish, actions } = snapshot;
  if (invalidated || status !== 'succeeded' || finish?.status !== 'succeeded' ||
      finish.performer !== start.appointment) return;
  const { answer, evidence } = finish.result;
  const delivered = new Set(actions.flatMap(a => a.pending || a.failure || a.kind === 'loadSkill' ||
    a.reason === 'persona' ? [] : a.delivered ?? []).map(resourceKey));
  if (!validText(answer) || !evidence.length || !evidence.every(r => delivered.has(resourceKey(r)))) return;
  const reference = JSON.stringify([start.context, start.programme, start.attempt, 'finding']);
  const digest = createHash('sha256').update(JSON.stringify(finish.result)).digest('hex');
  if (!isDeepStrictEqual(finish.outputs, [{ reference, digest }])) return;
  return { context: start.context, apiVersion: 'memory.chthonios.org/v1', namespace: 'findings',
    kind: 'Finding', name: reference, revision: digest };
}

function permitted(facts: Facts, access: Access, basis: Basis, proposal: Proposal) {
  const { snapshot: { start }, bindings, terms, policies } = facts;
  const profile = resolve(start, terms, policies, bindings);
  const plan = basis.proposal;
  return profile && access.actor === start.actor && access.context === start.context &&
    access.programme === start.programme && access.recipient === start.appointment && access.purpose === 'decision' &&
    basis.context === start.context && basis.temporal === 'current' && pinKey(plan) === pinKey(proposal.proposal) &&
    plan.namespace && profile.triggerKey === resourceKey({ ...plan, namespace: plan.namespace }) &&
    facts.criterion === proposal.criterion && profile.requirements.includes(proposal.criterion) &&
    isDeepStrictEqual(basis.policies.map(pinKey), profile.bindings.map(pinKey));
}

// The service revalidates delegated examinations and handovers on each
// read. Only collection numbers can predate this judgement. The scope
// incarnations, definitions and ordering must still match the current set.
function applicableBasis(req: Requirement, current: Basis) {
  if (req.assurance !== 'comparison') return sameBasis(current, req.basis);
  const earlier = req.basis.stamps;
  if (earlier.length !== current.stamps.length ||
      earlier.some((s, i) => s.collection > current.stamps[i]!.collection)) return false;
  const stamps = current.stamps.map(({ scope }, i) => ({ scope, collection: earlier[i]!.collection }));
  return sameBasis({ ...current, stamps }, req.basis);
}

function covered(facts: Facts, basis: Basis, members: readonly Pin[], p: Proposal, approving: boolean) {
  const { assessments, requirements, duty, exceptions, snapshot: { start } } = facts;
  const ids = new Set(p.proofs);
  if (!Array.isArray(p.proofs) || ids.size !== p.proofs.length) return false;
  const checked = assessments.filter(a => ids.has(a.proofRevision));
  if (checked.length !== ids.size || !checked.every(a => a.actor === start.actor &&
      a.appointment === start.appointment && a.attempt === start.attempt)) return false;
  for (const req of requirements) {
    if (req.operation !== 'recommend' && !(approving && req.operation === 'approve')) continue;
    if (pinKey(duty) !== pinKey(req.duty) || !applicableBasis(req, basis)) return false;
    if (req.assurance === 'independent' && req.operation === 'approve') continue;
    if (!checked.some(a => isDeepStrictEqual(a.requirement, req))) return false;
  }
  const finish = facts.snapshot.finish;
  if (finish?.status !== 'succeeded' || !finish.result.evidence.some(c =>
    checked.some(a => resourceKey(a.proof.reference) === resourceKey(c)))) return false;
  const personal = checked.map(a => a.requirement).filter(r =>
    r.operation === 'recommend' && (r.assurance === 'inspection' || r.assurance === 'consideration'));
  const considered = personal.filter(r => r.assurance === 'consideration');
  return considered.length > 0 && personal.some(r => pinKey(r.material) === pinKey(basis.proposal)) &&
    exceptions.every(pin => !members.some(m => pinKey(m) === pinKey(pin)) ||
      considered.some(r => pinKey(r.material) === pinKey(pin)));
}

export function determine(store: DecisionStore, access: Access, snapshot: Snapshot, proposal: Proposal): Determination | Gap {
  const gap = { kind: 'gap' } as const;
  try {
    const p = structuredClone(proposal);
    if (p.recommendation !== 'approve' && p.recommendation !== 'amendment') return gap;
    const facts = store.facts(access, snapshot.start, 'determine');
    if (!facts || !isDeepStrictEqual(snapshot, facts.snapshot)) return gap;
    const basis = store.snapshot('visible');
    if (!permitted(facts, access, basis, p)) return gap;
    const ref = finding(facts.snapshot);
    const members = complete(store, 'visible', basis);
    const current = store.facts(access, snapshot.start, 'determine');
    const { start, finish } = facts.snapshot;
    if (!ref || !members || !current || finish?.status !== 'succeeded' || !permitted(current, access, basis, p) ||
        !covered(current, basis, members, p, false)) return gap;
    const prior = store.determination(ref);
    const { actor, appointment, attempt, commission, context } = start;
    const result: Determination = { kind: 'determination', id: prior?.id ?? randomUUID(),
      proposal: basis.proposal, criterion: p.criterion, recommendation: p.recommendation, proofs: p.proofs,
      actor, run: { actor, appointment, attempt, commission, context }, finding: ref,
      policy: basis.policies, temporal: 'current', basis, cited: finish.result.evidence };
    if (prior && !isDeepStrictEqual(result, prior)) return gap;
    if (!prior) store.save(result);
    return structuredClone(result);
  } catch {
    return gap;
  }
}

function assured(d: Determination, reviews: readonly Review[], full: Basis, facts: Facts) {
  if (!sameBasis(full, { ...d.basis, stamps: full.stamps })) return false;
  return (['independent', 'protected'] as const).every(role => {
    const current = reviews.findLast(r => r.role === role);
    return current?.verdict === 'satisfied' && isDeepStrictEqual(current.determination, d) &&
      current.reviewer !== d.actor && validText(current.reviewer) &&
      isDeepStrictEqual(current.requirements, facts.requirements) &&
      sameBasis(current.basis, role === 'protected' ? full : d.basis);
  });
}

export function decide(store: DecisionStore, access: Access, op: Operation): Outcome {
  const denied = { kind: 'denied' } as const;
  try {
    const operation = structuredClone(op);
    const { id, determination: d, expected } = operation;
    if (!validText(id) || !isDeepStrictEqual(store.determination(d.finding), d) ||
        !sameBasis(expected, d.basis)) return denied;
    function authority() {
      try {
        const facts = store.facts(access, d.run, 'decide');
        if (facts && permitted(facts, access, d.basis, d)) return facts;
      } catch {
        // Losing inspection rights can also make the facts unavailable.
        return;
      }
    }
    if (!authority()) return denied;
    function replay() {
      const prior = store.prior(id);
      if (prior) return isDeepStrictEqual(prior.operation, operation) ? structuredClone(prior.outcome) : denied;
      if (store.committed(d.id)) return denied;
    }
    const existing = replay();
    if (existing) return existing;

    function record(outcome: Outcome, reviews: readonly Review[] = []) {
      const concurrent = replay();
      if (concurrent) return concurrent;
      store.record({ operation, outcome, reviews });
      return structuredClone(outcome);
    }
    const members = complete(store, 'visible', expected);
    const full = members && d.recommendation === 'approve' ? store.snapshot('full') : undefined;
    const protectedMembers = full && complete(store, 'full', full);

    // All reads that can span multiple pages precede the final synchronous
    // authority, coverage and assurance checks at the write boundary.
    const current = authority();
    if (!current) {
      // Preserve the admitted attempt without replaying another caller's
      // result to a caller who has since lost access.
      if (!store.prior(id)) store.record({ operation, outcome: denied, reviews: [] });
      return denied;
    }
    if (!members || !sameBasis(expected, store.snapshot('visible'))) return record({ kind: 'stale' });
    if (!covered(current, expected, members, d, d.recommendation === 'approve')) return record(denied);
    if (!full) return record({ kind: 'amendment', id: randomUUID() });
    const reviews = store.reviews(d.id);
    if (!protectedMembers || !assured(d, reviews, full, current)) return record({ kind: 'pending' }, reviews);
    return record({ kind: 'approved', id: randomUUID() }, reviews);
  } catch {
    return denied;
  }
}

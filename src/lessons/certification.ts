import { isDeepStrictEqual } from 'node:util';
import { resourceKey, validText } from '../execution/terms.ts';
import type { DutyDisposition } from '../identity.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import type { Assessment, Requirement } from '../retrieval/attention.ts';
import { reconcile, sameBasis, type Basis, type ScopePage } from '../retrieval/basis.ts';
import { continuity, type Adoption, type Period, type Review } from './adoption.ts';
import { releaseCovers } from './disclosure.ts';
import type { ReviewObligation } from './impact.ts';
import { commit, type Entry, type Operation, type Result, type Store, type Transaction } from './operations.ts';
import { useEvidence, type Use } from './records.ts';

export type Method = 'alias-check' | 'justified-departure' | 'exception' | 'contract-trace';
export type Certification = Readonly<{
  duty: Pin; finding: Pin; method: Method; use: Pin; policy: Pin; proofs: readonly Pin[];
  basis: Basis; review: Pin; procedure?: Pin;
}>;
export type Disposition = Readonly<{
  duty: Pin; originalAuthority: Pin; qualifyingDecision: Pin; disposition: DutyDisposition;
}>;

type Finding = Readonly<{
  duty: Pin; subject: Pin; purpose: string; method: Method; basis: Basis;
  appointment: string; attempt: string; evidence: readonly Pin[]; revises?: Pin;
}>;
type Assignment = Readonly<{
  programme: string; purpose: string; criterion: Pin; subject: Pin; policy: Pin; adoption: Pin;
  analyst: string; appointment: string; originalFinding?: Pin;
}>;
type ProofRule = Pick<Requirement, 'id' | 'revision' | 'material' | 'level' | 'passage'>;
type Policy = Readonly<{
  purpose: string; criterion: Pin; visibleScopes: readonly Pin[]; protectedScopes: readonly Pin[];
  proofs: Readonly<Partial<Record<Method, ProofRule>>>;
  trace?: Readonly<{ contract: Pin }>;
}>;
type Role = 'certify' | 'dispose' | 'assess' | 'protected-assess' | 'approve-exception';
export type DecisionGrant = Readonly<{
  role: Role; actor: string; programme: string; purpose: string; duty: Pin; graph: Pin; period: Period;
}>;
export type CertifiedReview = Review & Readonly<{ duty: Pin; purpose: string; method: Method }>;
type Scope = Readonly<{ basis: Basis; pages: readonly ScopePage[] }>;
export type CertificationAccess = Readonly<{
  duty: Pin; authority: Pin; graph: Pin; now: number;
  review?: Pin;
  assurance?: Readonly<{ pin: Pin; graph: Pin; review: Pin; authority: Pin; workGraphs: readonly Pin[] }>;
}>;
export interface CertificationTransaction {
  admission(access: Access, proposal: Pin): CertificationAccess | undefined;
  grant(authority: Pin): DecisionGrant | undefined;
  scope(proposal: Pin, view: 'visible' | 'protected'): Scope | undefined;
  scopeBasis(proposal: Pin, view: 'visible' | 'protected'): Basis | undefined;
  disposition(duty: Pin): Pin | undefined;
  protectedWorkGraphs(decision: Pin): readonly Pin[] | undefined;
  reviewAssignment(duty: Pin): Pin | undefined;
  reviewFor(work: Pin): Entry<ReviewObligation> | undefined;
}

const same = (a: Pin, b: Pin) => pinKey(a) === pinKey(b);
const keys = (pins: readonly Pin[]) => pins.map(pinKey);
const active = ({ from, until }: Period, at: number) =>
  [from, until, at].every(Number.isFinite) && from <= at && at < until;
const bounded = (pins: readonly Pin[]) =>
  Array.isArray(pins) && pins.length <= 128 && new Set(keys(pins)).size === pins.length;
const recordAt = (entry: Entry, at: number) =>
  Number.isFinite(entry.effectiveAt) && entry.effectiveAt <= entry.recordedAt && entry.recordedAt <= at;
const methods = new Set<Method>(['alias-check', 'justified-departure', 'exception', 'contract-trace']);

function read<T>(tx: Transaction, pin: Pin, tag: string): Entry<T> | undefined {
  const entry = tx.read(pin);
  if (entry?.tag === tag && same(entry.pin, pin)) return entry as Entry<T>;
}

function authorisedGrant(tx: Transaction, authority: Pin, actor: string, duty: Pin,
  access: Access, graph: Pin, at: number, role: Role) {
  const grant = tx.certification?.grant(authority);
  return grant?.role === role && grant.actor === actor && grant.programme === access.programme &&
    grant.purpose === access.purpose && same(grant.duty, duty) && same(grant.graph, graph) && active(grant.period, at);
}

function permitted(tx: Transaction, access: Access, op: Operation<{ duty: Pin }>, role: Role) {
  try {
    const admission = tx.certification?.admission(access, op.target);
    const recorded = tx.read(op.target);
    return admission && op.owner === access.actor && op.basis.temporal === 'current' &&
      same(op.target, op.basis.proposal) && same(admission.duty, op.payload.duty) &&
      [admission.duty, admission.authority, admission.graph].every(pin => pin.context === access.context) &&
      (!recorded || (same(admission.graph, recorded.graph) && same(admission.authority, recorded.authority))) &&
      authorisedGrant(tx, admission.authority, op.owner, admission.duty, access, admission.graph, admission.now, role)
      ? admission : undefined;
  } catch {
    return undefined;
  }
}

function assignment(tx: Transaction, pin: Pin, at: number) {
  const entry = read<Assignment>(tx, pin, 'certification-duty');
  if (entry && recordAt(entry, at)) return entry;
  const obligation = read<ReviewObligation>(tx, pin, 'impact-review-obligation');
  const assignmentPin = tx.certification?.reviewAssignment(pin);
  const assigned = assignmentPin && read<Assignment & { duty: Pin }>(tx, assignmentPin, 'review-duty-assignment');
  if (!obligation || !assigned || !recordAt(obligation, at) || !recordAt(assigned, at) ||
      assigned.recordedAt < obligation.recordedAt || !same(assigned.graph, obligation.graph) ||
      !same(assigned.payload.duty, pin) || !same(assigned.payload.criterion, obligation.payload.requirement) ||
      !same(assigned.authority, obligation.authority) || assigned.payload.analyst !== obligation.payload.successor ||
      !same(assigned.payload.adoption, obligation.payload.adoption) || !assigned.payload.originalFinding ||
      !same(assigned.payload.originalFinding, obligation.payload.work)) return undefined;
  const prior = read<Use>(tx, obligation.payload.use, 'lesson-use');
  const review = read<{ trigger: Pin }>(tx, obligation.payload.review, 'impact-review');
  const trigger = read(tx, obligation.payload.trigger, 'lesson-challenge');
  if (!prior || !review || !trigger || !recordAt(prior, trigger.effectiveAt) ||
      !recordAt(trigger, review.effectiveAt) || !recordAt(review, obligation.recordedAt) ||
      !same(prior.graph, obligation.graph) || !same(prior.payload.work, obligation.payload.work) ||
      !same(prior.payload.lesson, obligation.payload.lesson) || !same(prior.payload.adoption, obligation.payload.adoption) ||
      !same(review.payload.trigger, obligation.payload.trigger) || prior.payload.relationship !== 'relied-upon') return undefined;
  return { ...obligation, payload: assigned.payload };
}

function scope(tx: Transaction, target: Pin, view: 'visible' | 'protected', required: readonly Pin[],
  visible: Basis, policy: Pin) {
  const current = tx.certification?.scope(target, view);
  if (!current || !bounded(required) || current.pages.length > 32 ||
      !isDeepStrictEqual(keys(current.basis.policies), [pinKey(policy)]) ||
      !isDeepStrictEqual(keys(current.basis.stamps.map(s => s.scope)), keys(required)) ||
      current.pages.some(page => !Array.isArray(page.members) || page.members.length > 128)) return { kind: 'pending' } as const;
  if (!sameBasis(visible, { ...current.basis, stamps: current.basis.stamps.slice(0, visible.stamps.length) })) {
    return view === 'visible' ? { kind: 'stale' as const } : { kind: 'pending' as const };
  }
  const checked = reconcile(current.pages, view === 'visible' ? visible : current.basis);
  if (checked.kind !== 'complete') return { kind: view === 'visible' && checked.kind === 'restart' ? 'stale' : 'pending' } as const;
  if (checked.members.length > 128 || Buffer.byteLength(JSON.stringify(checked)) > 262144) return { kind: 'pending' } as const;
  return checked;
}

function reviewQualifies(tx: Transaction, ref: Pin, role: 'assess' | 'protected-assess' | 'approve-exception',
  access: Access, operation: Operation<Certification>, finding: Entry<Finding>, duty: Assignment,
  basis: Basis, members: readonly Pin[], now: number, expectedGraph: Pin) {
  const row = read<CertifiedReview>(tx, ref, role === 'approve-exception' ? 'procedure-exception' : 'certification-review');
  if (!row || !recordAt(row, now) || row.recordedAt < finding.recordedAt || !same(row.graph, expectedGraph)) return false;
  const review = row.payload;
  return same(review.pin, row.pin) && same(review.duty, operation.payload.duty) &&
    same(review.proposal, operation.target) && same(review.subject, finding.pin) && same(review.criterion, duty.criterion) &&
    review.actor === row.issuer && review.actor !== finding.issuer && review.actor !== access.actor &&
    same(row.authority, review.mandate) && review.purpose === access.purpose && review.method === operation.payload.method &&
    active(review.period, now) && active(review.period, row.recordedAt) && sameBasis(review.basis, basis) &&
    review.conclusion === 'satisfied' && review.reasons.length > 0 && review.reasons.length <= 32 &&
    review.reasons.every(reason => validText(reason) && Buffer.byteLength(reason) <= 2048) &&
    bounded(review.evidence) && isDeepStrictEqual(keys(review.evidence).sort(), keys(members).sort()) &&
    members.every(pin => {
      const evidence = tx.read(pin);
      return evidence && same(evidence.pin, pin) && recordAt(evidence, row.recordedAt);
    }) && authorisedGrant(tx, row.authority, row.issuer, operation.payload.duty, access, row.graph, now, role) &&
    authorisedGrant(tx, row.authority, row.issuer, operation.payload.duty, access, row.graph, row.recordedAt, role);
}

function proofQualifies(tx: Transaction, pin: Pin, row: Certification, finding: Entry<Finding>, adoption: Adoption,
  duty: Assignment, basis: Basis, graph: Pin, expected: ProofRule, after?: number) {
  const proof = read<Assessment>(tx, pin, 'lesson-assessment');
  const assessment = proof?.payload;
  if (!proof || !assessment?.satisfied || !same(proof.graph, graph) ||
      !recordAt(proof, after === undefined ? finding.recordedAt : finding.effectiveAt) ||
      (after !== undefined && proof.effectiveAt <= after)) return false;
  const { requirement, proof: claim } = assessment;
  const assurance = row.method === 'justified-departure' || (row.method === 'alias-check' && adoption.level === 'consider')
    ? 'consideration' : 'inspection';
  const required: Requirement = { ...expected, assurance, duty: row.duty, responsible: duty.appointment,
    basis, purpose: duty.purpose, operation: 'approve' };
  return same(proof.authority, adoption.conditions.mandate) && assessment.actor === finding.issuer &&
    proof.issuer === assessment.actor && assessment.attempt === finding.payload.attempt &&
    assessment.appointment === duty.appointment && isDeepStrictEqual(requirement, required) &&
    claim.requirement === requirement.id && claim.revision === requirement.revision &&
    pin.identity === assessment.proofRevision && claim.level === requirement.level &&
    finding.payload.evidence.some(item => same(item, requirement.material)) &&
    requirement.material.namespace !== undefined &&
    resourceKey(claim.reference) === resourceKey({ ...requirement.material, namespace: requirement.material.namespace }) &&
    (assurance !== 'consideration' || (validText(claim.disposition?.effect) && validText(claim.disposition?.reason)));
}

function relianceCurrent(tx: Transaction, adoption: Adoption, graph: Pin, evidence: readonly Pin[],
  protectedGraphs: readonly Pin[], now: number) {
  const head = tx.adoptionHead?.(adoption);
  if (!head || !same(head.adoption.pin, adoption.pin) || head.suspended ||
      !active(adoption.period, now) || !tx.adoptionSuspended) return false;
  for (const work of [adoption.graph, graph, ...protectedGraphs]) {
    if (tx.adoptionSuspended(adoption, work, evidence)) return false;
  }
  return true;
}

type Prepared = Readonly<{ entries: readonly Entry[]; protectedBasis: Basis }> | Readonly<{ kind: 'stale' }> | undefined;

function prepare(tx: Transaction, access: Access, op: Operation<Certification>, grant: CertificationAccess): Prepared {
  const { payload: row, target, basis, owner } = op;
  const { now, graph, authority, assurance } = grant;
  const dutyRecord = assignment(tx, row.duty, now);
  const policyRecord = read<Policy>(tx, row.policy, 'certification-policy');
  const finding = read<Finding>(tx, row.finding, 'finding');
  const storedAdoption = dutyRecord && read<Adoption>(tx, dutyRecord.payload.adoption, 'adoption');
  const useRecord = read<Use>(tx, row.use, 'lesson-use');
  if (!dutyRecord || !policyRecord || !finding || !storedAdoption || !useRecord || !assurance ||
      !bounded(assurance.workGraphs) || assurance.workGraphs.some(pin => pin.context !== access.context) ||
      !grant.review || !same(grant.review, row.review) || !methods.has(row.method) || !sameBasis(row.basis, basis) || !bounded(row.proofs) ||
      ![row.finding, row.use, row.policy, row.review, ...row.proofs, ...(row.procedure ? [row.procedure] : [])]
        .every(pin => pin.context === access.context) ||
      tx.certification?.disposition(row.duty)) return;
  const { payload: duty } = dutyRecord;
  const { payload: policy } = policyRecord;
  const { payload: f } = finding;
  const { payload: adoption } = storedAdoption;
  const { payload: use } = useRecord;
  const visible = scope(tx, target, 'visible', policy.visibleScopes, basis, row.policy);
  if (visible.kind !== 'complete') return visible.kind === 'stale' ? { kind: 'stale' } : undefined;
  const protectedScope = scope(tx, target, 'protected', [...policy.visibleScopes, ...policy.protectedScopes], basis, row.policy);
  if (protectedScope.kind !== 'complete' ||
      !visible.members.every(member => protectedScope.members.some(pin => same(pin, member)))) return;
  const current = tx.adoptionScope?.(adoption);
  if (duty.programme !== access.programme || duty.purpose !== access.purpose || policy.purpose !== access.purpose ||
      !same(duty.policy, row.policy) || !same(policy.criterion, duty.criterion) ||
      !recordAt(policyRecord, dutyRecord.effectiveAt) ||
      !same(f.duty, row.duty) || !same(f.subject, duty.subject) || f.purpose !== access.purpose ||
      f.method !== row.method || !sameBasis(f.basis, basis) || f.appointment !== duty.appointment ||
      !validText(f.attempt) || finding.issuer !== duty.analyst || !same(finding.authority, adoption.conditions.mandate) ||
      !same(finding.graph, dutyRecord.graph) || !recordAt(finding, now) || finding.recordedAt < dutyRecord.recordedAt ||
      !same(useRecord.authority, finding.authority) || !same(useRecord.graph, finding.graph) ||
      !same(use.work, finding.pin) || !same(use.adoption, adoption.pin) || !same(use.lesson, adoption.lesson) ||
      use.actor !== finding.issuer || use.source !== 'agent' || useRecord.issuer !== use.actor ||
      !recordAt(useRecord, now) || use.at !== useRecord.effectiveAt || use.at < finding.recordedAt ||
      !recordAt(storedAdoption, use.at) || !same(storedAdoption.pin, adoption.pin) ||
      !same(storedAdoption.graph, adoption.graph) || !same(storedAdoption.authority, adoption.authority) ||
      !current || continuity(adoption, current.conditions) !== 'eligible' || adoption.purpose !== access.purpose ||
      !releaseCovers(tx, adoption, now, { ...current.audience, programme: access.programme }) ||
      !bounded(f.evidence) || !bounded(use.evidence) || !f.evidence.length ||
      !isDeepStrictEqual(keys(f.evidence).sort(), keys(use.evidence).sort()) ||
      !f.evidence.every(item => visible.members.some(pin => same(item, pin)))) return;

  const evidence = useEvidence(use.evidence, pin => tx.read(pin));
  if (!evidence) return;
  if (underReview(tx, finding.pin)) return;

  if (row.method === 'alias-check') {
    if (use.relationship !== 'relied-upon' ||
        !relianceCurrent(tx, adoption, finding.graph, evidence, assurance.workGraphs, now)) return;
  } else if (use.relationship !== 'rejected') return;

  let proofAfter: number | undefined;
  if (row.method === 'contract-trace') {
    const original = duty.originalFinding && read<Finding>(tx, duty.originalFinding, 'finding');
    const contract = policy.trace && read<{ subject: Pin }>(tx, policy.trace.contract, 'authoritative-contract');
    if (!original || !recordAt(original, finding.effectiveAt) || !f.revises || !same(f.revises, original.pin) ||
        (dutyRecord.tag !== 'impact-review-obligation' && !same(original.payload.duty, row.duty)) ||
        !same(original.payload.subject, duty.subject) ||
        !contract || !recordAt(contract, finding.recordedAt) || !same(contract.payload.subject, duty.subject) ||
        !f.evidence.some(pin => same(pin, contract.pin))) return;
    proofAfter = original.recordedAt;
  }

  if (row.method === 'justified-departure' && !['consider', 'presumptive'].includes(adoption.level)) return;
  if (row.method === 'exception') {
    if (adoption.level !== 'mandatory' || !row.procedure ||
        !reviewQualifies(tx, row.procedure, 'approve-exception', access, op, finding, duty, basis, f.evidence, now, graph)) return;
  } else if (row.procedure) return;

  const needsProof = row.method === 'contract-trace' || row.method === 'justified-departure' ||
    (row.method === 'alias-check' && ['consider', 'presumptive', 'mandatory'].includes(adoption.level));
  const required = policy.proofs[row.method];
  if ((needsProof && (!required || row.proofs.length !== 1)) ||
      (row.method === 'contract-trace' && (!required || !policy.trace || !same(required.material, policy.trace.contract))) ||
      row.proofs.some(pin => !required || !proofQualifies(tx, pin, row, finding, adoption, duty, basis, finding.graph, required, proofAfter)) ||
      !reviewQualifies(tx, row.review, 'assess', access, op, finding, duty, basis, visible.members, now, graph) ||
      !reviewQualifies(tx, assurance.review, 'protected-assess', access, op, finding, duty,
        protectedScope.basis, protectedScope.members, now, assurance.graph)) return;
  const protectedReview = tx.read(assurance.review);
  if (!protectedReview || !same(protectedReview.authority, assurance.authority) ||
      same(assurance.graph, graph) || ![assurance.pin, assurance.graph, assurance.review, assurance.authority]
        .every(pin => pin.context === access.context)) return;

  return { protectedBasis: protectedScope.basis, entries: [
    { tag: dutyRecord.tag === 'impact-review-obligation' ? 'review-reaffirmation' : 'certification',
      pin: target, graph, issuer: owner, authority, effectiveAt: now, recordedAt: now, payload: row },
    { tag: 'certification-assurance', protected: true, pin: assurance.pin, graph: assurance.graph, issuer: owner,
      authority: assurance.authority, effectiveAt: now, recordedAt: now,
      payload: { certification: target, basis: protectedScope.basis, review: assurance.review, workGraphs: assurance.workGraphs } },
  ] };
}

export function certify(store: Store, access: Access, op: Operation<Certification>): Result {
  try {
    let prepared: Prepared;
    const evaluate = (tx: Transaction, operation: Operation<Certification>) => {
      const grant = permitted(tx, access, operation, 'certify');
      try {
        return grant && prepare(tx, access, operation, grant);
      } catch {
        return undefined;
      }
    };
    return commit(store, access, op, (tx, operation) => {
      prepared = evaluate(tx, operation);
      return prepared && ('kind' in prepared ? prepared : prepared.entries);
    },
      (tx, caller, operation) => !!permitted(tx, caller, operation, 'certify'),
      (tx, operation) => {
        const checked = evaluate(tx, operation);
        if (checked && 'kind' in checked) return checked;
        const final = tx.certification?.scopeBasis(operation.target, 'protected');
        return final && checked && sameBasis(checked.protectedBasis, final) && isDeepStrictEqual(prepared, checked)
          ? undefined : { kind: 'pending' };
      });
  } catch {
    return { kind: 'denied' };
  }
}

function underReview(tx: Transaction, finding: Pin): boolean {
  const obligation = tx.certification?.reviewFor(finding);
  return obligation !== undefined && !tx.certification?.disposition(obligation.pin);
}

// A suspension can already apply before the Curator reaches this finding.
// Look up the original protected scope privately, without relying on the
// certifier still being appointed or disclosing the hold to the caller.
function qualifiesForClosure(tx: Transaction, decision: Entry<Certification>, now: number) {
  const { finding, method, use } = decision.payload;
  if (underReview(tx, finding)) return false;
  if (method !== 'alias-check') return true;
  const record = read<Use>(tx, use, 'lesson-use');
  const graphs = tx.certification?.protectedWorkGraphs(decision.pin);
  if (!record || !same(record.payload.work, finding) || record.payload.relationship !== 'relied-upon' ||
      !graphs || !bounded(graphs)) return false;
  const adoption = read<Adoption>(tx, record.payload.adoption, 'adoption')?.payload;
  const evidence = useEvidence(record.payload.evidence, pin => tx.read(pin));
  return adoption && evidence && relianceCurrent(tx, adoption, record.graph, evidence, graphs, now);
}

export function dispose(store: Store, access: Access, op: Operation<Disposition>): Result {
  try {
    return commit(store, access, op, (tx, operation) => {
      const grant = permitted(tx, access, operation, 'dispose');
      const { duty, originalAuthority, qualifyingDecision, disposition } = operation.payload;
      if (!grant || tx.certification?.disposition(duty)) return undefined;
      const dutyRecord = assignment(tx, duty, grant.now);
      const decision = read<Certification>(tx, qualifyingDecision,
        dutyRecord?.tag === 'impact-review-obligation' ? 'review-reaffirmation' : 'certification');
      if (!dutyRecord || !decision || !recordAt(decision, grant.now) || !same(decision.payload.duty, duty) ||
          decision.recordedAt < dutyRecord.recordedAt || !same(decision.payload.policy, dutyRecord.payload.policy) ||
          !same(dutyRecord.authority, originalAuthority) || disposition.originalDecision !== pinKey(originalAuthority) ||
          disposition.actor !== access.actor || disposition.ref !== pinKey(operation.target) ||
          disposition.action !== 'close' || disposition.acceptance !== undefined ||
          !qualifiesForClosure(tx, decision, grant.now) ||
          dutyRecord.payload.programme !== access.programme || dutyRecord.payload.purpose !== access.purpose) return undefined;
      return [{ tag: 'duty-disposition', pin: operation.target, graph: grant.graph, issuer: access.actor,
        authority: grant.authority, effectiveAt: grant.now, recordedAt: grant.now, payload: operation.payload }];
    }, (tx, caller, operation) => !!permitted(tx, caller, operation, 'dispose'), (tx, operation) => {
      const decision = tx.read(operation.payload.qualifyingDecision) as Entry<Certification> | undefined;
      const grant = permitted(tx, access, operation, 'dispose');
      return grant && decision && qualifiesForClosure(tx, decision, grant.now) ? undefined : { kind: 'pending' };
    });
  } catch {
    return { kind: 'denied' };
  }
}

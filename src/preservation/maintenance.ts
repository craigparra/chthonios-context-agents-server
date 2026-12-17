import { isDeepStrictEqual } from 'node:util';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import type { Basis } from '../retrieval/basis.ts';
import { requirementFor, type Attachment } from './commitment.ts';
import { apply, boundedRequest, type Change, type Result, type Store, type Transaction } from './operations.ts';
import { protect, validReasons, type Evidence, type Requirement } from './protection.ts';

export type Work = Readonly<{
  pin: Pin; attachment: Pin; action: 'archive' | 'check'; due: number; cycle: number; version: number;
  adverse?: Readonly<{ pin: Pin; at: number }>;
}>;

type Judgement = Omit<Evidence['assessment'], 'requirement'>;
export type Check = Readonly<{
  tag: 'check'; pin: Pin; work: Work; issuer: string; authority: Pin; at: number;
  basis: Readonly<{ snapshot: Basis; requirement: Pin; assessment: Pin; coverage: Pin; policy: Pin }>;
  renewal?: Judgement; result: 'verified' | 'failed'; reasons: readonly string[];
  remediation: Readonly<{ open: boolean }>;
}>;

export interface Maintenance {
  page(access: Access, limit: number, cursor?: string): { rows: Work[]; next?: string } | undefined;
  checkpoint(access: Access, duty: Attachment): {
    requirement: Attachment['requirement']; operational: boolean; interval: number; reassessSince?: number;
    assessment: Evidence['assessment']; assessor: Evidence['assessor'];
  };
  destination(access: Access, location: Pin, provenance: Pin, boundary: string): Evidence['destination'];
  linked(attachment: Pin, source: Pin): boolean;
}

export function judgement(requirement: Requirement, duty: Attachment, facts: ReturnType<Maintenance['checkpoint']>,
    now: number, adverse: Work['adverse']) {
  const { reassessSince, assessment, assessor } = facts;
  if (!isDeepStrictEqual(facts.requirement, duty.requirement)) return;
  if (adverse && (assessment.at <= adverse.at || pinKey(assessment.pin) === pinKey(adverse.pin))) return;
  const original = { ...duty.assessment, requirement };
  if (reassessSince === undefined && isDeepStrictEqual(assessment, original)) {
    const { issuer, authority } = duty.assessment;
    // The original judgement was authorised at commitment.
    return { assessment: original, assessor: { issuer, authority, granted: true } };
  }
  const changed = reassessSince ?? duty.assessment.at;
  if (!Number.isFinite(changed) || !Number.isFinite(assessment.at) || assessment.at < changed ||
      assessment.at < duty.assessment.at || assessment.at > now ||
      pinKey(assessment.pin) === pinKey(duty.assessment.pin) || assessment.issuer !== duty.assessment.issuer ||
      pinKey(assessment.authority) !== pinKey(duty.assessment.authority) || assessor.granted !== true ||
      assessment.issuer !== assessor.issuer || pinKey(assessment.authority) !== pinKey(assessor.authority) ||
      !validReasons(assessment.reasons) ||
      !isDeepStrictEqual(assessment.requirement, requirement)) return;
  if (assessment.reconsideration) {
    const { subsequent, reassessed } = assessment.reconsideration;
    if (!boundedRequest(assessment.reconsideration) ||
        subsequent.perspective !== 'subsequent' || reassessed.perspective !== 'reassessed' ||
        !(duty.assessment.at <= subsequent.effectiveAt && subsequent.recordedAt <= reassessed.effectiveAt &&
          reassessed.recordedAt <= assessment.at) || reassessed.actor !== assessment.issuer ||
        pinKey(reassessed.authority) !== pinKey(assessment.authority)) return;
    for (const account of [subsequent, reassessed]) {
      if (!(account.effectiveAt <= account.recordedAt) || account.coverage.status !== 'complete' ||
          pinKey(account.proposal) !== pinKey(requirement.manifest.proposal) ||
          pinKey(account.policy) !== pinKey(requirement.policy) || pinKey(account.criterion) !== pinKey(requirement.criteria) ||
          account.purpose !== requirement.purpose || account.coverage.view?.actor !== account.actor) return;
      const covered = new Map(account.coverage.members.map(m => [pinKey(m.pin), m.digest]));
      const selected = new Set(account.evidence.map(m => pinKey(m.pin)));
      if (!account.evidence.every(m => covered.get(pinKey(m.pin)) === m.digest) ||
          ![...account.examined, ...account.required, ...account.additional].every(pin => selected.has(pinKey(pin)))) return;
    }
  }
  const { requirement: _, ...renewal } = assessment;
  return { assessment, assessor, renewal };
}

export function covered(tx: Transaction, access: Access, duty: Attachment, requirement: Requirement,
    review: NonNullable<ReturnType<typeof judgement>>) {
  const { maintenance } = tx;
  const { evidence } = requirement.manifest;
  if (!maintenance || !evidence.length || evidence.length !== duty.protection.length) return false;
  return evidence.every((member, i) => {
    const saved = duty.protection[i]!;
    const { source, boundary, location, provenance } = saved;
    if (pinKey(source) !== pinKey(member.pin) || member.digest !== saved.digest ||
        boundary !== requirement.boundary || saved.until < requirement.period.until ||
        !maintenance.linked(duty.pin, source)) return false;
    if (saved.kind === 'existing') {
      const material = tx.custody?.material(access, source, boundary);
      return material && protect(requirement, { ...material, ...review, member })?.kind === 'existing';
    }

    if (!location || !provenance) return false;
    const destination = maintenance.destination(access, location, provenance, boundary);
    if (!destination?.granted) return false;
    const copy = tx.read('inventory', location);
    const record = tx.read('records', provenance);
    if (copy?.tag !== 'retained' || record?.tag !== 'provenance' || copy.boundary !== boundary ||
        pinKey(copy.source) !== pinKey(source) || pinKey(copy.provenance.pin) !== pinKey(provenance)) return false;
    // Orders retains the whole revision. Verify its bytes against the
    // committed member digest even after the original has been pruned.
    return protect(requirement, {
      ...review, member, source: { pin: source, text: copy.text, granted: true },
      retention: { pin: source, boundary }, destination, provenance: record.provenance,
      copy: { location: copy.pin, text: copy.text, provenance: copy.provenance },
    })?.kind === 'copy';
  });
}

function assess(tx: Transaction, access: Access, work: Work, snapshot: Basis): Change | undefined {
  const { maintenance } = tx;
  const now = tx.now();
  const duty = tx.read('records', work.attachment);
  if (!maintenance || duty?.tag !== 'attachment' || work.due > now ||
      !isDeepStrictEqual(tx.read('work', work.pin), work) || duty.undertaking.custodian !== access.actor) return;
  const reservation = tx.read('reservations', duty.reservation);
  if (!reservation?.undertaking || pinKey(reservation.undertaking) !== pinKey(duty.undertaking.pin) ||
      pinKey(reservation.decision) !== pinKey(duty.decision)) return;
  const facts = maintenance.checkpoint(access, duty);
  const { interval, operational } = facts;
  if (operational !== true || !Number.isSafeInteger(interval) || interval <= 0) return;
  const requirement = requirementFor(tx, duty);
  if (!requirement || now < requirement.period.from || now >= requirement.period.until) return;
  const review = judgement(requirement, duty, facts, now, work.adverse);
  const verified = !!review && covered(tx, access, duty, requirement, review);
  const check: Check = {
    tag: 'check', pin: work.pin, work, issuer: access.actor, authority: duty.authority, at: now,
    basis: { snapshot, requirement: requirement.pin, coverage: duty.coverage, policy: requirement.policy,
      assessment: review?.assessment.pin ?? work.adverse?.pin ?? duty.assessment.pin },
    ...(review?.renewal && { renewal: review.renewal }),
    result: verified ? 'verified' : 'failed', remediation: { open: !verified },
    reasons: [!review ? 'Renewed Curator judgement required' :
      verified ? 'All required evidence verified' : 'Unable to verify continuing protection'],
  };
  // Verified placement leaves every shared location and reservation intact.
  // A failed archive must retry placement before switching to periodic checks.
  const version = work.version + 1;
  // Keep the latest adverse judgement with this attachment's work, even
  // after recovery. Restoring older terms must never reinstate that approval.
  const adverse = review?.renewal?.sufficient === false ? review.renewal : undefined;
  const next: Work = {
    ...work, pin: { ...work.pin, revision: String(version) }, action: verified ? 'check' : work.action,
    cycle: work.cycle + 1, version, due: verified ? now + interval : now,
    ...(adverse && { adverse: { pin: adverse.pin, at: adverse.at } }),
  };
  return { effect: check.pin, records: [check], work: next.due < requirement.period.until ? [next] : [] };
}

// A replacement reviewer follows the recorded check, never today's terms.
// Historical membership itself can disclose a restricted member.
export function readReconsideration(store: Store, access: Access, check: Pin) {
  if (!boundedRequest({ access, check }) || check.context !== access.context) return;
  return store.atomic(tx => {
    const allowed = (pin: Pin) => pin.context === access.context && tx.archive?.permitted(access, pin, 'read');
    if (!allowed(check)) return;
    const record = tx.read('records', check);
    if (record?.tag !== 'check' || !record.renewal?.reconsideration || !allowed(record.work.attachment) ||
        !allowed(record.renewal.pin)) return;
    const duty = tx.read('records', record.work.attachment);
    if (duty?.tag !== 'attachment' || !allowed(duty.decision)) return;
    const { subsequent, reassessed } = record.renewal.reconsideration;
    for (const account of [subsequent, reassessed]) {
      if (![account.proposal, account.policy, account.criterion, account.authority].every(allowed) ||
          (account.coverage.assurance && !allowed(account.coverage.assurance)) ||
          (account.coverage.criterion && !allowed(account.coverage.criterion)) ||
          !account.coverage.stamps.every(s => allowed(s.scope)) ||
          !account.coverage.members.every(m => allowed(m.pin))) return;
    }
    return structuredClone(record.renewal);
  });
}

export function maintain(store: Store, access: Access, work: Work): Result {
  if (!work || !access || !boundedRequest(work) || !boundedRequest(access)) return { kind: 'denied' };
  const caller = structuredClone(access);
  const hint = structuredClone(work);
  const owner = caller.actor;
  const target = hint.pin;
  try {
    pinKey(target);
  } catch {
    return { kind: 'denied' };
  }
  // Use the service's action and cycle for both paths. Bind the supplied
  // hint in full so conflicting retries cannot recover the saved receipt.
  const operation = store.atomic(tx => {
    if (!tx.authorised(caller, owner, target)) return;
    const prior = tx.read('records', target);
    const row = prior?.tag === 'check' ? prior.work : tx.read('work', target);
    const basis = prior?.tag === 'check' ? prior.basis.snapshot : tx.snapshot(target);
    if (!row?.action || !basis) return;
    const id = JSON.stringify([pinKey(row.attachment), row.action, row.cycle]);
    return { id, owner, target, basis, payload: hint };
  });
  if (!operation) return { kind: 'denied' };
  return apply(store, caller, operation, (tx, actor, op) => {
    try {
      return assess(tx, actor, op.payload, op.basis) ?? 'pending';
    } catch {
      return 'pending';
    }
  });
}

export function sweep(store: Store, access: Access, limit: number, cursor?: string):
    { results: Result[]; next?: string; partial: boolean } {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64 || !boundedRequest(access) ||
      (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 64))) return { results: [], partial: true };
  const caller = structuredClone(access);
  const page = store.atomic(tx => tx.maintenance?.page(caller, limit, cursor));
  if (!page) return { results: [], partial: true };
  const results = page.rows.map(row => maintain(store, caller, row));
  if (!store.atomic(tx => page.rows.every(row => tx.authorised(caller, caller.actor, row.pin, row.pin)))) {
    return { results: [], partial: true };
  }
  return { results, ...(page.next && { next: page.next }), partial: !!page.next || results.some(r => r.kind !== 'committed') };
}

import { createHash } from 'node:crypto';
import { resourceKey, validText, type ResourceRef } from '../execution/terms.ts';
import { pinKey, type Pin } from '../memory/policy.ts';
import { sameBasis, type Basis } from './basis.ts';
import type { Delivery, Level } from './disclosure.ts';
import type { Accepted, Handover } from './research.ts';

// Each material exception has its own requirement. The policy, not the
// submitting worker, identifies the affected material and its revision.
export type Requirement = Readonly<{
  id: string; revision: string; duty: Pin; responsible: string; basis: Basis;
  material: Pin; purpose: string; level: Level; passage?: string;
  operation: 'finding' | 'research' | 'recommend' | 'approve';
}> & (
  | Readonly<{ assurance: 'awareness' | 'inspection' | 'consideration' | 'independent' }>
  | Readonly<{ assurance: 'comparison'; requestId: string }>
);

export type Proof = Readonly<{
  requirement: string; revision: string; reference: ResourceRef; level: Level;
  passage?: string; observation?: string; significance?: string;
  disposition?: Readonly<{ effect: string; reason: string }>;
  citations: readonly ResourceRef[];
}>;

type Author = Readonly<{ actor: string; attempt: string; appointment: string }>;
type Confirmed = Pick<Delivery, 'ref' | 'pin' | 'level' | 'content'> &
  Readonly<{ actor: string; attempt: string; purpose: string }>;
export type Assessment =
  | Readonly<{ satisfied: false }>
  | Readonly<Author & {
      satisfied: true; requirement: Requirement; proof: Proof; proofRevision: string;
      comparison?: Readonly<{ performer: string; attempt: string; proofRevision: string }>;
    }>;

export type ProofRecord = Author & Readonly<{
  proof: Proof; deliveries: readonly Confirmed[];
  findings: readonly Readonly<{ handover: Handover; examination: Assessment }>[];
  mandate?: Accepted;
}>;

function verification(req: Requirement, record: ProofRecord): Assessment {
  const { proof, actor, attempt, appointment, mandate } = record;
  const { reference, citations, passage, disposition } = proof;
  const denied = { satisfied: false } as const;
  if (req.assurance === 'independent' || req.responsible !== appointment ||
      ![actor, attempt, appointment, req.id, req.revision, req.purpose].every(validText) ||
      req.id !== proof.requirement || req.revision !== proof.revision ||
      req.basis.context !== req.duty.context || req.basis.context !== req.material.context ||
      !sameBasis(req.basis, req.basis) || req.level !== proof.level) return denied;

  const confirmed = record.deliveries.filter(d => d.actor === actor && d.attempt === attempt &&
    d.purpose === req.purpose && d.ref.context === req.basis.context && d.pin.context === req.basis.context);
  const key = resourceKey(reference);
  let comparison;
  if (req.assurance === 'comparison') {
    // The custodian can cite a newly received, attributed report. The
    // underlying examination belongs to the researcher alone.
    const found = record.findings.find(f => resourceKey(f.handover.finding) === key);
    if (!found || !mandate || mandate.question.requestId !== req.requestId ||
        mandate.mandate.parent.recipient !== appointment || !citations.length ||
        !citations.every(c => resourceKey(c) === key)) return denied;
    const { handover, examination } = found;
    const { run } = mandate.mandate;
    if (!examination.satisfied || examination.requirement.assurance !== 'inspection' ||
        handover.status !== 'complete' || handover.request !== req.requestId ||
        handover.performer !== run.appointment || run.context !== req.basis.context ||
        examination.appointment !== run.appointment || examination.actor !== run.actor ||
        examination.attempt !== run.attempt || examination.requirement.id !== req.id ||
        examination.requirement.revision !== req.revision ||
        !sameBasis(examination.requirement.basis, req.basis) ||
        pinKey(examination.requirement.material) !== pinKey(req.material) ||
        !handover.citations.some(c => resourceKey(c) === resourceKey(examination.proof.reference))) return denied;
    comparison = { performer: run.appointment, attempt: run.attempt, proofRevision: examination.proofRevision };
  } else {
    const item = confirmed.find(d => resourceKey(d.ref) === key && d.level === req.level &&
      pinKey(d.pin) === pinKey(req.material));
    if (!item || !citations.every(c => confirmed.some(d => resourceKey(c) === resourceKey(d.ref)))) return denied;
    if (req.assurance !== 'awareness') {
      if ((item.level !== 'inspection' && item.level !== 'source') ||
          !validText(passage) || !item.content.includes(passage) ||
          (req.passage !== undefined && req.passage !== passage) ||
          !validText(proof.observation) || !validText(proof.significance) ||
          !citations.some(c => resourceKey(c) === key)) return denied;
      if (req.assurance === 'consideration' &&
          (!validText(disposition?.effect) || !validText(disposition?.reason))) return denied;
    }
  }
  const proofRevision = createHash('sha256').update(JSON.stringify([actor, appointment, attempt, proof])).digest('hex');
  return structuredClone({ satisfied: true, requirement: req, proof, proofRevision, actor, appointment, attempt,
    ...(comparison && { comparison }) });
}

export function assess(req: Requirement, record: ProofRecord): Assessment {
  try {
    return verification(req, record);
  } catch {
    return { satisfied: false };
  }
}

const responses = ['inform', 'notify', 'reconsider', 'suspend', 'invalidate'] as const;
export type ResponsePolicy = typeof responses[number];
export type ChangeNotice = Readonly<{
  requirement: string; revision: string; basis: Basis; response: ResponsePolicy;
}>;

export function interrupt(changes: readonly ChangeNotice[]): ResponsePolicy {
  return responses.findLast(response => changes.some(c => c.response === response)) ?? 'inform';
}

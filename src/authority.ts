import type { Appointment, Change, Definition, Request, Revision } from './identity.ts';

type ProgrammeWork = Pick<Definition, 'programme' | 'goalRevision' | 'inputs' | 'tools' | 'term' | 'budget' | 'delegation'> & {
  ref: string;
  issuer: string;
  recipient: string;
  mandate: string;
};

// The term is exclusive. The recipient of a commission is an appointment ID.
export type Commission = Readonly<ProgrammeWork & { grant: string }>;
export type ProgrammeGrant = Readonly<ProgrammeWork & { parent?: string }>;

export type Query = { actor: string; context: string; target: string } & (
  | { action: 'appoint'; request: Request; revision: Revision }
  | { action: 'define'; proposal: Definition }
  | { action: 'read' }
  | { action: 'review'; programme: string; item: string }
  | { action: 'change'; current: Appointment; change: Change }
  | { action: 'start'; current: Appointment; principal: string; commission: string }
);

export type Evidence = Readonly<{
  id: string;
  actor: string;
  action: 'appoint' | 'define' | 'read' | 'review' | 'start' | Change['action'];
  target: string;
  authority: string;
  ruleRevision: string;
  reason: string;
  effectiveTime: number;
  order: number;
  programme?: string;
  assignment?: Readonly<{ programme: string; commission: string; mandate: string }>;
  review?: Readonly<{ programme: string; item: string; mandate: string }>;
}>;

export type Permit = { version: number; evidence: Evidence };

export interface Policy {
  check(query: Query): Permit | undefined;
  commission(context: string, ref: string): Commission | undefined;
}

export function checkPermit(policy: Policy, query: Query): Permit | undefined {
  const permit = policy.check(structuredClone(query));
  if (!permit) return undefined;
  const { evidence, version } = permit;
  const action = query.action === 'change' ? query.change.action : query.action;
  const decision =
    query.action === 'change' ? query.change.decision :
    query.action === 'appoint' ? query.request.decision :
    query.action === 'define' ? query.proposal.grant :
    query.action === 'start' ? query.commission :
    undefined;
  if (
    !evidence ||
    evidence.actor !== query.actor ||
    evidence.action !== action ||
    evidence.target !== query.target ||
    (decision !== undefined && evidence.id !== decision) ||
    [evidence.id, evidence.authority, evidence.ruleRevision, evidence.reason].some(
      (value) => typeof value !== 'string' || !value.trim() || !value.isWellFormed(),
    ) ||
    !Number.isFinite(evidence.effectiveTime) ||
    (query.action === 'appoint' && evidence.programme !== query.request.programme) ||
    (query.action === 'review' && (
      evidence.review?.programme !== query.programme || evidence.review.item !== query.item ||
      typeof evidence.review.mandate !== 'string' || !evidence.review.mandate.trim() ||
      !evidence.review.mandate.isWellFormed()
    )) ||
    !Number.isSafeInteger(evidence.order) || evidence.order < 0 ||
    !Number.isSafeInteger(version) || version < 0
  ) {
    return undefined;
  }
  return structuredClone(permit);
}

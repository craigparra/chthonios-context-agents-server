import type { Appointment, Change, Definition, DutyDisposition, Request, Revision, TerminalOutcome } from './identity.ts';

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
  | { action: 'review' | 'dispose'; programme: string; item: string }
  | { action: 'disposition' | 'accept'; programme: string; item: string; mandate: string; disposition: DutyDisposition }
  | { action: 'outcome'; current: Appointment; ref: string }
  | { action: 'change'; current: Appointment; change: Change }
  | { action: 'start'; current: Appointment; principal: string; commission: string; additional?: number }
);

export type Evidence = Readonly<{
  id: string;
  actor: string;
  action: Exclude<Query['action'], 'change'> | Change['action'];
  target: string;
  authority: string;
  ruleRevision: string;
  reason: string;
  effectiveTime: number;
  order: number;
  programme?: string;
  assignment?: Readonly<{ programme: string; commission: string; mandate: string }>;
  outcome?: TerminalOutcome;
  review?: Readonly<{ programme: string; item: string; mandate: string }>;
  disposition?: Readonly<{ programme: string; item: string; mandate: string }>;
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
    query.action === 'outcome' ? query.ref :
    query.action === 'disposition' ? query.disposition.ref :
    query.action === 'accept' ? query.disposition.acceptance?.decision :
    undefined;
  const disposition = query.action === 'dispose' || query.action === 'disposition' || query.action === 'accept';
  const scope = query.action === 'review' ? evidence?.review : disposition ? evidence?.disposition : undefined;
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
    ((query.action === 'review' || disposition) && (
      scope?.programme !== query.programme || scope.item !== query.item ||
      typeof scope.mandate !== 'string' || !scope.mandate.trim() || !scope.mandate.isWellFormed()
    )) ||
    ((query.action === 'disposition' || query.action === 'accept') && scope?.mandate !== query.mandate) ||
    !Number.isSafeInteger(evidence.order) || evidence.order < 0 ||
    !Number.isSafeInteger(version) || version < 0
  ) {
    return undefined;
  }
  return structuredClone(permit);
}

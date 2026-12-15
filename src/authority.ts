import type { Appointment, Change, Definition, Request, Revision } from './identity.ts';

export type Query = { actor: string; context: string; target: string } & (
  | { action: 'appoint'; request: Request; revision: Revision }
  | { action: 'define'; proposal: Definition }
  | { action: 'read' }
  | { action: 'change'; current: Appointment; change: Change }
  | { action: 'start'; current: Appointment; principal: string; commission: string }
);

export type Evidence = Readonly<{
  id: string;
  actor: string;
  action: 'appoint' | 'define' | 'read' | 'start' | Change['action'];
  target: string;
  authority: string;
  ruleRevision: string;
  reason: string;
  effectiveTime: number;
  order: number;
}>;

export type Permit = { version: number; evidence: Evidence };

export interface Policy {
  check(query: Query): Permit | undefined;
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
    !Number.isSafeInteger(evidence.order) || evidence.order < 0 ||
    !Number.isSafeInteger(version) || version < 0
  ) {
    return undefined;
  }
  return structuredClone(permit);
}

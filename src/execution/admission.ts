import type { Evidence } from '../authority.ts';
import type { Journal, Snapshot } from './journal.ts';
import type { Limits } from './terms.ts';

export type AttemptKey = { context: string; attempt: string };
export type Run = AttemptKey & { actor: string; appointment: string; commission: string };

export type Start = Run & {
  principal: string;
  performer: string;
  programme: string;
  goalRevision: string;
  generation: number;
  version: number;
  evidence: Evidence;
  classRevision: string;
  personaRevision: string;
  termsRevision: string;
  policyRevisions: readonly string[];
  runtime: string;
  limits: Limits;
  chain: readonly string[];
  reserved: number;
  startedAt: number;
};

export type { Snapshot };

// Both tokens are service-issued capabilities. No client-supplied fields are authoritative.
export type Proposal = { readonly proposal: symbol };
export type Handle = { readonly owner: symbol };
export type Admission =
  | { kind: 'created'; handle: Handle; snapshot: Snapshot }
  | { kind: 'existing'; snapshot: Snapshot }
  | { kind: 'denied'; reason: string };

export interface ExecutionService extends Journal {
  prepare(request: Run): Promise<Proposal>;
  claim(proposal: Proposal): Admission;
}

export async function admit(service: ExecutionService, request: Run): Promise<Admission> {
  return service.claim(await service.prepare(request));
}

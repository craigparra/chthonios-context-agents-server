import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Commission } from '../authority.ts';
import type { Handle, Run, Snapshot, Start } from '../execution/admission.ts';
import { resourceKey, validTerms, validText, type ExecutionPolicy, type ResourceRef, type Terms } from '../execution/terms.ts';
import type { Gap } from './disclosure.ts';
import type { Allocation } from './funding.ts';

export type Question = Readonly<{
  requestId: string; question: string; scope: string; deliverable: string; deadline: number; maximum: number;
}>;
export type ResearchReceipt = Readonly<{ kind: 'receipt'; id: string }>;
export type Handover = Readonly<{
  kind: 'handover'; request: string; performer: string; finding: ResourceRef; answer: string;
  citations: readonly ResourceRef[]; limitations: readonly string[]; status: 'complete';
}>;

// The service selects both the narrow mandate and its recipient. The caller
// can neither supply a principal nor choose accounts to debit.
export type Mandate = Readonly<{
  parent: Commission; child: Commission; run: Run; generation: number; classRevision: string;
  scope: string; deliverable: string; terms: Terms; policies: readonly ExecutionPolicy[];
}>;
export type Accepted = Readonly<{
  question: Question; mandate: Mandate; receipt: ResearchReceipt;
}>;
export interface ResearchStore {
  // Check and commit in one synchronous transaction, including retry recovery.
  issueResearch(handle: Handle, question: Question): ResearchReceipt | undefined;
  // Check both mandates and all disclosure dependencies before projection.
  readResearch(handle: Handle, requestId: string): Handover | undefined;
}

const gap = Object.freeze({ kind: 'gap' } as const);

export function researchKey(start: Start, id: string) {
  return JSON.stringify([start.context, start.appointment, start.commission, id]);
}

export function authorised(start: Start, q: Question, mandate: Mandate, now: number) {
  const { parent, child, run, terms, policies } = mandate;
  return [q.requestId, q.question, q.scope, q.deliverable].every(validText) &&
    q.scope === mandate.scope && q.deliverable === mandate.deliverable &&
    q.maximum === child.budget && q.maximum === terms.cap && q.deadline === terms.deadline &&
    q.deadline <= start.limits.deadline && terms.attempts === 1 && terms.retrieval === true &&
    validTerms(start.context, child, terms, policies, now) && policies.every(p => p.retrieval) &&
    start.appointment === parent.recipient && start.commission === parent.ref && parent.delegation &&
    child.recipient === run.appointment && run.commission === child.ref && run.context === start.context &&
    child.recipient !== parent.recipient && !child.delegation && parent.grant === child.grant &&
    child.programme === start.programme && child.goalRevision === start.goalRevision &&
    child.mandate === start.evidence.authority && child.issuer === parent.issuer;
}

export function researchPlans(start: Start, q: Question, child: Commission, used: number): Allocation[] {
  const key = researchKey(start, q.requestId);
  const common = { context: start.context, chain: start.chain.slice(1) };
  const plans: Allocation[] = [];
  for (let i = used; i < start.limits.attempts; i++) {
    plans.push({ ...common, requestKey: JSON.stringify([key, i]), beneficiary: start.commission,
      purpose: 'start', ceiling: start.limits.cap, expiry: start.limits.deadline });
  }
  return [...plans, { ...common, requestKey: key, beneficiary: child.ref,
    purpose: 'research', ceiling: q.maximum, expiry: q.deadline }];
}

export function commission(store: ResearchStore, handle: Handle, q: Question): ResearchReceipt | Gap {
  try {
    return structuredClone(store.issueResearch(handle, structuredClone(q)) ?? gap);
  } catch {
    return gap;
  }
}

export function handover(store: ResearchStore, handle: Handle, id: string): Handover | Gap {
  try {
    return structuredClone(store.readResearch(handle, id) ?? gap);
  } catch {
    return gap;
  }
}

// Validate before the service records any dependencies for the recipient.
export function projectHandover(id: string, accepted: Accepted, snapshot: Snapshot): Handover | Gap {
  const { question, mandate } = accepted;
  const { start, status, finish, actions, invalidated } = snapshot;
  const { run, generation, classRevision, terms, policies } = mandate;
  if (question.requestId !== id || invalidated || status !== 'succeeded' || finish?.status !== 'succeeded' ||
      start.context !== run.context || start.attempt !== run.attempt || start.commission !== run.commission ||
      start.actor !== run.actor || start.appointment !== run.appointment || finish.performer !== run.appointment ||
      start.generation !== generation || start.classRevision !== classRevision || start.termsRevision !== terms.revision ||
      !isDeepStrictEqual(start.policyRevisions, policies.map(p => p.revision))) return gap;
  const { answer, evidence } = finish.result;
  const delivered = new Set(actions.flatMap(a =>
    a.reason === 'persona' || a.kind === 'loadSkill' ? [] : a.delivered ?? []).map(resourceKey));
  if (!validText(answer) || !evidence.length || !evidence.every(ref => delivered.has(resourceKey(ref)))) return gap;
  const reference = JSON.stringify([start.context, start.programme, start.attempt, 'finding']);
  const digest = createHash('sha256').update(JSON.stringify(finish.result)).digest('hex');
  if (!isDeepStrictEqual(finish.outputs, [{ reference, digest }])) return gap;
  const finding = { context: start.context, apiVersion: 'memory.chthonios.org/v1', namespace: 'findings',
    kind: 'Finding', name: reference, revision: digest };
  return structuredClone({
    kind: 'handover', request: id, performer: finish.performer, finding, answer, citations: evidence,
    limitations: [question.scope], status: 'complete',
  });
}

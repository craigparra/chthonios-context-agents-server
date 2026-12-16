import { accept, denied, inScope, matches, type Receipt } from './acceptance.ts';
import { assess, remedy, type AssessmentStore, type Basis } from './assessment.ts';
import { advance } from './formation.ts';
import { qualify, type Access, type Intent, type Pin } from './policy.ts';
import { settleFormation, verify } from './verification.ts';

export type Window = { from: number; until: number; limit: number; cursor?: string };
type Coverage = { covered?: Pick<Window, 'from' | 'until'>; cursor?: string; partial: boolean };
export type Page = Coverage & { scope: Access; results: readonly Receipt[] };
type Candidate = { occurrence: string } | { work: string };
export type Batch = Coverage & { candidates: readonly Candidate[] };
export type Work = { occurrence: string; group?: string } | { receipt: Receipt };
export type Facts = Basis & {
  commission?: { from: number; until: number; trigger: Pin; subject: Pin; mandate: Pin };
};

export interface ReconciliationStore extends AssessmentStore {
  authorisedScan(access: Access): boolean;
  occurrence(access: Access, id: string): Facts | undefined;
  scan(access: Access, window: Window): Batch;
  markPartial(access: Access, cursor: string): void;
  outstanding(access: Access, id: string): Work | undefined;
  track(access: Access, id: string): void;
  close(access: Access, id: string): void;
  disclose(access: Access, receipt: Receipt): boolean;
}

// Service principals are never supplied by the listener. Each operation
// still needs its own current grant on this exact act.
export function roles({ occurrence, procedure, scope }: Intent) {
  function role(actor: string, purpose: string): Access {
    return { actor, purpose, context: occurrence.source.context, programme: occurrence.programme, recipient: scope.owner };
  }
  return {
    executor: role(procedure.executor, 'formation'), verifier: role('memory-verifier', 'verification'),
    assessor: role('memory-assessor', 'assessment'), issuer: role('policy-service', 'commission'),
  };
}

export function instructions(facts: Facts) {
  const { occurrence, subject, commission } = facts;
  const { source, effectiveAt } = occurrence;
  if (!matches(source, subject) && (!commission || !matches(commission.trigger, source) ||
      !matches(commission.subject, subject) || !Number.isFinite(commission.from) ||
      !Number.isFinite(commission.until) || !(commission.from <= effectiveAt && effectiveAt < commission.until) ||
      facts.requirements.some(r => !matches(r.scope.mandate, commission.mandate)))) {
    return qualify({ ...facts, complete: false });
  }
  return qualify(facts);
}

type Visit = { receipt?: Receipt; done?: boolean; partial?: boolean };

function apply(store: ReconciliationStore, intent: Intent): Visit {
  const { assessor, issuer } = roles(intent);
  let assigned: Receipt | undefined;
  let form = false;
  let pending = false;
  for (const rule of intent.requirements) {
    const facts = store.facts(assessor, rule);
    const next = remedy(store, assessor, rule);
    if (next === 'reuse') {
      const candidate = facts.requirements[0]?.assessment?.candidate ?? denied();
      assess(store, assessor, rule, candidate);
      return {};
    }
    if (next === 'form') form = true;
    if (facts.assigned) assigned = facts.assigned;
    if (next !== 'wait') continue;
    pending = true;
    if (!facts.assigned || facts.disputed) return { partial: true };
    const history = store.verification(assessor, facts.assigned);
    if (history.settlement || history.verdicts.at(-1)?.result === 'failed') {
      // A negative or indeterminate decision remains visible. It cannot
      // trigger an automatic replacement or starve a sibling assessment.
      const prior = store.history(assessor, rule);
      const decision = assess(store, assessor, rule, facts.assigned);
      if (!prior.some(d => matches(d, decision))) return { receipt: assigned };
    } else return { receipt: assigned };
  }
  return form ? { receipt: accept(store, issuer, intent) } : { receipt: assigned, done: !pending, partial: pending };
}

// A scan token is no authority to discard unfinished work. Check the
// current assignment and evidence again when retiring a queue item.
export function completed(store: ReconciliationStore, access: Access, work: Work) {
  if ('receipt' in work) return !!store.verification(access, work.receipt).settlement;
  const facts = store.occurrence(access, work.occurrence) ?? denied();
  const intent = instructions(facts).intents.find(i => i.group === work.group);
  return !!intent && intent.requirements.every(r => remedy(store, roles(intent).assessor, r) === 'closed');
}

function resume(store: ReconciliationStore, access: Access, receipt: Receipt): Visit {
  const { state, intent } = store.activity(access, receipt);
  const { executor, verifier } = roles(intent);
  if (state === 'verified' || state === 'terminated') {
    const settled = !!store.verification(access, receipt).settlement || settleFormation(store, executor, receipt);
    return { receipt, done: settled, partial: !settled };
  }
  const step = advance(store, executor, receipt);
  if (step === 'ready') return { receipt, partial: verify(store, verifier, receipt)?.result !== 'verified' };
  return { receipt, partial: step === 'blocked' };
}

function visit(store: ReconciliationStore, access: Access, work: Work, listener = false): Visit[] {
  if ('receipt' in work) return [resume(store, access, work.receipt)];
  const facts = store.occurrence(access, work.occurrence);
  if (!facts || facts.occurrence.id !== work.occurrence || !inScope(access, facts.occurrence)) denied();
  const { intents, gaps } = instructions(facts);
  store.track(access, work.occurrence);
  const selected = intents.filter(i => !work.group || i.group === work.group);
  const visits: Visit[] = [];
  for (const intent of selected) {
    try {
      visits.push(apply(store, intent));
    } catch {
      visits.push({ partial: true });
    }
    if (!listener) break;
  }
  if (gaps.some(g => g.reason !== 'excluded' && (!work.group || g.group === work.group || !g.group))) {
    visits.push({ partial: true });
  }
  return visits;
}

function permitted(store: ReconciliationStore, access: Access, visits: Visit[]) {
  const receipts = new Map<string, Receipt>();
  for (const { receipt } of visits) {
    if (receipt && store.disclose(access, receipt)) receipts.set(receipt.request, receipt);
  }
  return [...receipts.values()];
}

export function observe(store: ReconciliationStore, access: Access, occurrenceId: string): readonly Receipt[] {
  try {
    return permitted(store, access, visit(store, access, { occurrence: occurrenceId }, true));
  } catch {
    return [];
  }
}

export function checkWindow({ from, until, limit }: Window) {
  if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until ||
      !Number.isSafeInteger(limit) || limit <= 0) denied();
}

export function reconcile(store: ReconciliationStore, access: Access, window: Window): Page {
  checkWindow(window);
  const { candidates, ...coverage } = store.scan(access, window);
  const visits: Visit[] = [];
  for (const candidate of candidates) {
    try {
      const item = 'work' in candidate ? store.outstanding(access, candidate.work) ?? denied() : candidate;
      const checks = visit(store, access, item);
      if ('work' in candidate && checks.every(c => c.done)) store.close(access, candidate.work);
      visits.push(...checks);
    } catch {
      visits.push({ partial: true });
    }
  }
  if (!store.authorisedScan(access)) return { scope: { ...access }, results: [], partial: true };
  const results = permitted(store, access, visits);
  const gap = visits.some(v => v.partial ||
    (v.receipt && !results.some(r => r.request === v.receipt!.request)));
  if (gap && coverage.cursor) store.markPartial(access, coverage.cursor);
  const partial = coverage.partial || gap;
  if (partial) delete coverage.covered;
  return { ...coverage, scope: { ...access }, partial, results };
}

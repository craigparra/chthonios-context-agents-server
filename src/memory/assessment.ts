import { isDeepStrictEqual } from 'node:util';
import { denied, matches, type Activity, type Receipt } from './acceptance.ts';
import { pinKey, qualify, type Access, type Facts as PolicyFacts, type Intent, type Pin, type Requirement } from './policy.ts';
import { availableInputs } from './profile.ts';
import { manifestFor, type Manifest, type Verdict, type VerificationStore } from './verification.ts';

type Interval = { from: number; until: number };
type Preservation = { pin: Pin; subject: Pin; intact: boolean };
type Rule = Requirement & {
  assessment?: {
    candidate?: Receipt; fallback?: boolean; replaces?: Receipt;
    claims?: number; assurance?: 'independent'; evidence?: Pin[]; preservation?: boolean;
  };
};
export type Basis = Omit<PolicyFacts, 'requirements'> & {
  requirements: Rule[]; interval?: Interval; preservation?: Preservation;
  duty?: { commitment: Pin; open: boolean };
};
export type AssessmentScope = Pick<Basis, 'occurrence' | 'subject'>;
export type Facts = Basis & {
  assessmentKey: string; assigned?: Receipt; disputed: boolean; replacement: 'none' | 'authorised' | 'blocked';
};
export type Determination = {
  assessmentKey: string; requirement: Rule; occurrence: Basis['occurrence']; subject: Pin; interval: Interval;
  activity: Receipt; manifest?: Manifest; verdict?: Verdict; preservation?: Preservation;
  assessor: string; authority: Access; at: number; custodian: string;
  reasons: string[]; result: 'satisfied' | 'unmet' | 'indeterminate';
};

export interface AssessmentStore extends VerificationStore {
  history(access: Access, requirement: Requirement, scope?: AssessmentScope): readonly Determination[];
  facts(access: Access, requirement: Requirement, scope?: AssessmentScope): Facts;
  recordAssessment(access: Access, decision: Determination, version: number): Determination;
}

export function sameRequirement(a: Requirement, b: Requirement) {
  return a.id === b.id && a.revision === b.revision && a.obligation === b.obligation &&
    a.perspective === b.perspective && matches(a.policy, b.policy);
}

// Include a previous assignment even if the proposed route, procedure or
// sharing identifier has changed. A new key alone cannot commission a retry.
function priorAct(rows: Iterable<Activity>, facts: Basis, rule: Requirement) {
  return Array.from(rows).findLast(({ intent, requirements }) =>
    intent.occurrence.programme === facts.occurrence.programme && intent.occurrence.id === facts.occurrence.id &&
    matches(intent.occurrence.source, facts.occurrence.source) && matches(intent.subject, facts.subject) &&
    requirements.some(r => sameRequirement(r, rule)));
}

function replacementStatus(rule: Rule, prior: Activity | undefined, intent: Intent | undefined,
    authorised: boolean): Facts['replacement'] {
  const link = rule.assessment?.replaces;
  if (!prior) return link ? 'blocked' : 'none';
  if (prior.requirements.some(r => matches(r, rule))) return 'none';
  if (!intent || !authorised || !matches(prior.receipt, link) || prior.intent.group === intent.group ||
      matches(prior.intent.scope.decision, rule.scope.decision) ||
      matches(prior.intent.funding.decision, rule.funding.decision) ||
      (prior.state !== 'verified' && prior.state !== 'terminated')) return 'blocked';
  return 'authorised';
}

// The adapter knows that a claim alone has no external effect. Publication
// either measures it or marks it uncertain before returning.
export function cancelUndispatched(row: Activity) {
  for (const step of row.steps) {
    if (step.cost === undefined && !step.uncertain) step.cost = 0;
  }
}

export function checkAssignment(store: AssessmentStore, access: Access, intent: Intent, facts: Basis,
    activities: Iterable<Activity>, occupied?: Activity) {
  const rows = Array.from(activities);
  const requirements = intent.requirements.filter(rule => {
    const previous = priorAct(rows, facts, rule);
    if (previous && previous === occupied) return true;
    const pinned = facts.requirements.find(r => matches(r, rule)) ?? denied();
    if (!previous && !rule.reuse && !pinned.assessment?.replaces) return true;
    const next = remedy(store, access, rule, facts);
    if (next === 'form') return true;
    // Compatibility was checked across the entire group. Reuse closes
    // only its own requirement and never transfers its assignment.
    if (!previous && rule.reuse && next === 'closed') return false;
    denied();
  });
  if (!requirements.length) denied();
  return { ...intent, requirements };
}

export function conflicting(intent: Intent, basis: Basis) {
  const { gaps, intents } = qualify(basis);
  return gaps.some(g => g.group === intent.group && ['conflict', 'disputed'].includes(g.reason)) ||
    intents.some(i => i.group === intent.group && i.binding !== intent.binding);
}

// An authorised confirmation settles just this slot. Do not infer renewed
// permission or coverage from the old acceptance.
export function confirmedBasis(row: Activity, basis: Basis): Basis {
  const requirements = basis.requirements.filter(rule => {
    const { intents, gaps } = qualify({ ...basis, requirements: [rule] });
    const sameGroup = [...intents, ...gaps].some(i => i.group === row.intent.group);
    return !sameGroup || row.requirements.some(r => matches(r, rule));
  });
  const confirmed = { ...basis, requirements };
  if (!qualify(confirmed).intents.some(i => i.binding === row.intent.binding &&
      row.requirements.every(r => i.requirements.some(rule => matches(rule, r))))) denied();
  return confirmed;
}

export type AssessmentAccess = {
  check(key: string, operation: 'assess' | 'replace'): boolean;
  funded(intent: Intent): boolean;
  read(request: string): Activity;
};
type Lookup = AssessmentAccess & { disputed(row: Activity): boolean; resolved(row: Activity): Basis };

export function assessmentFacts(basis: Basis, rule: Requirement, activities: Iterable<Activity>, lookup: Lookup): Facts {
  const { check, funded, read, disputed, resolved } = lookup;
  const prior = priorAct(activities, basis, rule);
  const original = prior?.requirements.some(r => matches(r, rule));
  const facts = prior && original && !disputed(prior) ? resolved(prior) : basis;
  const intent = qualify(facts).intents.find(i => i.requirements.some(r => matches(r, rule)));
  const key = intent?.key ?? prior?.intent.key;
  if (!key || !check(key, 'assess')) denied();
  const pinned = facts.requirements.find(r => matches(r, rule)) ?? denied();
  const assigned = original ? prior?.receipt : undefined;
  if (prior) read(prior.receipt.request);
  const { candidate, replaces } = pinned.assessment ?? {};
  const reuse = candidate && read(candidate.request);
  if (replaces) read(replaces.request);
  const frozen = !!((prior && disputed(prior)) || (!assigned && reuse && disputed(reuse)));
  const replacement = replacementStatus(pinned, prior, intent, !!intent && check(key, 'replace') && funded(intent));
  // Qualify against all instructions before projecting only the authorised rule.
  return structuredClone({ ...facts, complete: !!intent, requirements: [pinned],
    assessmentKey: key, assigned, disputed: frozen, replacement });
}

function qualified(facts: Facts, rule: Rule) {
  return !facts.disputed && qualify(facts).intents.some(i => i.requirements.some(r => matches(r, rule)));
}

function evaluate(store: AssessmentStore, access: Access, facts: Facts, rule: Rule, row: Activity): Determination {
  const { receipt, intent, state } = row;
  const { occurrence, subject, preservation, assigned } = facts;
  const { assessment: criteria = {} } = rule;
  if (!qualified(facts, rule) || facts.replacement !== 'none') denied();
  if (assigned ? !matches(receipt, assigned) || !row.requirements.some(r => matches(r, rule)) :
      !rule.reuse || !matches(receipt, criteria.candidate)) denied();

  const history = store.verification(access, receipt);
  const interval = facts.interval ?? { from: occurrence.effectiveAt, until: occurrence.effectiveAt + 1 };
  if (!Number.isFinite(interval.from) || !Number.isFinite(interval.until) || interval.from >= interval.until) denied();
  const manifest = history.manifests.at(-1);
  const verdict = history.verdicts.find(v => v.manifest === manifest?.version);
  const reasons: string[] = [];
  let result: Determination['result'] = 'unmet';
  if (state === 'terminated') reasons.push('terminated');
  else if (verdict?.result === 'failed') reasons.push('verification failed');
  else if (!manifest || !verdict || state !== 'verified') {
    reasons.push('verification pending');
    result = 'indeterminate';
  } else {
    // Recompute against the protected outputs, not a prior result alone.
    const outputs = store.outputs(access, receipt);
    const profile = store.profile(access, receipt);
    if (!availableInputs(row, profile)) {
      reasons.push('inputs unavailable');
      result = 'indeterminate';
    } else {
      try {
        const exact = manifestFor({ activity: row, history, outputs, profile }, verdict.authority);
        if (!isDeepStrictEqual(exact, manifest)) reasons.push('manifest mismatch');
      } catch {
        reasons.push('integrity');
      }
    }
    if (intent.origin !== 'policy' || !matches(subject, intent.subject)) reasons.push('subject');
    if (rule.scope.author !== intent.scope.author || rule.scope.owner !== intent.scope.owner ||
        !matches(rule.scope.graph, intent.scope.graph)) reasons.push('attribution');
    if (manifest.outputs.filter(o => o.role === 'claim').length < (criteria.claims ?? 0)) reasons.push('claims');
    if (rule.procedure.inputs.some(pin => !manifest.inputs.some(e => pinKey(e.pin) === pinKey(pin))) ||
        criteria.evidence?.some(pin => !manifest.evidence.some(e => pinKey(e.pin) === pinKey(pin)))) {
      reasons.push('evidence');
    }
    if ((criteria.assurance ?? rule.procedure.assurance) === 'independent' &&
        intent.procedure.assurance !== 'independent') reasons.push('assurance');
    if (criteria.preservation) {
      if (!preservation || !matches(preservation.subject, subject) || typeof preservation.intact !== 'boolean') {
        reasons.push('preservation unknown');
        result = 'indeterminate';
      } else if (!preservation.intact) reasons.push('preservation failed');
    }
    if (!reasons.length) {
      result = 'satisfied';
      reasons.push(assigned ? 'requirement met' : 'permitted reuse');
    }
  }
  return {
    assessmentKey: facts.assessmentKey, requirement: rule, occurrence, subject, interval,
    activity: receipt, manifest, verdict, preservation,
    assessor: access.actor, authority: access, at: history.now, custodian: rule.scope.custodian, reasons, result,
  };
}

export function determinationFor(store: AssessmentStore, access: Access, requirement: Requirement, row: Activity,
    scope?: AssessmentScope) {
  const facts = store.facts(access, requirement, scope);
  const rule = facts.requirements.find(r => matches(r, requirement)) ?? denied();
  const proposed = evaluate(store, access, facts, rule, row);
  return store.history(access, requirement, facts).find(d => matches(d,
    { ...proposed, at: d.at, assessor: d.assessor, authority: d.authority })) ?? proposed;
}

export function assess(store: AssessmentStore, access: Access, requirement: Requirement, receipt: Receipt,
    scope?: AssessmentScope): Determination {
  const row = store.activity(access, receipt);
  return store.recordAssessment(access, determinationFor(store, access, requirement, row, scope), row.version);
}

export function remedy(store: AssessmentStore, access: Access, requirement: Requirement,
    scope?: AssessmentScope): 'reuse' | 'form' | 'wait' | 'closed' {
  const facts = store.facts(access, requirement, scope);
  const rule = facts.requirements.find(r => matches(r, requirement));
  if (!rule || !qualified(facts, rule) || facts.replacement === 'blocked') return 'wait';
  if (facts.replacement === 'authorised') return 'form';
  const receipt = facts.assigned ?? rule.assessment?.candidate;
  if (!receipt) return rule.reuse ? 'wait' : 'form';
  if (!facts.assigned && !rule.reuse) return 'wait';
  const current = determinationFor(store, access, rule, store.activity(access, receipt), facts);
  if (!store.history(access, requirement, facts).some(d => matches(d, current))) return facts.assigned ? 'wait' : 'reuse';
  if (current.result === 'satisfied') return 'closed';
  if (!facts.assigned && current.result === 'unmet' && rule.assessment?.fallback) return 'form';
  return 'wait';
}

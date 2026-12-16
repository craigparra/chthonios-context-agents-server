import type { Start } from '../execution/admission.ts';
import { validText } from '../execution/terms.ts';

export type Pin = {
  context: string; apiVersion: string; namespace?: string; kind: string; name: string;
  identity: string; revision: string;
};
export type Access = {
  actor: string; context: string; programme: string; recipient: string; purpose: string;
};

type Trigger = 'duty-accepted' | 'succeeded' | 'failed';
export type Occurrence = {
  id: string; source: Pin; programme: string; trigger: Trigger | 'mutation';
  effectiveAt: number; recordedAt: number;
};

type Period = { from: number; until: number };
type Acceptance = Period & {
  commitment: Pin; recordedAt: number; mandate?: boolean; conditions?: boolean;
  reservation?: 'none-required' | { winner?: string }; operational: boolean; disputed: boolean;
};
type Scope = {
  participant: string; capacity: string; owner: string; graph: Pin; mandate: Pin; decision: Pin;
  principal: string; author: string; custodian: string;
};
type Procedure = {
  kind: 'record' | 'retain' | 'investigate'; pin: Pin; executor: string;
  criteria: Pin; constraints: string; assurance: 'routine' | 'independent';
  inputs: Pin[]; ceiling: number;
};
type Funding = { payer: string; decision: Pin };

export type Requirement = Period & {
  id: string; revision: string; policy: Pin; trigger: Trigger; obligation: string; perspective: string;
  share?: string; reuse: boolean; criteria: Pin; acceptance?: Acceptance;
  scope: Scope; procedure: Procedure; funding: Funding;
};
export type Facts = {
  commission?: Period & { trigger: Pin; subject: Pin; mandate: Pin };
  occurrence: Occurrence; subject: Pin; complete: boolean; authority: string; requirements: Requirement[];
};

type Coverage = 'covered' | 'excluded' | 'unknown' | 'disputed';
export type Gap = {
  authority: string; occurrence: Occurrence; group?: string; requirement?: Requirement;
  coverage: Coverage; reason: string;
};
export type Intent = Readonly<{
  origin: 'policy' | 'deliberate'; key: string; binding: string; group: string;
  occurrence: Occurrence; subject: Pin; scope: Scope; procedure: Procedure;
  funding: Funding; coverage: 'covered'; requirements: Requirement[];
}>;
export type Selection = { intents: Intent[]; gaps: Gap[] };

function fields(...values: string[]) {
  if (!values.every(validText)) throw Error('Invalid memory identity');
  return values;
}

function units(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid memory quantity');
  return n;
}

export function pinKey(pin: Pin): string {
  const { context, apiVersion, namespace, kind, name, identity, revision } = pin;
  fields(context, apiVersion, kind, name, identity, revision);
  if (namespace !== undefined) fields(namespace);
  return JSON.stringify([context, apiVersion, namespace ?? null, kind, name.toLowerCase(), identity, revision]);
}

export function deliberateKey(start: Start, requestId: string): string {
  const { context, programme, actor, principal, appointment, generation, commission, attempt } = start;
  return JSON.stringify(['deliberate', ...fields(context, programme, actor, principal, appointment),
    units(generation), ...fields(commission, attempt, requestId)]);
}

function active(period: Period, at: number) {
  if (!Number.isFinite(period.from) || !Number.isFinite(period.until) || period.from >= period.until) {
    throw Error('Invalid memory period');
  }
  return period.from <= at && at < period.until;
}

function coverage(rule: Requirement, at: number): Coverage {
  const a = rule.acceptance;
  if (!a) return 'unknown';
  if (a.disputed) return 'disputed';
  if (!a.commitment || !Number.isFinite(a.recordedAt)) return 'unknown';
  pinKey(a.commitment);
  if (!active(a, at) || a.mandate === false || a.conditions === false) return 'excluded';
  if (a.mandate !== true || a.conditions !== true) return 'unknown';
  if (a.reservation !== 'none-required') {
    if (!validText(a.reservation?.winner)) return 'unknown';
    if (a.reservation.winner !== rule.obligation) return 'excluded';
  }
  return 'covered';
}

// Group before comparing owner, procedure or funding. A disagreement must
// remain visible even if those values would produce different full keys.
function groupKey(occurrence: Occurrence, subject: Pin, rule: Requirement) {
  const { id, source, programme } = occurrence;
  const { participant, capacity } = rule.scope;
  fields(rule.id, rule.revision, rule.obligation, rule.perspective);
  const policy = pinKey(rule.policy);
  pinKey(rule.criteria);
  const slot = rule.share === undefined
    ? ['independent', policy, rule.id, rule.revision, rule.obligation, rule.perspective]
    : ['shared', ...fields(rule.share)];
  return JSON.stringify(['policy', ...fields(source.context, programme, id), pinKey(source), pinKey(subject),
    ...fields(participant, capacity), slot]);
}

function instructions(rule: Requirement) {
  const { scope: s, procedure: p, funding: f } = rule;
  const routing = [...fields(s.owner), pinKey(s.graph), pinKey(s.mandate), pinKey(p.pin)];
  const terms = [
    routing, pinKey(s.decision), ...fields(s.principal, s.author, s.custodian, p.kind, p.executor),
    p.inputs.map(pinKey), pinKey(p.criteria), ...fields(p.constraints, p.assurance, f.payer),
    units(p.ceiling), pinKey(f.decision),
  ];
  return { routing, terms };
}

function commissioned({ occurrence, subject, commission, requirements }: Facts) {
  const { source, effectiveAt } = occurrence;
  if (pinKey(source) === pinKey(subject)) return true;
  return commission && active(commission, effectiveAt) && pinKey(commission.trigger) === pinKey(source) &&
    pinKey(commission.subject) === pinKey(subject) &&
    requirements.every(r => pinKey(r.scope.mandate) === pinKey(commission.mandate));
}

function select(facts: Facts): Selection {
  const { occurrence, subject, complete, requirements, authority } = facts;
  const { trigger, effectiveAt, recordedAt } = occurrence;
  const intents: Intent[] = [];
  const gaps: Gap[] = [];
  if (!['duty-accepted', 'succeeded', 'failed'].includes(trigger)) return { intents, gaps };
  if (!complete || !commissioned(facts) || !Number.isFinite(effectiveAt) || !Number.isFinite(recordedAt)) {
    return { intents, gaps: [{ authority, occurrence, coverage: 'unknown', reason: 'incomplete' }] };
  }

  const groups = new Map<string, Requirement[]>();
  for (const rule of requirements) {
    if (rule.trigger !== trigger || !active(rule, effectiveAt)) continue;
    const group = groupKey(occurrence, subject, rule);
    const matches = groups.get(group) ?? [];
    matches.push(rule);
    groups.set(group, matches);
  }

  for (const [group, rules] of groups) {
    const matches: Requirement[] = [];
    let unresolved = false;
    for (const requirement of rules) {
      const result = coverage(requirement, effectiveAt);
      if (result === 'covered') {
        matches.push(requirement);
        if (requirement.acceptance!.operational) continue;
      }
      gaps.push({ authority, occurrence, group, requirement, coverage: result,
        reason: result === 'covered' ? 'capacity' : result });
      if (result !== 'excluded') unresolved = true;
    }
    const first = matches[0];
    if (!first) continue;
    const { routing, terms } = instructions(first);
    const agreed = JSON.stringify(terms);
    if (matches.some(rule => JSON.stringify(instructions(rule).terms) !== agreed)) {
      gaps.push({ authority, occurrence, group, coverage: 'covered', reason: 'conflict' });
      continue;
    }
    if (unresolved) continue;
    const key = JSON.stringify([group, routing]);
    const binding = JSON.stringify([group, trigger, effectiveAt, terms]);
    intents.push({
      origin: 'policy', key, binding, group, occurrence, subject, coverage: 'covered',
      scope: first.scope, procedure: first.procedure, funding: first.funding, requirements: matches,
    });
  }
  return { intents, gaps };
}

export function qualify(facts: Facts): Selection {
  const snapshot = structuredClone(facts);
  try {
    return select(snapshot);
  } catch {
    // Missing identity or malformed history cannot prove that a slot is free.
    const { authority, occurrence } = snapshot;
    return { intents: [], gaps: [{ authority, occurrence, coverage: 'unknown', reason: 'incomplete' }] };
  }
}

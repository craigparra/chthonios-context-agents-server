import { isDeepStrictEqual } from 'node:util';
import type { Ticket } from '../execution/journal.ts';
import type { Step } from './formation.ts';
import { pinKey, qualify, type Access, type Facts, type Gap, type Intent, type Occurrence, type Requirement } from './policy.ts';

export type Receipt = { request: string };
export type Activity = {
  receipt: Receipt; intent: Intent; acceptedAt: number; version: number;
  chain: string[]; ceiling: number; requirements: Requirement[];
  state: 'accepted' | 'forming' | 'verified' | 'terminated';
  formedAt?: number; outputRevisions?: Record<number, string>;
  steps: (Step & { cost?: number; uncertain?: boolean })[];
};

export interface AcceptanceStore {
  commit(access: Access, intent: Intent, ticket?: Ticket): Receipt;
  recover(access: Access, key: string): Receipt | undefined;
}

export function denied(): never {
  throw Error('Memory operation denied');
}

export function accept(store: AcceptanceStore, access: Access, intent: Intent, ticket?: Ticket): Receipt {
  if (intent.origin === 'deliberate' && !ticket) denied();
  return store.commit(access, intent, ticket);
}

// Compare every field, folding only resource names. Keep the service's spelling
// on the activity and retain the original snapshot when more rules attach.
function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (!value || typeof value !== 'object') return value;
  if ('apiVersion' in value && 'name' in value && typeof value.name === 'string') {
    return { ...value, name: value.name.toLowerCase() };
  }
  return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, comparable(field)]));
}

export function matches(a: unknown, b: unknown) {
  return isDeepStrictEqual(comparable(a), comparable(b));
}

function requirementKey(r: Requirement) {
  return JSON.stringify([pinKey(r.policy), r.id, r.revision, r.obligation, r.perspective]);
}

export function inScope(access: Access, occurrence: Occurrence): boolean {
  return access.context === occurrence.source.context && access.programme === occurrence.programme;
}

function sameTerms({ requirements: _a, ...a }: Intent, { requirements: _b, ...b }: Intent) {
  return matches(a, b);
}

export function policyIntent(access: Access, supplied: Intent, facts: Facts): Intent {
  if (!inScope(access, facts.occurrence)) denied();
  const current = qualify(facts).intents.find(intent => intent.key === supplied.key);
  if (!current) denied();
  const { requirements } = supplied;
  // A client can predate a compatible attachment. Always use the complete set
  // from history and reject a different or unsupported historical decision.
  if (!sameTerms(supplied, current) || !requirements.length ||
      requirements.some(rule => !current.requirements.some(r => matches(rule, r)))) denied();
  return current;
}

export function attachRequirements(intent: Intent, prior?: Activity): Requirement[] {
  if (prior && !sameTerms(intent, prior.intent)) denied();
  const byKey = new Map<string, Requirement>();
  for (const rule of [...(prior?.requirements ?? []), ...intent.requirements]) {
    const key = requirementKey(rule);
    const existing = byKey.get(key);
    if (!existing) byKey.set(key, rule);
    else if (!matches(existing, rule)) denied();
  }
  return [...byKey.values()];
}

export function fundingGaps(intent: Intent, authority: string): Gap[] {
  const { occurrence, group, coverage } = intent;
  return intent.requirements.map(requirement => ({
    authority, occurrence, group, coverage, requirement, reason: 'funding',
  }));
}

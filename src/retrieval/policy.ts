import type { Start } from '../execution/admission.ts';
import { resourceKey, validText, type ExecutionPolicy, type Terms } from '../execution/terms.ts';
import { pinKey, type Pin } from '../memory/policy.ts';

const levels = ['class', 'mandate', 'commission'] as const;
const routes = ['graph', 'property', 'temporal', 'association', 'semantic'] as const;
const ceilings = ['mandatory', 'candidates', 'pages', 'bytes', 'depth', 'fanout'] as const;
export type Route = typeof routes[number];
type Limits = Readonly<Record<typeof ceilings[number], number>>;
type Ranking = Readonly<{ name: string }>;
type Scope = Pick<Start, 'context' | 'programme' | 'goalRevision'>;

export type Binding = Readonly<Scope & {
  level: typeof levels[number];
  owner: string;
  ownerRevision: string;
  pin: Pin;
  routes: readonly Route[];
  limits: Limits;
  ranking?: Ranking;
  requirements: readonly string[];
}>;

export type Profile = Readonly<Scope & {
  commission: string;
  triggerKey?: string;
  bindings: readonly Pin[];
  routes: readonly Route[];
  limits: Limits;
  ranking: Ranking;
  requirements: readonly string[];
}>;

export function resolve(
  start: Start, terms: Terms, policies: readonly ExecutionPolicy[], bindings: readonly Binding[],
): Profile | undefined {
  const { context, programme, goalRevision, classRevision, commission, evidence, chain, policyRevisions } = start;
  // Admission stores the class first, then each grant from the immediate parent to the mandate.
  if (![context, programme, goalRevision, classRevision, commission, terms.revision, ...chain].every(validText) ||
      evidence.action !== 'start' || evidence.id !== commission || evidence.target !== start.appointment ||
      evidence.actor !== start.actor || start.principal !== start.actor ||
      chain.length < 2 || chain[0] !== commission || chain.at(-1) !== evidence.authority ||
      new Set(chain).size !== chain.length || terms.retrieval !== true || terms.revision !== start.termsRevision ||
      policies.length !== chain.length || policyRevisions.length !== chain.length ||
      !chain.every((_, i) => policies[i]?.retrieval === true && validText(policies[i].revision) &&
        policies[i].revision === policyRevisions[i])) return;

  const owners = {
    class: [classRevision, policyRevisions[0]],
    mandate: [evidence.authority, policyRevisions.at(-1)],
    commission: [commission, terms.revision],
  };
  const ordered: Binding[] = [];
  if (bindings.length !== levels.length) return;
  for (const level of levels) {
    const binding = bindings.find(b => b.level === level);
    const [owner, revision] = owners[level];
    if (!binding || binding.context !== context || binding.pin.context !== context ||
        binding.programme !== programme || binding.goalRevision !== goalRevision ||
        binding.owner !== owner || binding.ownerRevision !== revision ||
        !binding.requirements.every(validText) || !binding.routes.every(route => routes.includes(route)) ||
        (binding.ranking !== undefined && !validText(binding.ranking.name)) ||
        !ceilings.every(k => Number.isSafeInteger(binding.limits[k]) && binding.limits[k] > 0)) return;
    ordered.push(binding);
  }
  try {
    if (new Set(ordered.map(b => pinKey(b.pin))).size !== ordered.length) return;
  } catch {
    return;
  }
  const allowed = routes.filter(route => ordered.every(b => b.routes.includes(route)));
  const ranking = ordered.findLast(b => b.ranking)?.ranking;
  if (!allowed.length || !ranking) return;
  const limits = {} as Record<typeof ceilings[number], number>;
  for (const k of ceilings) limits[k] = Math.min(...ordered.map(b => b.limits[k]));
  const requirements = [...new Set(ordered.flatMap(b => b.requirements))].sort();
  return structuredClone({
    context, programme, goalRevision, commission, bindings: ordered.map(b => b.pin),
    triggerKey: terms.trigger && resourceKey(terms.trigger), routes: allowed, limits, ranking, requirements,
  });
}

type Obligation = Readonly<{ id: string; duty: Pin }>;
export type DutyFacts = Readonly<Scope & {
  commission: string;
  complete: boolean;
  acceptance: readonly Obligation[];
  acceptanceMemory?: Pin;
  trigger: Pin;
  constraints: readonly Pin[];
  // Exact pinKey to explicit neighbours. A known leaf has an empty list.
  links: ReadonlyMap<string, readonly Pin[]>;
}>;

export type Brief = Readonly<{
  required: readonly Pin[];
  obligations: readonly Obligation[];
  gaps: readonly string[];
  complete: boolean;
}>;

export function mandatory(profile: Profile, facts: DutyFacts): Brief {
  const required: Pin[] = [];
  const gaps = new Set<string>();
  const obligations: Obligation[] = [];
  const seen = new Set<string>();
  const finish = () => structuredClone({ required, obligations, gaps: [...gaps], complete: gaps.size === 0 });
  if (facts.context !== profile.context || facts.programme !== profile.programme ||
      facts.goalRevision !== profile.goalRevision || facts.commission !== profile.commission) {
    gaps.add('scope');
    return finish();
  }

  if (!facts.complete) gaps.add('incomplete');
  // Count traversed links even on a cycle or a duplicate-heavy page.
  let remaining = profile.limits.mandatory;
  function include(pin: Pin) {
    if (remaining-- <= 0) {
      gaps.add('overflow');
      return false;
    }
    try {
      const key = pinKey(pin);
      if (pin.context !== profile.context) {
        gaps.add('unavailable');
        return false;
      }
      if (!seen.has(key)) {
        seen.add(key);
        required.push(pin);
      }
    } catch {
      gaps.add('unavailable');
      return false;
    }
    return true;
  }
  for (const obligation of facts.acceptance) {
    if (!include(obligation.duty)) return finish();
    obligations.push(obligation);
  }
  const accepted = new Set(obligations.map(o => o.id));
  if (profile.requirements.some(id => !accepted.has(id))) gaps.add('requirement');
  const { trigger } = facts;
  if (!trigger?.namespace || resourceKey({ ...trigger, namespace: trigger.namespace }) !== profile.triggerKey) {
    gaps.add('trigger');
    return finish();
  }
  if (!include(trigger)) return finish();
  for (const pin of facts.constraints) if (!include(pin)) return finish();
  for (const pin of required) {
    const links = facts.links.get(pinKey(pin));
    if (!links) gaps.add('unavailable');
    else for (const target of links) if (!include(target)) return finish();
  }
  return finish();
}

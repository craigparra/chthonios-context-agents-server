import { isDeepStrictEqual } from 'node:util';
import type { Evidence, Permit, Policy, Query } from '../src/authority.ts';
import type { Definition } from '../src/identity.ts';

type Scope = Pick<Query, 'actor' | 'context' | 'target'>;
type Grant =
  | Extract<Query, { action: 'appoint' | 'define' | 'read' }>
  | (Scope & Pick<Extract<Query, { action: 'change' }>, 'action' | 'change'>)
  | (Scope & Pick<Extract<Query, { action: 'start' }>, 'action' | 'principal' | 'commission'>);

type Fact = {
  grant: Grant;
  evidence: Evidence;
  withdrawn: boolean;
  expiresAt?: number;
};

function inputs(query: Query): Grant {
  switch (query.action) {
    case 'change':
    case 'start': {
      const { current: _current, ...grant } = query;
      return grant;
    }
    default:
      return query;
  }
}

function decisionId(grant: Grant): string {
  switch (grant.action) {
    case 'appoint': return grant.request.decision;
    case 'define': return grant.proposal.grant;
    case 'change': return grant.change.decision;
    case 'read': return JSON.stringify(['read', grant.target, grant.actor]);
    case 'start': return JSON.stringify(['start', grant.target, grant.actor, grant.commission]);
  }
}

function permitsAppointment(grant: Extract<Grant, { action: 'appoint' }>, authority: string) {
  if (grant.request.appointer !== grant.actor) return false;
  if (grant.revision.lifetime === 'temporary') return authority === 'panel-grant';
  if (authority === 'constitution') return grant.actor === 'platform';
  return authority === 'constitutional-delegation' &&
    grant.revision.agentClass.name.toLowerCase() !== 'secretariat';
}

type Limits = Pick<Definition, 'inputs' | 'tools' | 'term' | 'budget' | 'delegation'>;

function coversLimits(allowed: Limits, requested: Limits): boolean {
  return requested.inputs.every((input) => allowed.inputs.includes(input)) &&
    requested.tools.every((tool) => allowed.tools.includes(tool)) &&
    Number.isFinite(allowed.term) && requested.term <= allowed.term &&
    Number.isFinite(allowed.budget) && requested.budget <= allowed.budget &&
    (!requested.delegation || allowed.delegation === true);
}

function matchesGrant(allowed: Grant, requested: Grant, authority: string): boolean {
  if (allowed.action !== 'define' || requested.action !== 'define') {
    return isDeepStrictEqual(allowed, requested);
  }
  const { proposal: bounds, ...scope } = allowed;
  const { proposal, ...query } = requested;
  const canDefine = proposal.revision.lifetime === 'standing'
    ? authority === 'constitution' && requested.actor === 'platform'
    : authority === 'panel-definition-grant';
  return canDefine &&
    isDeepStrictEqual(scope, query) &&
    isDeepStrictEqual(bounds.revision, proposal.revision) &&
    bounds.programme === proposal.programme &&
    bounds.goalRevision === proposal.goalRevision &&
    bounds.grant === proposal.grant &&
    coversLimits(bounds, proposal);
}

export class TestPolicy implements Policy {
  private facts = new Map<string, Fact>();
  private bindings = new Set<string>();
  private versions = new Map<string, number>();
  private ruleRevisions = new Map<string, string>();
  private time = 0;
  private order = 0;

  version(context: string) {
    return this.versions.get(context) ?? 0;
  }

  advance(context: string) {
    this.versions.set(context, this.version(context) + 1);
  }

  setRuleRevision(context: string, revision: string) {
    if ((this.ruleRevisions.get(context) ?? 'constitution-r1') === revision) return;
    this.ruleRevisions.set(context, revision);
    this.advance(context);
  }

  setTime(time: number) {
    if (!Number.isFinite(time)) throw Error('Expected a finite clock value');
    if (time === this.time) return;
    this.time = time;
    for (const context of this.versions.keys()) this.advance(context);
  }

  bind(context: string, target: string, principal: string) {
    this.bindings.add(JSON.stringify([context, target, principal]));
    this.advance(context);
  }

  unbind(context: string, target: string, principal: string) {
    this.bindings.delete(JSON.stringify([context, target, principal]));
    this.advance(context);
  }

  approve(grant: Grant, authority: string, reason: string, expiresAt?: number) {
    if (expiresAt !== undefined && !Number.isFinite(expiresAt)) {
      throw Error('Expected a finite expiry');
    }
    const id = decisionId(grant);
    const key = JSON.stringify([grant.context, id]);
    if (this.facts.has(key)) throw Error('Decision is immutable');
    const evidence: Evidence = {
      id,
      actor: grant.actor,
      action: grant.action === 'change' ? grant.change.action : grant.action,
      target: grant.target,
      authority,
      ruleRevision: this.ruleRevisions.get(grant.context) ?? 'constitution-r1',
      reason,
      effectiveTime: this.time,
      order: ++this.order,
    };
    this.facts.set(key, { grant: structuredClone(grant), evidence, withdrawn: false, expiresAt });
    this.advance(grant.context);
  }

  setWithdrawn(id: string, withdrawn: boolean) {
    const matches = [...this.facts.values()].filter((fact) => fact.evidence.id === id);
    if (matches.length !== 1) throw Error('Expected one decision for withdrawal');
    const [fact] = matches;
    if (!fact || fact.withdrawn === withdrawn) return;
    fact.withdrawn = withdrawn;
    this.advance(fact.grant.context);
  }

  check(query: Query): Permit | undefined {
    const grant = inputs(query);
    const fact = this.facts.get(JSON.stringify([query.context, decisionId(grant)]));
    if (
      !fact || fact.withdrawn ||
      this.time < fact.evidence.effectiveTime ||
      (fact.expiresAt !== undefined && this.time >= fact.expiresAt) ||
      !matchesGrant(fact.grant, grant, fact.evidence.authority)
    ) {
      return undefined;
    }
    const bound = (principal: string) =>
      this.bindings.has(JSON.stringify([query.context, query.target, principal]));
    if (query.action === 'appoint' &&
      (!permitsAppointment(query, fact.evidence.authority) || !bound(query.request.principal))) {
      return undefined;
    }
    if (query.action === 'change') {
      const original = this.facts.get(JSON.stringify([query.context, query.current.request.decision]));
      if (
        original?.grant.action !== 'appoint' ||
        original.grant.target !== query.target ||
        !isDeepStrictEqual(original.grant.request, query.current.request)
      ) {
        return undefined;
      }
      if (
        original.grant.revision.lifetime === 'standing' &&
        (fact.evidence.authority !== 'constitution' || query.actor !== 'platform')
      ) {
        return undefined;
      }
      if (query.change.action === 'bind' && !bound(query.change.principal)) return undefined;
    }
    if (query.action === 'start' && !bound(query.principal)) return undefined;
    return { version: this.version(query.context), evidence: structuredClone(fact.evidence) };
  }
}

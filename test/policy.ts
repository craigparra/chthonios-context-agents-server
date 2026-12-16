import { isDeepStrictEqual } from 'node:util';
import type { Commission, Evidence, Permit, Policy, ProgrammeGrant, Query } from '../src/authority.ts';
import { validAllocations, type Allocation, type FundingLedger } from '../src/retrieval/funding.ts';
import type { Appointment, Limits, Revision, TerminalOutcome } from '../src/identity.ts';

type Scope = Pick<Query, 'actor' | 'context' | 'target'>;
type OversightQuery = Extract<Query, { action: 'review' | 'dispose' }>;
type OutcomeGrant = Scope & { action: 'outcome'; outcome: TerminalOutcome };
type GrantRequest =
  | Extract<Query, { action: 'appoint' | 'define' | 'read' | 'review' | 'dispose' | 'disposition' | 'accept' }>
  | (Scope & Pick<Extract<Query, { action: 'change' }>, 'action' | 'change'>)
  | OutcomeGrant;
type Grant = Exclude<GrantRequest, OversightQuery> | (OversightQuery & { mandate: string });

type Fact = {
  grant: Grant;
  evidence: Evidence;
  withdrawn: boolean;
  expiresAt?: number;
};

type HoldKind = 'attempt' | 'formation' | 'earmark';
type DirectHold = Exclude<HoldKind, 'earmark'>;
type Earmark = { plan: Allocation; refs: readonly string[]; active: boolean };
type Account = { spent: number; holds: Map<string, number> };
type ProgrammeFact = Account & { grant: ProgrammeGrant; issuedAt: number; withdrawn: boolean };
type CommissionFact = Account & {
  commission: Commission;
  issuedAt: number;
  order: number;
  ruleRevision: string;
  withdrawn: boolean;
};

function decisionId(grant: GrantRequest): string {
  switch (grant.action) {
    case 'appoint': return grant.request.decision;
    case 'define': return grant.proposal.grant;
    case 'change': return grant.change.decision;
    case 'read': return JSON.stringify(['read', grant.target, grant.actor]);
    case 'review':
    case 'dispose': return JSON.stringify([grant.action, grant.target, grant.actor, grant.programme, grant.item]);
    case 'disposition': return grant.disposition.ref;
    case 'accept': return grant.disposition.acceptance?.decision ?? '';
    case 'outcome': return grant.outcome.ref;
  }
}

function permitsAppointment(grant: Extract<Grant, { action: 'appoint' }>, authority: string) {
  if (grant.request.appointer !== grant.actor) return false;
  if (grant.revision.lifetime === 'temporary') {
    return authority === 'panel-grant' && !!grant.request.programme;
  }
  if (authority === 'constitution') return grant.actor === 'platform';
  return authority === 'constitutional-delegation' &&
    grant.revision.agentClass.name.toLowerCase() !== 'secretariat';
}

function coversLimits(allowed: Limits, requested: Limits): boolean {
  return requested.inputs.every((input) => allowed.inputs.includes(input)) &&
    requested.tools.every((tool) => allowed.tools.includes(tool)) &&
    Number.isFinite(allowed.term) && requested.term <= allowed.term &&
    Number.isFinite(allowed.budget) && requested.budget <= allowed.budget &&
    (!requested.delegation || allowed.delegation === true);
}

function matchesGrant(allowed: Grant, requested: GrantRequest, authority: string): boolean {
  if (allowed.action === 'review' || allowed.action === 'dispose') {
    const { mandate: _mandate, ...scope } = allowed;
    const required = allowed.action === 'review' ? 'programme-review' : 'programme-disposition';
    return authority === required && isDeepStrictEqual(scope, requested);
  }
  if (allowed.action === 'read' && authority !== 'registry-oversight') return false;
  if (allowed.action === 'disposition' && authority !== 'programme-disposition') return false;
  if (allowed.action === 'accept' && authority !== 'programme-acceptance') return false;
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

function validWork(work: ProgrammeGrant | Commission) {
  return [work.ref, work.issuer, work.recipient, work.mandate, work.programme, work.goalRevision].every(
    (value) => typeof value === 'string' && !!value.trim() && value.isWellFormed(),
  ) &&
    Array.isArray(work.inputs) && work.inputs.every((input) => typeof input === 'string' && !!input.trim()) &&
    Array.isArray(work.tools) && work.tools.every((tool) => typeof tool === 'string' && !!tool.trim()) &&
    Number.isFinite(work.term) && Number.isFinite(work.budget) && work.budget >= 0 &&
    typeof work.delegation === 'boolean';
}

export class TestPolicy implements Policy, FundingLedger {
  private allocations = new Map<string, readonly Allocation[]>();
  private earmarks = new Map<string, Earmark[]>();
  onChange?: (context: string) => void;
  private revision: (context: string, id: string) => Revision | undefined;
  private outcomes = new Map<string, Set<string>>();
  private facts = new Map<string, Fact>();
  private programmeGrants = new Map<string, ProgrammeFact>();
  private commissions = new Map<string, CommissionFact>();
  private bindings = new Set<string>();
  private versions = new Map<string, number>();
  private ruleRevisions = new Map<string, string>();
  private time = 0;
  private order = 0;

  constructor(revision: (context: string, id: string) => Revision | undefined) {
    this.revision = revision;
  }

  // Check both cancellation of the appointment and outcomes of the exact commission.
  // A withdrawn cancellation can be restored after assignment.
  private *effectiveOutcomes(current: Appointment, commission?: string) {
    const { context, id, request } = current;
    yield* this.terminalDecisions(context, id, request.programme, current.commission);
    const issued = commission && this.commission(context, commission);
    if (issued) yield* this.terminalDecisions(context, id, issued.programme, current.commission, issued);
  }

  private *terminalDecisions(
    context: string, target: string, programme: string | undefined, assigned?: string, work?: Commission,
  ) {
    if (!programme) return;
    const key = JSON.stringify([context, target, programme, work?.ref, work?.mandate]);
    for (const ref of this.outcomes.get(key) ?? []) {
      const permit = this.checkOutcome({ context, target, actor: programme, ref }, assigned);
      if (permit && (work || permit.evidence.outcome?.status === 'cancelled')) yield ref;
    }
  }

  outcome(current: Appointment) {
    const [selected, conflict] = this.effectiveOutcomes(current, current.commission);
    if (conflict !== undefined) throw Error('Conflicting terminal outcomes');
    return selected;
  }

  version(context: string) {
    return this.versions.get(context) ?? 0;
  }

  advance(context: string) {
    this.versions.set(context, this.version(context) + 1);
    this.onChange?.(context);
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

  private newKey(context: string, ref: string) {
    const key = JSON.stringify([context, ref]);
    if (this.facts.has(key) || this.programmeGrants.has(key) || this.commissions.has(key)) {
      throw Error('Decision is immutable');
    }
    return key;
  }

  seedProgrammeGrant(context: string, grant: ProgrammeGrant) {
    this.programmeGrants.set(this.newKey(context, grant.ref), {
      grant: structuredClone(grant), issuedAt: this.time, spent: 0, holds: new Map(), withdrawn: false,
    });
    this.advance(context);
  }

  now() {
    return this.time;
  }

  private account(context: string, ref: string) {
    const key = JSON.stringify([context, ref]);
    return this.commissions.get(key) ?? this.programmeGrants.get(key);
  }

  balance(context: string, ref: string) {
    const fact = this.account(context, ref);
    if (!fact) return undefined;
    const ceiling = ('commission' in fact ? fact.commission : fact.grant).budget;
    // A newly issued child's ceiling is committed in full, even before
    // conversion creates its commission-level attempt hold.
    const pending = this.earmarks.get(JSON.stringify([context, ref]))?.find(e => e.active && !e.refs.includes(ref));
    const held = [...fact.holds.values()].reduce((a, b) => a + b, pending?.plan.ceiling ?? 0);
    return { ceiling, held, spent: fact.spent, available: ceiling - fact.spent - held };
  }

  formationHolds() {
    const ids = new Set<string>();
    for (const account of [...this.commissions.values(), ...this.programmeGrants.values()]) {
      for (const key of account.holds.keys()) if (JSON.parse(key)[0] === 'formation') ids.add(key);
    }
    return ids.size;
  }

  // The issuing authority can offer an unissued commission in the same
  // transaction. It never enters the registry if funding fails.
  withCommission(context: string, proposed: Commission): FundingLedger {
    const child = structuredClone(proposed);
    return { earmark: plans => plans[0]?.context === context && this.commitFunding(plans, child) };
  }

  earmark(plans: readonly Allocation[]) {
    return this.commitFunding(plans);
  }

  private commitFunding(plans: readonly Allocation[], child?: Commission) {
    if (!validAllocations(plans)) return false;
    plans = structuredClone(plans);
    const { context } = plans[0]!;
    const keys = plans.map(p => JSON.stringify([context, p.requestKey]));
    const replay = keys.some(key => this.allocations.has(key));
    if (replay && !keys.every(key => isDeepStrictEqual(this.allocations.get(key), plans))) return false;
    if (child) {
      const proposed = plans.filter(p => p.beneficiary === child.ref);
      if (child.delegation || proposed.length !== 1 || proposed[0]?.purpose !== 'research' ||
          proposed[0].ceiling !== child.budget) return false;
      if (replay) {
        if (!isDeepStrictEqual(this.commission(context, child.ref), child)) return false;
      } else if (this.account(context, child.ref) || this.facts.has(JSON.stringify([context, child.ref]))) return false;
    }

    const staged = new Map<Account, { available: number; holds: Map<string, number> }>();
    const additions: Earmark[] = [];
    for (const plan of plans) {
      const { beneficiary, chain, requestKey, ceiling, expiry } = plan;
      const pending = !replay && child?.ref === beneficiary ? child : undefined;
      const work = pending ?? this.commission(context, beneficiary);
      if (!work || expiry <= this.now() || expiry > work.term ||
          !isDeepStrictEqual(this.resolveChain(context, work.programme, beneficiary, pending), [beneficiary, ...chain])) {
        return false;
      }
      if (!this.terminalDecisions(context, work.recipient, work.programme, work.ref).next().done ||
          !this.terminalDecisions(context, work.recipient, work.programme, work.ref, work).next().done) return false;
      if (replay) continue;

      // A new child has an exact, dedicated ceiling. It has no account
      // until commit, so its own hold will be added at claim.
      const refs = pending ? chain : [beneficiary, ...chain];
      for (const ref of refs) {
        const account = this.account(context, ref)!;
        let state = staged.get(account);
        if (!state) {
          const balance = this.balance(context, ref)!;
          if (!Number.isSafeInteger(balance.ceiling)) return false;
          state = { available: balance.available, holds: new Map(account.holds) };
          staged.set(account, state);
        }
        const key = JSON.stringify(['earmark', requestKey]);
        if (state.holds.has(key) || state.available < ceiling) return false;
        state.available -= ceiling;
        state.holds.set(key, ceiling);
      }
      additions.push({ plan, refs, active: true });
    }
    if (replay) return true;
    for (const [account, state] of staged) account.holds = state.holds;
    for (const key of keys) this.allocations.set(key, plans);
    for (const item of additions) {
      const key = JSON.stringify([context, item.plan.beneficiary]);
      const list = this.earmarks.get(key) ?? [];
      list.push(item);
      this.earmarks.set(key, list);
    }
    if (child) this.seedCommission(context, child);
    else this.advance(context);
    return true;
  }

  releaseEarmarks(context: string, ref: string, decision: string) {
    const fact = this.facts.get(JSON.stringify([context, decision]));
    const work = this.commission(context, ref);
    if (!work || !this.effective(fact) || fact.grant.action !== 'outcome' ||
        fact.evidence.authority !== 'programme-outcome' || fact.grant.actor !== work.programme ||
        fact.grant.target !== work.recipient) return false;
    const { outcome } = fact.grant;
    if (outcome.actor !== work.programme || outcome.target !== work.recipient || outcome.commission !== ref ||
        outcome.programme !== work.programme || outcome.mandate !== work.mandate ||
        !['cancelled', 'completed', 'failed'].includes(outcome.status)) return false;
    const active = this.earmarks.get(JSON.stringify([context, ref]))?.filter(e => e.active);
    if (!active || this.account(context, ref)?.withdrawn ||
        active.some(e => e.refs.some(id => this.account(context, id)?.withdrawn) ||
          !this.holds(context, e.refs, e.plan.requestKey, e.plan.ceiling, 'earmark'))) return false;
    for (const item of active) this.consume(item);
    if (active.length) this.advance(context);
    return true;
  }

  private consume(item: Earmark) {
    const { context, requestKey } = item.plan;
    for (const ref of item.refs) this.account(context, ref)!.holds.delete(JSON.stringify(['earmark', requestKey]));
    item.active = false;
  }

  // No earmark means ordinary admission. An expired or mismatched promise
  // cannot be substituted with free funds or another commission's credit.
  private credit(context: string, ref: string, amount: number) {
    const list = this.earmarks.get(JSON.stringify([context, ref]));
    if (!list) return undefined;
    return list.find(e => e.active && e.plan.ceiling === amount && this.now() < e.plan.expiry &&
      this.holds(context, e.refs, e.plan.requestKey, amount, 'earmark')) ?? false;
  }

  reserve(context: string, chain: readonly string[], id: string, amount: number, kind: DirectHold = 'attempt',
    beneficiary?: string) {
    const key = JSON.stringify([kind, id]);
    if ((kind !== 'attempt' && kind !== 'formation') || !Number.isSafeInteger(amount) || amount < 0 ||
        !chain.length || new Set(chain).size !== chain.length) return false;
    const credit = kind === 'attempt' ? this.credit(context, chain[0]!, amount) : undefined;
    if (credit === false) return false;
    if (beneficiary !== undefined || credit) {
      const work = beneficiary && this.commission(context, beneficiary);
      if (!work || kind !== 'attempt' ||
          !isDeepStrictEqual(chain, this.fundingChain(context, work.programme, beneficiary, amount))) return false;
    }
    const accounts: Account[] = [];
    for (const ref of chain) {
      const fact = this.account(context, ref);
      const balance = this.balance(context, ref);
      if (!fact || !balance || !Number.isSafeInteger(balance.ceiling) ||
          (!credit && balance.available < amount) ||
          fact.holds.has(key)) return false;
      accounts.push(fact);
    }
    if (credit) this.consume(credit);
    for (const account of accounts) account.holds.set(key, amount);
    return true;
  }

  holds(context: string, chain: readonly string[], id: string, amount: number, kind: HoldKind = 'attempt') {
    const key = JSON.stringify([kind, id]);
    return chain.length > 0 && chain.every(ref => this.account(context, ref)?.holds.get(key) === amount);
  }

  // Expiry stops new spending. A withdrawal also freezes disposition of
  // existing holds until the authority restores the affected account.
  canDisposeFormation(context: string, chain: readonly string[], id: string, amount: number) {
    return this.holds(context, chain, id, amount, 'formation') &&
      chain.every(ref => !this.account(context, ref)?.withdrawn);
  }

  settle(context: string, chain: readonly string[], id: string, held: number, charged: number, kind: DirectHold = 'attempt') {
    const key = JSON.stringify([kind, id]);
    if ((kind !== 'attempt' && kind !== 'formation') || !Number.isSafeInteger(charged) || charged < 0 || charged > held ||
        new Set(chain).size !== chain.length || !this.holds(context, chain, id, held, kind)) {
      throw Error('Invalid settlement');
    }
    for (const ref of chain) {
      const account = this.account(context, ref)!;
      account.holds.delete(key);
      account.spent += charged;
    }
  }

  spend(context: string, ref: string, amount: number) {
    const fact = this.programmeGrants.get(JSON.stringify([context, ref]));
    const balance = this.balance(context, ref);
    if (!fact || !balance || !Number.isSafeInteger(balance.ceiling) ||
        !Number.isSafeInteger(amount) || amount < 0 || amount > balance.available) {
      throw Error('Invalid programme expenditure');
    }
    fact.spent += amount;
    this.advance(context);
  }

  seedCommission(context: string, commission: Commission) {
    this.commissions.set(this.newKey(context, commission.ref), {
      commission: structuredClone(commission), spent: 0, holds: new Map(),
      issuedAt: this.time,
      order: ++this.order,
      ruleRevision: this.ruleRevisions.get(context) ?? 'constitution-r1',
      withdrawn: false,
    });
    this.advance(context);
  }

  commission(context: string, ref: string) {
    return structuredClone(this.commissions.get(JSON.stringify([context, ref]))?.commission);
  }

  // Standing responsibilities can be delegated directly under a programme mandate.
  standingMandate(current: Appointment, programme: string, mandate: string) {
    const { context, id, principal } = current;
    const fact = this.programmeGrants.get(JSON.stringify([context, mandate]));
    if (!fact || fact.withdrawn || this.time < fact.issuedAt) return false;
    const { grant } = fact;
    return this.bindings.has(JSON.stringify([context, id, principal])) &&
      validWork(grant) && grant.parent === undefined && grant.mandate === mandate &&
      grant.programme === programme && grant.recipient === programme && grant.delegation && this.time < grant.term;
  }

  currentCommission(context: string, ref: string, current: Appointment, additional?: number) {
    const recipient = current.id;
    const revision = this.revision(context, current.currentRevision);
    if (!revision) return undefined;
    if (!this.effectiveOutcomes(current, ref).next().done) return undefined;
    const issued = this.commissions.get(JSON.stringify([context, ref]));
    if (!issued || issued.withdrawn || this.time < issued.issuedAt) return undefined;
    const { commission } = issued;
    if (
      !validWork(commission) || commission.recipient !== recipient || commission.budget <= 0 ||
      this.time >= commission.term || !coversLimits(revision.limits, commission)
    ) return undefined;

    const needed = additional ?? commission.budget;
    const chain = this.fundingChain(context, commission.programme, ref, needed);
    return chain && { commission: structuredClone(commission), chain };
  }

  // Resolve the whole chain from the selected account, including office allocations
  // that are themselves programme grants. A caller cannot nominate the ancestors.
  fundingChain(context: string, programme: string, ref: string, needed = 0) {
    if (!Number.isSafeInteger(needed) || needed < 0) return undefined;
    const chain = this.resolveChain(context, programme, ref);
    // Ongoing authority checks ask for no additional funds. A new reservation
    // always checks the exact amount, even when its declared cost is zero.
    const credit = needed ? this.credit(context, ref, needed) : undefined;
    if (!chain || credit === false ||
        (!credit && chain.some(id => this.balance(context, id)!.available < needed))) return undefined;
    return chain;
  }

  private resolveChain(context: string, programme: string, ref: string, proposed?: Commission) {
    const seen = new Set<string>();
    let child: ProgrammeGrant | Commission | undefined = proposed;
    let next: string | undefined = ref;
    if (proposed) {
      if (!validWork(proposed) || this.time >= proposed.term) return undefined;
      seen.add(ref);
      next = proposed.grant;
    }
    while (next) {
      if (seen.has(next)) return undefined;
      seen.add(next);
      const fact = this.account(context, next);
      if (!fact || fact.withdrawn || this.time < fact.issuedAt) return undefined;
      const work = 'commission' in fact ? fact.commission : fact.grant;
      if (!validWork(work) || work.programme !== programme || this.time >= work.term) return undefined;
      if (child && (
        'commission' in fact || work.recipient !== child.issuer ||
        work.goalRevision !== child.goalRevision || work.mandate !== child.mandate ||
        !work.delegation || !coversLimits(work, child)
      )) return undefined;
      if ('grant' in work) next = work.grant;
      else if (work.parent === undefined) return work.ref === work.mandate ? [...seen] : undefined;
      else next = work.parent;
      child = work;
    }
    return undefined;
  }

  approve(grant: Grant, authority: string, reason: string, expiresAt?: number) {
    if (expiresAt !== undefined && !Number.isFinite(expiresAt)) {
      throw Error('Expected a finite expiry');
    }
    const id = decisionId(grant);
    const key = this.newKey(grant.context, id);
    const assigned = grant.action === 'change' && grant.change.action === 'assign'
      ? this.commission(grant.context, grant.change.commission)
      : undefined;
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
      ...(grant.action === 'appoint' && grant.request.programme !== undefined
        ? { programme: grant.request.programme }
        : {}),
      ...(assigned
        ? { assignment: { programme: assigned.programme, commission: assigned.ref, mandate: assigned.mandate } }
        : {}),
      ...(grant.action === 'review' || grant.action === 'dispose' ||
        grant.action === 'disposition' || grant.action === 'accept'
        ? {
          [grant.action === 'review' ? 'review' : 'disposition']: {
            programme: grant.programme, item: grant.item, mandate: grant.mandate,
          },
        }
        : {}),
      ...(grant.action === 'outcome' ? { outcome: structuredClone(grant.outcome) } : {}),
    };
    if (grant.action === 'outcome') {
      const { programme, commission, mandate } = grant.outcome;
      const scope = JSON.stringify([grant.context, grant.target, programme, commission, mandate]);
      const refs = this.outcomes.get(scope) ?? new Set<string>();
      refs.add(id);
      this.outcomes.set(scope, refs);
    }
    this.facts.set(key, { grant: structuredClone(grant), evidence, withdrawn: false, expiresAt });
    this.advance(grant.context);
  }

  setWithdrawn(id: string, withdrawn: boolean, context = 'orders') {
    const key = JSON.stringify([context, id]);
    const fact = this.facts.get(key) ?? this.programmeGrants.get(key) ?? this.commissions.get(key);
    if (!fact) throw Error('Unknown decision for withdrawal');
    if (fact.withdrawn === withdrawn) return;
    fact.withdrawn = withdrawn;
    this.advance(context);
  }

  private effective(fact: Fact | undefined): fact is Fact {
    return !!fact && !fact.withdrawn && this.time >= fact.evidence.effectiveTime &&
      (fact.expiresAt === undefined || this.time < fact.expiresAt);
  }

  private checkOutcome(query: Scope & { ref: string }, assigned?: string): Permit | undefined {
    const { context, ref, target } = query;
    const fact = this.facts.get(JSON.stringify([context, ref]));
    if (
      !this.effective(fact) || fact.grant.action !== 'outcome' || fact.grant.target !== target ||
      fact.evidence.authority !== 'programme-outcome'
    ) return undefined;
    const { outcome } = fact.grant;
    if (outcome.status === 'expired') {
      const issued = assigned && this.commission(context, assigned);
      if (!issued || !validWork(issued) || this.time < issued.term) return undefined;
    }
    // The approval being checked belongs to the recorded issuer. The permit
    // identifies the caller asking to rely on it for this retirement.
    return {
      version: this.version(context),
      evidence: { ...structuredClone(fact.evidence), actor: query.actor },
    };
  }

  check(query: Query): Permit | undefined {
    if (query.action === 'outcome') return this.checkOutcome(query, query.current.commission);
    const bound = (principal: string) =>
      this.bindings.has(JSON.stringify([query.context, query.target, principal]));
    if (query.action === 'start') {
      const { context, commission: ref, target, actor, principal } = query;
      const issued = this.commissions.get(JSON.stringify([context, ref]));
      if (!issued || principal !== actor || !bound(principal) || !this.currentCommission(context, ref, query.current, query.additional)) {
        return undefined;
      }
      return {
        version: this.version(context),
        evidence: {
          id: ref, actor, action: 'start', target, authority: issued.commission.mandate,
          reason: 'Approved commission', ruleRevision: issued.ruleRevision,
          effectiveTime: issued.issuedAt, order: issued.order,
        },
      };
    }
    const grant = query.action === 'change'
      ? { action: query.action, actor: query.actor, context: query.context, target: query.target, change: query.change }
      : query;
    const fact = this.facts.get(JSON.stringify([query.context, decisionId(grant)]));
    if (
      !this.effective(fact) ||
      !matchesGrant(fact.grant, grant, fact.evidence.authority)
    ) {
      return undefined;
    }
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
      const platform = fact.evidence.authority === 'constitution' && query.actor === 'platform';
      const panel = fact.evidence.authority === 'panel-grant' &&
        original.grant.revision.lifetime === 'temporary' && query.actor === original.evidence.programme;
      if (query.change.action !== 'assign' && !platform && !panel) return undefined;
      if (query.change.action === 'bind' && !bound(query.change.principal)) return undefined;
      if (query.change.action === 'assign') {
        const issued = this.currentCommission(query.context, query.change.commission, query.current)?.commission;
        if (
          fact.evidence.authority !== 'programme-assignment' ||
          original.grant.revision.lifetime !== 'temporary' ||
          !isDeepStrictEqual(original.evidence, query.current.appointmentEvidence) ||
          !issued || issued.issuer !== query.actor || issued.programme !== original.evidence.programme
        ) return undefined;
      }
    }
    return { version: this.version(query.context), evidence: structuredClone(fact.evidence) };
  }
}

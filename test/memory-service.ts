import { randomUUID } from 'node:crypto';
import type { Ticket } from '../src/execution/journal.ts';
import {
  attachRequirements, denied, fundingGaps, inScope, policyIntent,
  type AcceptanceStore, type Activity, type Receipt,
} from '../src/memory/acceptance.ts';
import { pinKey, type Access, type Facts, type Gap, type Intent } from '../src/memory/policy.ts';
import { ExecutionFixture } from './execution-service.ts';

function historyKey({ occurrence, subject }: Facts | Intent) {
  return JSON.stringify([occurrence.programme, occurrence.id, pinKey(occurrence.source), pinKey(subject)]);
}

type Permission = 'accept' | 'inspect';
function permission({ actor, context, programme, purpose, recipient }: Access, key: string, action: Permission) {
  return JSON.stringify([actor, context, programme, purpose, recipient, key, action]);
}

export class MemoryService extends ExecutionFixture implements AcceptanceStore {
  private history = new Map<string, Facts>();
  private grants = new Set<string>();
  private funding = new Set<string>();
  private activities = new Map<string, Activity>();
  private operations = new Map<string, Receipt>();
  private groups = new Map<string, Receipt>();
  private shortfalls = new Map<string, Gap[]>();
  acceptanceFault?: 'before' | 'after';

  seedFacts(facts: Facts) {
    this.history.set(historyKey(facts), structuredClone(facts));
  }

  allowMemory(access: Access, key: string, action: Permission, allowed: boolean) {
    const grant = permission(access, key, action);
    if (allowed) this.grants.add(grant);
    else this.grants.delete(grant);
  }

  allowFunding(intent: Intent, allowed: boolean) {
    if (allowed) this.funding.add(intent.binding);
    else this.funding.delete(intent.binding);
  }

  acceptanceCounts() {
    return { requests: this.activities.size, formationHolds: this.policy.formationHolds() };
  }

  shortfall(access: Access, key: string) {
    const gap = this.shortfalls.get(key)?.[0];
    if (gap && inScope(access, gap.occurrence) && this.grants.has(permission(access, key, 'inspect'))) {
      return structuredClone(gap);
    }
  }

  recover(access: Access, key: string) {
    const receipt = this.operations.get(key);
    if (receipt && this.visible(access, receipt)) return { ...receipt };
  }

  private visible(access: Access, receipt: Receipt) {
    const row = this.activities.get(receipt.request);
    if (row && inScope(access, row.intent.occurrence) &&
        this.grants.has(permission(access, row.intent.key, 'inspect'))) return row;
  }

  activity(access: Access, receipt: Receipt): Activity {
    const row = this.visible(access, receipt);
    if (!row) denied();
    return structuredClone(row);
  }

  commit(access: Access, intent: Intent, ticket?: Ticket): Receipt {
    try {
      return this.publish(structuredClone(access), structuredClone(intent), ticket);
    } catch {
      denied();
    }
  }

  private publish(access: Access, proposed: Intent, ticket?: Ticket): Receipt {
    const { key } = proposed;
    if (!this.grants.has(permission(access, key, 'inspect')) || !this.grants.has(permission(access, key, 'accept'))) denied();
    // Only a verified journal participant can supply deliberate requests.
    if (proposed.origin !== 'policy' || ticket) denied();
    const facts = this.history.get(historyKey(proposed));
    if (!facts) denied();
    const intent = policyIntent(access, proposed, facts);
    const occupied = this.groups.get(intent.group);
    const previous = occupied && this.activities.get(occupied.request);
    const requirements = attachRequirements(intent, previous);
    if (previous) {
      if (requirements.length !== previous.requirements.length) {
        previous.requirements = requirements;
        previous.version++;
      }
      return { ...previous.receipt };
    }

    const { context, programme } = access;
    const { ceiling } = intent.procedure;
    const chain = this.funding.has(intent.binding) &&
      this.policy.fundingChain(context, programme, intent.funding.payer);
    const receipt = { request: randomUUID() };
    const activity: Activity = {
      receipt, intent, requirements, acceptedAt: this.policy.now(), version: 1,
      chain: chain || [], ceiling, state: 'accepted', steps: [],
    };
    if (this.acceptanceFault === 'before') {
      this.acceptanceFault = undefined;
      denied();
    }
    if (!chain || !this.policy.reserve(context, chain, receipt.request, ceiling, 'formation')) {
      this.shortfalls.set(key, fundingGaps(intent, facts.authority));
      denied();
    }
    this.activities.set(receipt.request, activity);
    this.operations.set(key, receipt);
    this.groups.set(intent.group, receipt);
    this.shortfalls.delete(key);
    if (this.acceptanceFault === 'after') {
      this.acceptanceFault = undefined;
      denied();
    }
    return { ...receipt };
  }
}

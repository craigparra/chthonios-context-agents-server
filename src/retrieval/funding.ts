import { validText, type Limits } from '../execution/terms.ts';

const dimensions = ['money', 'turns', 'actions', 'bytes', 'milliseconds'] as const;
export type Capacity = Readonly<Record<typeof dimensions[number], number>>;
type Frame = Pick<Limits, 'messageBytes' | 'outputBytes'>;

function valid(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}

export function fits(left: Capacity, cost: Capacity, reserve: Capacity): boolean {
  return dimensions.every(k => valid(left[k]) && valid(cost[k]) && valid(reserve[k]) &&
    left[k] - cost[k] >= reserve[k]);
}

// Recompute from current journal and prompt at offer and dispatch. Frame limits
// are per message and per output, independent of remaining context space.
export function discretionary(
  left: Capacity, cost: Capacity, reserve: Capacity, nextCall: Capacity, limits: Frame, frame: Frame,
) {
  return cost.actions >= 1 && nextCall.actions >= 1 && nextCall.turns >= 1 &&
    fits(left, cost, reserve) && dimensions.every(k =>
      valid(nextCall[k]) && left[k] - cost[k] - reserve[k] >= nextCall[k]) &&
    (['messageBytes', 'outputBytes'] as const).every(k =>
      valid(limits[k]) && valid(frame[k]) && frame[k] <= limits[k]);
}

// Each promised start has a distinct immutable key. The beneficiary is a
// commission ref. The chain runs from its immediate grant through the mandate.
export type Allocation = Readonly<{
  context: string;
  requestKey: string;
  chain: readonly string[];
  beneficiary: string;
  ceiling: number;
  purpose: 'start' | 'research';
  expiry: number;
}>;

export interface FundingLedger {
  // Verify the bindings and current balances together, then commit all or none.
  earmark(plans: readonly Allocation[]): boolean;
}

export function validAllocations(plans: readonly Allocation[]): boolean {
  const first = plans[0];
  if (!first || new Set(plans.map(p => p.requestKey)).size !== plans.length) return false;
  return plans.every(p =>
    [p.context, p.requestKey, p.beneficiary].every(validText) && p.context === first.context &&
    (p.purpose === 'research' || p.purpose === 'start') && valid(p.ceiling) && p.ceiling > 0 &&
    valid(p.expiry) && p.expiry > 0 && Array.isArray(p.chain) && p.chain.length > 0 &&
    p.chain.every(validText) && new Set([p.beneficiary, ...p.chain]).size === p.chain.length + 1 &&
    p.chain.at(-1) === first.chain.at(-1));
}

export function allocate(ledger: FundingLedger, plans: readonly Allocation[]): boolean {
  return validAllocations(plans) && ledger.earmark(structuredClone(plans));
}

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import { requirementFor, type Attachment } from './commitment.ts';
import { covered, judgement, type Check } from './maintenance.ts';
import { apply, boundedRequest, type Operation, type Result, type Store, type Transaction } from './operations.ts';

export type Pruning = Readonly<{ source: Pin; policy: Pin; revision: string; decision?: Pin }>;
export type Review = Readonly<{
  pin: Pin; basis: Pruning; issuer: string; authority: Pin; at: number; reason: string; approved: boolean;
}>;
export type Rule = Readonly<{
  source: Pin; policy: Pin; effect: Pin; due: number; classification: 'routine' | 'significant' | 'ambiguous';
  held: boolean; complete: boolean; review?: Review; delegated: boolean;
}>;
export type Pruned = Pruning & Readonly<{ tag: 'pruned'; pin: Pin; issuer: string; at: number; review?: Review }>;

export interface PruningRegistry {
  rules(access: Access): readonly Rule[];
  dependencies(source: Pin): { revision: string; attachments: readonly Pin[] } | undefined;
  maintains(access: Access, duty: Attachment): boolean;
  latest(attachment: Pin): Check | undefined;
}

function candidates(tx: Transaction, access: Access) {
  const rows: { item: Pruning; rule: Rule; attachments: readonly Pin[] }[] = [];
  const rules = tx.pruning?.rules(access);
  if (!rules || rules.length > 64 || !boundedRequest(rules)) return rows;
  for (const rule of rules) {
    const { source, policy, effect, due, review } = rule;
    if (![source, policy, effect].every(pin => pin.context === access.context && pinKey(pin)) ||
        !tx.authorised(access, access.actor, source, effect) || !Number.isFinite(due) || !(due <= tx.now()) ||
        rule.complete !== true || rule.held !== false) continue;
    const index = tx.pruning!.dependencies(source);
    if (!index || !index.attachments.length || index.attachments.length > 16) continue;
    const basis = { source, policy, revision: index.revision };
    const item = review && isDeepStrictEqual(review.basis, basis) ? { ...basis, decision: review.pin } : basis;
    rows.push({ item, rule, attachments: index.attachments });
  }
  return rows;
}

// The controlled policy table is bounded. A continuation binds only the
// caller's visible candidates, never an offset into a hidden inventory.
export function eligible(store: Store, access: Access, limit: number, cursor?: string):
    { items: readonly Pruning[]; next?: string } {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64 || !boundedRequest(access) ||
      (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 80))) return { items: [] };
  return store.atomic(tx => {
    const caller = structuredClone(access);
    const items = candidates(tx, caller).map(row => row.item);
    const stamp = createHash('sha256').update(JSON.stringify([caller, items])).digest('hex');
    const start = cursor === undefined ? 0 : Number(cursor.split('.')[1]);
    if (cursor !== undefined && (!Number.isSafeInteger(start) || start <= 0 || cursor !== stamp + '.' + start)) {
      return { items: [] };
    }
    const end = start + limit;
    return { items: structuredClone(items.slice(start, end)), ...(end < items.length && { next: stamp + '.' + end }) };
  });
}

function continuing(tx: Transaction, access: Access, source: Pin, duty: Attachment) {
  const now = tx.now();
  const maintenance = tx.maintenance;
  const binding = duty.protection.find(p => pinKey(p.source) === pinKey(source));
  if (!maintenance || !binding || !maintenance.linked(duty.pin, source)) return false;
  const facts = maintenance.checkpoint(access, duty);
  if (!isDeepStrictEqual(facts.requirement, duty.requirement)) return false;
  const last = tx.pruning!.latest(duty.pin);
  if (last?.remediation.open) return false;
  if (now >= duty.requirement.period.until) return 'expired';
  if (!tx.pruning!.maintains(access, duty) || !facts.operational || binding.kind !== 'copy') return false;
  const reservation = tx.read('reservations', duty.reservation);
  if (!reservation?.undertaking || pinKey(reservation.undertaking) !== pinKey(duty.undertaking.pin) ||
      pinKey(reservation.decision) !== pinKey(duty.decision)) return false;
  const requirement = requirementFor(tx, duty);
  if (!requirement || now < requirement.period.from) return false;
  const review = judgement(requirement, duty, facts, now, last?.work.adverse);
  return !!review && covered(tx, access, duty, requirement, review);
}

export function prune(store: Store, access: Access, op: Operation<Pruning>): Result {
  return apply(store, access, op, (tx, caller, { owner, target, payload }) => {
    try {
      const row = candidates(tx, caller).find(r => isDeepStrictEqual(r.item, payload));
      if (!row || owner !== caller.actor || !isDeepStrictEqual(target, row.item.source)) return 'pending';
      const { item, rule, attachments } = row;
      const { review, effect } = rule;
      if (rule.classification !== 'routine' || review) {
        if (!review || !item.decision || !rule.delegated || review.approved !== true ||
            !validText(review.reason) || !Number.isFinite(review.at) || review.at > tx.now()) return 'pending';
      }
      let protectedCopy = false;
      for (const pin of attachments) {
        const duty = tx.read('records', pin);
        if (duty?.tag !== 'attachment') return 'pending';
        const result = continuing(tx, caller, item.source, duty);
        if (!result) return 'pending';
        if (result === true) protectedCopy = true;
      }
      // No live coverage means disposition needs a separate decision.
      if (!protectedCopy) return 'pending';
      return { effect, records: [{ ...item, tag: 'pruned', pin: effect, issuer: caller.actor, at: tx.now(), review }] };
    } catch {
      return 'pending';
    }
  });
}

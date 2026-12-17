import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import { assessImpact, type Impact, type ImpactPage, type Judgement, type Order } from './impact.ts';
import { apply, boundedRequest, type Operation, type Result, type Store, type Transaction } from './operations.ts';

export type Disposition = Readonly<{
  order: Pin; decision: Pin; revision: string; action: 'retain' | 'destroy';
}>;

type Approval = Disposition & Readonly<{
  authority: Pin; issuer: string; at: number; reason: string; policy: Pin; source: Pin;
}>;

export type Disposed = Approval & Readonly<{
  tag: 'disposition'; pin: Pin; executor: string; executedAt: number;
}>;

export type DispositionCase = Readonly<{
  order: Order; approvals: readonly Approval[]; held: boolean; complete: boolean;
  pages: readonly ImpactPage[]; reviews: readonly Judgement[];
  // Read independently from the live inventory, including staging.
  rows: ImpactPage['rows']; uses: string; historyClear: boolean;
}>;

export interface DispositionRegistry {
  resolve(order: Pin): DispositionCase | undefined;
  delegated(review: Judgement): boolean;
}

// Expiry changes eligibility only. Check each attachment against its
// current requirement, including any extension, under the write barrier.
function expired(tx: Transaction, caller: Access, source: Pin, uses: string, impact: Impact, retain: boolean) {
  const index = tx.pruning?.dependencies(source);
  if (!index || index.revision !== uses || !index.attachments.length || index.attachments.length > 16) return false;
  const actions = new Map(impact.actions.map(a => [pinKey(a.item), a.action]));
  return index.attachments.every(pin => {
    const duty = tx.read('records', pin);
    if (duty?.tag !== 'attachment' || !tx.maintenance?.linked(pin, source) ||
        actions.get(pinKey(duty.decision)) !== 'retain' || tx.pruning?.latest(pin)?.remediation.open) return false;
    const binding = duty.protection.find(p => pinKey(p.source) === pinKey(source));
    if (!binding) return false;
    if (retain) {
      const { location, provenance, boundary, digest } = binding;
      if (!location || !provenance || !tx.maintenance.destination(caller, location, provenance, boundary)?.granted) return false;
      const copy = tx.read('inventory', location);
      if (copy?.tag !== 'retained' || pinKey(copy.source) !== pinKey(source) || copy.boundary !== boundary ||
          pinKey(copy.provenance.pin) !== pinKey(provenance) || copy.text.length > 1024 * 1024 ||
          createHash('sha256').update(copy.text).digest('hex') !== digest) return false;
    }
    const { requirement } = tx.maintenance.checkpoint(caller, duty);
    return isDeepStrictEqual(requirement, duty.requirement) && tx.now() >= requirement.period.until;
  });
}

export function dispose(store: Store, access: Access, op: Operation<Disposition>): Result {
  return apply(store, access, op, (tx, caller, { owner, target, payload }) => {
    try {
      const registry = tx.disposition;
      const file = registry?.resolve(payload.order);
      const archive = tx.archive;
      if (!file || !archive || !registry || owner !== caller.actor || !boundedRequest(file) ||
          file.held !== false || file.complete !== true || file.approvals.length !== 1) return 'pending';
      const { order, approvals, pages, reviews, rows, uses } = file;
      const { source, authority, policy } = order;
      const approval = approvals[0]!;
      const { decision, action, revision, issuer, at, reason } = approval;
      const now = tx.now();
      if (!isDeepStrictEqual(payload, { order: order.pin, decision, revision, action }) ||
          !isDeepStrictEqual(target, decision) || !isDeepStrictEqual(approval.order, order.pin) ||
          !isDeepStrictEqual(approval.source, source) || !isDeepStrictEqual(approval.authority, authority) ||
          !isDeepStrictEqual(approval.policy, policy) || source.context !== caller.context ||
          !validText(issuer) || !Number.isFinite(at) || at > now ||
          (action !== 'destroy' && action !== 'retain')) return 'pending';

      // This policy permits reason codes only. Free text can repeat even a
      // short extract of the material the order requires us to remove.
      if (reason !== (action === 'destroy' ? 'mandatory-withdrawal' : 'permanent-archive') ||
          (action === 'destroy' && file.historyClear !== true)) return 'pending';

      const governor = { ...caller, actor: issuer };
      if (!archive.permitted(governor, authority, action) || !archive.permitted(governor, policy, action) ||
          ![source, policy, order.pin, decision].every(pin => archive.permitted(caller, pin, 'disposition')) ||
          !archive.permitted(caller, source, action)) return 'denied';

      // This service can preserve only the rehearsal's permitted history.
      // A more restrictive order needs a separate implementation.
      const history = ['pin', 'digests', 'determination', 'authority', 'reasons', 'time', 'receipt', 'gap'];
      if (!history.every(field => order.permittedHistory.some(h => h === field)) ||
          !isDeepStrictEqual(pages.flatMap(p => p.rows), rows)) return 'pending';
      const impact = assessImpact(order, pages, reviews, review => {
        const reviewer = { ...caller, actor: review.issuer };
        return review.time <= at && registry.delegated(review) &&
          archive.permitted(reviewer, review.authority, review.issue) &&
          archive.permitted(reviewer, review.item, review.issue);
      });
      if (!impact.ready || impact.revision !== revision || !isDeepStrictEqual(impact.order, payload.order) ||
          !expired(tx, caller, source, uses, impact, action === 'retain')) return 'pending';
      if (action === 'destroy' && !impact.actions.every(a => archive.permitted(caller, a.item, a.action))) return 'denied';

      const record: Disposed = {
        tag: 'disposition', pin: decision, decision, action, revision, issuer, at, reason, authority,
        source, policy, order: order.pin, executor: caller.actor, executedAt: now,
      };
      return { effect: decision, records: [record], disposition: action === 'destroy' ? impact.actions : [] };
    } catch {
      return 'pending';
    }
  });
}

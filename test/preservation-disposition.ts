import { randomUUID } from 'node:crypto';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import type { Copy } from '../src/memory/read.ts';
import type { Terms } from '../src/preservation/commitment.ts';
import type { Disposition, DispositionCase } from '../src/preservation/disposition.ts';
import type { Impact, ImpactPage } from '../src/preservation/impact.ts';
import { boundedRequest, type Operation } from '../src/preservation/operations.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import { preserved } from './memory-fixture.ts';
import { dependencies } from './preservation-dependencies.ts';
import { ordersPin } from './preservation-fixture.ts';
import type { PreservationService } from './preservation-service.ts';
import type { PreservationStore } from './preservation-store.ts';

type Row = ImpactPage['rows'][number];
type Derived = Row & { text?: string; status?: 'supported' | 'unsupported' };
type Holdings = NonNullable<ReturnType<PreservationStore['holdings']>>;

// Only these non-quoting explanations have disclosure clearance under
// this synthetic order. Even a short new quotation needs separate review.
const cleared = new Set([
  'Meets the stated criterion.',
  'The finding stands for the named export only.',
  'The retained mapping still verifies that dependency.',
  'Operational use has ended. Keep the protected revision for the Secretariat.',
]);

// The service keeps the material separately from the impact pages so that
// the test can exercise missing or misdirected links on a "complete" page.
export class DispositionFile {
  readonly source: Pin;
  readonly staging: { pin: Pin; text: string }[] = [];
  readonly derived: Derived[] = [];
  readonly delegated: (review: DispositionCase['reviews'][number]) => boolean;
  facts: Omit<DispositionCase, 'rows' | 'complete' | 'held' | 'historyClear'>;

  constructor(service: PreservationService, access: Access, source: Pin, current: Holdings,
      action: Disposition['action'], existing?: Copy) {
    this.source = structuredClone(source);
    const { order: destruction, pages, reviews, authorised, extract, determination } = dependencies(this.source);
    const order = action === 'destroy' ? destruction : { ...destruction, pin: ordersPin('Order', 'retain-ledger') };
    this.delegated = authorised;
    const text = current.copy.text;
    this.staging.push({ pin: ordersPin('Staging', 'ledger'), text });
    const start = Buffer.byteLength('Ledger reads ');
    const fragment = preserved(source, text, start, start + Buffer.byteLength('order number →'));
    const copy = existing ?? { ...fragment, location: extract, provenance: { ...fragment.provenance, location: extract } };
    if (!existing) {
      service.seedProvenance(copy.provenance);
      service.seedCopy(source, copy);
    }

    for (const row of pages.flatMap(p => p.rows)) {
      if (row.tag === 'extract' || row.tag === 'copy' || row.tag === 'determination' ||
          pinKey(row.pin) === pinKey(source)) continue;
      const contents = row.tag === 'report' ? { text: 'The analyst reported “' + text + '”' } :
        row.tag === 'summary' ? { text: 'Ledger uses ' + fragment.text + ' orderNumber' } :
        row.tag === 'claim' || row.tag === 'lesson' ? { status: 'supported' as const } : {};
      this.derived.push({ ...row, ...contents });
    }

    const decision = ordersPin('Disposition', randomUUID());
    const issuer = 'Governing authority';
    const { policy, authority } = order;
    const governor = { ...access, actor: issuer };
    const revision = randomUUID();
    const at = service.policy.now();
    const approval = { decision, order: order.pin, source, policy, authority, issuer, at, action, revision,
      reason: action === 'destroy' ? 'mandatory-withdrawal' : 'permanent-archive' };
    const original = reviews.find(r => pinKey(r.item) === pinKey(determination))!;
    const judgements = [
      ...reviews.filter(r => r !== original),
      ...current.decisions.map(item => ({ ...original, item })),
    ].map(review => ({ ...review, order: order.pin, basis: revision, time: at }));
    const rows = this.rows(current, copy);
    this.facts = structuredClone({
      order, approvals: [approval], uses: current.uses, reviews: judgements,
      pages: [
        { ...pages[0], order: order.pin, revision, rows: rows.slice(0, 6) },
        { ...pages[1], order: order.pin, revision, rows: rows.slice(6) },
      ],
    });
    for (const pin of [authority, policy]) service.allowPin(governor, pin, action, 'default');
    for (const pin of [source, policy, order.pin, decision]) service.allowPin(access, pin, 'disposition', 'default');
    service.allowPin(access, source, action, 'default');
    for (const row of rows) {
      for (const effect of ['remove', 'retain', 'unsupported']) service.allowPin(access, row.pin, effect, 'default');
    }
    for (const review of judgements) {
      const reviewer = { ...access, actor: review.issuer };
      for (const pin of [review.item, review.authority]) service.allowPin(reviewer, pin, review.issue, 'default');
    }
  }

  request(service: PreservationService, access: Access, basis: Basis): Operation<Disposition> {
    const { decision: target, action, order, revision } = this.facts.approvals[0]!;
    const owner = access.actor;
    service.store.grant(access, owner, target);
    service.store.grantEffect(access, owner, target);
    service.store.setBasis(target, basis);
    service.store.touchProtected();
    return structuredClone({ id: target.name, target, owner, basis, payload: { order, decision: target, action, revision } });
  }

  rows(current: Holdings, extract: Copy): Row[] {
    const inputs = [this.source];
    return [
      { tag: 'source', pin: this.source },
      ...current.locations.map(({ pin }) => ({ tag: 'copy' as const, pin, inputs })),
      ...this.staging.map(({ pin }) => ({ tag: 'copy' as const, pin, inputs })),
      { tag: 'extract', pin: extract.location, inputs: [current.copy.pin] },
      ...current.locations.map(({ pin, provenance }) => ({
        tag: 'provenance' as const, pin: provenance, inputs: [pin],
      })),
      { tag: 'provenance', pin: extract.provenance.pin, inputs: [extract.location] },
      ...this.derived.map(({ text, status, ...row }) => row),
      ...current.decisions.map(pin => ({ tag: 'determination' as const, pin, inputs })),
    ];
  }

  historyClear(store: PreservationStore, terms: readonly Terms[],
      rules: readonly { review?: { reason: string } }[], extract: Copy) {
    const records = store.historyRecords();
    if (!records || !boundedRequest({ terms, rules, approvals: this.facts.approvals })) return false;
    const approved = (reasons: readonly string[]) => reasons.every(reason => cleared.has(reason));
    if (!terms.every(t => approved(t.assessment.reasons)) ||
        !rules.every(r => !r.review || cleared.has(r.review.reason))) return false;
    for (const row of records) {
      if (row.tag === 'attachment' && !approved(row.assessment.reasons)) return false;
      if (row.tag === 'check' && row.renewal && !approved(row.renewal.reasons)) return false;
      if (row.tag === 'pruned' && row.review && !cleared.has(row.review.reason)) return false;
    }
    // Check identifiers and other metadata as well as the explanations.
    const metadata = JSON.stringify({ records, terms, rules, approvals: this.facts.approvals });
    return !metadata.includes(this.staging[0]!.text) && !metadata.includes(extract.text);
  }

  surviving(actions: Impact['actions']) {
    const effects = new Map(actions.map(a => [pinKey(a.item), a.action]));
    const remaining: Derived[] = [];
    for (const row of this.derived) {
      const effect = effects.get(pinKey(row.pin));
      if (effect === 'remove') continue;
      if (row.text !== undefined) return;
      if (row.tag === 'lesson' || row.tag === 'claim') {
        remaining.push({ ...row, status: effect === 'unsupported' ? 'unsupported' : 'supported',
          inputs: row.inputs.filter(pin => effects.get(pinKey(pin)) !== 'remove') });
      } else remaining.push(row);
    }
    return remaining;
  }
}

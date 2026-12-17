import { validText } from '../execution/terms.ts';
import { origins } from '../lessons/contributions.ts';
import type { Contribution, Origin } from '../lessons/records.ts';
import { pinKey, type Pin } from '../memory/policy.ts';
import { boundedRequest } from './operations.ts';

type History = 'pin' | 'digests' | 'determination' | 'authority' | 'reasons' | 'time' | 'receipt' | 'gap';
export type Order = Readonly<{
  pin: Pin; source: Pin; policy: Pin; authority: Pin; scope: 'contents' | 'disputed';
  permittedHistory: readonly History[];
}>;

// Each row names an exact protected record. A Claim or Lesson links to the
// observations behind its assertions, never to an aggregate origin count.
type Row = Readonly<{ pin: Pin }> & (
  | Readonly<{ tag: 'source' }>
  | Readonly<{ tag: 'contribution'; contribution: Contribution }>
  | Readonly<{ tag: 'copy' | 'extract' | 'provenance' | 'report' | 'summary' | 'claim' | 'lesson' | 'determination';
      inputs: readonly Pin[] }>
);
export type ImpactPage = Readonly<{
  order: Pin; source: Pin; revision: string; cursor?: string; next?: string;
  rows: readonly Row[]; coverage?: 'complete' | 'incomplete';
}>;

type Action = Readonly<{ item: Pin; action: 'remove' | 'unsupported' | 'retain' }>;
export type Judgement = Action & Readonly<{
  issuer: string; authority: Pin; issue: 'support' | 'disclosure'; order: Pin;
  basis: string; time: number; reasons: readonly string[];
}>;
export type Impact = Readonly<{
  order: Pin; revision: string; affected: readonly Pin[]; actions: readonly Action[];
  independent: readonly Origin[]; unresolved: readonly Pin[]; ready: boolean;
}>;

function index(order: Order, pages: readonly ImpactPage[], revision: string) {
  const rows = new Map<string, Row>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (const [i, page] of pages.entries()) {
    if (page.revision !== revision || pinKey(page.order) !== pinKey(order.pin) ||
        pinKey(page.source) !== pinKey(order.source) || page.cursor !== cursor) return;
    cursor = page.next;
    if (i === pages.length - 1) {
      if (page.coverage !== 'complete' || cursor !== undefined) return;
    } else {
      if (page.coverage !== undefined || !validText(cursor) || cursors.has(cursor)) return;
      cursors.add(cursor);
    }
    for (const row of page.rows) {
      const key = pinKey(row.pin);
      if (row.pin.context !== order.source.context || rows.has(key) || rows.size >= 128) return;
      rows.set(key, row);
    }
  }
  if (rows.get(pinKey(order.source))?.tag === 'source') return rows;
}

function trace(rows: Map<string, Row>, source: Pin) {
  const visiting = new Set<string>();
  const affected = new Map<string, boolean>();
  const remaining: Contribution[] = [];
  const unresolved = new Map<string, Pin>();
  const root = pinKey(source);
  function visit(pin: Pin): boolean {
    const key = pinKey(pin);
    const row = rows.get(key);
    if (!row || visiting.has(key)) {
      unresolved.set(key, pin);
      return false;
    }
    if (affected.has(key)) return affected.get(key)!;
    visiting.add(key);
    let included = key === root;
    if (row.tag === 'contribution') {
      const c = row.contribution;
      if (pinKey(c.pin) !== key || c.assertion.pin.context !== source.context || origins([c]).unknown.length) {
        unresolved.set(key, pin);
      }
      for (const origin of c.assertion.origins) {
        for (const input of [...origin.sources, ...(origin.via ?? [])]) if (visit(input)) included = true;
      }
      // The order removes the whole observation, including any independent origins it carries.
      if (!included) remaining.push(c);
    } else if (row.tag !== 'source') {
      if (!row.inputs.length) unresolved.set(key, pin);
      for (const input of row.inputs) {
        if ((row.tag === 'claim' || row.tag === 'lesson') && rows.get(pinKey(input))?.tag !== 'contribution') {
          unresolved.set(key, pin);
        }
        if (visit(input)) included = true;
      }
    }
    visiting.delete(key);
    affected.set(key, included);
    return included;
  }
  const items = [...rows.values()].filter(row => visit(row.pin));
  if (unresolved.size) return { unresolved: [...unresolved.values()] };
  return { items, remaining };
}

function decide(row: Row, order: Order, remaining: readonly Contribution[], reviews: readonly Judgement[]):
    Action['action'] | undefined {
  const review = (issue: Judgement['issue']) => {
    const matches = reviews.filter(r => r.issue === issue && pinKey(r.item) === pinKey(row.pin));
    if (matches.length === 1) return matches[0]!.action;
  };
  switch (row.tag) {
    case 'source': case 'copy': case 'extract': case 'provenance': case 'contribution':
      return 'remove';
    case 'report':
      return review('disclosure') === 'remove' ? 'remove' : undefined;
    case 'summary': case 'determination': {
      const disclosure = review('disclosure');
      if (disclosure === 'remove' || (row.tag === 'determination' &&
          !order.permittedHistory.includes('determination'))) return 'remove';
      if (disclosure === 'retain') return 'retain';
      return;
    }
    case 'claim': case 'lesson': {
      const support = review('support');
      const inputs = new Set(row.inputs.map(pinKey));
      const linked = remaining.filter(c => inputs.has(pinKey(c.pin)));
      if (support === 'retain' && !origins(linked).independent.length) return;
      if (row.tag === 'claim') return support === 'unsupported' || support === 'retain' ? support : undefined;
      const disclosure = review('disclosure');
      if ((disclosure === 'remove' || disclosure === 'retain') && (support === 'remove' || support === 'retain')) {
        return disclosure === 'retain' && support === 'retain' ? 'retain' : 'remove';
      }
    }
  }
}

// The transaction supplies current delegations and time checks for each
// attributed review. Readiness alone never conveys authority to execute.
export function assessImpact(order: Order, pages: readonly ImpactPage[], reviews: readonly Judgement[],
    authorised: (review: Judgement) => boolean): Impact {
  const pending = (revision = '', unresolved = [order.source]): Impact => structuredClone({
    order: order.pin, revision, affected: [], actions: [], independent: [], unresolved, ready: false,
  });
  try {
    if (pages.length > 32 || reviews.length > 256 || !boundedRequest({ order, pages, reviews })) return pending();
    const revision = pages[0]?.revision;
    if (!validText(revision) || order.scope !== 'contents' || ![order.pin, order.policy, order.authority]
      .every(p => p.context === order.source.context && pinKey(p))) return pending();
    const rows = index(order, pages, revision);
    if (!rows) return pending(revision);
    const traced = trace(rows, order.source);
    if (traced.unresolved) return pending(revision, traced.unresolved);
    const { items, remaining } = traced;
    const valid = reviews.filter(r => pinKey(r.order) === pinKey(order.pin) && r.basis === revision &&
      r.authority.context === order.source.context && pinKey(r.authority) && validText(r.issuer) &&
      Number.isFinite(r.time) && r.reasons.length && r.reasons.every(validText) &&
      authorised(structuredClone(r)) === true);
    const actions: Action[] = [];
    const unresolved: Pin[] = [];
    for (const row of items) {
      const action = decide(row, order, remaining, valid);
      if (action) actions.push({ item: row.pin, action });
      else unresolved.push(row.pin);
    }
    return structuredClone({ order: order.pin, revision, affected: items.map(row => row.pin), actions,
      independent: origins(remaining).independent, unresolved, ready: !unresolved.length });
  } catch {
    return pending();
  }
}

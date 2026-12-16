import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { denied, inScope, type Activity } from '../src/memory/acceptance.ts';
import type { Access, Occurrence } from '../src/memory/policy.ts';
import { checkWindow, instructions, type Batch, type Facts, type Window, type Work } from '../src/memory/reconcile.ts';

type Key = { order: number; id: string };
type Position = {
  scope: Access; from: number; until: number; high: number;
  discovery?: Key; outstanding?: Key; next: 'discovery' | 'outstanding'; incomplete: boolean;
};
type Record = { facts: Facts; created: number; known: boolean };
type Row = { item: Work; occurrence: Occurrence; created: number };

function compare(a: Key, b: Key) {
  return a.order - b.order || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
}

function key({ source, programme, id }: Occurrence) {
  return JSON.stringify([source.context, programme, id]);
}

// Cursors are service-owned. New records cannot enter an interrupted pass,
// even if an effective timestamp sorts before the last inspected fact.
export class ReconciliationIndex {
  private sequence = 0;
  private records = new Map<string, Record>();
  private work = new Map<string, Row>();
  private cursors = new Map<string, Position>();

  get({ context, programme }: Access, id: string) {
    return this.records.get(JSON.stringify([context, programme, id]))?.facts;
  }

  seed(facts: Facts, open = false) {
    const id = key(facts.occurrence);
    const prior = this.records.get(id);
    const row = { facts: structuredClone(facts), created: prior?.created ?? ++this.sequence, known: false };
    this.records.set(id, row);
    if (open || prior?.known) this.track(facts.occurrence);
  }

  track(occurrence: Occurrence) {
    const record = this.records.get(key(occurrence)) ?? denied();
    if (record.known) return;
    const { intents, gaps } = instructions(record.facts);
    const groups = new Set([...intents, ...gaps.filter(g => g.reason !== 'excluded')].map(i => i.group));
    record.known = true;
    for (const [id, row] of this.work) {
      if (!('occurrence' in row.item) || key(row.occurrence) !== key(occurrence)) continue;
      if (!groups.delete(row.item.group)) this.work.delete(id);
    }
    for (const group of groups) {
      const item = { occurrence: occurrence.id, group };
      this.work.set(randomUUID(), { item, occurrence, created: ++this.sequence });
    }
  }

  accepted({ intent, receipt }: Activity) {
    if (intent.origin === 'policy') this.track(intent.occurrence);
    this.work.set(randomUUID(), { item: { receipt }, occurrence: intent.occurrence, created: ++this.sequence });
  }

  outstanding(access: Access, id: string) {
    const row = this.work.get(id);
    if (row && inScope(access, row.occurrence)) return structuredClone(row.item);
  }

  close(id: string) {
    this.work.delete(id);
  }

  markPartial(access: Access, cursor: string) {
    const position = this.cursors.get(cursor) ?? denied();
    if (!isDeepStrictEqual(position.scope, access)) denied();
    position.incomplete = true;
  }

  scan(access: Access, window: Window, allowed: boolean, visible: (item: Work) => boolean): Batch {
    checkWindow(window);
    const { cursor, from, until, limit } = window;
    const pos: Position = cursor === undefined
      ? { scope: access, high: this.sequence, from, until, next: 'discovery', incomplete: false }
      : structuredClone(this.cursors.get(cursor) ?? denied());
    if (!isDeepStrictEqual(pos.scope, access) || pos.from !== from || pos.until !== until) denied();
    if (!allowed) return { candidates: [], partial: true };
    const discovery: Key[] = [];
    const outstanding: Key[] = [];
    for (const { facts: { occurrence }, created } of this.records.values()) {
      const { effectiveAt: order, id } = occurrence;
      if (created > pos.high || !inScope(access, occurrence) || order < from || order >= until) continue;
      if (!visible({ occurrence: id })) pos.incomplete = true;
      else if (!pos.discovery || compare({ order, id }, pos.discovery) > 0) discovery.push({ order, id });
    }
    for (const [id, { created: order, item, occurrence }] of this.work) {
      if (order > pos.high || !inScope(access, occurrence)) continue;
      if (!visible(item)) pos.incomplete = true;
      else if (!pos.outstanding || compare({ order, id }, pos.outstanding) > 0) outstanding.push({ order, id });
    }
    discovery.sort(compare);
    outstanding.sort(compare);
    const candidates: Batch['candidates'][number][] = [];
    while (candidates.length < limit && (discovery.length || outstanding.length)) {
      if (discovery.length && (!outstanding.length || pos.next === 'discovery')) {
        pos.discovery = discovery.shift()!;
        candidates.push({ occurrence: pos.discovery.id });
        pos.next = 'outstanding';
      } else {
        pos.outstanding = outstanding.shift()!;
        candidates.push({ work: pos.outstanding.id });
        pos.next = 'discovery';
      }
    }
    if (discovery.length || outstanding.length) {
      const cursor = randomUUID();
      this.cursors.set(cursor, structuredClone(pos));
      return { candidates, cursor, partial: true };
    }
    return pos.incomplete ? { candidates, partial: true } : { candidates, covered: { from, until }, partial: false };
  }
}

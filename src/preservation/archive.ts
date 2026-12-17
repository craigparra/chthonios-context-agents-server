import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Access, Pin } from '../memory/policy.ts';
import { allowance, type Hit, type Page, type Query, type Source } from '../retrieval/discovery.ts';
import type { Route } from '../retrieval/policy.ts';
import { apply, boundedRequest, type Operation, type Result, type Store } from './operations.ts';

type Restore = { item: Pin; mandate: Pin };
export type Restoration = Readonly<Restore & { tag: 'restoration'; pin: Pin; issuer: string; at: number }>;
export type LedgerIndex = Readonly<{
  entry: Pin; current: Pin; previous: Pin; operational: boolean;
  routine: Query; research: Query; commission: Pin; from: number; until: number;
  curator: Access; restoration: Operation<Restore>;
}>;

export interface Archive {
  index(): LedgerIndex | undefined;
  permitted(access: Access, pin: Pin, operation: string): boolean;
  readable(access: Access, item: Pin): boolean;
  history(source: Pin): readonly Pin[];
}

// The Ledger index has two exact revisions, newest first. An archived
// revision may be visible to a researcher without being eligible routinely.
function visible(store: Store, access: Access, commission: Pin | undefined, route: Route, query: Query) {
  if (!boundedRequest(query)) return;
  return store.atomic(tx => {
    const archive = tx.archive;
    const index = archive?.index();
    if (!archive || !index) return;
    const { current, previous, routine, research, restoration } = index;
    const expected = commission ? research : routine;
    const authority = commission ?? routine.profile.bindings[0]!;
    if (!isDeepStrictEqual(access, expected.access) ||
        !isDeepStrictEqual({ ...query, remaining: expected.remaining }, expected) ||
        !expected.profile.routes.includes(route)) return;
    if (commission && (!isDeepStrictEqual(commission, index.commission) ||
        research.access.recipient !== routine.access.recipient || !(index.from <= tx.now() && tx.now() < index.until))) return;
    if (!archive.permitted(access, authority, route)) return;

    const restored = tx.read('records', restoration.target);
    const include = !!commission || index.operational ||
      (restored?.tag === 'restoration' && isDeepStrictEqual(restored.item, previous));
    const items = include ? [current, previous] : [current];
    return items.filter(item => archive.readable(access, item) &&
      (!commission || archive.readable(routine.access, item)));
  });
}

function source(store: Store, access: Access, commission: Pin | undefined, route: Route): Source {
  // Only one continuation is possible. Bind it to the visible result, never
  // to an inventory version or count that might disclose a hidden archive.
  let first: readonly Pin[] | undefined;
  const unavailable = (): Page => ({ route, state: 'unavailable', examined: 0, hits: [] });
  return {
    route,
    authorised(query, visited = true) {
      const items = visible(store, access, commission, route, query);
      return !!items && (!visited || !first || isDeepStrictEqual(items, first));
    },
    page(query, cursor) {
      const items = visible(store, access, commission, route, query);
      if (!items) return unavailable();
      const { remaining, ...binding } = query;
      const next = items.length > 1
        ? createHash('sha256').update(JSON.stringify([route, binding, items])).digest('hex') : undefined;
      if (cursor !== undefined && (cursor !== next || !isDeepStrictEqual(items, first))) return unavailable();
      if (cursor === undefined) first = items;
      const entry = items[cursor === undefined ? 0 : 1];
      if (!entry) return { route, state: 'exhausted', examined: 0, hits: [] };
      const limits = allowance(query);
      const hit: Hit = {
        entry, origins: [entry], routes: [route], reason: route + ' match', perspective: 'mapping',
        signals: { proximity: 1, significance: 1, recency: cursor === undefined ? 1 : 0, similarity: 0 },
      };
      if (!limits.pages || !limits.candidates || !limits.hits || Buffer.byteLength(JSON.stringify(hit)) > limits.bytes) {
        return { route, state: 'partial', examined: 0, hits: [] };
      }
      const continuation = cursor === undefined ? next : undefined;
      return { route, state: continuation ? 'partial' : 'exhausted', continuation, examined: 1, hits: [structuredClone(hit)] };
    },
  };
}

export function sources(store: Store, access: Access, commission?: Pin): readonly Source[] {
  if (!boundedRequest({ access, commission })) return [];
  const routes = store.atomic(tx => tx.archive?.index()?.routine.profile.routes ?? []);
  return routes.map(route => source(store, structuredClone(access), structuredClone(commission), route));
}

export function restore(store: Store, access: Access, op: Operation<Restore>): Result {
  return apply(store, access, op, (tx, caller, { owner, target, payload }) => {
    const archive = tx.archive;
    const index = archive?.index();
    if (!archive || !index || !isDeepStrictEqual(index.curator, caller) || owner !== caller.actor ||
        !isDeepStrictEqual(index.restoration.target, target) ||
        !isDeepStrictEqual(index.restoration.payload, payload) || !isDeepStrictEqual(index.previous, payload.item) ||
        !archive.permitted(caller, payload.mandate, 'restore')) return 'denied';
    if (index.operational || tx.read('records', target) || !archive.readable(caller, payload.item)) return 'pending';
    return { effect: target, records: [
      { tag: 'restoration', pin: target, issuer: caller.actor, at: tx.now(), ...payload },
    ] };
  });
}

export function dispositionHistory(store: Store, access: Access, source: Pin): readonly Pin[] {
  if (!boundedRequest({ access, source }) || source.context !== access.context) return [];
  return store.atomic(({ archive }) => {
    if (!archive?.permitted(access, source, 'disposition')) return [];
    const history = archive.history(source);
    if (history.length > 64) return [];
    return structuredClone(history.filter(pin => pin.context === access.context &&
      archive.permitted(access, pin, 'disposition')));
  });
}

import { createHash } from 'node:crypto';
import { pinKey, type Pin } from '../src/memory/policy.ts';
import { allowance, type Hit, type Page, type Query, type Source } from '../src/retrieval/discovery.ts';
import type { Route } from '../src/retrieval/policy.ts';
import type { OrdersFacts } from './retrieval-fixture.ts';

type Options = {
  authority?: () => string | undefined;
  purpose?: string;
  pageSize?: number;
  semantic?: boolean;
};
type Progress = {
  queue: { key: string; depth: number }[];
  offset: number;
  seen: Set<string>;
  clipped: boolean;
  emitted: number;
};
type Index = Source & { work: { pages: number; examined: number } };

export function indexed(facts: OrdersFacts, options: Options = {}): Index[] {
  const { start, pins, facts: { links } } = facts;
  const { plan, duty, finding, mapping7, mapping8, correction } = pins;
  const signals = new Map<string, Omit<Hit, 'routes' | 'reason'>>();
  function add(entry: Pin, origin: Pin, perspective: string, significance: number, recency: number) {
    signals.set(pinKey(entry), { entry, origins: [origin], perspective,
      signals: { significance, recency, proximity: 1, similarity: 0 } });
  }
  add(plan, plan, 'design', 0.6, 1);
  add(duty, duty, 'review', 0.6, 0.5);
  add(finding, mapping7, 'migration', 0.8, 0.3);
  add(mapping7, mapping7, 'migration', 0.5, 0.2);
  add(mapping8, mapping8, 'design', 0.5, 1);
  add(correction, correction, 'exception', 1, 0.9);

  // Only these exact revisions are visible to this appointment. Materialise
  // the adjacency lists at index time, before fan-out, paging or work counts.
  const graph = new Map<string, readonly Pin[]>();
  for (const key of signals.keys()) {
    graph.set(key, (links.get(key) ?? []).filter(p => signals.has(pinKey(p))));
  }
  const subject = new Map([['ledger', [finding, mapping7, mapping8, correction]]]);
  const time = new Map([['ledger', [mapping8, mapping7]]]);
  const associations = new Map([[pinKey(finding), [correction]], [pinKey(plan), [finding]]]);
  const semantic = new Map([['ledger', [mapping7]]]);

  function authorised({ access, profile, purpose, basis, authority }: Query): boolean {
    const current = options.authority ? options.authority() : 'r1';
    return !!current && authority === current && access.actor === start.actor && access.recipient === start.appointment &&
      access.programme === start.programme && access.context === start.context &&
      purpose === (options.purpose ?? 'review') && purpose === access.purpose &&
      profile.commission === start.commission && profile.goalRevision === start.goalRevision &&
      profile.context === start.context && profile.programme === start.programme && basis.context === start.context;
  }

  function source(route: Route, index: ReadonlyMap<string, readonly Pin[]>): Index {
    return paged(route, index, authorised, key => signals.has(key), (id, depth) => {
      const row = signals.get(id)!;
      return { ...row, routes: [route], reason: route + ' match',
        signals: { ...row.signals, proximity: 1 / depth, similarity: route === 'semantic' ? 1 : 0 } };
    }, options);
  }
  return [source('graph', graph), source('property', subject), source('temporal', time),
    source('association', associations), source('semantic', semantic)];
}

export function paged(route: Route, index: ReadonlyMap<string, readonly Pin[]>, authorised: Source['authorised'],
  known: (key: string) => boolean, lookup: (id: string, depth: number) => Hit, options: Options = {}): Index {
  const work = { pages: 0, examined: 0 };
  const cursors = new Map<string, { binding: string; progress: Progress }>();
  function page(q: Query, cursor?: string): Page {
    const { access, seed, profile, basis, authority, purpose } = q;
    const unavailable: Page = { route, state: 'unavailable', examined: 0, hits: [] };
    if (!authorised(q) || !profile.routes.includes(route) || (route === 'semantic' && options.semantic === false)) return unavailable;
    const binding = JSON.stringify([route, access, purpose, authority, profile, basis, seed]);
    const prior = cursor === undefined ? undefined : cursors.get(cursor);
    if (cursor !== undefined && prior?.binding !== binding) return unavailable;
    const key = typeof seed === 'string' ? seed.toLowerCase() : pinKey(seed);
    if (typeof seed !== 'string' && !known(key)) return unavailable;
    const startKey = route === 'graph' || route === 'association' || typeof seed === 'string' ? key : 'ledger';
    const progress: Progress = prior ? structuredClone(prior.progress) :
      { queue: [{ key: startKey, depth: 1 }], seen: new Set([startKey]), offset: 0, clipped: false, emitted: 0 };
    const limits = allowance(q);
    const hits: Hit[] = [];
    let examined = 0;
    let bytes = limits.bytes;
    work.pages++;
    const bound = Math.min(options.pageSize ?? 8, limits.candidates);
    while (progress.queue.length) {
      const node = progress.queue[0]!;
      const rows = index.get(node.key) ?? [];
      if (progress.offset >= rows.length || progress.offset >= profile.limits.fanout ||
          node.depth > profile.limits.depth) {
        if (progress.offset < rows.length) progress.clipped = true;
        progress.queue.shift();
        progress.offset = 0;
        continue;
      }
      if (!limits.hits || !limits.pages || !bytes || examined >= bound) break;
      const id = pinKey(rows[progress.offset]!);
      const hit = lookup(id, node.depth);
      examined++;
      work.examined++;
      bytes -= Buffer.byteLength(JSON.stringify(hit));
      if (bytes < 0) break;
      hits.push(hit);
      progress.offset++;
      if (route === 'graph' && !progress.seen.has(id)) {
        progress.seen.add(id);
        progress.queue.push({ key: id, depth: node.depth + 1 });
      }
    }
    progress.emitted += hits.length;
    let continuation: string | undefined;
    if (progress.queue.length && hits.length) {
      continuation = createHash('sha256').update(JSON.stringify([binding, progress.emitted])).digest('hex');
      cursors.set(continuation, { binding, progress });
    }
    const state = progress.queue.length || progress.clipped ? 'partial' : 'exhausted';
    return { route, examined, hits: structuredClone(hits), continuation, state };
  }
  return { route, authorised, page, work };
}

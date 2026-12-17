import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import type { Basis } from './basis.ts';
import type { Profile, Route } from './policy.ts';

type Allowance = Readonly<{ pages: number; candidates: number; bytes: number; hits: number }>;
export type Query = Readonly<{
  access: Access;
  authority: string;
  profile: Profile;
  basis: Basis;
  purpose: string;
  seed: Pin | string;
  remaining: Allowance;
}>;

export type Hit = Readonly<{
  entry: Pin;
  origins: readonly Pin[];
  routes: readonly Route[];
  perspective: string;
  reason: string;
  signals: Readonly<{ proximity: number; significance: number; recency: number; similarity: number }>;
}>;

export type Page = Readonly<{
  route: Route;
  state: 'partial' | 'exhausted' | 'unavailable';
  continuation?: string;
  examined: number;
  hits: readonly Hit[];
}>;
export type Source = Readonly<{
  route: Route;
  // Query authority is shared across routes, independent of index availability.
  // Check page visibility only for sources visited in this traversal.
  authorised(q: Query, visited?: boolean): boolean;
  page(q: Query, cursor?: string): Page;
}>;
export type Search = Readonly<{
  routes: readonly Page[];
  examined: number;
  hits: readonly Hit[];
  selected: readonly Hit[];
}>;

export function allowance({ profile: { limits }, remaining }: Query): Allowance {
  function cap(value: number, ceiling: number) {
    return Number.isSafeInteger(value) && value > 0 ? Math.min(value, ceiling) : 0;
  }
  return { pages: cap(remaining.pages, limits.pages), candidates: cap(remaining.candidates, limits.candidates),
    bytes: cap(remaining.bytes, limits.bytes), hits: cap(remaining.hits, limits.candidates) };
}

function merge(hits: readonly Hit[]): Hit[] {
  const groups = new Map<string, Hit[]>();
  // pinKey folds names. Keep one observed spelling independent of page order.
  const pins = new Map<string, Pin>();
  for (const hit of hits) {
    for (const pin of [hit.entry, ...hit.origins]) {
      const key = pinKey(pin);
      const current = pins.get(key);
      if (!current || pin.name < current.name) pins.set(key, pin);
    }
    const id = pinKey(hit.entry);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(hit);
  }
  return [...groups.keys()].sort().map(id => {
    const group = groups.get(id)!;
    const origins = new Set(group.flatMap(h => h.origins.map(pinKey)));
    const routes = [...new Set(group.flatMap(h => h.routes))].sort();
    const reason = [...new Set(group.map(h => h.reason))].sort().join(', ');
    const perspective = group.map(h => h.perspective).sort()[0]!;
    const best = (key: keyof Hit['signals']) => group.reduce((n, h) => Math.max(n, h.signals[key]), 0);
    return { entry: pins.get(id)!, routes, reason, perspective,
      origins: [...origins].sort().map(key => pins.get(key)!),
      signals: { proximity: best('proximity'), significance: best('significance'),
        recency: best('recency'), similarity: best('similarity') } };
  });
}

export function rank(hits: readonly Hit[], profile: Profile): Hit[] {
  const weights = profile.ranking.name === 'auditor'
    ? { proximity: 2, significance: 6, recency: 2, similarity: 1, diversity: 3 }
    : profile.ranking.name === 'architect'
      ? { proximity: 3, significance: 1, recency: 1, similarity: 6, diversity: 2 }
      : { proximity: 3, significance: 3, recency: 2, similarity: 2, diversity: 3 };
  const seen = new Set<string>();
  const perspectives = new Set<string>();
  function score(hit: Hit) {
    const s = hit.signals;
    const independent = hit.origins.some(p => !seen.has(pinKey(p)));
    return s.proximity * weights.proximity + s.significance * weights.significance +
      s.recency * weights.recency + s.similarity * weights.similarity +
      weights.diversity * ((perspectives.has(hit.perspective) ? 0 : 1) + (independent ? 1 : -1));
  }
  // merge returns canonical pin order. Strict improvement keeps that tie break.
  const pool = merge(hits);
  const selected: Hit[] = [];
  while (pool.length) {
    const best = pool.reduce((a, b) => score(b) > score(a) ? b : a);
    pool.splice(pool.indexOf(best), 1);
    selected.push(best);
    perspectives.add(best.perspective);
    for (const origin of best.origins) seen.add(pinKey(origin));
  }
  return structuredClone(selected);
}

export function discover(q: Query, sources: readonly Source[]): Search {
  const remaining = { ...allowance(q) };
  let examined = 0;
  const routes: Page[] = [];
  const visited = new Set<Source>();
  // Give each permitted index a turn before following another continuation.
  const pending = q.profile.routes.map((route, i) => {
    const source = sources.find(s => s.route === route);
    routes.push({ route, hits: [], examined: 0, state: source ? 'partial' : 'unavailable' });
    return { source, i, cursors: new Set<string>() };
  });
  while (pending.length && remaining.pages && remaining.candidates && remaining.bytes && remaining.hits) {
    const turn = pending.shift()!;
    const { source, i, cursors } = turn;
    if (!source) continue;
    visited.add(source);
    const previous = routes[i]!;
    const page = source.page({ ...q, remaining: { ...remaining } }, previous.continuation);
    remaining.pages--;
    const count = Number.isSafeInteger(page.examined) && page.examined >= 0 ? page.examined : remaining.candidates;
    examined += count;
    remaining.candidates -= count;
    if (page.hits.length <= count && remaining.candidates >= 0) {
      for (const hit of page.hits) remaining.bytes -= Buffer.byteLength(JSON.stringify(hit));
    }
    if (page.route !== source.route || count !== page.examined || count < page.hits.length ||
        remaining.candidates < 0 || remaining.bytes < 0 || page.state === 'unavailable') {
      routes[i] = { route: previous.route, state: 'unavailable', examined: previous.examined + count, hits: [] };
      if (remaining.candidates < 0 || remaining.bytes < 0) break;
      continue;
    }
    const next = page.state === 'partial' && page.continuation && !cursors.has(page.continuation)
      ? page.continuation : undefined;
    routes[i] = { route: previous.route, state: page.state, examined: previous.examined + page.examined,
      hits: [...previous.hits, ...page.hits], continuation: next };
    if (next) {
      cursors.add(next);
      pending.push(turn);
    }
  }
  if (sources.some(source => q.profile.routes.includes(source.route) && !source.authorised(q, visited.has(source)))) {
    return { routes: routes.map(({ route, examined }) => ({ route, examined, hits: [], state: 'unavailable' })),
      examined, hits: [], selected: [] };
  }
  const hits = rank(routes.flatMap(page => page.hits), q.profile);
  return structuredClone({ routes, examined,
    hits, selected: hits.slice(0, remaining.hits) });
}

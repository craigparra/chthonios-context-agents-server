import assert from 'node:assert/strict';
import test from 'node:test';
import { pinKey } from '../src/memory/policy.ts';
import { discover, rank, type Query, type Source } from '../src/retrieval/discovery.ts';
import { resolve } from '../src/retrieval/policy.ts';
import { orders } from './retrieval-fixture.ts';
import { indexed } from './retrieval-index.ts';
import { ScopeStore } from './retrieval-scopes.ts';

const facts = orders();
const { start, terms, policies, bindings, pins } = facts;
const profile = resolve(start, terms, policies, bindings)!;
const access = { actor: start.actor, context: start.context, programme: start.programme,
  recipient: start.appointment, purpose: 'review' };
const q: Query = {
  profile: { ...profile, limits: { ...profile.limits, pages: 100, candidates: 100, fanout: 64, bytes: 65536 } },
  purpose: access.purpose, access, authority: 'r1', basis: new ScopeStore().snapshot('visible'),
  seed: pins.finding, remaining: { pages: 100, candidates: 100, bytes: 65536, hits: 2 },
};

function history(hidden = false) {
  const links = new Map(facts.facts.links);
  const leads = Array.from({ length: 50 }, () => pins.mapping7);
  if (hidden) {
    const secret = { ...pins.finding, name: 'restricted' };
    leads.unshift(secret);
    for (let i = 0; i < 10000; i++) links.set(pinKey({ ...secret, name: 'other-' + i }), [secret]);
  }
  links.set(pinKey(pins.finding), leads);
  return { ...facts, facts: { ...facts.facts, links } };
}

test('Repeated leads do not crowd out independent evidence', () => {
  const sources = indexed(history());
  const original = discover(q, sources);
  const reversed = discover(q, indexed(history(), { pageSize: 1 }).reverse());
  assert.deepEqual(reversed.selected, original.selected);
  const repeated = original.hits.find(hit => hit.entry.revision === '7')!;
  assert.equal(repeated.origins.length, 1);
  assert.ok(repeated.routes.includes('graph') && repeated.routes.includes('temporal'));
  assert.equal(new Set(original.selected.flatMap(hit => hit.origins.map(pinKey))).size, 2);
  assert.equal(original.routes.length, 5);
  assert.ok(original.routes.every(page => page.hits.length && page.state === 'exhausted'));
  const variant = (name: string) => discover({ ...q, profile: { ...q.profile, ranking: { name } } }, sources);
  const auditor = variant('auditor');
  const architect = variant('architect');
  assert.notDeepEqual(auditor.selected, architect.selected);
  const tie = [pins.mapping8, pins.mapping7].map(entry => ({ ...repeated, entry }));
  assert.deepEqual(rank(tie, profile), rank(tie.reverse(), profile));
  assert.deepEqual(rank(tie, profile)[0]?.entry, pins.mapping7);

  const noisy = indexed(history(true));
  const hidden = discover(q, noisy);
  assert.deepEqual(hidden.selected, original.selected);
  assert.deepEqual(hidden, original);
  assert.equal(noisy.reduce((n, s) => n + s.work.examined, 0), original.examined);
  const noSemantic = discover(q, indexed(history(), { semantic: false }));
  assert.ok(noSemantic.hits.length > 0);
  assert.equal(noSemantic.routes.find(p => p.route === 'semantic')?.state, 'unavailable');
});

test('Every page requires the same authorised caller, purpose, route, query and visible basis', () => {
  let authority: string | undefined = 'r1';
  const sources = indexed(history(), { pageSize: 2, authority: () => authority });
  const graph = sources.find(s => s.route === 'graph')!;
  const first = graph.page(q);
  assert.ok(first.continuation);
  assert.deepEqual(first, indexed(history(true), { pageSize: 2 }).find(s => s.route === 'graph')!.page(q));
  const duplicatePage = graph.page(q, first.continuation);
  const limit = 2;
  assert.ok(duplicatePage.examined <= limit);
  assert.equal(duplicatePage.examined, 2);
  assert.deepEqual(duplicatePage.hits, first.hits);
  first.hits[0]!.entry.name = 'tampered';
  assert.deepEqual(graph.page(q, first.continuation), duplicatePage);
  const scopes = new ScopeStore();
  scopes.mutate('refutation');
  for (const change of [
    { seed: pins.plan }, { basis: scopes.snapshot('visible') }, { purpose: 'other' },
    { access: { ...access, actor: 'other' } }, { access: { ...access, recipient: 'other' } },
  ]) assert.equal(graph.page({ ...q, ...change }, first.continuation).state, 'unavailable');
  assert.equal(sources.find(s => s.route === 'property')!.page(q, first.continuation).state, 'unavailable');
  authority = 'r2';
  assert.equal(graph.page({ ...q, authority }, first.continuation).state, 'unavailable');
  authority = undefined;
  const revoked = graph.page(q, first.continuation);
  assert.equal(revoked.hits.length, 0);
  assert.equal(revoked.state, 'unavailable');
});

test('Bound route work, results and bytes and stop cycling continuations', () => {
  const graph = indexed(history(), { pageSize: 2 }).find(s => s.route === 'graph')!;
  const limited = discover({ ...q, remaining: { ...q.remaining, candidates: 5 } }, [graph]);
  assert.equal(limited.examined, 5);
  assert.equal(graph.work.examined, 5);
  assert.equal(graph.work.pages, 3);
  assert.equal(limited.routes[0]?.state, 'partial');
  assert.ok(limited.routes[0]?.continuation);
  const cyclic: Source = { ...graph, page: () => graph.page(q) };
  const stopped = discover(q, [cyclic]);
  assert.equal(stopped.examined, 4);
  assert.equal(stopped.routes[0]?.state, 'partial');
  assert.equal(stopped.routes[0]?.continuation, undefined);
  const tight = { ...profile, routes: ['graph'] as const, limits: { ...profile.limits, depth: 1, fanout: 1 } };
  const narrow = discover({ ...q, profile: tight }, indexed(facts));
  assert.equal(narrow.examined, 1);
  assert.equal(narrow.routes[0]?.state, 'partial');
  const tiny = discover({ ...q, remaining: { ...q.remaining, bytes: 1 } }, indexed(facts));
  assert.equal(tiny.hits.length, 0);
  assert.equal(tiny.selected.length, 0);
  const one = discover({ ...q, seed: 'ledger', remaining: { ...q.remaining, pages: 1, hits: 1 },
    profile: { ...q.profile, routes: ['property'] } }, indexed(facts));
  assert.equal(one.selected.length, 1);
  assert.ok(one.hits.length > one.selected.length);
});

test('A refused continuation withdraws the route and an over-budget page yields no hits', () => {
  let revision = 0;
  const graph = indexed(history(), { pageSize: 1, authority: () => ++revision === 1 ? 'r1' : 'r2' })[0]!;
  const lost = discover(q, [graph]);
  assert.equal(lost.routes[0]!.state, 'unavailable');
  assert.deepEqual(lost.hits, []);
  assert.equal(lost.examined, 1);
  const index = indexed(history())[0]!;
  const ignored: Source = { ...index, page: () => index.page(q) };
  const exceeded = discover({ ...q, remaining: { ...q.remaining, bytes: 4, pages: 1 } }, [ignored]);
  assert.deepEqual(exceeded.hits, []);
  assert.equal(exceeded.routes[0]!.state, 'unavailable');
});

test('Authority loss after a page withdraws every route before returning the search', () => {
  for (const pages of [5, 1]) {
    let reads = 0;
    const sources = indexed(facts, { authority: () => ++reads === 1 ? 'r1' : undefined });
    const search = discover({ ...q, remaining: { ...q.remaining, pages } }, sources);
    assert.ok(search.examined > 0);
    assert.equal(search.hits.length, 0);
    assert.equal(search.selected.length, 0);
    for (const route of search.routes) {
      assert.equal(route.state, 'unavailable');
      assert.equal(route.hits.length, 0);
      assert.equal(route.continuation, undefined);
    }
  }
});

test('Equivalent entry and origin names have a stable representative', () => {
  const hit = indexed(facts)[0]!.page(q).hits[0]!;
  const upper = { ...pins.mapping7, name: 'LEDGER' };
  const lower = pins.mapping7;
  const hits = [{ ...hit, entry: upper, origins: [lower] }, { ...hit, entry: lower, origins: [upper] }];
  const ranked = rank(hits, profile);
  assert.deepEqual(ranked, rank(hits.reverse(), profile));
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0]?.origins.length, 1);
});

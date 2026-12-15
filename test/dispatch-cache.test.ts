import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { routeCache, type Cache, type ConfigSource } from '../src/dispatch/cache.ts';
import type { Configuration } from '../src/dispatch/subscriptions.ts';
import { configuration, publication } from './dispatch-fixture.ts';

const limits = { depth: 5, predicates: 20, candidates: 50 };

function fixture(contexts = ['orders']) {
  const watches = new Set<(context: string) => void>();
  const ticks = new Set<() => void>();
  const state = { now: 0, loads: [] as string[], load: async (_context: string) => configuration() };
  const source: ConfigSource = {
    watch(changed) {
      watches.add(changed);
      return () => watches.delete(changed);
    },
    load(context) {
      state.loads.push(context);
      assert.equal(watches.size, 1);
      return state.load(context);
    },
  };
  const cache = routeCache(source, contexts, limits, {
    now: () => state.now,
    every(ms, tick) {
      assert.equal(ms, 30);
      ticks.add(tick);
      return () => ticks.delete(tick);
    },
  }, 30, 100);
  return { cache, state, watches, ticks };
}

function capture(cache: Cache, context = 'orders') {
  const snapshot = cache.capture(context);
  assert.ok(typeof snapshot === 'object');
  return snapshot;
}

test('late refresh cannot restore a disabled selector or extend expiry on invalid configuration', async () => {
  const { cache, state } = fixture();
  await cache.start();
  const capturedBefore = capture(cache);
  const held = Promise.withResolvers<Configuration>();
  state.load = () => held.promise;
  const old = cache.refresh('orders');
  state.now = 10;
  const disabled = configuration();
  disabled.revision = 3;
  delete disabled.classes[0]!.subscriptionSelector;
  state.load = async () => disabled;
  await cache.refresh('orders');
  state.now = 40;
  held.resolve({ ...configuration(), revision: 2 });
  await old;
  const broken = configuration();
  broken.revision = 4;
  broken.subscriptions[0]!.resource.spec.match.verbs = [];
  state.load = async () => broken;
  await cache.refresh('orders');
  state.now = 109;
  const current = capture(cache);
  assert.equal(capturedBefore.index.match(publication()).hits.length, 1);
  assert.equal(current.revision, 3);
  assert.equal(current.index.match(publication()).hits.length, 0);
  assert.ok(Object.isFrozen(current) && Object.isFrozen(current.index));
  state.now = 110;
  assert.equal(cache.capture('orders'), 'expired');
  state.load = async () => configuration();
  await cache.refresh('orders');
  assert.equal(cache.capture('orders'), 'expired');
  cache.close();
});

test('only a fresh identical reload can renew a revision', async () => {
  const { cache, state } = fixture();
  const original = configuration();
  state.load = async () => original;
  await cache.start();
  const before = capture(cache);
  state.now = 5;
  const held = Promise.withResolvers<Configuration>();
  state.load = () => held.promise;
  const late = cache.refresh('orders');
  state.now = 20;
  state.load = async () => configuration();
  await cache.refresh('orders');
  assert.equal(capture(cache).expiresAt, 120);
  assert.equal(before.expiresAt, 100);
  state.now = 70;
  held.resolve(configuration());
  await late;
  assert.equal(capture(cache).expiresAt, 120);
  delete original.classes[0]!.subscriptionSelector;
  state.load = async () => original;
  await cache.refresh('orders');
  assert.equal(capture(cache).index.match(publication()).hits.length, 1);
  assert.equal(capture(cache).expiresAt, 120);
  state.now = 120;
  assert.equal(cache.capture('orders'), 'expired');
  cache.close();
});

test('failed initial load is repaired periodically, independently of another context', async () => {
  const { cache, state, watches, ticks } = fixture(['orders', 'other']);
  const other = { ...configuration(), context: 'other', sources: [] };
  state.load = async context => {
    if (context === 'orders') throw Error('offline');
    return other;
  };
  await cache.start();
  assert.equal(cache.capture('orders'), 'missing');
  assert.equal(capture(cache, 'other').context, 'other');
  state.load = async () => ({ ...configuration(), revision: 5 });
  state.now = 30;
  for (const tick of ticks) tick();
  await setImmediate();
  assert.equal(capture(cache).revision, 5);
  assert.equal(capture(cache, 'other').revision, 1);
  state.load = async () => ({ ...configuration(), revision: 6 });
  for (const changed of watches) {
    changed('orders');
    changed('unknown');
  }
  await setImmediate();
  assert.equal(capture(cache).revision, 6);
  assert.equal(state.loads.includes('unknown'), false);
  cache.close();
  assert.equal(watches.size, 0);
  assert.equal(ticks.size, 0);
});

test('refresh bursts share one trailing load after both available loads start', async () => {
  const { cache, state, watches } = fixture();
  await cache.start();
  const held = Promise.withResolvers<Configuration>();
  state.load = () => held.promise;
  for (let i = 0; i < 500; i++) for (const changed of watches) changed('orders');
  const queued = cache.refresh('orders');
  assert.equal(state.loads.length, 3);
  state.load = async () => ({ ...configuration(), revision: 4 });
  held.resolve(configuration());
  await queued;
  assert.equal(state.loads.length, 4);
  assert.equal(capture(cache).revision, 4);
  cache.close();
});

test('close discards pending results and cancels queued refreshes', async () => {
  const { cache, state } = fixture();
  const held = Promise.withResolvers<Configuration>();
  state.load = () => held.promise;
  const pending = [cache.start(), cache.refresh('orders'), cache.refresh('orders')];
  cache.close();
  held.resolve(configuration());
  await Promise.all(pending);
  await cache.refresh('orders');
  assert.equal(cache.capture('orders'), 'missing');
  assert.equal(state.loads.length, 2);
});

test('a superseded load cannot renew after a newer failed refresh', async () => {
  const { cache, state } = fixture();
  await cache.start();
  state.now = 20;
  const held = Promise.withResolvers<Configuration>();
  state.load = () => held.promise;
  const old = cache.refresh('orders');
  state.load = async () => { throw Error('offline'); };
  await cache.refresh('orders');
  state.now = 100;
  held.resolve(configuration());
  await old;
  assert.equal(cache.capture('orders'), 'expired');
  cache.close();
});

test('invalid intervals cannot create a hot timer or unbounded lifetime', () => {
  const source = { load: async () => configuration(), watch: () => () => {} };
  const clock = { now: () => 0, every: () => () => {} };
  for (const ms of [0, -1, Infinity, NaN, 0.5]) {
    assert.throws(() => routeCache(source, ['orders'], limits, clock, ms, 100));
    assert.throws(() => routeCache(source, ['orders'], limits, clock, 30, ms));
  }
});

test('inherited selector conditions cannot disappear during cloning and broaden a route', async () => {
  const { cache, state } = fixture();
  const invalid = configuration();
  for (const sub of [invalid.subscriptions[0]!, invalid.approvals[0]!.subscription]) {
    sub.resource.spec.match.labels = Object.create({ status: 'private' });
  }
  state.load = async () => invalid;
  await cache.start();
  assert.equal(cache.capture('orders'), 'missing');
  cache.close();
});

test('a non-enumerable selector cannot activate an unchanged revision or renew expiry', async () => {
  const { cache, state } = fixture();
  const disabled = configuration();
  delete disabled.classes[0]!.subscriptionSelector;
  state.load = async () => disabled;
  await cache.start();
  assert.equal(capture(cache).index.match(publication()).hits.length, 0);
  state.now = 10;
  const enabled = configuration();
  Object.defineProperty(enabled.classes[0]!, 'subscriptionSelector', { enumerable: false });
  state.load = async () => enabled;
  await cache.refresh('orders');
  const current = capture(cache);
  assert.equal(current.index.match(publication()).hits.length, 0);
  assert.equal(current.expiresAt, 100);
  cache.close();
});

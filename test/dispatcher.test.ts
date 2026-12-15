import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { routeCache } from '../src/dispatch/cache.ts';
import { dispatcher } from '../src/dispatch/dispatcher.ts';
import type { ResponseStore, Resume } from '../src/dispatch/responses.ts';
import { configuration, publication } from './dispatch-fixture.ts';

const limits = { pending: 1, dispatches: 1, attempts: 1, maxEffects: 4 };
const deny: Resume = async () => 'denied';
const store: ResponseStore = { async commit() { return 'denied'; }, async resolve() { return undefined; } };

async function routes(config = configuration()) {
  const clock = { time: 0, now: () => clock.time, every: () => () => {} };
  const cache = routeCache({ load: async () => config, watch: () => () => {} }, ['orders'],
    { depth: 5, predicates: 10, candidates: 20 }, clock, 10, 20);
  await cache.start();
  const captures: string[] = [];
  const matches: [string, number][] = [];
  const capture = cache.capture;
  cache.capture = context => {
    captures.push(context);
    const snapshot = capture(context);
    if (typeof snapshot === 'string') return snapshot;
    return { ...snapshot, index: { match(event) {
      matches.push([event.id, snapshot.revision]);
      if (event.id === 'broken') throw Error('sensitive data');
      return snapshot.index.match(event);
    } } };
  };
  return { cache, captures, matches, config, clock };
}

test('deferred dispatch preserves the queued revision and drops overflow', async () => {
  const { cache, config, matches, captures } = await routes();
  const release = Promise.withResolvers<void>();
  let active = 0, peak = 0;
  const queue = dispatcher(cache, { ...store, async commit() {
    peak = Math.max(++active, peak);
    await release.promise;
    active--;
    return 'dispatched';
  } }, deny, limits);
  queue.accept({ ...publication(), id: 'first' });
  await Promise.resolve();
  assert.deepEqual(matches, []);
  await turn();
  assert.equal(active, 1);
  config.revision = 2;
  await cache.refresh('orders');
  queue.accept({ ...publication(), id: 'second' });
  queue.accept({ ...publication(), id: 'third' });
  assert.equal(captures.length, 3);
  config.revision = 3;
  await cache.refresh('orders');
  await turn();
  assert.deepEqual(matches, [['first', 1]]);
  release.resolve();
  await queue.idle();
  assert.deepEqual(matches, [['first', 1], ['second', 2]]);
  assert.equal(captures.length, 3);
  const counts = queue.counts();
  assert.deepEqual([counts.accepted, counts.dropped.capacity, peak, counts.dispatched], [3, 1, 1, 2]);
});

test('expired queued work is never matched even after a refresh', async () => {
  const { cache, matches, clock } = await routes();
  const release = Promise.withResolvers<void>();
  const queue = dispatcher(cache, { ...store, async commit() {
    await release.promise;
    return 'denied';
  } }, deny, limits);
  queue.accept({ ...publication(), id: 'first' });
  await turn();
  queue.accept(publication());
  clock.time = 20;
  queue.accept(publication());
  queue.accept({ ...publication(), context: 'missing' });
  await cache.refresh('orders');
  release.resolve();
  await queue.idle();
  assert.deepEqual(matches, [['first', 1]]);
  const { dropped, denied } = queue.counts();
  assert.deepEqual([dropped.missing, dropped.expired, denied], [1, 2, 1]);
});

test('close drains active work, discards pending work and never replays', async () => {
  const { cache, matches } = await routes();
  const release = Promise.withResolvers<void>();
  const queue = dispatcher(cache, { ...store, async commit() {
    await release.promise;
    throw Error('private error');
  } }, deny, limits);
  queue.accept(publication());
  await turn();
  queue.accept(publication());
  let closed = false;
  const closing = queue.close().then(() => { closed = true; });
  queue.accept(publication());
  await turn();
  assert.equal(closed, false);
  release.resolve();
  await Promise.all([closing, queue.close(), queue.idle()]);
  const { dropped, failed } = queue.counts();
  assert.deepEqual([dropped.shutdown, failed], [2, 1]);
  const restarted = dispatcher(cache, store, deny, limits);
  await restarted.idle();
  assert.equal(restarted.counts().accepted, 0);
  assert.equal(matches.length, 1);
});

function programmes() {
  const config = configuration();
  config.bindings.push({ ...config.bindings[0]!, id: 'second', programme: 'Procurement',
    grant: 'procurement-grant', mandate: 'procurement-mandate' });
  return config;
}

test('matching failures release slots and one programme failure leaves other responses intact', async () => {
  const { cache } = await routes(programmes());
  const writes: string[] = [];
  const ports: ResponseStore = { ...store, async commit(effect) {
    if (effect.programme === 'Orders') throw Error('private error');
    writes.push(effect.programme);
    return 'dispatched';
  } };
  const queue = dispatcher(cache, ports, deny, limits);
  queue.accept({ ...publication(), id: 'broken' });
  queue.accept(publication());
  await queue.idle();
  const { dispatchFailures, failed, dispatched } = queue.counts();
  assert.deepEqual([dispatchFailures, failed, dispatched], [1, 1, 1]);
  assert.deepEqual(writes, ['Procurement']);
  const limited = dispatcher(cache, ports, deny, { ...limits, maxEffects: 1 });
  limited.accept(publication());
  await limited.idle();
  assert.equal(limited.counts().dropped.fanout, 1);
  assert.equal(limited.counts().failed, 0);
  assert.deepEqual(writes, ['Procurement']);
});

test('attempt saturation skips claim without retry and releases capacity on executor error', async () => {
  const config = configuration();
  const subscription = config.subscriptions[0]!;
  subscription.resource.spec.response.type = 'resume';
  config.approvals[0]!.level = 'responsibility';
  config.approvals[0]!.subscription = structuredClone(subscription);
  Object.assign(config.bindings[0]!, { response: 'resume', commission: 'ledger' });
  const { cache } = await routes(config);
  const release = Promise.withResolvers<void>();
  let peak = 0, active = 0;
  const launched: string[] = [];
  const queue = dispatcher(cache, { ...store, async resolve(effect) {
    return { request: { context: effect.context, appointment: effect.appointment, commission: effect.commission!,
      actor: 'analyst', attempt: effect.notice.id }, activation: { activation: Symbol() } };
  } }, async request => {
    launched.push(request.attempt);
    peak = Math.max(++active, peak);
    await release.promise;
    active--;
    if (request.attempt === 'first') throw Error('executor failure');
    return 'dispatched';
  }, { ...limits, dispatches: 2 });
  queue.accept({ ...publication(), id: 'first' });
  queue.accept({ ...publication(), id: 'second' });
  await turn();
  assert.equal(queue.counts().attemptsDropped, 1);
  release.resolve();
  await queue.idle();
  queue.accept({ ...publication(), id: 'third' });
  await queue.idle();
  assert.deepEqual(launched, ['first', 'third']);
  const { attemptsDropped, failed, dispatched } = queue.counts();
  assert.deepEqual([peak, attemptsDropped, failed, dispatched], [1, 1, 1, 1]);
});

test('invalid and unmatched publications make no service or executor calls', async () => {
  const { cache } = await routes();
  let calls = 0;
  async function unexpected(): Promise<never> { calls++; throw Error(); }
  const queue = dispatcher(cache, { commit: unexpected, resolve: unexpected }, unexpected, limits);
  queue.invalid();
  queue.accept({ ...publication(), verb: 'update' });
  await queue.idle();
  const counts = queue.counts();
  assert.deepEqual([calls, counts.invalid, counts.accepted, counts.unmatched], [0, 1, 1, 1]);
  counts.dropped.capacity = 5;
  assert.equal(queue.counts().dropped.capacity, 0);
});

test('capacity requires positive safe integers', async () => {
  const { cache } = await routes();
  for (const key of Object.keys(limits)) {
    for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => dispatcher(cache, store, deny, { ...limits, [key]: value }), RangeError);
    }
  }
});

test('a capture failure is isolated and queued publications match in FIFO order', async () => {
  const { cache, matches } = await routes();
  const capture = cache.capture;
  cache.capture = context => {
    if (context === 'broken') throw Error('private data');
    return capture(context);
  };
  const queue = dispatcher(cache, store, deny, { ...limits, pending: 2 });
  queue.accept({ ...publication(), context: 'broken' });
  for (const id of ['one', 'two', 'three']) queue.accept({ ...publication(), id });
  await queue.idle();
  assert.deepEqual(matches, [['one', 1], ['two', 1], ['three', 1]]);
  assert.equal(queue.counts().dispatchFailures, 1);
  assert.doesNotMatch(JSON.stringify(queue.counts()), /private data/);
});

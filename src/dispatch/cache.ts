import { isDeepStrictEqual } from 'node:util';
import { compileConfiguration, type Configuration, type Index, type MatchLimits } from './subscriptions.ts';

export interface ConfigSource {
  load(context: string): Promise<Configuration>;
  watch(changed: (context: string) => void): () => void;
}

export interface Clock {
  now(): number;
  every(ms: number, tick: () => void): () => void;
}

export type Snapshot = Readonly<{
  context: string;
  revision: number;
  expiresAt: number;
  index: Readonly<Index>;
}>;

export interface Cache {
  now(): number;
  start(): Promise<void>;
  refresh(context: string): Promise<void>;
  capture(context: string): Snapshot | 'missing' | 'expired';
  close(): void;
}

type Slot = {
  active: number;
  queued?: PromiseWithResolvers<void>;
  started: number;
  completed: number;
  current?: { config: Configuration; snapshot: Snapshot };
};

export function routeCache(source: ConfigSource, contexts: readonly string[], limits: MatchLimits,
  clock: Clock, refreshMs: number, ttlMs: number): Cache {
  if (!Number.isSafeInteger(refreshMs) || refreshMs <= 0 || refreshMs > 2_147_483_647 ||
      !Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw RangeError('Invalid cache interval');
  const slots = new Map<string, Slot>();
  for (const context of contexts) slots.set(context, { active: 0, started: 0, completed: 0 });
  let closed = false;
  let startup: Promise<void> | undefined;
  let unwatch: (() => void) | undefined;
  let cancel: (() => void) | undefined;

  function refresh(context: string): Promise<void> {
    const slot = slots.get(context);
    if (!slot || closed) return Promise.resolve();
    // One slow request must not block a change. Further signals share a trailing read.
    if (slot.active === 2) {
      slot.queued ??= Promise.withResolvers<void>();
      return slot.queued.promise;
    }
    return load(context, slot);
  }

  async function load(context: string, slot: Slot) {
    slot.active++;
    const request = ++slot.started;
    const expiresAt = clock.now() + ttlMs;
    try {
      const loaded = await source.load(context);
      if (closed || request < slot.completed) return;
      const { config, index } = compileConfiguration(loaded, limits);
      if (config.context !== context) return;
      const { revision } = config;
      const current = slot.current;
      if (current && revision < current.snapshot.revision) return;
      if (current && revision === current.snapshot.revision && !isDeepStrictEqual(config, current.config)) return;
      Object.freeze(index);
      slot.current = { config, snapshot: Object.freeze({ context, revision, expiresAt, index }) };
    } catch {
      // A failed load or compilation leaves the original expiry intact.
    } finally {
      slot.completed = Math.max(slot.completed, request);
      slot.active--;
      const queued = slot.queued;
      if (queued) {
        delete slot.queued;
        queued.resolve(refresh(context));
      }
    }
  }

  return {
    start() {
      if (closed) return Promise.resolve();
      if (startup) return startup;
      unwatch = source.watch(refresh);
      cancel = clock.every(refreshMs, () => {
        for (const context of slots.keys()) void refresh(context);
      });
      startup = Promise.all(Array.from(slots.keys(), refresh)).then(() => {});
      return startup;
    },
    refresh,
    now: () => clock.now(),
    capture(context) {
      const snapshot = slots.get(context)?.current?.snapshot;
      if (!snapshot) return 'missing';
      return clock.now() < snapshot.expiresAt ? snapshot : 'expired';
    },
    close() {
      if (closed) return;
      closed = true;
      for (const slot of slots.values()) {
        slot.queued?.resolve();
        delete slot.queued;
      }
      slots.clear();
      const errors: unknown[] = [];
      for (const release of [unwatch, cancel]) {
        try { release?.(); } catch (error) { errors.push(error); }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, 'Route cache cleanup failed');
    },
  };
}

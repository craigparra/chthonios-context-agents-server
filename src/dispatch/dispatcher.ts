import type { Cache, Snapshot } from './cache.ts';
import { delegate, type Effect } from './delegation.ts';
import type { Publication } from './publication.ts';
import { respond, type ResponseStore, type Resume } from './responses.ts';

export type Capacity = { pending: number; dispatches: number; attempts: number; maxEffects: number };
type Drop = 'missing' | 'expired' | 'capacity' | 'fanout' | 'shutdown';
export type Counts = {
  accepted: number; invalid: number; unmatched: number;
  denied: number; dispatched: number; failed: number;
  dispatchFailures: number; attemptsDropped: number;
  dropped: Record<Drop, number>;
};

export interface Dispatcher {
  accept(event: Publication): void;
  invalid(): void;
  counts(): Counts;
  idle(): Promise<void>;
  close(): Promise<void>;
}

type Work = { event: Publication; snapshot: Snapshot };

function increment(count: number) {
  return Math.min(count + 1, Number.MAX_SAFE_INTEGER);
}

export function dispatcher(cache: Cache, store: ResponseStore, resume: Resume, limits: Capacity): Dispatcher {
  const { pending, dispatches, attempts, maxEffects } = limits;
  if (![pending, dispatches, attempts, maxEffects].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw RangeError('Invalid dispatch capacity');
  }
  const counts: Counts = {
    accepted: 0, invalid: 0, unmatched: 0, denied: 0, dispatched: 0, failed: 0,
    dispatchFailures: 0, attemptsDropped: 0,
    dropped: { missing: 0, expired: 0, capacity: 0, fanout: 0, shutdown: 0 },
  };
  const queue: Work[] = [];
  let active = 0;
  let running = 0;
  let closed = false;
  let drained: PromiseWithResolvers<void> | undefined;

  function drop(cause: Drop) {
    counts.dropped[cause] = increment(counts.dropped[cause]);
  }

  const attempt: Resume = async (request, activation) => {
    if (running >= attempts) return 'capacity';
    running++;
    try {
      return await resume(request, activation);
    } finally {
      running--;
    }
  };

  async function deliver(effect: Effect) {
    const outcome = await respond(store, effect, attempt);
    const key = outcome === 'capacity' ? 'attemptsDropped' : outcome;
    counts[key] = increment(counts[key]);
  }

  async function dispatch({ event, snapshot }: Work) {
    try {
      if (cache.now() >= snapshot.expiresAt) return drop('expired');
      const { hits } = snapshot.index.match(event);
      if (!hits.length) {
        counts.unmatched = increment(counts.unmatched);
        return;
      }
      const groups = delegate(event, hits, maxEffects);
      if (groups === 'overflow') return drop('fanout');
      await Promise.all(groups.flatMap(group => group.effects.map(deliver)));
    } catch {
      counts.dispatchFailures = increment(counts.dispatchFailures);
    } finally {
      active--;
      const next = queue.shift();
      if (next) schedule(next);
      else if (!active) {
        drained?.resolve();
        drained = undefined;
      }
    }
  }

  function schedule(work: Work) {
    active++;
    drained ??= Promise.withResolvers<void>();
    setImmediate(() => { void dispatch(work); });
  }

  function idle() {
    return drained?.promise ?? Promise.resolve();
  }

  return {
    accept(event) {
      counts.accepted = increment(counts.accepted);
      if (closed) return drop('shutdown');
      let snapshot;
      try {
        snapshot = cache.capture(event.context);
      } catch {
        counts.dispatchFailures = increment(counts.dispatchFailures);
        return;
      }
      if (typeof snapshot === 'string') return drop(snapshot);
      if (active < dispatches) schedule({ event, snapshot });
      else if (queue.length < pending) queue.push({ event, snapshot });
      else drop('capacity');
    },
    invalid() { counts.invalid = increment(counts.invalid); },
    counts: () => ({ ...counts, dropped: { ...counts.dropped } }),
    idle,
    close() {
      closed = true;
      while (queue.pop()) drop('shutdown');
      return idle();
    },
  };
}

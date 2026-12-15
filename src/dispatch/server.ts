import type { FastifyInstance } from 'fastify';
import { executor, type Dependencies } from '../execution/execute.ts';
import { routeCache, type Clock, type ConfigSource } from './cache.ts';
import { dispatcher, type Capacity, type Counts } from './dispatcher.ts';
import { eventApp } from './http.ts';
import type { Verify } from './publication.ts';
import { resumeWith, type ResponseStore } from './responses.ts';
import type { MatchLimits } from './subscriptions.ts';

export type Options = {
  verify: Verify;
  contexts: readonly string[];
  source: ConfigSource;
  clock: Clock;
  store: ResponseStore;
  execution: Dependencies;
  limits: Capacity & MatchLimits;
  bodyBytes: number;
  refreshMs: number;
  ttlMs: number;
};

export function dispatchServer(options: Options): {
  app: FastifyInstance;
  start(): Promise<string>;
  counts(): Counts;
  idle(): Promise<void>;
  close(): Promise<void>;
} {
  const { source, contexts, clock, refreshMs, ttlMs, verify, store, execution, bodyBytes } = options;
  const { depth, predicates, candidates, pending, dispatches, attempts, maxEffects } = options.limits;
  if (refreshMs >= ttlMs || ![bodyBytes, depth, predicates, candidates].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw RangeError('Invalid dispatch server limits');
  }
  const cache = routeCache(source, contexts, { depth, predicates, candidates }, clock, refreshMs, ttlMs);
  const sink = dispatcher(cache, store, resumeWith(executor(execution)), { pending, dispatches, attempts, maxEffects });
  const app = eventApp(verify, sink, bodyBytes);

  let startup: Promise<string> | undefined;
  let listening: Promise<string> | undefined;
  let shutdown: Promise<void> | undefined;

  async function open() {
    try {
      await cache.start();
      if (shutdown) throw Error('Dispatch server closed');
      listening = app.listen({ host: '127.0.0.1', port: 0 });
      const url = await listening;
      if (shutdown) throw Error('Dispatch server closed');
      return url;
    } catch (error) {
      await close();
      throw error;
    }
  }

  async function start() {
    if (shutdown) throw Error('Dispatch server closed');
    return startup ??= open();
  }

  async function stop() {
    const drained = sink.close();
    cache.close();
    // Fastify can still bind after close if a listen is in progress.
    await listening?.catch(() => {});
    await Promise.all([app.close(), drained]);
  }

  function close() {
    return shutdown ??= stop();
  }

  return { app, start, counts: sink.counts, idle: sink.idle, close };
}

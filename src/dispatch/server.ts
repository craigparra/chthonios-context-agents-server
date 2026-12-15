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
      try {
        await close();
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], 'Dispatch server startup and cleanup failed');
      }
      throw error;
    }
  }

  async function start() {
    if (shutdown) throw Error('Dispatch server closed');
    return startup ??= open();
  }

  async function stopListener() {
    // Fastify can still bind after close if a listen is in progress.
    await listening?.catch(() => {});
    await app.close();
  }

  async function stop() {
    const steps = [sink.close, cache.close, stopListener];
    const results = await Promise.allSettled(steps.map(async release => release()));
    const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors, 'Dispatch server cleanup failed');
  }

  function close() {
    return shutdown ??= stop();
  }

  return { app, start, counts: sink.counts, idle: sink.idle, close };
}

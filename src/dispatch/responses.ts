import type { Effect } from './delegation.ts';

export type Outcome = 'dispatched' | 'denied' | 'failed' | 'capacity';

export interface ResponseStore {
  commit(effect: Effect): Promise<'dispatched' | 'denied'>;
}

export async function respond(store: ResponseStore, effect: Effect): Promise<Outcome> {
  if (effect.response === 'resume') return 'denied';
  try {
    return await store.commit(effect);
  } catch {
    return 'failed';
  }
}

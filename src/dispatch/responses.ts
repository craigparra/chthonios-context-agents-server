import type { Activation, Run } from '../execution/admission.ts';
import type { executor } from '../execution/execute.ts';
import type { Effect } from './delegation.ts';

export type Outcome = 'dispatched' | 'denied' | 'failed' | 'capacity';
export type Resume = (request: Run, activation: Activation) => Promise<Outcome>;

export interface ResponseStore {
  commit(effect: Effect): Promise<'dispatched' | 'denied'>;
  resolve(effect: Effect): Promise<{ request: Run; activation: Activation } | undefined>;
}

export function resumeWith(agent: ReturnType<typeof executor>): Resume {
  return async (request, activation) => {
    if (!activation) return 'denied';
    const result = await agent.run(request, undefined, activation);
    if (result.kind === 'denied') return 'denied';
    if (result.kind === 'finished' && result.snapshot.status === 'failed') return 'failed';
    return 'dispatched';
  };
}

export async function respond(store: ResponseStore, effect: Effect, resume?: Resume): Promise<Outcome> {
  try {
    if (effect.response !== 'resume') return await store.commit(effect);
    if (!resume) return 'denied';
    const resolved = await store.resolve(effect);
    return resolved ? await resume(resolved.request, resolved.activation) : 'denied';
  } catch {
    return 'failed';
  }
}

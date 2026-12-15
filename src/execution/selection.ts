import type { Context } from './context.ts';
import { validText, type ExecutionPolicy, type Terms } from './terms.ts';

export type Candidate = Readonly<{
  model: string; provider: string; location: string; sensitivity: ExecutionPolicy['sensitivity'];
  tools: boolean; contextBytes: number; maximum: number; reasoning: readonly string[];
}>;

export type Catalogue = { catalogue: readonly Candidate[]; preferred: string };
export type ModelPolicy = Catalogue & Pick<Terms, 'deadline' | 'trial' | 'contextBytes'> &
  Pick<ExecutionPolicy, 'revision' | 'providers' | 'locations' | 'models' | 'sensitivity'>;

export type Selection = { revision: string } & (
  | { kind: 'constraint'; reason: 'no eligible model' }
  | { kind: 'selected'; model: string; provider: string; location: string; reasoning?: string;
      contextBytes: number; maximum: number; reason: 'trial' | 'requested' | 'default' | 'fallback' | 'retain' | 'reselect' }
);

export function selectModel(
  policy: ModelPolicy, context: Context, remaining: number, now: number, requested?: string,
): Selection {
  const { revision, trial, catalogue } = policy;
  const denied = { kind: 'constraint', revision, reason: 'no eligible model' } as const;
  if (!Number.isSafeInteger(now) || now >= policy.deadline || !Number.isSafeInteger(remaining) ||
      !Number.isSafeInteger(context.bytes) || context.bytes <= 0 || context.bytes > policy.contextBytes ||
      context.bytes < Buffer.byteLength(JSON.stringify(context.projection)) ||
      (context.sensitivity === 'restricted' && policy.sensitivity !== 'restricted') ||
      new Set(catalogue.map(c => c.model)).size !== catalogue.length) return denied;
  const eligible = catalogue.filter(c =>
    validText(c.model) && policy.models.includes(c.model) && policy.providers.includes(c.provider) &&
    policy.locations.includes(c.location) && context.locations.includes(c.location) &&
    (c.sensitivity === 'restricted' || (c.sensitivity === 'public' && context.sensitivity === 'public')) &&
    (context.projection.tools.length + context.projection.skills.length === 0 || c.tools === true) &&
    Number.isSafeInteger(c.contextBytes) && c.contextBytes >= context.bytes &&
    Number.isSafeInteger(c.maximum) && c.maximum >= 0 && c.maximum <= remaining &&
    (trial?.model === undefined || c.model === trial.model) &&
    Array.isArray(c.reasoning) && c.reasoning.every(validText) &&
    (trial?.reasoning === undefined || c.reasoning.includes(trial.reasoning)));
  const { current } = context;
  const preferred = requested ?? current ?? policy.preferred;
  const match = eligible.find(c => c.model === preferred);
  if (requested !== undefined && !match) return denied;
  const chosen = match ?? eligible[0];
  if (!chosen) return denied;
  const { model, provider, location, contextBytes, maximum } = chosen;
  const reason = trial?.model ? 'trial' : requested ? 'requested' :
    current ? (match ? 'retain' : 'reselect') : match ? 'default' : 'fallback';
  return { kind: 'selected', model, provider, location, contextBytes, maximum, reasoning: trial?.reasoning,
    reason, revision };
}

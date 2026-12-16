import { validText } from '../execution/terms.ts';
import { pinKey } from '../memory/policy.ts';
import type { Pin } from '../memory/policy.ts';

export type Origin = Readonly<{
  occurrence: string;
  sources: readonly Readonly<Pin>[];
  // Intermediary records through which the assertion learned of these sources.
  via?: readonly Readonly<Pin>[];
  // Preserve an unresolved trace without counting it as independent evidence.
  verified?: false;
}>;

export type Assertion = Readonly<{
  pin: Readonly<Pin>;
  graph: Readonly<Pin>;
  author: string;
  status: string;
  origins: readonly Origin[];
}>;

export type Claim = Readonly<{
  pin: Readonly<Pin>;
  assertions: readonly Readonly<Pin>[];
}>;

export type Contribution = Readonly<{
  pin: Readonly<Pin>;
  assertion: Assertion;
  instance: string;
  class: string;
  classRevision: Readonly<Pin>;
  personaRevision: Readonly<Pin>;
  circumstances: string;
  outcome: string;
  authority: Readonly<Pin>;
  effectiveAt: number;
  recordedAt: number;
  mode: 'deliberate' | 'policy';
}>;

export type Lesson = Readonly<{
  pin: Readonly<Pin>;
  prior?: Readonly<Pin>;
  steward: string;
  author: string;
  guidance: string;
  purpose: string;
  conditions: readonly string[];
  limits: readonly string[];
  supports: readonly Readonly<Pin>[];
}>;

export type Use = Readonly<{
  actor: string;
  source: 'platform' | 'agent' | 'reviewer';
  work: Readonly<Pin>;
  lesson: Readonly<Pin>;
  adoption: Readonly<Pin>;
  evidence: readonly Readonly<Pin>[];
  relationship: 'encountered' | 'investigated' | 'applied' | 'relied-upon' | 'rejected' | 'challenged';
  at: number;
  reasons: readonly string[];
}>;

export function validateLesson(next: Lesson, prior: Lesson | undefined, available: readonly Pin[]): boolean {
  try {
    const nextKey = pinKey(next.pin);
    if (prior === undefined) {
      if (next.prior !== undefined) return false;
    } else {
      const priorKey = pinKey(prior.pin);
      if (next.prior === undefined || pinKey(next.prior) !== priorKey || nextKey === priorKey ||
          pinKey({ ...next.pin, revision: prior.pin.revision }) !== priorKey) return false;
    }

    if (![next.steward, next.author, next.guidance, next.purpose].every(validText) ||
        !Array.isArray(next.conditions) || !Array.isArray(next.limits) ||
        ![...next.conditions, ...next.limits].every(validText) ||
        !Array.isArray(next.supports) || next.supports.length === 0) return false;

    const resolved = new Set(available.map(pinKey));
    return [...next.supports].every(pin =>
      (pin.kind !== 'Statement' || pin.apiVersion === 'context.chthonios.org/v1') &&
      resolved.has(pinKey(pin)));
  } catch {
    return false;
  }
}

import { validText } from '../execution/terms.ts';
import { pinKey } from '../memory/policy.ts';
import type { Pin } from '../memory/policy.ts';
import type { Entry } from './operations.ts';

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

const maxEvidence = 128;

// Links are exact assertions in the same context, even when a claim or
// contribution carries them. Read legacy payloads as untrusted input.
export function supportAssertions(source: Entry | undefined, expected: Pin): readonly Pin[] | undefined {
  try {
    if (!source || pinKey(source.pin) !== pinKey(expected)) return undefined;
    const payload = source.payload as Assertion | Contribution | Claim | undefined;
    if (!payload || pinKey(payload.pin) !== pinKey(expected)) return undefined;
    const assertions = source.tag === 'claim' ? (payload as Claim).assertions :
      source.tag === 'contribution' ? [(payload as Contribution).assertion?.pin] :
      source.tag === 'assertion' ? [payload.pin] : undefined;
    if (!Array.isArray(assertions) || assertions.length === 0 || assertions.length > maxEvidence) return undefined;
    return [...assertions].every(pin => pin?.context === expected.context && pin.kind === 'Statement' &&
      pin.apiVersion === 'context.chthonios.org/v1' && pinKey(pin).length > 0) ? assertions : undefined;
  } catch {
    return undefined;
  }
}

type ReadEntry = (pin: Pin) => Entry | undefined;

export function resolveSupportAssertions(source: Entry | undefined, pin: Pin, read: ReadEntry): readonly Pin[] | undefined {
  const assertions = supportAssertions(source, pin);
  return assertions?.every(assertion => {
    const linked = read(assertion);
    return linked?.tag === 'assertion' && supportAssertions(linked, assertion) !== undefined;
  }) ? assertions : undefined;
}

export function useEvidence(pins: readonly Pin[], read: ReadEntry): readonly Pin[] | undefined {
  if (!Array.isArray(pins) || pins.length > maxEvidence) return undefined;
  const evidence: Pin[] = [];
  for (const pin of pins) {
    const source = read(pin);
    if (!source || pinKey(source.pin) !== pinKey(pin)) return undefined;
    if (evidence.length >= maxEvidence) return undefined;
    evidence.push(pin);
    if (source.tag === 'assertion' || source.tag === 'claim' || source.tag === 'contribution') {
      const assertions = resolveSupportAssertions(source, pin, read);
      if (!assertions || evidence.length + assertions.length > maxEvidence) return undefined;
      for (const assertion of assertions) evidence.push(assertion);
    }
  }
  return evidence;
}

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

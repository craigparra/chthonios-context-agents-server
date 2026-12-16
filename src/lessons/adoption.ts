import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import { sameBasis, type Basis } from '../retrieval/basis.ts';
import { commit, type Entry, type Operation, type Result, type Store, type Transaction } from './operations.ts';
import { releaseCovers, type Audience } from './disclosure.ts';
import type { Lesson } from './records.ts';

const requirements = {
  informative: 'recall', recommended: 'prefer', consider: 'consider',
  presumptive: 'justify', mandatory: 'comply',
} as const;

export type Level = keyof typeof requirements;
export function requirement(level: Level): typeof requirements[Level] {
  return requirements[level];
}

export type Period = Readonly<{ from: number; until: number }>;
export type Conditions = Readonly<{
  class: Pin;
  mandate: Pin;
  purpose: string;
  persona: Pin;
  skills: readonly Pin[];
  evidence: readonly Pin[];
  dependencies: readonly Pin[];
  budget?: number;
}>;

type Change = 'initial' | 'clarification' | 'examples' | 'narrowing' | 'new-procedure';
export type Review = Readonly<{
  pin: Pin;
  actor: string;
  mandate: Pin;
  criterion: Pin;
  proposal: Pin;
  subject: Pin;
  evidence: readonly Pin[];
  basis: Basis;
  period: Period;
  reasons: readonly string[];
  conclusion: 'satisfied' | 'disputed' | 'insufficient';
  change?: Change;
}>;
export type Endorsement = Readonly<{
  pin: Pin;
  actor: string;
  authority: Pin;
  lesson: Pin;
  purpose: string;
  conditions: Conditions;
  period: Period;
}>;
export type Adoption = Readonly<{
  pin: Pin;
  graph: Pin;
  purpose: string;
  conditions: Conditions;
  period: Period;
  lesson: Pin;
  level: Level;
  succession: Pin;
  authority: Pin;
  assessment: Pin;
  endorsement: Pin;
  release: Pin;
  prior?: Pin;
  mode: 'explicit' | 'automatic';
}>;

export type AdoptionScope = Readonly<{
  graph: Pin;
  audience: Audience;
  conditions: Conditions;
  criterion: Pin;
  policy: Pin;
  automatic: readonly ('clarification' | 'examples')[];
  now: number;
}>;
export type AdoptionHead = Readonly<{ adoption: Adoption; suspended: boolean }>;
export type DecisionAuthority = Readonly<{
  actor: string;
  scope: string;
  period: Period;
}> & (
  | Readonly<{ role: 'specialist' | 'endorser' }>
  | Readonly<{ role: 'explicit' | 'automatic'; levels: readonly Level[] }>
);

function samePin(a: Pin | undefined, b: Pin | undefined): boolean {
  return a === undefined || b === undefined ? a === b : pinKey(a) === pinKey(b);
}

function identity(pin: Pin): string {
  return pinKey({ ...pin, revision: 'identity' });
}

export function adoptionScopeKey({ graph, purpose, conditions }: Adoption): string {
  return JSON.stringify([identity(graph), identity(conditions.class), purpose]);
}

function active({ from, until }: Period, at: number): boolean {
  return [from, until, at].every(Number.isFinite) && from <= at && at < until;
}

function samePins(a: readonly Pin[], b: readonly Pin[]): boolean {
  return a.length === b.length && isDeepStrictEqual(a.map(pinKey).sort(), b.map(pinKey).sort());
}

export function continuity(adoption: Adoption, current: Conditions): 'eligible' | 'review' | 'outside' {
  const before = adoption.conditions;
  if (adoption.purpose !== current.purpose || identity(before.class) !== identity(current.class)) return 'outside';
  if (!samePin(before.mandate, current.mandate) || !samePin(before.persona, current.persona) ||
      !samePins(before.skills, current.skills) || !samePins(before.evidence, current.evidence) ||
      !samePins(before.dependencies, current.dependencies)) return 'review';
  return 'eligible';
}

function role(tx: Transaction, pin: Pin, actor: string, adoption: Adoption, now: number) {
  const grant = tx.decisionAuthority?.(pin);
  if (grant?.actor === actor && grant.scope === adoptionScopeKey(adoption) && active(grant.period, now)) return grant;
}

function scopedPins(pins: readonly Pin[], context: string): boolean {
  return pins.length <= 32 && pins.every(pin => pin.context === context && pinKey(pin).length > 0);
}

function permit(tx: Transaction, access: Access, { owner, target, basis, payload: row }: Operation<Adoption>): boolean {
  try {
    if (!Object.hasOwn(requirements, row.level) || owner !== access.actor || row.purpose !== row.conditions.purpose ||
        row.purpose !== access.purpose || !validText(row.purpose) ||
        !active(row.period, row.period.from) || !samePin(row.pin, target) || !samePin(basis.proposal, target) ||
        basis.temporal !== 'current' || ![row.graph, row.lesson, row.assessment, row.endorsement, row.release,
          row.authority, row.succession, row.conditions.class, row.conditions.mandate, row.conditions.persona,
          ...(row.prior ? [row.prior] : [])].every(pin => pin.context === access.context && pinKey(pin).length > 0) ||
        ![row.conditions.skills, row.conditions.evidence, row.conditions.dependencies]
          .every(pins => scopedPins(pins, access.context))) return false;
    const scope = tx.adoptionScope?.(row);
    if (!scope || !samePin(scope.graph, row.graph)) return false;
    const grant = role(tx, row.authority, access.actor, row, scope.now);
    return (grant?.role === 'explicit' || grant?.role === 'automatic') &&
      grant.role === row.mode && grant.levels.includes(row.level);
  } catch {
    return false;
  }
}

function entry<T>(tag: string, pin: Pin, row: Adoption, issuer: string, at: number, payload: T): Entry<T> {
  return { tag, pin, graph: row.graph, issuer, authority: row.authority, effectiveAt: at, recordedAt: at, payload };
}

function obligation(row: Adoption, issuer: string, at: number, tx: Transaction): readonly Entry[] | undefined {
  const identity = createHash('sha256').update(pinKey(row.pin)).digest('hex');
  const pin = { ...row.pin, kind: 'AdoptionReviewObligation', identity, name: identity, revision: '1' };
  if (tx.read(pin)) return undefined;
  return [entry('review-obligation', pin, row, issuer, at, {
    proposal: row.pin, adoption: row.prior, lesson: row.lesson, assessment: row.assessment,
    conditions: row.conditions, purpose: row.purpose, policy: row.succession,
  })];
}

export function adopt(store: Store, access: Access, op: Operation<Adoption>): Result {
  return commit(store, access, op, (tx, { payload: row, basis }) => {
    const scope = tx.adoptionScope?.(row);
    if (!scope) return undefined;
    const { now } = scope;
    if (!tx.adoptionHead) return undefined;
    const head = tx.adoptionHead(row);
    const previous = head?.adoption;
    if (!samePin(row.prior, previous?.pin) || !samePin(row.succession, scope.policy)) return { kind: 'stale' };
    // A successor starts at the cutover and replaces the prior interval from
    // that instant. The original decision and its approved period stay intact.
    if (row.period.from !== now ||
        (previous && row.period.from <= previous.period.from)) return { kind: 'denied' };
    const applicability = continuity(row, scope.conditions);
    if (applicability === 'outside') return { kind: 'denied' };

    const source = tx.read(row.lesson);
    const reviewEntry = tx.read(row.assessment);
    const endorsed = tx.read(row.endorsement);
    if (source?.tag !== 'lesson' || reviewEntry?.tag !== 'review' || endorsed?.tag !== 'endorsement') return undefined;
    const lesson = source.payload as Lesson;
    const review = reviewEntry.payload as Review;
    const endorsement = endorsed.payload as Endorsement;
    if (!sameBasis(review.basis, basis)) return { kind: 'stale' };
    if (role(tx, review.mandate, review.actor, row, now)?.role !== 'specialist' ||
        role(tx, endorsement.authority, endorsement.actor, row, now)?.role !== 'endorser' ||
        review.actor === lesson.author || endorsement.actor === lesson.author ||
        !samePin(reviewEntry.authority, review.mandate) || reviewEntry.issuer !== review.actor ||
        !samePin(endorsed.authority, endorsement.authority) || endorsed.issuer !== endorsement.actor ||
        !samePin(review.pin, row.assessment) || !samePin(endorsement.pin, row.endorsement) ||
        !samePin(lesson.pin, row.lesson) || !samePin(review.proposal, row.pin) || !samePin(review.subject, row.lesson) ||
        !samePin(review.criterion, scope.criterion) || !samePin(endorsement.lesson, row.lesson) ||
        !active(review.period, now) || !active(endorsement.period, now) || endorsement.purpose !== row.purpose ||
        continuity({ ...row, conditions: endorsement.conditions }, row.conditions) !== 'eligible' ||
        endorsement.conditions.purpose !== row.purpose) return { kind: 'denied' };
    if (!review.reasons.length || review.reasons.length > 32 || !review.reasons.every(validText) || !review.evidence.length ||
        review.evidence.length > 32 || !review.evidence.every(pin => pin.context === access.context && tx.read(pin))) {
      return undefined;
    }

    if (row.mode === 'automatic') {
      if (!previous || head?.suspended || !active(previous.period, now) || previous.level !== row.level ||
          row.period.until > previous.period.until || !samePin(previous.succession, row.succession) ||
          !samePin(lesson.prior, previous.lesson) || identity(lesson.pin) !== identity(previous.lesson) ||
          review.change === 'new-procedure' || review.change === 'initial') return { kind: 'denied' };
      const priorLesson = tx.read(previous.lesson);
      if (priorLesson?.tag !== 'lesson') return undefined;
      const { conditions, limits, purpose } = priorLesson.payload as Lesson;
      const clarification = (review.change === 'clarification' || review.change === 'examples') &&
        scope.automatic.includes(review.change) && purpose === lesson.purpose &&
        isDeepStrictEqual(conditions, lesson.conditions) && isDeepStrictEqual(limits, lesson.limits);
      if (!clarification || continuity(previous, scope.conditions) !== 'eligible') {
        return obligation(row, access.actor, now, tx);
      }
    }
    if (applicability === 'review' || review.conclusion !== 'satisfied') {
      return obligation(row, access.actor, now, tx);
    }
    if (!releaseCovers(tx, row, now, scope.audience)) return undefined;
    return [entry('adoption', row.pin, row, access.actor, now, row)];
  }, permit);
}

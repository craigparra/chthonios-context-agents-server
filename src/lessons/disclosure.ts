import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import type { Adoption, Conditions, Level, Period, Review } from './adoption.ts';
import { commit, type Operation, type Result, type Store, type Transaction } from './operations.ts';

export type Audience = Readonly<{ programme: string; role: string }>;

export type Release = Readonly<{
  pin: Pin;
  lesson: Pin;
  graph: Pin;
  review: Pin;
  content: string;
  assumptions: readonly string[];
  limits: readonly string[];
  conditions: Conditions;
  audience: Audience;
  purpose: string;
  authority: Pin;
  period: Period;
}>;

export type Guidance = Readonly<{
  lesson: Pin;
  adoption: Pin;
  content: string;
  conditions: readonly string[];
  limits: readonly string[];
  level: Level;
  clearance: 'available' | 'required';
  alternative: boolean;
}>;

export type DisclosureAuthority = Readonly<{
  role: 'discloser';
  actor: string;
  approved: Release;
  period: Period;
  now: number;
}>;

// The service resolves this grant for the complete Access tuple. Clearance
// and alternative describe the public policy, independently of private holds.
export type GuidanceAccess = Readonly<{
  now: number;
  role: string;
  conditions: Conditions;
  clearanceRequired: boolean;
  alternative: boolean;
}>;

function active({ from, until }: Period, at: number) {
  return [from, until, at].every(Number.isFinite) && from <= at && at < until;
}

function samePin(left: Pin, right: Pin) {
  return pinKey(left) === pinKey(right);
}

function scoped(context: string, pins: readonly Pin[]) {
  return pins.length <= 32 && pins.every(pin => pin.context === context && pinKey(pin).length > 0);
}

function permits(row: Release, grant: DisclosureAuthority | undefined, actor: string, at: number) {
  return grant?.role === 'discloser' && grant.actor === actor && active(grant.period, at) &&
    active(row.period, at) && isDeepStrictEqual(grant.approved, row);
}

function mayRelease(tx: Transaction, access: Access, { owner, target, basis, payload: row }: Operation<Release>) {
  try {
    const { conditions, audience } = row;
    const grant = tx.disclosureAuthority?.(row.authority);
    return grant !== undefined && owner === access.actor && access.purpose === row.purpose &&
      basis.temporal === 'current' && samePin(row.pin, target) && samePin(basis.proposal, target) &&
      conditions.purpose === row.purpose && [row.purpose, audience.programme, audience.role].every(validText) &&
      Array.isArray(row.assumptions) && row.assumptions.length <= 32 &&
      Array.isArray(row.limits) && row.limits.length <= 32 &&
      [row.content, ...row.assumptions, ...row.limits].every(value =>
        validText(value) && Buffer.byteLength(value, 'utf8') <= 8192) &&
      scoped(access.context, [row.pin, row.lesson, row.graph, row.review, row.authority,
        conditions.class, conditions.mandate, conditions.persona]) &&
      [conditions.skills, conditions.evidence, conditions.dependencies].every(pins =>
        Array.isArray(pins) && scoped(access.context, pins)) &&
      permits(row, grant, owner, grant.now);
  } catch {
    return false;
  }
}

export function release(store: Store, access: Access, op: Operation<Release>): Result {
  return commit(store, access, op, (tx, { owner, payload: row }) => {
    const grant = tx.disclosureAuthority?.(row.authority);
    const lesson = tx.read(row.lesson);
    const reviewed = tx.read(row.review);
    if (!grant || lesson?.tag !== 'lesson' || reviewed?.tag !== 'review') return undefined;
    const review = reviewed.payload as Review;
    if (!samePin(lesson.pin, row.lesson) || !samePin(reviewed.pin, row.review) ||
        !samePin(review.pin, row.review) || !samePin(review.subject, row.lesson) ||
        !samePin(reviewed.authority, review.mandate) || reviewed.issuer !== review.actor ||
        !active(review.period, grant.now) || review.conclusion !== 'satisfied') return { kind: 'denied' };
    if (!review.evidence.length || !scoped(row.pin.context, review.evidence) ||
        !review.evidence.every(pin => tx.read(pin))) return undefined;
    const at = grant.now;
    return [{ tag: 'release', pin: row.pin, graph: row.graph, issuer: owner,
      authority: row.authority, effectiveAt: at, recordedAt: at, payload: row }];
  }, mayRelease);
}

function approvedRelease(tx: Transaction, adoption: Adoption, at: number): Release | undefined {
  const entry = tx.read(adoption.release);
  if (entry?.tag !== 'release') return undefined;
  const row = entry.payload as Release;
  if (samePin(entry.pin, adoption.release) && samePin(row.pin, adoption.release) &&
      samePin(entry.graph, row.graph) && samePin(entry.authority, row.authority) &&
      samePin(row.lesson, adoption.lesson) && samePin(row.graph, adoption.graph) &&
      samePin(row.review, adoption.assessment) && row.purpose === adoption.purpose &&
      isDeepStrictEqual(row.conditions, adoption.conditions) &&
      entry.effectiveAt <= at && entry.recordedAt <= at &&
      permits(row, tx.disclosureAuthority?.(row.authority), entry.issuer, at)) return row;
}

export function releaseCovers(tx: Transaction, adoption: Adoption, at: number, audience: Audience): boolean {
  const approved = approvedRelease(tx, adoption, at);
  return approved !== undefined &&
    audience.programme === approved.audience.programme && audience.role === approved.audience.role;
}

function samePublicConditions(approved: Conditions, current: Conditions): boolean {
  return approved.purpose === current.purpose && samePin(approved.class, current.class) &&
    samePin(approved.mandate, current.mandate) && samePin(approved.persona, current.persona) &&
    isDeepStrictEqual(approved.skills.map(pinKey).sort(), current.skills.map(pinKey).sort());
}

// Offer, open and reuse can each project against the current transaction.
// Protected evidence and dependencies are checked at the reliance decision.
export function guidanceInTransaction(tx: Transaction, access: Access, pin: Pin): Guidance | undefined {
  if (access.context !== pin.context) return undefined;
  const scope = tx.guidanceAccess?.(access, pin);
  if (!scope) return undefined;
  const entry = tx.read(pin);
  if (entry?.tag !== 'adoption') return undefined;
  const adoption = entry.payload as Adoption;
  if (!samePin(adoption.pin, pin) || !samePin(entry.pin, pin) ||
      !samePin(entry.graph, adoption.graph) || !samePin(entry.authority, adoption.authority) ||
      access.purpose !== adoption.purpose || !active(adoption.period, scope.now) ||
      entry.effectiveAt > scope.now || entry.recordedAt > scope.now ||
      !samePublicConditions(adoption.conditions, scope.conditions)) return undefined;

  const approved = approvedRelease(tx, adoption, scope.now);
  if (!approved || approved.audience.programme !== access.programme ||
      approved.audience.role !== scope.role) return undefined;
  return structuredClone({
    lesson: approved.lesson, adoption: adoption.pin, content: approved.content,
    conditions: approved.assumptions, limits: approved.limits, level: adoption.level,
    clearance: scope.clearanceRequired ? 'required' : 'available', alternative: scope.alternative,
  });
}

export function guidance(store: Store, access: Access, adoption: Pin): Guidance | undefined {
  return store.atomic(tx => guidanceInTransaction(tx, access, adoption));
}

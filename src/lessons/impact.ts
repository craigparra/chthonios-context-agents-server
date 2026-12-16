import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import { sameBasis, type Basis } from '../retrieval/basis.ts';
import { continuity, type Adoption } from './adoption.ts';
import { releaseCovers } from './disclosure.ts';
import { commit, type Entry, type Operation, type Result, type Store, type Transaction } from './operations.ts';
import { useEvidence, type Use } from './records.ts';

type Scope = Readonly<{ graphs: readonly Pin[]; purpose: string }>;
export type Challenge = Readonly<{
  subject: Pin; counterevidence: readonly Pin[]; scope: Scope; authority: Pin; reasons: readonly string[];
}>;
export type ChallengeAdmission = Readonly<{
  subject: Pin; scope: Scope; graph: Pin; authority: Pin; now: number; suspend: boolean;
  counterevidence: readonly Pin[];
}>;
export type UseAdmission = Readonly<{
  actor: string; source: Use['source']; graph: Pin; authority: Pin; work: Pin; now: number;
  evidence: readonly Pin[];
  cleared?: boolean;
  delivered?: Readonly<{ lesson: Pin; adoption: Pin }>;
}>;
export type ImpactAccess = Readonly<{
  graphs: readonly Pin[]; version: string; protected: boolean; authority: Pin; now: number;
  // The service authorises this destination for the combined protected scope.
  reviewGraph?: Pin;
}>;
export type Query = Readonly<{ challenge: Pin; examined: number; bytes: number; cursor?: string; resume?: true }>;
type UseRow = Readonly<{ pin: Pin; use: Use }>;
export type Page = Readonly<{
  state: 'complete' | 'partial' | 'restart' | 'pending';
  adoptions: readonly Adoption[]; uses: readonly UseRow[]; examined: number;
  next?: string; proof?: string;
}>;
type Decision = Readonly<{
  use: Pin; disposition: 'stands' | 'reassess'; reasons: readonly string[]; successor?: string;
}>;
export type ReviewBatch = Readonly<{
  query: Query; page: string; authority: Pin; decisions: readonly Decision[];
}>;
export type ReviewAssignment = Readonly<{ graph: Pin; requirement: Pin; successor: string; authority: Pin }>;
export type ReviewObligation = Readonly<ReviewAssignment & {
  trigger: Pin; use: Pin; work: Pin; lesson: Pin; adoption: Pin; review: Pin;
}>;
export type ReviewProgress = Readonly<{ coverage: string; offset: number; complete: boolean }>;
export type ImpactIndex = Readonly<{
  version: string;
  length: number;
  at(offset: number): Entry<Use | Adoption> | undefined;
}>;

export interface ImpactTransaction {
  useAdmission(access: Access, target: Pin): UseAdmission | undefined;
  challengeAdmission(access: Access, target: Pin): ChallengeAdmission | undefined;
  impactAccess(access: Access, challenge: Pin): ImpactAccess | undefined;
  impactIndex(subject: Pin, graphs: readonly Pin[], purpose: string): ImpactIndex;
  impactKey(): Uint8Array;
  reviewProgress(challenge: Pin): ReviewProgress | undefined;
  reviewAssignment(challenge: Pin, use: Pin): ReviewAssignment | undefined;
}

const relationships = new Set<Use['relationship']>([
  'encountered', 'investigated', 'applied', 'relied-upon', 'rejected', 'challenged',
]);

const samePin = (left: Pin, right: Pin) => pinKey(left) === pinKey(right);
const keys = (pins: readonly Pin[]) => pins.map(pinKey).sort();
const reasons = (values: readonly string[]) => Array.isArray(values) && values.length > 0 &&
  values.length <= 32 && values.every(value => validText(value) && Buffer.byteLength(value) <= 2048);
const scoped = (pins: readonly Pin[], context: string) => Array.isArray(pins) && pins.length <= 32 &&
  pins.every(pin => pin.context === context && pinKey(pin).length > 0);
const current = (access: Access, target: Pin, basis: Basis) =>
  basis.temporal === 'current' && target.context === access.context && samePin(basis.proposal, target);

function entry<T>(tag: string, pin: Pin, graph: Pin, issuer: string, authority: Pin, at: number, payload: T): Entry<T> {
  return { tag, pin, graph, issuer, authority, effectiveAt: at, recordedAt: at, payload };
}

export type UseDraft = Omit<Use, 'at'>;

export function recordUse(store: Store, access: Access, op: Operation<UseDraft & { at?: number }>,
  permitLink?: (tx: Transaction, grant: UseAdmission) => boolean): Result {
  return commit(store, access, op, (tx, { target, owner, payload }) => {
    const grant = tx.impact?.useAdmission(access, target);
    const work = tx.read(payload.work);
    const stored = tx.read(payload.adoption);
    if (!grant || !work || stored?.tag !== 'adoption' || tx.read(payload.lesson)?.tag !== 'lesson') return undefined;
    if (permitLink && !permitLink(tx, grant)) return { kind: 'denied' };
    const adoption = stored.payload as Adoption;
    const evidence = useEvidence(payload.evidence, pin => tx.read(pin));
    if (!samePin(work.graph, grant.graph) || !samePin(adoption.lesson, payload.lesson) ||
        !samePin(adoption.pin, payload.adoption) || !samePin(stored.graph, adoption.graph) ||
        adoption.purpose !== access.purpose || grant.now < adoption.period.from || grant.now >= adoption.period.until ||
        work.recordedAt > grant.now || stored.recordedAt > grant.now ||
        !evidence) return { kind: 'denied' };
    if (payload.relationship === 'relied-upon') {
      const scope = tx.adoptionScope?.(adoption);
      const head = tx.adoptionHead?.(adoption);
      if (!grant.cleared || !scope || !head || !samePin(head.adoption.pin, adoption.pin) ||
          continuity(adoption, scope.conditions) !== 'eligible' || scope.audience.programme !== access.programme ||
          !releaseCovers(tx, adoption, grant.now, scope.audience) ||
          !tx.adoptionSuspended || head.suspended ||
          tx.adoptionSuspended(adoption, adoption.graph, evidence) ||
          (!samePin(adoption.graph, grant.graph) && tx.adoptionSuspended(adoption, grant.graph, evidence))) return undefined;
    }
    return [entry('lesson-use', target, grant.graph, owner, grant.authority, grant.now, { ...payload, at: grant.now })];
  }, (tx, caller, { owner, target, basis, payload: row }) => {
    try {
      const grant = tx.impact?.useAdmission(caller, target);
      return owner === caller.actor && current(caller, target, basis) && !!grant?.delivered &&
        grant.actor === row.actor && grant.source === row.source && Number.isFinite(grant.now) &&
        (row.at === undefined || grant.now === row.at) && (permitLink?.(tx, grant) ?? true) &&
        samePin(grant.work, row.work) && samePin(grant.delivered.lesson, row.lesson) &&
        samePin(grant.delivered.adoption, row.adoption) &&
        scoped([row.work, row.lesson, row.adoption, grant.graph, grant.authority], caller.context) &&
        scoped(row.evidence, caller.context) && isDeepStrictEqual(keys(grant.evidence), keys(row.evidence)) && reasons(row.reasons) && relationships.has(row.relationship) &&
        (row.source === 'platform' ? row.relationship === 'encountered' :
          row.relationship !== 'encountered' && (row.source !== 'agent' || row.actor === owner));
    } catch {
      return false;
    }
  });
}

export function challenge(store: Store, access: Access, op: Operation<Challenge>): Result {
  return commit(store, access, op, (tx, { owner, target, payload }) => {
    const grant = tx.impact?.challengeAdmission(access, target);
    const subject = tx.read(payload.subject);
    if (!grant || !subject || !payload.counterevidence.every(pin => tx.read(pin))) return undefined;
    if (subject.tag !== 'assertion' && subject.tag !== 'lesson') return { kind: 'denied' };
    return [entry('lesson-challenge', target, grant.graph, owner, payload.authority, grant.now, {
      ...payload, suspend: grant.suspend,
    })];
  }, (tx, caller, { owner, target, basis, payload: row }) => {
    try {
      const grant = tx.impact?.challengeAdmission(caller, target);
      return owner === caller.actor && current(caller, target, basis) && grant !== undefined &&
        samePin(grant.authority, row.authority) && samePin(grant.subject, row.subject) &&
        isDeepStrictEqual(grant.scope, row.scope) && row.scope.purpose === caller.purpose &&
        scoped(row.scope.graphs, caller.context) && row.scope.graphs.length > 0 &&
        new Set(keys(row.scope.graphs)).size === row.scope.graphs.length &&
        scoped([row.authority, row.subject, grant.graph], caller.context) &&
        scoped(row.counterevidence, caller.context) && row.counterevidence.length > 0 &&
        isDeepStrictEqual(keys(grant.counterevidence), keys(row.counterevidence)) &&
        reasons(row.reasons) && Number.isFinite(grant.now);
    } catch {
      return false;
    }
  });
}

const empty = (state: 'restart' | 'pending'): Page => ({ state, adoptions: [], uses: [], examined: 0 });
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const signature = (key: Uint8Array, binding: string, offset: number, end: number) =>
  createHmac('sha256', key).update(JSON.stringify([binding, offset, end])).digest('base64url');

function continuation(secret: Uint8Array, binding: string, offset: number): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, nonce);
  cipher.setAAD(Buffer.from(binding));
  const position = Buffer.alloc(8);
  position.writeBigUInt64BE(BigInt(offset));
  const encrypted = Buffer.concat([cipher.update(position), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function position(secret: Uint8Array, binding: string, cursor: string): number | undefined {
  if (!/^[A-Za-z0-9_-]{48}$/.test(cursor)) return undefined;
  try {
    const token = Buffer.from(cursor, 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', secret, token.subarray(0, 12));
    cipher.setAAD(Buffer.from(binding));
    cipher.setAuthTag(token.subarray(12, 28));
    return Number(Buffer.concat([cipher.update(token.subarray(28)), cipher.final()]).readBigUInt64BE());
  } catch {
    return undefined;
  }
}

function covers(grant: ImpactAccess, scope: Scope): boolean {
  const allowed = new Set(keys(grant.graphs));
  return grant.protected && scope.graphs.every(graph => allowed.has(pinKey(graph)));
}

function scan(tx: Transaction, access: Access, query: Query, reviewing = false): {
  page: Page; progress?: ReviewProgress; from?: number;
} {
  const unavailable = { page: empty(query.cursor === undefined ? 'pending' : 'restart') };
  const service = tx.impact;
  if (!service || query.challenge.context !== access.context ||
      !Number.isSafeInteger(query.examined) || query.examined <= 0 || query.examined > 128 ||
      !Number.isSafeInteger(query.bytes) || query.bytes <= 0 || query.bytes > 262144) return unavailable;
  const grant = service.impactAccess(access, query.challenge);
  if (!grant) return unavailable;
  const stored = tx.read(query.challenge);
  const basis = tx.snapshot(query.challenge);
  if (stored?.tag !== 'lesson-challenge' || !basis || !sameBasis(basis, basis)) return unavailable;
  const challenge = stored.payload as Challenge;
  if (challenge.scope.purpose !== access.purpose) return unavailable;
  const authorised = new Set(keys(grant.graphs));
  const graphs = challenge.scope.graphs.filter(graph => authorised.has(pinKey(graph)));
  if ((reviewing || query.resume) && !covers(grant, challenge.scope)) return unavailable;
  const index = service.impactIndex(challenge.subject, graphs, challenge.scope.purpose);
  const coverage = digest([basis, index.version, keys(graphs)]);
  const binding = digest([access.context, access.programme, access.actor, access.recipient, access.purpose,
    pinKey(query.challenge), grant.version, pinKey(grant.authority), grant.protected,
    grant.reviewGraph && pinKey(grant.reviewGraph), coverage, query.examined, query.bytes]);
  const secret = service.impactKey();
  let from = 0;
  if (query.cursor !== undefined) {
    const offset = position(secret, binding, query.cursor);
    if (query.resume || offset === undefined || !Number.isSafeInteger(offset) || offset <= 0 || offset >= index.length) {
      return unavailable;
    }
    from = offset;
  } else if (query.resume) {
    const prior = service.reviewProgress(query.challenge);
    if (prior?.coverage === coverage) {
      if (prior.complete) return { page: { ...empty('pending'), state: 'complete' } };
      from = prior.offset;
    }
  }
  const adoptions: Adoption[] = [];
  const uses: UseRow[] = [];
  let offset = from;
  let examined = 0;
  // Charge the UTF-8 encoding of the two result arrays, including separators.
  let bytes = 4;
  while (offset < index.length && examined < query.examined) {
    const row = index.at(offset);
    examined++;
    if (!row) return unavailable;
    const adoption = row.tag === 'adoption';
    const value = adoption ? row.payload : { pin: row.pin, use: row.payload };
    bytes += Buffer.byteLength(JSON.stringify(value)) + ((adoption ? adoptions : uses).length > 0 ? 1 : 0);
    if (bytes > query.bytes) break;
    if (adoption) adoptions.push(value as Adoption);
    else uses.push(value as UseRow);
    offset++;
  }
  if ((offset === from && offset < index.length) || query.bytes < 4) return { page: { ...empty('pending'), examined } };
  const complete = offset === index.length;
  return { page: {
    state: complete ? 'complete' : 'partial', adoptions, uses, examined,
    proof: signature(secret, binding, from, offset),
    ...(complete ? {} : { next: continuation(secret, binding, offset) }),
  }, from, progress: { coverage, offset, complete } };
}

export function impact(store: Store, access: Access, query: Query): Page {
  return store.atomic(tx => {
    try {
      return structuredClone(scan(tx, access, query).page);
    } catch {
      return empty(query?.cursor === undefined ? 'pending' : 'restart');
    }
  });
}

export function review(store: Store, access: Access, op: Operation<ReviewBatch>): Result {
  return commit(store, access, op, (tx, { target, owner, payload: batch }) => {
    const service = tx.impact;
    const source = tx.read(batch.query.challenge);
    const grant = service?.impactAccess(access, batch.query.challenge);
    if (!service || source?.tag !== 'lesson-challenge' || !grant?.reviewGraph) return undefined;
    const { page, progress, from } = scan(tx, access, batch.query, true);
    if (!progress || from === undefined || !page.proof || typeof batch.page !== 'string' ||
        batch.page.length !== 43 || Buffer.byteLength(batch.page) !== 43 ||
        !timingSafeEqual(Buffer.from(batch.page), Buffer.from(page.proof))) {
      return { kind: 'stale' };
    }
    const prior = service.reviewProgress(source.pin);
    if (prior?.coverage === progress.coverage ? prior.complete || prior.offset !== from : from !== 0) {
      return { kind: 'stale' };
    }
    if (!Array.isArray(batch.decisions) || batch.decisions.length !== page.uses.length) return { kind: 'denied' };
    const entries: Entry[] = [entry('impact-review', target, grant.reviewGraph, owner, batch.authority, grant.now,
      { ...batch, trigger: source.pin, progress })];
    for (const [index, { pin, use }] of page.uses.entries()) {
      const decision = batch.decisions[index];
      if (!decision || owner === use.actor || !samePin(decision.use, pin) || !reasons(decision.reasons)) {
        return { kind: 'denied' };
      }
      if (decision.disposition === 'stands' && !decision.successor && use.relationship !== 'relied-upon') continue;
      if (decision.disposition !== 'reassess' || use.relationship !== 'relied-upon') return { kind: 'denied' };
      const assignment = service.reviewAssignment(source.pin, pin);
      if (!assignment) return undefined;
      if (!validText(decision.successor) || decision.successor !== assignment.successor ||
          !scoped([assignment.graph, assignment.authority, assignment.requirement], access.context)) return { kind: 'denied' };
      const id = digest([pinKey(source.pin), pinKey(pin), pinKey(assignment.requirement)]);
      const duty = { ...target, kind: 'ImpactReviewObligation', name: id, identity: id, revision: '1' };
      if (tx.read(duty)) continue;
      const obligation: ReviewObligation = { ...assignment, trigger: source.pin, use: pin, work: use.work,
        lesson: use.lesson, adoption: use.adoption, review: target };
      entries.push(entry('impact-review-obligation', duty, assignment.graph, owner, assignment.authority,
        grant.now, obligation));
    }
    return entries;
  }, (tx, caller, { owner, target, basis, payload }) => {
    try {
      const grant = tx.impact?.impactAccess(caller, payload.query.challenge);
      const source = tx.read(payload.query.challenge);
      const recorded = tx.read(target);
      return owner === caller.actor && current(caller, target, basis) && grant?.reviewGraph !== undefined &&
        scoped([grant.reviewGraph], caller.context) && (!recorded || samePin(recorded.graph, grant.reviewGraph)) &&
        source?.tag === 'lesson-challenge' && payload.query.challenge.context === caller.context &&
        (source.payload as Challenge).scope.purpose === caller.purpose &&
        covers(grant, (source.payload as Challenge).scope) &&
        samePin(grant.authority, payload.authority) && Number.isFinite(grant.now);
    } catch {
      return false;
    }
  });
}

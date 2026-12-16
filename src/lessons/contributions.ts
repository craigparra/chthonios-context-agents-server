import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import { pinKey, type Access, type Occurrence, type Pin } from '../memory/policy.ts';
import { commit, type Entry, type Operation, type Result, type Store, type Transaction } from './operations.ts';
import { supportAssertions, validateLesson, type Assertion, type Contribution, type Lesson, type Origin } from './records.ts';

type Admission = Readonly<{
  owner: string;
  graph: Pin;
  authority: Pin;
  author: string;
  delivered: readonly Pin[];
  effectiveAt: number;
  recordedAt: number;
}>;

type Submission = Admission & Readonly<{
  instance: string;
  class: string;
  classRevision: Pin;
  personaRevision: Pin;
  custodyEligible: boolean;
}>;

// These admissions are resolved by the service from current authority and verified
// delivery. A policy's appointment is distinct from the original observation's author.
export type LessonAdmission =
  | (Submission & Readonly<{ kind: 'deliberate'; sourceGraph: Pin }>)
  | (Submission & Readonly<{ kind: 'policy'; sourceGraph: Pin; occurrence: Occurrence }>)
  | (Admission & Readonly<{ kind: 'curator'; steward: string }>);

export type ContributionWork = Readonly<{
  policy: Pin;
  occurrence: Occurrence;
  access: Access;
  op: Operation<Contribution>;
}>;

export type PolicyContribution = Contribution & Readonly<{ mode: 'policy'; occurrence: Readonly<Occurrence> }>;
type SubmissionOperation = Operation<Contribution & Readonly<{ occurrence?: Readonly<Occurrence> }>>;

export function contributionBinding(policy: Pin, occurrence: Occurrence): string {
  return JSON.stringify(['policy-contribution', pinKey(policy), occurrence.programme,
    occurrence.id, pinKey(occurrence.source)]);
}

function samePin(a: Pin, b: Pin): boolean {
  return pinKey(a) === pinKey(b);
}

function delivered(admission: Admission, pin: Pin): boolean {
  return admission.delivered.some(source => samePin(source, pin));
}

function originKey(origin: Origin): string {
  return JSON.stringify([origin.occurrence, [...new Set(origin.sources.map(pinKey))].sort()]);
}

export function origins(rows: readonly Contribution[]): {
  independent: readonly Origin[]; unknown: readonly Pin[];
} {
  const independent = new Map<string, Origin>();
  const unknown = new Map<string, Pin>();
  for (const { assertion, pin } of rows) {
    const traced = assertion.origins.filter(origin =>
      origin.verified !== false && validText(origin.occurrence) && origin.sources.length > 0);
    if (!traced.length || traced.length !== assertion.origins.length) unknown.set(pinKey(pin), pin);
    for (const origin of traced) {
      if (!origin.via?.length) independent.set(originKey(origin), origin);
    }
  }
  return structuredClone({ independent: [...independent.values()], unknown: [...unknown.values()] });
}

function entry<T>(tag: string, pin: Pin, admission: Admission, access: Access, payload: T): Entry<T> {
  return {
    tag, pin, graph: admission.graph, issuer: access.recipient, authority: admission.authority,
    effectiveAt: admission.effectiveAt, recordedAt: admission.recordedAt, payload,
  };
}

function submission(
  tx: Transaction, access: Access, op: SubmissionOperation, recovering: boolean,
): Exclude<LessonAdmission, { kind: 'curator' }> | undefined {
  const admission = tx.lessonAdmission?.(access, op.target);
  const row = op.payload;
  if (!admission || !row?.assertion || admission.kind !== row.mode || !admission.custodyEligible ||
      op.owner !== admission.owner || !samePin(op.target, row.pin) || !samePin(row.authority, admission.authority) ||
      row.instance !== admission.instance || row.class !== admission.class ||
      !samePin(row.classRevision, admission.classRevision) || !samePin(row.personaRevision, admission.personaRevision) ||
      row.assertion.author !== admission.author || !samePin(row.assertion.graph, admission.sourceGraph) ||
      !delivered(admission, row.assertion.pin) || row.effectiveAt !== admission.effectiveAt ||
      row.recordedAt !== admission.recordedAt) return undefined;
  if (admission.kind === 'deliberate') {
    return !recovering && row.occurrence === undefined &&
      access.actor === admission.author && access.recipient === admission.instance ? admission : undefined;
  }
  const { occurrence } = row;
  return recovering && occurrence && isDeepStrictEqual(occurrence, admission.occurrence) &&
    op.owner === pinKey(admission.authority) && op.id === contributionBinding(admission.authority, occurrence) &&
    occurrence.programme === access.programme && occurrence.source.context === access.context &&
    samePin(occurrence.source, row.assertion.pin) ? admission : undefined;
}

function record(
  store: Store, access: Access, op: SubmissionOperation, recovering = false,
): { result: Result; created: boolean } {
  let prepared = false;
  const result = commit(store, access, op, (tx, current) => {
    const admission = submission(tx, access, current, recovering);
    const row = current.payload;
    const original = tx.read(row.assertion.pin);
    if (!admission || original?.tag !== 'assertion' || !validText(row.circumstances) || !validText(row.outcome)) {
      return undefined;
    }
    const assertion = original.payload as Assertion;
    if (!samePin(assertion.pin, row.assertion.pin) || !samePin(assertion.graph, admission.sourceGraph) ||
        !samePin(original.graph, admission.sourceGraph) || assertion.author !== admission.author ||
        assertion.status !== row.assertion.status) return undefined;

    // An incomplete trace stays visible as unknown. Source and intermediary IDs
    // must resolve at their original revisions for a trace to carry weight.
    const verified = assertion.origins.map(origin =>
      [...origin.sources, ...(origin.via ?? [])].every(source => source.context === access.context && tx.read(source))
        ? origin : { ...origin, verified: false as const });
    const observation = { ...row, assertion: { ...assertion, origins: verified } };
    const contribution = admission.kind === 'policy'
      ? { ...observation, mode: 'policy', occurrence: admission.occurrence } satisfies PolicyContribution
      : observation;
    prepared = true;
    return [entry('contribution', row.pin, admission, access, contribution)];
  }, (tx, caller, current) => submission(tx, caller, current, recovering) !== undefined);
  return { result, created: prepared && result.kind === 'committed' };
}

export function contribute(store: Store, access: Access, op: Operation<Contribution>): Result {
  return record(store, access, op).result;
}

export function recoverContributions(store: Store, policy: Pin, limit: number): number {
  if (!Number.isSafeInteger(limit) || limit <= 0) return 0;
  const pending = store.atomic(tx => tx.rotatePendingContributions?.(policy, limit) ?? []);
  let created = 0;
  for (const work of pending.slice(0, limit)) {
    if (!samePin(work.policy, policy) || !validText(work.occurrence.id)) continue;
    const op = {
      ...work.op, owner: pinKey(policy), id: contributionBinding(policy, work.occurrence),
      payload: { ...work.op.payload, occurrence: work.occurrence },
    };
    if (record(store, work.access, op, true).created) created++;
  }
  return created;
}

function curator(tx: Transaction, access: Access, op: Operation<Lesson>) {
  const admission = tx.lessonAdmission?.(access, op.target);
  return admission?.kind === 'curator' && access.actor === admission.author &&
    op.owner === admission.owner && op.payload?.author === admission.author &&
    op.payload.steward === admission.steward && samePin(op.payload.pin, op.target) ? admission : undefined;
}

function supportPin(lesson: Pin, evidence: Pin): Pin {
  const id = createHash('sha256').update(JSON.stringify([pinKey(lesson), pinKey(evidence)])).digest('hex');
  return { ...lesson, kind: 'LessonSupport', name: id, identity: id, revision: '1' };
}

export function propose(store: Store, access: Access, op: Operation<Lesson>): Result {
  return commit(store, access, op, (tx, operation) => {
    const admission = curator(tx, access, operation);
    if (!admission || !tx.currentLesson) return undefined;
    const next = operation.payload;
    const stored = tx.read(next.pin);
    if (stored && stored.tag !== 'lesson') return undefined;
    const existing = stored?.payload as Lesson | undefined;
    const head = tx.currentLesson(next.pin)?.payload as Lesson | undefined;
    const predecessor = !existing ? head :
      existing.prior ? tx.read(existing.prior)?.payload as Lesson | undefined : undefined;
    if ((!existing && next.prior && !delivered(admission, next.prior)) || !Array.isArray(next.supports)) return undefined;
    const available = next.supports.filter(pin => {
      if (!delivered(admission, pin) || pin.context !== access.context) return false;
      const source = tx.read(pin);
      const assertions = supportAssertions(source, pin);
      return assertions?.every(assertion => {
        const linked = tx.read(assertion);
        return linked?.tag === 'assertion' && supportAssertions(linked, assertion) !== undefined;
      }) === true;
    });
    if (!validateLesson(next, predecessor, available)) return undefined;
    if (!existing) return [entry('lesson', next.pin, admission, access, next)];

    const { supports: earlier, ...guidance } = existing;
    const { supports: additions, ...proposed } = next;
    if (!isDeepStrictEqual(guidance, proposed)) return undefined;
    return [...new Map(additions.map(pin => [pinKey(pin), pin])).values()]
      .filter(pin => !earlier.some(source => samePin(source, pin)))
      .map(evidence => ({ evidence, pin: supportPin(next.pin, evidence) }))
      .filter(({ pin }) => !tx.read(pin))
      .map(({ pin, evidence }) => entry('lesson-support', pin, admission, access, { lesson: next.pin, evidence }));
  }, (tx, caller, current) => curator(tx, caller, current) !== undefined);
}

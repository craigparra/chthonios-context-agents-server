import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import type { Access, Pin } from '../memory/policy.ts';
import { sameBasis, type Basis } from '../retrieval/basis.ts';
import type { Adoption, AdoptionHead, AdoptionScope, DecisionAuthority } from './adoption.ts';
import type { DisclosureAuthority, GuidanceAccess } from './disclosure.ts';
import type { ContributionWork, LessonAdmission } from './contributions.ts';
import type { CertificationTransaction } from './certification.ts';
import type { ImpactTransaction } from './impact.ts';

export type Operation<T> = Readonly<{
  id: string;
  owner: string;
  target: Readonly<Pin>;
  basis: Basis;
  payload: T;
}>;

export type Entry<T = unknown> = Readonly<{
  tag: string;
  protected?: true;
  pin: Readonly<Pin>;
  graph: Readonly<Pin>;
  issuer: string;
  authority: Readonly<Pin>;
  effectiveAt: number;
  recordedAt: number;
  payload: T;
}>;

export type Receipt = Readonly<{ effect: Readonly<Pin>; id: string }>;
export type Result =
  | Readonly<{ kind: 'committed'; receipt: Receipt }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'pending' }>
  | Readonly<{ kind: 'stale' }>
  | Readonly<{ kind: 'conflict' }>;

export type Committed = Readonly<{ operation: Operation<unknown>; receipt: Receipt }>;

export interface Transaction {
  readonly certification?: CertificationTransaction;
  readonly impact?: ImpactTransaction;
  adoptionSuspended?(adoption: Adoption, workGraph?: Pin, evidence?: readonly Pin[]): boolean;

  authorised(access: Access, op: Operation<unknown>, receipt?: Receipt): boolean;
  prior(key: string): Committed | undefined;
  snapshot(target: Pin): Basis | undefined;
  read(pin: Pin): Entry | undefined;
  lessonAdmission?(access: Access, target: Pin): LessonAdmission | undefined;
  // Visit at most limit rows and place them behind the rows still awaiting
  // inspection. Only a successful append removes a pending row.
  rotatePendingContributions?(policy: Pin, limit: number): readonly ContributionWork[];
  currentLesson?(target: Pin): Entry | undefined;
  adoptionScope?(adoption: Adoption): AdoptionScope | undefined;
  adoptionHead?(adoption: Adoption): AdoptionHead | undefined;
  decisionAuthority?(authority: Pin): DecisionAuthority | undefined;
  disclosureAuthority?(authority: Pin): DisclosureAuthority | undefined;
  guidanceAccess?(access: Access, adoption: Pin): GuidanceAccess | undefined;
  // The first entry is the effect named by the receipt. Publish the batch,
  // indexes and operation together, or return without changing any of them.
  // Failures confined to a protected companion entry return pending.
  append(key: string, op: Operation<unknown>, entries: readonly Entry[]): Result;
}

// Trusted service interface. The authority checks and conditional append
// execute synchronously in one transaction. Reads return detached snapshots.
export interface Store {
  atomic<T>(run: (transaction: Transaction) => T): T;
}

export function commit<T>(
  store: Store, access: Access, op: Operation<T>,
  prepare: (tx: Transaction, operation: Operation<T>) => readonly Entry[] | Readonly<{ kind: 'denied' | 'stale' }> | undefined,
  permit?: (tx: Transaction, access: Access, operation: Operation<T>) => boolean,
  confirm?: (tx: Transaction, operation: Operation<T>) => Readonly<{ kind: 'stale' | 'pending' }> | undefined,
): Result {
  const operation = structuredClone(op);
  const caller = structuredClone(access);
  const { id, owner, target, basis } = operation;
  if (!validText(id) || !validText(owner) || target.context !== caller.context ||
      basis.context !== caller.context) return { kind: 'denied' };
  const key = JSON.stringify([caller.context, owner, id]);
  return store.atomic(tx => {
    const permitted = () => tx.authorised(caller, operation) && (permit?.(tx, caller, operation) ?? true);
    if (!permitted()) return { kind: 'denied' };
    const prior = tx.prior(key);
    if (prior) {
      if (!tx.authorised(caller, prior.operation, prior.receipt) ||
          (permit && !permit(tx, caller, prior.operation as Operation<T>))) return { kind: 'denied' };
      return isDeepStrictEqual(operation, prior.operation)
        ? { kind: 'committed', receipt: structuredClone(prior.receipt) }
        : { kind: 'conflict' };
    }

    const current = tx.snapshot(target);
    if (!current) return { kind: 'pending' };
    if (!sameBasis(basis, current)) return { kind: 'stale' };

    const entries = prepare(tx, operation);
    if (!permitted()) return { kind: 'denied' };
    const latest = tx.snapshot(target);
    if (!latest) return { kind: 'pending' };
    if (!sameBasis(basis, latest)) return { kind: 'stale' };
    if (entries && 'kind' in entries) return entries;
    if (!entries?.length) return { kind: 'pending' };
    if (confirm) {
      const result = confirm(tx, operation);
      if (!permitted()) return { kind: 'denied' };
      const final = tx.snapshot(target);
      if (!final) return { kind: 'pending' };
      if (!sameBasis(basis, final)) return { kind: 'stale' };
      if (result) return result;
    }
    return tx.append(key, operation, entries);
  });
}

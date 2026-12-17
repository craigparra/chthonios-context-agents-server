import { createHash, randomUUID, type Hash } from 'node:crypto';
import { types } from 'node:util';
import { validText } from '../execution/terms.ts';
import type { Operation, Receipt, Result } from '../lessons/operations.ts';
import type { Access, Pin } from '../memory/policy.ts';
import { sameBasis, type Basis } from '../retrieval/basis.ts';
import type { Disposed, DispositionRegistry } from './disposition.ts';
import type { Impact } from './impact.ts';
import type { Pruned, PruningRegistry } from './pruning.ts';
import type { Archive, Restoration } from './archive.ts';
import type { CommitmentRecord, Custody, Retained } from './commitment.ts';
import type { Check, Maintenance, Work } from './maintenance.ts';

export type { Operation, Receipt, Result };

// Extend each collection with its own domain variants. Only inventory holds material.
export type Facts = {
  records: Readonly<{ pin: Pin; tag: 'effect' }> | CommitmentRecord | Check | Restoration | Pruned | Disposed;
  reservations: Readonly<{ pin: Pin; decision: Pin; undertaking?: Pin }>;
  work: Work | Readonly<{ pin: Pin; attachment: Pin; action?: undefined }>;
  index: Readonly<{ pin: Pin; subject: Pin; attachment?: Pin }>;
  inventory: Readonly<{ pin: Pin; source: Pin; text: string; tag?: undefined }> | Retained;
};

export type Change = Readonly<{
  effect: Pin;
  disposition?: Impact['actions'];
  records: readonly Facts['records'][];
} & { [K in Exclude<keyof Facts, 'records'>]?: readonly Facts[K][] }>;

export type Committed = Readonly<{ target: Pin; digest: string; receipt: Receipt }>;
type Rejection = 'pending' | 'stale' | 'denied';

export interface Transaction {
  readonly disposition?: DispositionRegistry;
  readonly pruning?: PruningRegistry;
  readonly archive?: Archive;
  readonly custody?: Custody;
  readonly maintenance?: Maintenance;
  now(): number;
  protectedVersion(): number;
  authorised(access: Access, owner: string, target: Pin, effect?: Pin): boolean;
  prior(key: string): Committed | undefined;
  snapshot(target: Pin): Basis | undefined;
  read<K extends keyof Facts>(section: K, pin: Pin): Facts[K] | undefined;
  // Stage privately, then call confirm under the write barrier immediately
  // before installing the facts and receipt together.
  publish(key: string, saved: Committed, change: Change, confirm: () => Rejection | undefined): Result;
}

export interface Store {
  atomic<T>(run: (tx: Transaction) => T): T;
}

// A structural Pin can be part of a larger record. Never retain its other fields.
function metadata({ context, apiVersion, namespace, kind, name, identity, revision }: Pin): Pin {
  return { context, apiVersion, ...(namespace === undefined ? {} : { namespace }), kind, name, identity, revision };
}

// Inspect plain data before cloning it. Accessors could return different
// values on the next read, invalidating both the budget and the request hash.
function bounded(input: unknown, remaining: number, bytes: number, hash?: Hash) {
  function consume(text: string): boolean {
    if (text.length > bytes) return false;
    bytes -= Buffer.byteLength(text);
    return bytes >= 0;
  }

  function visit(value: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 32) return false;
    if (value && typeof value === 'object') {
      if (types.isProxy(value)) return false;
      const array = Array.isArray(value);
      if (array ? value.length > remaining : Object.getPrototypeOf(value) !== Object.prototype) return false;
      const keys: string[] = [];
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        if (keys.length >= remaining || !consume(key)) return false;
        keys.push(key);
      }
      if (array && keys.length < value.length) return false;
      // Bind the whole request without journalling its payload. Preserve
      // array positions and explicit undefined, ignoring object key order.
      hash?.update(array ? '[' + value.length : '{');
      if (hash) keys.sort();
      for (const key of keys) {
        const field = Object.getOwnPropertyDescriptor(value, key);
        hash?.update(JSON.stringify(key));
        if (!field || !('value' in field) || !visit(field.value, depth + 1)) return false;
      }
      hash?.update(array ? ']' : '}');
    } else {
      if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') return false;
      if (typeof value === 'number' && !Number.isFinite(value)) return false;
      if (typeof value === 'string' && !consume(value)) return false;
      hash?.update(Object.is(value, -0) ? '-0' : JSON.stringify(value) ?? 'undefined');
    }
    return true;
  }
  return visit(input, 0);
}

export function boundedRequest(value: unknown): boolean {
  return bounded(value, 16384, 1024 * 1024);
}

// Count all sections together, including metadata and any inventory text.
export function boundedChange(change: Change): boolean {
  if (!bounded(change, 65536, 4 * 1024 * 1024)) return false;
  for (const key of ['records', 'reservations', 'work', 'index', 'inventory', 'disposition']) {
    const descriptor = Object.getOwnPropertyDescriptor(change, key);
    if (descriptor && (!descriptor.enumerable || !('value' in descriptor) || !Array.isArray(descriptor.value))) return false;
  }
  const sections = [change.records, change.reservations, change.work, change.index, change.inventory, change.disposition];
  const rows = sections.reduce((sum, section) => sum + (section?.length ?? 0), 0);
  return rows <= 256;
}

export function apply<T>(
  store: Store, access: Access, op: Operation<T>,
  decide: (tx: Transaction, caller: Access, operation: Operation<T>) => Change | Rejection,
): Result {
  const hash = createHash('sha256');
  if (!boundedRequest(access) || !bounded(op, 16384, 1024 * 1024, hash)) return { kind: 'denied' };
  const digest = hash.digest('hex');
  const caller = structuredClone(access);
  const operation = structuredClone(op);
  const { id, owner, target, basis } = operation;
  if (!validText(id) || !validText(owner) || target.context !== caller.context ||
      basis.context !== caller.context) return { kind: 'denied' };
  const key = createHash('sha256').update(JSON.stringify([caller.context, owner, id])).digest('hex');
  return store.atomic(tx => {
    if (!tx.authorised(caller, owner, target)) return { kind: 'denied' };
    const prior = tx.prior(key);
    if (prior && !tx.authorised(caller, owner, prior.target, prior.receipt.effect)) return { kind: 'denied' };
    if (prior) return digest === prior.digest
      ? { kind: 'committed', receipt: structuredClone(prior.receipt) }
      : { kind: 'conflict' };

    const now = tx.now();
    const version = tx.protectedVersion();
    const check = (effect?: Pin): Rejection | undefined => {
      if (!tx.authorised(caller, owner, target, effect)) return 'denied';
      const current = tx.snapshot(target);
      if (!current) return 'pending';
      if (!sameBasis(basis, current)) return 'stale';
      if (!Number.isFinite(now) || tx.now() !== now || tx.protectedVersion() !== version) return 'pending';
    };
    const initial = check();
    if (initial) return { kind: initial };
    const change = decide(tx, caller, operation);
    const prepared = check(typeof change === 'string' ? undefined : change.effect);
    if (prepared) return { kind: prepared };
    if (typeof change === 'string') return { kind: change };
    const receipt = { id: randomUUID(), effect: metadata(change.effect) };
    const saved = { target: metadata(target), digest, receipt };
    return tx.publish(key, saved, change, () => check(receipt.effect));
  });
}

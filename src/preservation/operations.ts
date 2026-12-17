import { createHash, randomUUID } from 'node:crypto';
import { validText } from '../execution/terms.ts';
import type { Operation, Receipt, Result } from '../lessons/operations.ts';
import type { Access, Pin } from '../memory/policy.ts';
import { sameBasis, type Basis } from '../retrieval/basis.ts';

export type { Operation, Receipt, Result };

// Extend each collection with its own domain variants. Only inventory holds material.
export type Facts = {
  records: Readonly<{ pin: Pin; tag: 'effect' }>;
  reservations: Readonly<{ pin: Pin; decision: Pin }>;
  work: Readonly<{ pin: Pin; attachment: Pin }>;
  index: Readonly<{ pin: Pin; subject: Pin }>;
  inventory: Readonly<{ pin: Pin; source: Pin; text: string }>;
};

export type Change = Readonly<{
  effect: Pin;
  records: readonly Facts['records'][];
} & { [K in Exclude<keyof Facts, 'records'>]?: readonly Facts[K][] }>;

export type Committed = Readonly<{ target: Pin; digest: string; receipt: Receipt }>;
type Rejection = 'pending' | 'stale' | 'denied';

export interface Transaction {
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

// Bind the whole request without journalling its payload. Encode plain data
// with sorted field names, preserving array order and explicit undefined.
function fingerprint(op: Operation<unknown>) {
  const hash = createHash('sha256');
  let remaining = 16384;
  let bytes = 1024 * 1024;
  function visit(value: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 32) return false;
    if (value && typeof value === 'object') {
      const array = Array.isArray(value);
      if (!array && Object.getPrototypeOf(value) !== Object.prototype) return false;
      const keys = Object.keys(value);
      if (keys.length > remaining) return false;
      hash.update(array ? '[' + value.length : '{');
      for (const key of keys.sort()) {
        bytes -= Buffer.byteLength(key);
        if (bytes < 0) return false;
        hash.update(JSON.stringify(key));
        if (!visit((value as Record<string, unknown>)[key], depth + 1)) return false;
      }
      hash.update(array ? ']' : '}');
    } else {
      if (typeof value === 'bigint' || (typeof value === 'number' && !Number.isFinite(value))) return false;
      if (typeof value === 'string') bytes -= Buffer.byteLength(value);
      if (bytes < 0) return false;
      hash.update(Object.is(value, -0) ? '-0' : JSON.stringify(value) ?? 'undefined');
    }
    return true;
  }
  return visit(op, 0) ? hash.digest('hex') : undefined;
}

export function apply<T>(
  store: Store, access: Access, op: Operation<T>, decide: (tx: Transaction) => Change | Rejection,
): Result {
  const caller = structuredClone(access);
  const operation = structuredClone(op);
  const { id, owner, target, basis } = operation;
  if (!validText(id) || !validText(owner) || target.context !== caller.context ||
      basis.context !== caller.context) return { kind: 'denied' };
  const key = JSON.stringify([caller.context, owner, id]);
  return store.atomic(tx => {
    if (!tx.authorised(caller, owner, target)) return { kind: 'denied' };
    const prior = tx.prior(key);
    if (prior && !tx.authorised(caller, owner, prior.target, prior.receipt.effect)) return { kind: 'denied' };
    const digest = fingerprint(operation);
    if (!digest) return { kind: 'denied' };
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
    const change = decide(tx);
    const prepared = check(typeof change === 'string' ? undefined : change.effect);
    if (prepared) return { kind: prepared };
    if (typeof change === 'string') return { kind: change };
    const receipt = { id: randomUUID(), effect: metadata(change.effect) };
    const saved = { target: metadata(target), digest, receipt };
    return tx.publish(key, saved, change, () => check(receipt.effect));
  });
}

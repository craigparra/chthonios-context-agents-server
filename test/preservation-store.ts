import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import {
  boundedChange, type Change, type Committed, type Facts, type Result, type Store, type Transaction,
} from '../src/preservation/operations.ts';

function grantKey({ context, programme, actor, recipient, purpose }: Access, owner: string, pin: Pin) {
  return JSON.stringify([context, programme, actor, recipient, purpose, owner, pinKey(pin)]);
}

export class PreservationStore implements Store {
  readonly #clock: () => number;
  #grants = new Set<string>();
  #effectGrants = new Set<string>();
  #bases = new Map<string, Basis>();
  #operations = new Map<string, Committed>();
  #facts: { [K in keyof Facts]: Map<string, Facts[K]> } = {
    records: new Map(), reservations: new Map(), work: new Map(), index: new Map(), inventory: new Map(),
  };
  #version = 0;
  #inTransaction = false;
  #beforePublish?: () => void;
  #fail = false;

  constructor(clock: () => number = () => 0) {
    this.#clock = clock;
  }

  grant(access: Access, owner: string, target: Pin): void {
    this.#grants.add(grantKey(access, owner, target));
  }

  revoke(access: Access, owner: string, target: Pin): void {
    this.#grants.delete(grantKey(access, owner, target));
  }

  grantEffect(access: Access, owner: string, effect: Pin): void {
    this.#effectGrants.add(grantKey(access, owner, effect));
  }

  revokeEffect(access: Access, owner: string, effect: Pin): void {
    this.#effectGrants.delete(grantKey(access, owner, effect));
  }

  setBasis(target: Pin, basis: Basis): void {
    this.#bases.set(pinKey(target), structuredClone(basis));
  }

  touchProtected(): void {
    this.#version++;
  }

  beforePublish(mutate: () => void): void {
    this.#beforePublish = mutate;
  }

  failNextPublish(): void {
    this.#fail = true;
  }

  effects(): number {
    return this.#operations.size;
  }

  // Privileged inspection for tests only. No such enumeration on Transaction.
  inventory() {
    const { records, reservations, work, index, inventory } = this.#facts;
    return structuredClone({
      records: [...records.values()], reservations: [...reservations.values()], work: [...work.values()],
      index: [...index.values()], inventory: [...inventory.values()], operations: [...this.#operations],
    });
  }

  atomic<T>(run: (tx: Transaction) => T): T {
    if (this.#inTransaction) throw Error('Nested preservation transaction');
    this.#inTransaction = true;
    try {
      return run({
        now: this.#clock,
        protectedVersion: () => this.#version,
        authorised: (access, owner, target, effect) =>
          this.#grants.has(grantKey(access, owner, target)) &&
          (!effect || this.#effectGrants.has(grantKey(access, owner, effect))),
        prior: key => structuredClone(this.#operations.get(key)),
        snapshot: target => structuredClone(this.#bases.get(pinKey(target))),
        read: (section, pin) => structuredClone(this.#facts[section].get(pinKey(pin))),
        publish: (key, saved, change, confirm) => this.#publish(key, saved, change, confirm),
      });
    } finally {
      this.#inTransaction = false;
    }
  }

  #publish(key: string, saved: Committed, change: Change, confirm: Parameters<Transaction['publish']>[3]): Result {
    if (!boundedChange(change)) return { kind: 'pending' };
    const effect = pinKey(saved.receipt.effect);
    const batch = structuredClone(change);
    if (!batch.records.some(row => pinKey(row.pin) === effect)) return { kind: 'pending' };
    const writes: (() => void)[] = [];
    function stage<T extends { pin: Pin }>(table: Map<string, T>, rows: readonly T[] = []) {
      const seen = new Set<string>();
      for (const row of rows) {
        const id = pinKey(row.pin);
        if (row.pin.context !== saved.target.context || seen.has(id) || table.has(id)) return false;
        seen.add(id);
        writes.push(() => table.set(id, row));
      }
      return true;
    }
    const { records, reservations, work, index, inventory } = this.#facts;
    if (!stage(records, batch.records) || !stage(reservations, batch.reservations) ||
        !stage(work, batch.work) || !stage(index, batch.index) || !stage(inventory, batch.inventory)) {
      return { kind: 'pending' };
    }
    const committed = structuredClone(saved);
    const receipt = structuredClone(saved.receipt);
    const mutate = this.#beforePublish;
    this.#beforePublish = undefined;
    mutate?.();
    const rejected = confirm();
    if (rejected) return { kind: rejected };
    if (this.#operations.has(key)) return { kind: 'conflict' };
    if (this.#fail) {
      this.#fail = false;
      return { kind: 'pending' };
    }

    for (const write of writes) write();
    this.#operations.set(key, committed);
    this.touchProtected();
    return { kind: 'committed', receipt };
  }
}

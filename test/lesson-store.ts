import { randomUUID } from 'node:crypto';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import type { Committed, Entry, Operation, Result, Store, Transaction } from '../src/lessons/operations.ts';
import { contributionBinding, type ContributionWork, type LessonAdmission } from '../src/lessons/contributions.ts';

function grantKey({ context, programme, actor, recipient, purpose }: Access, owner: string, target: Pin) {
  return JSON.stringify([context, programme, actor, recipient, purpose, owner, pinKey(target)]);
}

export class LessonStore implements Store {
  #bases = new Map<string, Basis>();
  #entries = new Map<string, Entry>();
  #adoptions = new Map<string, Pin>();
  #operations = new Map<string, Committed>();
  #grants = new Set<string>();
  #effectGrants = new Set<string>();
  #admissions = new Map<string, LessonAdmission>();
  #heads = new Map<string, Entry>();
  #pending = new Map<string, Map<string, ContributionWork>>();
  #completed = new Set<string>();
  #inTransaction = false;
  #failAppend = false;

  setBasis(target: Pin, basis: Basis): void {
    this.#bases.set(pinKey(target), structuredClone(basis));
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

  admit(access: Access, target: Pin, admission: LessonAdmission): void {
    this.#admissions.set(grantKey(access, '', target), structuredClone(admission));
  }

  retire(access: Access, target: Pin): void {
    this.#admissions.delete(grantKey(access, '', target));
  }

  seed(entry: Entry): void {
    this.#entries.set(pinKey(entry.pin), structuredClone(entry));
  }

  enqueueContribution(work: ContributionWork): void {
    const policy = pinKey(work.policy);
    const binding = contributionBinding(work.policy, work.occurrence);
    if (this.#completed.has(binding)) return;
    const queue = this.#pending.get(policy) ?? new Map<string, ContributionWork>();
    if (!queue.has(binding)) queue.set(binding, structuredClone(work));
    this.#pending.set(policy, queue);
  }

  read(pin: Pin): Entry | undefined {
    return structuredClone(this.#entries.get(pinKey(pin)));
  }

  effectCount(): number {
    return this.#operations.size;
  }

  activeAdoptions(): readonly Pin[] {
    return structuredClone([...this.#adoptions.values()]);
  }

  failNextAppend(): void {
    this.#failAppend = true;
  }

  atomic<T>(run: (transaction: Transaction) => T): T {
    if (this.#inTransaction) throw Error('Nested lesson transaction');
    this.#inTransaction = true;
    try {
      return run({
        authorised: (access, { owner, target }, receipt) =>
          this.#grants.has(grantKey(access, owner, target)) &&
          (receipt === undefined || this.#effectGrants.has(grantKey(access, owner, receipt.effect))),
        prior: key => structuredClone(this.#operations.get(key)),
        snapshot: target => structuredClone(this.#bases.get(pinKey(target))),
        read: pin => this.read(pin),
        lessonAdmission: (access, target) => structuredClone(this.#admissions.get(grantKey(access, '', target))),
        currentLesson: pin => structuredClone(this.#heads.get(pinKey({ ...pin, revision: 'head' }))),
        rotatePendingContributions: (policy, limit) => this.#rotatePending(policy, limit),
        append: (key, operation, entries) => this.#append(key, operation, entries),
      });
    } finally {
      this.#inTransaction = false;
    }
  }

  #rotatePending(policy: Pin, limit: number): readonly ContributionWork[] {
    const queue = this.#pending.get(pinKey(policy));
    if (!queue || limit <= 0) return [];
    const visited: [string, ContributionWork][] = [];
    for (const pair of queue) {
      visited.push(pair);
      if (visited.length === limit) break;
    }
    for (const [key, work] of visited) {
      queue.delete(key);
      queue.set(key, work);
    }
    return structuredClone(visited.map(([, work]) => work));
  }

  #append(key: string, operation: Operation<unknown>, entries: readonly Entry[]): Result {
    if (this.#operations.has(key)) return { kind: 'conflict' };
    const batch = new Map<string, Entry>();
    for (const entry of structuredClone(entries)) {
      const id = pinKey(entry.pin);
      if (entry.pin.context !== operation.target.context || this.#entries.has(id) || batch.has(id)) {
        return { kind: 'conflict' };
      }
      batch.set(id, entry);
    }
    const [first] = batch.values();
    if (!first) return { kind: 'pending' };

    const receipt = { id: randomUUID(), effect: first.pin };
    const saved = { operation: structuredClone(operation), receipt };
    const result = { kind: 'committed', receipt: structuredClone(receipt) } as const;
    if (this.#failAppend) {
      this.#failAppend = false;
      return { kind: 'pending' };
    }

    for (const [id, entry] of batch) {
      this.#entries.set(id, entry);
      if (entry.tag === 'adoption') this.#adoptions.set(id, entry.pin);
      if (entry.tag === 'lesson') this.#heads.set(pinKey({ ...entry.pin, revision: 'head' }), entry);
    }
    const pending = this.#pending.get(pinKey(first.authority));
    if (first.tag === 'contribution' && pending?.delete(operation.id)) {
      this.#completed.add(operation.id);
    }
    this.#operations.set(key, saved);
    return result;
  }
}

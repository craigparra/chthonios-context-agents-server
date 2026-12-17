import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Archive } from '../src/preservation/archive.ts';
import type { Disposed, DispositionRegistry } from '../src/preservation/disposition.ts';
import type { Impact } from '../src/preservation/impact.ts';
import type { PruningRegistry } from '../src/preservation/pruning.ts';
import type { Check, Maintenance, Work } from '../src/preservation/maintenance.ts';
import type { Attachment, Custody, Formation, Retained } from '../src/preservation/commitment.ts';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import {
  boundedChange, boundedRequest, type Change, type Committed, type Facts, type Result, type Store, type Transaction,
} from '../src/preservation/operations.ts';

function grantKey({ context, programme, actor, recipient, purpose }: Access, owner: string, pin: Pin) {
  return JSON.stringify([context, programme, actor, recipient, purpose, owner, pinKey(pin)]);
}

function queueKey(context: string, programme: string, actor: string) {
  return JSON.stringify([context, programme, actor]);
}

type CustodyService = Custody & Archive & Pick<Maintenance, 'checkpoint' | 'destination'> & {
  disposition: DispositionRegistry;
  stageDisposition(record: Disposed, actions: Impact['actions']): (() => void) | undefined;
  rules: PruningRegistry['rules'];
  stageRemoval(source: Pin): (() => void) | undefined;
  canMaintain(access: Access, duty?: Attachment): boolean;
  authorised(access: Access, formation: Formation): boolean;
};

export class PreservationStore implements Store {
  readonly #clock: () => number;
  #grants = new Set<string>();
  #effectGrants = new Set<string>();
  #bases = new Map<string, Basis>();
  #operations = new Map<string, Committed>();
  #facts: { [K in keyof Facts]: Map<string, Facts[K]> } = {
    records: new Map(), reservations: new Map(), work: new Map(), index: new Map(), inventory: new Map(),
  };
  readonly #custody?: CustodyService;
  #disposed = new Map<string, Disposed>();
  #reserved = new Map<string, number>();
  #copies = new Map<string, string[]>();
  #queues = new Map<string, Map<string, Work>>();
  #resumes = new Map<string, { token: string; remaining: number }>();
  #dependants = new Map<string, { revision: string; attachments: Pin[] } | null>();
  #latest = new Map<string, Check>();
  #links = new Map<string, string>();
  #version = 0;
  #inTransaction = false;
  #beforePublish?: () => void;
  #fail = false;

  constructor(clock: () => number = () => 0, custody?: CustodyService) {
    this.#custody = custody;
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

  historyRecords() {
    if (this.#facts.records.size > 256) return;
    const records = [...this.#facts.records.values()];
    if (boundedRequest(records)) return structuredClone(records);
  }

  indexes() {
    return structuredClone({
      locations: [...this.#copies], links: [...this.#links], dependants: [...this.#dependants],
      queues: [...this.#queues].map(([id, queue]) => [id, [...queue]]), resumes: [...this.#resumes],
      latest: [...this.#latest], bases: [...this.#bases], reserved: [...this.#reserved], disposed: [...this.#disposed],
    });
  }

  uses(source: Pin) {
    const key = pinKey(source);
    const index = this.#dependants.get(key);
    if (!index || !index.attachments.length) return;
    const decisions: Pin[] = [];
    const obligations: Pin[] = [];
    for (const pin of index.attachments) {
      const duty = this.#facts.records.get(pinKey(pin));
      if (duty?.tag !== 'attachment') return;
      const decision = this.#facts.records.get(pinKey(duty.decision));
      if (decision?.tag !== 'decision' || pinKey(decision.attachment) !== pinKey(pin)) return;
      decisions.push(decision.pin);
      obligations.push(duty.pin, duty.requirement.pin);
    }
    return structuredClone({ uses: index.revision, decisions, obligations });
  }

  holdings(source: Pin) {
    const key = pinKey(source);
    const uses = this.uses(source);
    if (!uses || this.#facts.inventory.size > 256 || this.#facts.work.size > 256) return;
    const locations: { pin: Pin; provenance: Pin }[] = [];
    let copy: Retained | undefined;
    for (const item of this.#facts.inventory.values()) {
      if (pinKey(item.source) !== key) continue;
      if (item.tag !== 'retained') return;
      const provenance = this.#facts.records.get(pinKey(item.provenance.pin));
      if (provenance?.tag !== 'provenance' || !isDeepStrictEqual(provenance.provenance, item.provenance) ||
          pinKey(item.provenance.source) !== key || pinKey(item.provenance.location) !== pinKey(item.pin)) return;
      copy ??= item;
      locations.push({ pin: item.pin, provenance: item.provenance.pin });
    }
    if (copy && isDeepStrictEqual(locations.map(item => pinKey(item.pin)), this.#copies.get(key))) {
      return structuredClone({ ...uses, locations, copy });
    }
  }

  reserved(undertaking: Pin): number {
    return this.#reserved.get(pinKey(undertaking)) ?? 0;
  }

  retained(source: Pin) {
    const candidates: { copy: Retained; provenance: Retained['provenance'] }[] = [];
    for (const location of this.#copies.get(pinKey(source)) ?? []) {
      const copy = this.#facts.inventory.get(location);
      if (copy?.tag !== 'retained') continue;
      const row = this.#facts.records.get(pinKey(copy.provenance.pin));
      if (row?.tag === 'provenance') candidates.push({ copy, provenance: row.provenance });
    }
    return structuredClone(candidates);
  }

  replaceRetained(row: Retained): void {
    const key = pinKey(row.pin);
    const original = this.#facts.inventory.get(key);
    if (original?.tag !== 'retained' || pinKey(original.source) !== pinKey(row.source)) throw Error('Unknown copy');
    this.#facts.inventory.set(key, structuredClone(row));
    this.touchProtected();
  }

  // Inspect at most limit entries, rotating even a blocked head. Resume a
  // bounded pass over this custodian's outstanding obligations, not an offset
  // into a shrinking list. A lost continuation can always begin a fresh pass.
  #page(access: Access, limit: number, cursor?: string) {
    if (!this.#custody?.canMaintain(access)) return;
    const { context, programme, actor, recipient, purpose } = access;
    const key = JSON.stringify([context, programme, actor, recipient, purpose]);
    const resume = this.#resumes.get(key);
    if (cursor !== undefined && cursor !== resume?.token) return;
    this.#resumes.delete(key);
    const queue = this.#queues.get(queueKey(context, programme, actor));
    const rows: Work[] = [];
    if (!queue) return { rows };
    let remaining = Math.min(queue.size, cursor === undefined ? queue.size : resume!.remaining);
    for (let i = 0; i < limit && remaining > 0; i++, remaining--) {
      const [id, work] = queue.entries().next().value!;
      queue.delete(id);
      queue.set(id, work);
      const duty = this.#facts.records.get(pinKey(work.attachment));
      if (work.due <= this.#clock() && duty?.tag === 'attachment' &&
          this.#custody.canMaintain(access, duty)) rows.push(structuredClone(work));
    }
    if (!remaining) return { rows };
    const next = randomUUID();
    this.#resumes.set(key, { token: next, remaining });
    return { rows, next };
  }

  atomic<T>(run: (tx: Transaction) => T): T {
    if (this.#inTransaction) throw Error('Nested preservation transaction');
    this.#inTransaction = true;
    try {
      // Formation, grants and original material live in the containing
      // service. Re-read every dependency under the same publication barrier.
      const checks: (() => boolean)[] = [];
      function observe<V>(read: () => V): V {
        const value = structuredClone(read());
        checks.push(() => isDeepStrictEqual(value, read()));
        return structuredClone(value);
      }
      const custody = this.#custody;
      return run({
        disposition: custody && {
          resolve: order => observe(() => custody.disposition.resolve(order)),
          delegated: review => observe(() => custody.disposition.delegated(review)),
        },
        pruning: custody && {
          rules: access => observe(() => custody.rules(access)),
          dependencies: source => {
            const index = this.#dependants.get(pinKey(source));
            if (index) return structuredClone(index);
          },
          maintains: (access, duty) => observe(() => custody.canMaintain(access, duty)),
          latest: attachment => structuredClone(this.#latest.get(pinKey(attachment))),
        },
        archive: custody && {
          index: () => observe(() => custody.index()),
          permitted: (...args) => observe(() => custody.permitted(...args)),
          readable: (...args) => observe(() => custody.readable(...args)),
          history: source => observe(() => custody.history(source)),
        },
        custody: custody && {
          resolve: (...args) => observe(() => custody.resolve(...args)),
          material: (...args) => observe(() => custody.material(...args)),
        },
        maintenance: custody && {
          page: (...args) => this.#page(...args),
          checkpoint: (...args) => observe(() => custody.checkpoint(...args)),
          destination: (...args) => observe(() => custody.destination(...args)),
          linked: (attachment, source) => {
            const key = this.#links.get(JSON.stringify([pinKey(attachment), pinKey(source)]));
            const row = key && this.#facts.index.get(key);
            return !!row && !!row.attachment && pinKey(row.attachment) === pinKey(attachment) &&
              pinKey(row.subject) === pinKey(source);
          },
        },
        now: this.#clock,
        protectedVersion: () => this.#version,
        authorised: (access, owner, target, effect) => {
          // The work pin names both the pending row and its immutable
          // assessment once completed. Recheck custody even for old receipts.
          const id = pinKey(target);
          const done = this.#facts.records.get(id);
          const work = done?.tag === 'check' ? done.work : this.#facts.work.get(id);
          if (work?.action) {
            const duty = this.#facts.records.get(pinKey(work.attachment));
            return owner === access.actor && (!effect || pinKey(effect) === id) &&
              duty?.tag === 'attachment' && custody?.canMaintain(access, duty) === true;
          }
          if (!this.#grants.has(grantKey(access, owner, target))) return false;
          if (!effect) return true;
          if (!this.#effectGrants.has(grantKey(access, owner, effect))) return false;
          // Recovery checks the committed effect, even on conflicting reuse
          // through a different operation. It never reconstructs the evidence.
          const saved = this.#facts.records.get(pinKey(effect));
          if (saved?.tag === 'disposition') return saved.executor === access.actor &&
            custody?.canMaintain(access) === true && custody.permitted(access, saved.source, saved.action) &&
            [saved.source, saved.pin, saved.order, saved.policy].every(p => custody.permitted(access, p, 'disposition'));
          if (saved?.tag === 'pruned') return saved.issuer === access.actor &&
            custody?.canMaintain(access) === true && custody.permitted(access, saved.source, 'prune') &&
            custody.permitted(access, saved.source, 'read') && custody.permitted(access, saved.policy, 'read');
          if (saved?.tag === 'restoration') return saved.issuer === access.actor &&
            custody?.permitted(access, saved.mandate, 'restore') === true;
          if (saved?.tag === 'decision') return custody?.authorised(access, structuredClone(saved.formation)) === true;
          return true;
        },
        prior: key => structuredClone(this.#operations.get(key)),
        snapshot: target => structuredClone(this.#bases.get(pinKey(target))),
        read: (section, pin) => structuredClone(this.#facts[section].get(pinKey(pin))),
        publish: (key, saved, change, confirm) => this.#publish(key, saved, change, () => {
          const rejection = confirm();
          if (rejection) return rejection;
          try {
            if (!checks.every(check => check())) return 'pending';
          } catch {
            return 'pending';
          }
        }),
      });
    } finally {
      this.#inTransaction = false;
    }
  }

  #stageDisposition(record: Disposed, actions: Impact['actions'], writes: (() => void)[]) {
    const { source, action } = record;
    const key = pinKey(source);
    if (this.#disposed.has(key)) return false;
    const install = this.#custody?.stageDisposition(record, actions);
    if (!install) return false;
    writes.push(install, () => this.#disposed.set(key, record));
    const attachments = this.#dependants.get(key)?.attachments;
    if (!attachments || this.#facts.work.size > 256) return false;
    const duties = new Set(attachments.map(pinKey));
    for (const [id, work] of this.#facts.work) {
      if (!duties.has(pinKey(work.attachment))) continue;
      const duty = this.#facts.records.get(pinKey(work.attachment));
      if (duty?.tag !== 'attachment') return false;
      const { programme, custodian } = duty.undertaking;
      const queue = this.#queues.get(queueKey(source.context, programme, custodian));
      writes.push(() => { this.#facts.work.delete(id); queue?.delete(id); this.#bases.delete(id); });
    }
    if (action === 'retain') return true;
    const remove = new Set(actions.filter(a => a.action === 'remove').map(a => pinKey(a.item)));
    const holdings = this.holdings(source);
    if (!holdings || !remove.has(key)) return false;
    for (const { pin } of holdings.locations) {
      const id = pinKey(pin);
      const copy = this.#facts.inventory.get(id);
      if (!remove.has(id) || copy?.tag !== 'retained') return false;
      const provenance = pinKey(copy.provenance.pin);
      if (!remove.has(provenance)) return false;
      writes.push(() => { this.#facts.inventory.delete(id); this.#facts.records.delete(provenance); });
    }
    for (const duty of duties) {
      const relation = JSON.stringify([duty, key]);
      const id = this.#links.get(relation);
      if (!id) return false;
      writes.push(() => { this.#facts.index.delete(id); this.#links.delete(relation); });
    }
    writes.push(() => { this.#copies.delete(key); this.#dependants.delete(key); });
    return true;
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
    // Refuse even a never-before-seen write for a destroyed revision.
    const destroyed = (pin: Pin) => this.#disposed.get(pinKey(pin))?.action === 'destroy';
    if (batch.inventory?.some(row => destroyed(row.source)) || batch.index?.some(row => destroyed(row.subject))) {
      return { kind: 'pending' };
    }
    if (!stage(records, batch.records) || !stage(reservations, batch.reservations) ||
        !stage(work, batch.work) || !stage(index, batch.index) || !stage(inventory, batch.inventory)) {
      return { kind: 'pending' };
    }
    for (const row of batch.index ?? []) {
      const source = pinKey(row.subject);
      const attachment = row.attachment;
      const revision = randomUUID();
      writes.push(() => {
        const prior = this.#dependants.get(source);
        // A later known link cannot make an incomplete index complete.
        const attachments = prior?.attachments ?? [];
        this.#dependants.set(source, prior === null || !attachment || attachments.length >= 16
          ? null : { revision, attachments: [...attachments, attachment] });
      });
      if (!row.attachment) continue;
      const relation = JSON.stringify([pinKey(row.attachment), pinKey(row.subject)]);
      writes.push(() => this.#links.set(relation, pinKey(row.pin)));
    }
    for (const row of batch.records) {
      if (row.tag === 'disposition' &&
          (!batch.disposition || !this.#stageDisposition(row, batch.disposition, writes))) return { kind: 'pending' };
      if (row.tag === 'pruned') {
        const remove = this.#custody?.stageRemoval(row.source);
        if (!remove) return { kind: 'pending' };
        writes.push(remove);
      }
      if (row.tag !== 'check') continue;
      writes.push(() => this.#latest.set(pinKey(row.work.attachment), row));
      const id = pinKey(row.work.pin);
      const duty = records.get(pinKey(row.work.attachment));
      if (duty?.tag !== 'attachment') return { kind: 'pending' };
      const queue = this.#queues.get(queueKey(saved.target.context, duty.undertaking.programme, row.issuer));
      if (!queue?.has(id) || !work.has(id)) return { kind: 'pending' };
      writes.push(() => { work.delete(id); queue.delete(id); });
    }
    for (const row of batch.work ?? []) {
      if (!row.action) continue;
      const ref = pinKey(row.attachment);
      const duty = records.get(ref) ?? batch.records.find(r => pinKey(r.pin) === ref);
      if (duty?.tag !== 'attachment') return { kind: 'pending' };
      const { programme, custodian } = duty.undertaking;
      const key = queueKey(row.pin.context, programme, custodian);
      const basis = this.#bases.get(pinKey(saved.target));
      if (!basis) return { kind: 'pending' };
      const id = pinKey(row.pin);
      writes.push(() => {
        const queue = this.#queues.get(key) ?? new Map<string, Work>();
        queue.set(id, row);
        this.#queues.set(key, queue);
        this.#bases.set(id, basis);
      });
    }
    for (const { undertaking } of batch.reservations ?? []) {
      if (!undertaking) continue;
      const id = pinKey(undertaking);
      const count = this.reserved(undertaking);
      writes.push(() => this.#reserved.set(id, count + 1));
    }
    for (const row of batch.inventory ?? []) {
      if (row.tag !== 'retained') continue;
      const source = pinKey(row.source);
      const locations = this.#copies.get(source) ?? [];
      if (locations.length >= 16) return { kind: 'pending' };
      const next = [...locations, pinKey(row.pin)];
      writes.push(() => this.#copies.set(source, next));
    }
    const committed = structuredClone(saved);
    const receipt = structuredClone(saved.receipt);
    const mutate = this.#beforePublish;
    this.#beforePublish = undefined;
    if (mutate) {
      // Model a competing transaction between staging and the write barrier.
      this.#inTransaction = false;
      try { mutate(); } finally { this.#inTransaction = true; }
    }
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

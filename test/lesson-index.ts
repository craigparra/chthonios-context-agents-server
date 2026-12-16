import { randomBytes } from 'node:crypto';
import type { Adoption } from '../src/lessons/adoption.ts';
import type {
  Challenge, ImpactIndex, ReviewObligation, ReviewProgress,
} from '../src/lessons/impact.ts';
import type { Entry } from '../src/lessons/operations.ts';
import { resolveSupportAssertions, supportAssertions, useEvidence, type Assertion, type Contribution, type Lesson, type Use } from '../src/lessons/records.ts';
import { pinKey, type Pin } from '../src/memory/policy.ts';

function index(map: Map<string, Set<string>>, key: string, value: string) {
  const rows = map.get(key) ?? new Set<string>();
  rows.add(value);
  map.set(key, rows);
}

const partition = (subject: Pin, graph: Pin, purpose: string) =>
  JSON.stringify([pinKey(subject), pinKey(graph), purpose]);

type ImpactRow = Entry<Adoption | Use>;
type Partition = { rows: ImpactRow[]; members: Set<string> };
type Read = (pin: Pin) => Entry | undefined;

function links(pin: Pin, read: Read): readonly Pin[] {
  return [pin, ...(supportAssertions(read(pin), pin) ?? [])];
}

export class LessonIndex {
  readonly key = randomBytes(32);
  readonly origins = new Map<string, Set<string>>();
  readonly revisions = new Map<string, Set<string>>();
  readonly adoptions = new Map<string, Set<string>>();
  readonly uses = new Map<string, Set<string>>();
  readonly #supports = new Map<string, Map<string, Pin>>();
  readonly #rows = new Map<string, Partition>();
  readonly #revisionRows = new Map<string, { row: ImpactRow; purpose: string }[]>();
  readonly #holds = new Set<string>();
  readonly #progress = new Map<string, ReviewProgress>();
  readonly #unresolved = new Map<string, Map<string, Entry<ReviewObligation>>>();

  accepts(entry: Entry, read: Read): boolean {
    const valid = (pin: Pin) => pin.context === entry.pin.context && resolveSupportAssertions(read(pin), pin, read) !== undefined;
    try {
      if (entry.tag === 'lesson') {
        const supports = (entry.payload as Lesson).supports;
        return Array.isArray(supports) && [...supports].every(valid);
      }
      if (entry.tag === 'lesson-support') {
        const { lesson, evidence } = entry.payload as { lesson: Pin; evidence: Pin };
        return lesson.context === entry.pin.context && read(lesson)?.tag === 'lesson' && valid(evidence);
      }
      if (entry.tag === 'lesson-use') return useEvidence((entry.payload as Use).evidence, read) !== undefined;
      return true;
    } catch {
      return false;
    }
  }

  append(entry: Entry, read: Read): void {
    const id = pinKey(entry.pin);
    switch (entry.tag) {
      case 'assertion':
      case 'contribution': {
        const assertion = entry.tag === 'assertion' ? entry.payload as Assertion : (entry.payload as Contribution).assertion;
        for (const origin of assertion?.origins ?? []) index(this.origins, origin.occurrence, id);
        break;
      }
      case 'lesson': {
        const lesson = entry.payload as Lesson;
        for (const source of lesson.supports ?? []) this.#linkSupport(id, source, read);
        break;
      }
      case 'lesson-support': {
        const { lesson, evidence } = entry.payload as { lesson: Pin; evidence: Pin };
        this.#linkSupport(pinKey(lesson), evidence, read);
        break;
      }
      case 'adoption':
      case 'lesson-use': {
        const row = entry.payload as Adoption | Use;
        if (!row.lesson) break;
        const lesson = pinKey(row.lesson);
        const adoption = entry.tag === 'adoption' ? row as Adoption : read((row as Use).adoption)?.payload as Adoption | undefined;
        if (!adoption || pinKey(adoption.lesson) !== lesson) break;
        index(entry.tag === 'adoption' ? this.adoptions : this.uses, lesson, id);
        const indexed = { row: entry as ImpactRow, purpose: adoption.purpose };
        const revisionRows = this.#revisionRows.get(lesson) ?? [];
        revisionRows.push(indexed);
        this.#revisionRows.set(lesson, revisionRows);
        const evidence = 'relationship' in row ? row.evidence.flatMap(pin => links(pin, read)) : [];
        const subjects = [row.lesson, ...this.#supports.get(lesson)?.values() ?? [], ...evidence];
        for (const subject of subjects) this.#addRow(subject, indexed);
        break;
      }
      case 'lesson-challenge': {
        const { subject, scope, suspend } = entry.payload as Challenge & { suspend: boolean };
        if (suspend) {
          for (const graph of scope.graphs) this.#holds.add(partition(subject, graph, scope.purpose));
        }
        break;
      }
      case 'impact-review': {
        const { trigger, progress } = entry.payload as { trigger: Pin; progress: ReviewProgress };
        this.#progress.set(pinKey(trigger), progress);
        break;
      }
      case 'impact-review-obligation': {
        const obligation = entry as Entry<ReviewObligation>;
        const trigger = pinKey(obligation.payload.trigger);
        const rows = this.#unresolved.get(trigger) ?? new Map();
        rows.set(id, obligation);
        this.#unresolved.set(trigger, rows);
        break;
      }
    }
  }

  #linkSupport(lesson: string, source: Pin, read: Read): void {
    const supports = this.#supports.get(lesson) ?? new Map<string, Pin>();
    this.#supports.set(lesson, supports);
    for (const subject of links(source, read)) {
      const key = pinKey(subject);
      if (supports.has(key)) continue;
      supports.set(key, subject);
      index(this.revisions, key, lesson);
      // Backfill this revision's existing uses and adoptions without scanning
      // other revisions or duplicating a row that explicitly cites the same evidence.
      for (const row of this.#revisionRows.get(lesson) ?? []) this.#addRow(subject, row);
    }
  }

  #addRow(subject: Pin, { row, purpose }: { row: ImpactRow; purpose: string }): void {
    const key = partition(subject, row.graph, purpose);
    const page = this.#rows.get(key) ?? { rows: [], members: new Set<string>() };
    const member = pinKey(row.pin);
    if (page.members.has(member)) return;
    page.members.add(member);
    page.rows.push(row);
    this.#rows.set(key, page);
  }

  suspended(adoption: Adoption, graph = adoption.graph, evidence: readonly Pin[] = [], read?: Read): boolean {
    const sources = read ? evidence.flatMap(pin => links(pin, read)) : evidence;
    const affected = [adoption.lesson, ...this.#supports.get(pinKey(adoption.lesson))?.values() ?? [], ...sources];
    return affected.some(subject => this.#holds.has(partition(subject, graph, adoption.purpose)));
  }

  page(subject: Pin, graphs: readonly Pin[], purpose: string): ImpactIndex {
    const partitions = graphs.map(graph => this.#rows.get(partition(subject, graph, purpose))?.rows ?? []);
    return {
      version: JSON.stringify(partitions.map(rows => rows.length)),
      length: partitions.reduce((sum, rows) => sum + rows.length, 0),
      at(offset) {
        for (const rows of partitions) {
          if (offset < rows.length) return rows[offset];
          offset -= rows.length;
        }
      },
    };
  }

  progress(trigger: Pin): ReviewProgress | undefined {
    return structuredClone(this.#progress.get(pinKey(trigger)));
  }

  unresolved(trigger: Pin): readonly Entry<ReviewObligation>[] {
    return structuredClone([...this.#unresolved.get(pinKey(trigger))?.values() ?? []]);
  }

  resolved(trigger: Pin, duty: Pin): void {
    this.#unresolved.get(pinKey(trigger))?.delete(pinKey(duty));
  }
}

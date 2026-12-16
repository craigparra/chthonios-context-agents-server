import { randomBytes } from 'node:crypto';
import type { Adoption } from '../src/lessons/adoption.ts';
import type {
  Challenge, ImpactIndex, ReviewObligation, ReviewProgress,
} from '../src/lessons/impact.ts';
import type { Entry } from '../src/lessons/operations.ts';
import type { Assertion, Contribution, Lesson, Use } from '../src/lessons/records.ts';
import { pinKey, type Pin } from '../src/memory/policy.ts';

function index(map: Map<string, Set<string>>, key: string, value: string) {
  const rows = map.get(key) ?? new Set<string>();
  rows.add(value);
  map.set(key, rows);
}

const partition = (subject: Pin, graph: Pin, purpose: string) =>
  JSON.stringify([pinKey(subject), pinKey(graph), purpose]);

export class LessonIndex {
  readonly key = randomBytes(32);
  readonly origins = new Map<string, Set<string>>();
  readonly revisions = new Map<string, Set<string>>();
  readonly adoptions = new Map<string, Set<string>>();
  readonly uses = new Map<string, Set<string>>();
  readonly #supports = new Map<string, readonly Pin[]>();
  readonly #rows = new Map<string, Entry<Adoption | Use>[]>();
  readonly #holds = new Set<string>();
  readonly #progress = new Map<string, ReviewProgress>();
  readonly #unresolved = new Map<string, Map<string, Entry<ReviewObligation>>>();

  append(entry: Entry, read: (pin: Pin) => Entry | undefined): void {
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
        this.#supports.set(id, lesson.supports ?? []);
        for (const subject of lesson.supports ?? []) index(this.revisions, pinKey(subject), id);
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
        const subjects = [row.lesson, ...this.#supports.get(lesson) ?? [], ...('relationship' in row ? row.evidence : [])];
        for (const subject of new Map(subjects.map(pin => [pinKey(pin), pin])).values()) {
          const key = partition(subject, entry.graph, adoption.purpose);
          const rows = this.#rows.get(key) ?? [];
          rows.push(entry as Entry<Adoption | Use>);
          this.#rows.set(key, rows);
        }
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

  suspended(adoption: Adoption, graph = adoption.graph, evidence: readonly Pin[] = []): boolean {
    const affected = [adoption.lesson, ...this.#supports.get(pinKey(adoption.lesson)) ?? [], ...evidence];
    return affected.some(subject => this.#holds.has(partition(subject, graph, adoption.purpose)));
  }

  page(subject: Pin, graphs: readonly Pin[], purpose: string): ImpactIndex {
    const partitions = graphs.map(graph => this.#rows.get(partition(subject, graph, purpose)) ?? []);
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

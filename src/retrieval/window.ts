import type { Start } from '../execution/admission.ts';
import { validText, resourceKey, type ResourceRef } from '../execution/terms.ts';
import { pinKey, type Pin } from '../memory/policy.ts';
import type { Delivery } from './disclosure.ts';
import type { Brief } from './policy.ts';

type Address = Readonly<{ investigation: string; id: string }>;
type Author = Readonly<{ actor: string; attempt: string }>;
export type NoteOp = Address & Readonly<{ expected: number }> & (
  | Readonly<{ kind: 'save'; text: string }>
  | Readonly<{ kind: 'recover'; commission?: string }>
  | Readonly<{ kind: 'discard' }>
);

type Restrictions = Pick<Delivery, 'sensitivity' | 'locations'> & Readonly<{ dependencies: readonly Pin[] }>;
export type Note = Address & Restrictions & Readonly<{
  kind: 'note'; context: string; owner: string; commission: string; version: number;
  author: Author; writer: Author; text: string; discarded: boolean;
}>;

// A retry is the same operation by the same admitted writer. A replacement
// worker must supply the current version before changing it.
export function revise(
  start: Start, op: NoteOp, prior: Note | undefined, restrictions: Restrictions,
): Note | undefined {
  const { investigation, id, expected } = op;
  const { actor, attempt, context, appointment: owner } = start;
  const commission = op.kind === 'recover' ? op.commission ?? start.commission : start.commission;
  if (![id, investigation, commission].every(validText) || !Number.isSafeInteger(expected) || expected < 0 ||
      (prior && (prior.context !== context || prior.owner !== owner || prior.commission !== commission ||
        prior.investigation !== investigation || prior.id !== id))) return;
  if (op.kind === 'recover') {
    if (prior && !prior.discarded && prior.version === expected) return { ...prior, ...restrictions };
    return;
  }
  if (op.kind !== 'discard' && op.kind !== 'save') return;
  const discarded = op.kind === 'discard';
  const text = discarded ? '' : op.text;
  if (discarded ? !prior : !validText(text)) return;
  const version = expected + 1;
  if (!Number.isSafeInteger(version)) return;
  if (prior?.version === version && prior.writer.attempt === attempt &&
      prior.discarded === discarded && prior.text === text) return { ...prior, ...restrictions };
  if (prior?.discarded || (prior?.version ?? 0) !== expected) return;
  const writer = { actor, attempt };
  return {
    kind: 'note', ...restrictions, context, owner, commission, investigation, id,
    version, writer, author: prior?.author ?? writer, discarded, text,
  };
}

export function inherit(prior: Restrictions, input: Restrictions): Restrictions {
  const pins = [...prior.dependencies, ...input.dependencies];
  return {
    dependencies: [...new Map(pins.map(p => [pinKey(p), p])).values()],
    sensitivity: prior.sensitivity === 'restricted' ? 'restricted' : input.sensitivity,
    locations: prior.locations.filter(l => input.locations.includes(l)),
  };
}

// Only automatic deliveries carry a rank, starting with 1 for the best match.
export type WindowState = Restrictions & Readonly<{
  brief: Brief;
  active: readonly (Delivery & { readonly rank?: number })[];
  notes: readonly Note[];
  history: readonly string[];
}>;

export type Edit =
  | Readonly<{ kind: 'add'; delivery: Delivery; rank?: number }>
  | Readonly<{ kind: 'select'; note: Note }>
  | Readonly<{ kind: 'release'; ref: ResourceRef }>
  | Readonly<{ kind: 'release'; note: Note }>;

function sameNote(a: Note, b: Note) {
  return a.context === b.context && a.owner === b.owner && a.commission === b.commission &&
    a.investigation === b.investigation && a.id === b.id;
}

export function edit(state: WindowState, op: Edit): WindowState {
  const next = structuredClone(state);
  if (op.kind === 'release') {
    // A reply can repeat or paraphrase any previous input.
    if ('ref' in op) {
      return { ...next, history: [], active: next.active.filter(d => resourceKey(d.ref) !== resourceKey(op.ref)) };
    }
    return { ...next, history: [], notes: next.notes.filter(n => !sameNote(n, op.note)) };
  }
  if (op.kind === 'select') {
    const note = structuredClone(op.note);
    if (note.discarded) throw Error('Unavailable');
    const notes = next.notes.filter(n => !sameNote(n, note));
    return { ...next, ...inherit(next, note), notes: [...notes, note],
      history: notes.length === next.notes.length ? next.history : [] };
  }
  const { delivery, rank } = structuredClone(op);
  const previous = next.active.find(d => resourceKey(d.ref) === resourceKey(delivery.ref));
  if (previous && rank !== undefined && (previous.rank === undefined || previous.rank <= rank)) return next;
  const active = next.active.filter(d => d !== previous);
  const input = { ...delivery, dependencies: [delivery.pin, ...(delivery.location ? [delivery.location] : [])] };
  return { ...next, ...inherit(next, input), active: [...active, { ...delivery, rank }] };
}

export function fit(state: WindowState, measure: (s: WindowState) => number, limit: number): WindowState | undefined {
  let next = structuredClone(state);
  const optional = next.active.filter(d => d.rank !== undefined).sort((a, b) => b.rank! - a.rank!);
  for (const item of optional) {
    if (measure(next) <= limit) return next;
    next = edit(next, { kind: 'release', ref: item.ref });
  }
  if (measure(next) <= limit) return next;
}

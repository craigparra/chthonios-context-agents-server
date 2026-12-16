import { validText } from '../execution/terms.ts';
import { pinKey, type Pin } from '../memory/policy.ts';

export type ScopeStamp = Readonly<{ scope: Pin; collection: number }>;
export type Basis = Readonly<{
  context: string;
  proposal: Pin;
  policies: readonly Pin[];
  temporal: 'current' | 'historical';
  stamps: readonly ScopeStamp[];
}>;

export type ScopePage = Readonly<{
  basis: Basis;
  cursor?: string;
  next?: string;
  ready: boolean;
  members: readonly Pin[];
}>;

export type Check =
  | Readonly<{ kind: 'complete'; members: readonly Pin[]; basis: Basis }>
  | Readonly<{ kind: 'restart' }>
  | Readonly<{ kind: 'pending' }>;

// The service supplies the required scope set in order. A pin includes both
// the incarnation of the scope and the revision of its definition.
function basisKey(basis: Basis): string | undefined {
  try {
    const { context, proposal, policies, temporal, stamps } = basis;
    if (!Array.isArray(policies) || !policies.length || !Array.isArray(stamps) || !stamps.length) return;
    if (temporal !== 'current' && temporal !== 'historical') return;
    const seen = new Set<string>();
    for (const pin of [proposal, ...policies, ...stamps.map(s => s.scope)]) {
      const key = pinKey(pin);
      if (pin.context !== context || seen.has(key)) return;
      seen.add(key);
    }
    const collections = stamps.map(s => s.collection);
    if (!collections.every(n => Number.isSafeInteger(n) && n >= 0)) return;
    return JSON.stringify([context, temporal, policies.length, [...seen], collections]);
  } catch {
    return;
  }
}

export function sameBasis(a: Basis, b: Basis): boolean {
  const key = basisKey(a);
  return key !== undefined && key === basisKey(b);
}

export function reconcile(pages: readonly ScopePage[], expected: Basis): Check {
  const key = basisKey(expected);
  if (!key || !pages.length) return { kind: 'pending' };
  const cursors = new Set<string>();
  const members = new Map<string, Pin>();
  let cursor: string | undefined;
  for (const [index, page] of pages.entries()) {
    if (!page || basisKey(page.basis) !== key || page.cursor !== cursor) return { kind: 'restart' };
    if (page.ready !== true || !Array.isArray(page.members)) return { kind: 'pending' };
    if (page.next !== undefined) {
      if (!validText(page.next) || cursors.has(page.next)) return { kind: 'restart' };
      cursors.add(page.next);
    }
    try {
      for (const pin of page.members) {
        const id = pinKey(pin);
        if (pin.context !== expected.context || members.has(id)) return { kind: 'restart' };
        members.set(id, pin);
      }
    } catch {
      return { kind: 'pending' };
    }
    cursor = page.next;
    if (cursor === undefined) {
      if (index !== pages.length - 1) return { kind: 'restart' };
      return { kind: 'complete', members: structuredClone([...members.values()]), basis: structuredClone(expected) };
    }
  }
  return { kind: 'pending' };
}

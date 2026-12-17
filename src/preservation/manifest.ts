import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import { reconcile, sameBasis, type Basis, type ScopePage, type ScopeStamp } from '../retrieval/basis.ts';

type Label = 'statement' | 'mapping' | 'field' | 'namespace' | 'contrary';
type Edge = Readonly<{ label: Label; pin: Pin }>;
type Representation = Readonly<{ pin: Pin; digest: string }>;
export type Member = Representation & Readonly<{
  edges: readonly Edge[];
  materialTo?: Pin;
}>;

type View = Readonly<Access & { revision: string }>;
type Limits = Readonly<{ pages: number; members: number; edges: number }>;
type Page = ScopePage & Readonly<{
  view: View; generation: number; effectiveAt: number; granted: boolean;
  digests: readonly string[]; coverageGrant?: boolean; status?: 'complete' | 'incomplete';
}>;

export type Coverage = Readonly<{
  stamps: readonly (ScopeStamp & { readonly generation: number })[];
  effectiveAt: number; view?: View; criterion?: Pin; limits?: Limits;
  members: readonly Representation[];
  status: 'complete' | 'incomplete' | 'unknown';
  assurance?: Pin;
}>;

type Account = Readonly<{
  version: number; perspective: 'considered' | 'available' | 'subsequent' | 'reassessed';
  actor: string; authority: Pin; effectiveAt: number; recordedAt: number;
  purpose: string; criterion: Pin; policy: Pin;
  significance: 'routine' | 'operational' | 'consequential' | 'constitutional';
}>;

// Controlled service facts. Examination is attributed separately from both
// scope delivery and the policy's mandatory evidence.
export type Frame = Account & Readonly<{
  basis: Basis; view: View; generation: number; limits: Limits; pages: readonly Page[];
  assurance?: Pin; members: readonly Member[];
  seeds: readonly Pin[]; examined: readonly Pin[]; additional: readonly Pin[];
}>;

type Reason = Label | 'examined' | 'additional';
export type Manifest = Account & Readonly<{
  proposal: Pin; coverage: Coverage;
  examined: readonly Pin[]; required: readonly Pin[]; additional: readonly Pin[];
  evidence: readonly (Representation & { readonly reason: Reason })[];
}>;

type Selection = Readonly<{ manifest: Manifest; ready: boolean; gaps: readonly string[] }>;

function boundedBasis({ stamps, policies }: Basis) {
  return stamps.length <= 64 && policies.length <= 64;
}

function bounded(f: Frame): boolean {
  const { pages, members, edges } = f.limits;
  if (!boundedBasis(f.basis) || ![pages, members, edges, f.generation].every(n => Number.isSafeInteger(n) && n >= 0) ||
      f.pages.length > pages || [f.members, f.seeds, f.examined, f.additional].some(a => a.length > members)) return false;
  let count = 0;
  for (const page of f.pages) {
    count += page.members.length;
    if (!boundedBasis(page.basis) || count > members || page.digests.length !== page.members.length) return false;
  }
  return true;
}

// Reconciliation proves page continuity, but the same collection revision
// can be served under different permissions or with different bytes.
function historical(f: Frame, index: Map<string, Member>, base: Coverage): Coverage {
  const { pages, view, generation, effectiveAt, basis } = f;
  if (f.significance === 'routine' && !pages.length) return base;
  const terminal = pages.at(-1);
  if (terminal?.coverageGrant !== true || !terminal.status ||
      pages.some(p => p.granted !== true || p.generation !== generation ||
        p.effectiveAt !== effectiveAt || !isDeepStrictEqual(p.view, view))) return base;
  const check = reconcile(pages, basis);
  if (check.kind !== 'complete' || check.members.length !== index.size) return base;
  const members: Representation[] = [];
  for (const page of pages) {
    for (const [i, pin] of page.members.entries()) {
      const member = index.get(pinKey(pin));
      if (!member || member.digest !== page.digests[i]) return base;
      members.push({ pin, digest: member.digest });
    }
  }
  const status = terminal.status;
  if (f.significance === 'operational' || f.significance === 'routine') return { ...base, status };
  return { ...base, view, members, status, assurance: f.assurance };
}

const kinds = { statement: 'Statement', mapping: 'Mapping', field: 'Field', namespace: 'Namespace', contrary: 'Statement' };
const branch: Partial<Record<Label, Label>> = { statement: 'mapping', mapping: 'field', field: 'namespace' };

function order(a: Edge, b: Edge) {
  const left = pinKey(a.pin) + a.label;
  const right = pinKey(b.pin) + b.label;
  return left < right ? -1 : left > right ? 1 : 0;
}

function traverse(f: Frame, index: Map<string, Member>, gaps: string[]) {
  const queue: Edge[] = f.seeds.map(pin => ({ pin, label: 'statement' }));
  if (!queue.length) gaps.push('missing supporting Statement');
  for (const { materialTo, pin } of index.values()) {
    if (materialTo && pinKey(materialTo) === pinKey(f.basis.proposal)) queue.push({ label: 'contrary', pin });
  }
  queue.sort(order);
  const required = new Map<string, Reason>();
  // Remember verified labels as well as the pin. A refutation can also
  // serve as a supporting Statement, with stricter outgoing requirements.
  const visited = new Map<string, Set<Label>>();
  let budget = f.limits.edges;
  for (const { pin, label } of queue) {
    const key = pinKey(pin);
    const member = index.get(key);
    if (!member || member.pin.kind !== kinds[label]) {
      gaps.push(`missing ${label}`);
      continue;
    }
    let labels = visited.get(key);
    if (!labels) {
      budget -= member.edges.length;
      if (budget < 0) {
        gaps.push('edge limit');
        break;
      }
      labels = new Set(member.edges.map(edge => edge.label));
      visited.set(key, labels);
      required.set(key, label);
      for (const edge of [...member.edges].sort(order)) queue.push(edge);
    }
    const next = branch[label];
    if (next && !labels.has(next)) gaps.push(`missing ${next}`);
  }
  const additional = new Set(f.additional.map(pinKey));
  for (const pin of f.examined) {
    const key = pinKey(pin);
    if (!required.has(key) && !additional.has(key)) required.set(key, 'examined');
  }
  const evidence: Manifest['evidence'][number][] = [];
  const pins = (keys: Iterable<string>, extra: boolean) => {
    const selected: Pin[] = [];
    for (const key of [...keys].sort()) {
      if (extra && required.has(key)) continue;
      const item = index.get(key);
      if (!item) {
        gaps.push('missing contribution');
        continue;
      }
      const { pin, digest } = item;
      selected.push(pin);
      evidence.push({ pin, digest, reason: required.get(key) ?? 'additional' });
    }
    return selected;
  };
  return { required: pins(required.keys(), false), additional: pins(additional, true), evidence };
}

export function select(f: Frame): Selection {
  const { version, perspective, actor, authority, effectiveAt, recordedAt, purpose,
    criterion, policy, significance, basis, view, generation, limits } = f;
  const account = { version, perspective, actor, authority, effectiveAt, recordedAt,
    purpose, criterion, policy, significance, proposal: basis.proposal };
  let base: Coverage = {
    stamps: [],
    effectiveAt, members: [], status: 'unknown',
    ...(significance === 'routine' ? {} : { criterion, limits }),
  };
  const pending = (reason: string, coverage = base): Selection => structuredClone({
    manifest: { ...account, coverage, examined: [], required: [], additional: [], evidence: [] },
    ready: false, gaps: [reason],
  });
  try {
    if (!bounded(f)) return pending('scope limit');
    base = { ...base, stamps: basis.stamps.map(({ scope, collection }) => ({ scope, collection, generation })) };
    if (basis.temporal !== 'historical' || !sameBasis(basis, basis) || !Number.isSafeInteger(version) || version < 1 ||
        !Number.isFinite(effectiveAt) || !Number.isFinite(recordedAt) || recordedAt < effectiveAt ||
        view.actor !== actor || view.purpose !== purpose || view.context !== basis.context ||
        ![actor, purpose, view.revision, view.programme, view.recipient].every(validText) ||
        ![policy, criterion].every(p => basis.policies.some(b => pinKey(p) === pinKey(b))) ||
        ![authority, ...(f.assurance ? [f.assurance] : [])].every(p => p.context === basis.context && pinKey(p))) {
      return pending('unbound account');
    }
    const index = new Map<string, Member>();
    for (const member of f.members) {
      const key = pinKey(member.pin);
      if (index.has(key) || member.pin.context !== basis.context || !/^[0-9a-f]{64}$/.test(member.digest)) {
        return pending('invalid representation');
      }
      index.set(key, member);
    }
    const coverage = historical(f, index, base);
    if (coverage.status !== 'complete' && (significance !== 'routine' || f.pages.length)) {
      return pending('unproved scope', coverage);
    }
    if (significance === 'constitutional' && !coverage.assurance) return pending('missing assurance', coverage);
    const gaps: string[] = [];
    const selected = traverse(f, index, gaps);
    const manifest = { ...account, coverage, examined: f.examined, ...selected };
    return structuredClone({ manifest, ready: !gaps.length, gaps });
  } catch {
    return pending('invalid historical evidence');
  }
}

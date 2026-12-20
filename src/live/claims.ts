import { createHash } from 'node:crypto';

// Writes one claim or one unit of a corpus out as plain text, for a judge. Code writes it, so a model that wrote the
// claim can't repair or hide a fault in the telling. The design is "Checking a corpus" in chthonios-session-work.

const EVAL = 'eval.chthonios.org/v1';
const CTX = 'context.chthonios.org/v1';
const CLAIM = 'context.chthonios.org/claim';
const SOURCE = 'context.chthonios.org/source';
const REVISION = 'iac.chthonios.org/revision';
const LEDGER = 'chthonios-ledger/1';
const LIMIT = 8192;

export interface CorpusReader {
  read(apiVersion: string, ns: string, kind: string, name: string): Promise<unknown>;
  list(apiVersion: string, ns: string, kind: string): Promise<unknown[]>;
  file(ns: string, name: string): Promise<Uint8Array | undefined>;
}

export type Ref = { apiVersion: string; namespace: string; kind: string; name: string };
export type Unit = {
  id: string; kind: string; range: [number, number]; lines: [number, number]; parent?: string | null; state: string;
  claims?: string[] | null; citedBy?: string[] | null;
};
export type Ledger = { format: string; source: { sha256: string }; units: Unit[] };
export type Member = { ref: Ref; file: string; source: string; sha256: string; ledger: Ledger };
type Term = { apiVersion?: string; namespace?: string; kind?: string; name?: string; value?: unknown };
export type Stmt = {
  name: string; claim: string; member: string; revision: string;
  subject: Term; predicate: Term; object: Term;
};
type Res = { kind: string; labels: string[]; alt: string[] };
export type Snapshot = {
  namespace: string;
  members: Member[];
  statements: Stmt[];
  resources: Map<string, Res>;
  predicates: Map<string, string>;
};
export type Written =
  | { text: string; statements: { name: string; revision: string }[]; sourceDigest: string; context: string }
  | { unchecked: 'no statements' | 'types only' | 'over 8 KB' | 'unknown claim' | 'unknown unit' };

type Rec = { metadata?: { name?: string; annotations?: Record<string, unknown> }; spec?: Record<string, any> };
const refs = (value: unknown): Ref[] =>
  [value].flat().filter((v): v is Ref => !!v && typeof v === 'object' && typeof (v as Ref).name === 'string');
const key = (t: Term, ns: string) => [t.apiVersion, t.namespace ?? ns, t.kind, t.name].join('/');
const strings = (value: unknown): string[] =>
  [value].flat().flatMap((v) =>
    typeof v === 'string' ? [v] : v && typeof v === 'object' && typeof (v as any).value === 'string' ? [(v as any).value] : []
  );
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const isType = (p: Term) => p.namespace === 'rdf' && p.name === 'type';

export async function readSnapshot(reader: CorpusReader, namespace: string): Promise<Snapshot> {
  const corpora = (await reader.list(EVAL, namespace, 'Corpus')) as Rec[];
  const earlier = new Set(
    corpora.flatMap((c) => [...refs(c.spec?.dcterms?.isVersionOf), ...refs(c.spec?.prov?.wasRevisionOf)].map((r) => r.name))
  );
  const current = corpora.filter((c) => !earlier.has(c.metadata?.name ?? ''));
  if (current.length !== 1) throw Error('no corpus');
  const members: Member[] = [];
  for (const part of refs(current[0]!.spec?.dcterms?.hasPart)) {
    const ref = { ...part, namespace: part.namespace ?? namespace };
    const record = (await reader.read(ref.apiVersion, ref.namespace, ref.kind, ref.name)) as Rec | undefined;
    const uri = strings(record?.spec?.bibo?.uri)[0] ?? '';
    const file = decodeURIComponent(uri.split('/documents/' + ref.namespace + '/')[1] ?? '');
    const data = file ? await reader.file(ref.namespace, file) : undefined;
    if (!data) throw Error(ref.name + " can't be read");
    const sha256 = createHash('sha256').update(data).digest('hex');
    const raw = await reader.file(ref.namespace, `${file}.${sha256.slice(0, 8)}.ledger.json`);
    if (!raw) throw Error('no ledger for ' + ref.name);
    const ledger = JSON.parse(Buffer.from(raw).toString('utf8')) as Ledger;
    if (ledger.format !== LEDGER || ledger.source?.sha256 !== sha256 || !Array.isArray(ledger.units))
      throw Error(ref.name + ' has a ledger that can\'t be used');
    members.push({ ref, file, source: new TextDecoder('utf8', { fatal: true }).decode(data), sha256, ledger });
  }

  // A Statement belongs to a member through its source: the member itself, or a part of it.
  const memberOf = new Map<string, string | undefined>();
  const owner = async (source: string) => {
    if (memberOf.has(source)) return memberOf.get(source);
    const [group, version, at, kind, name] = source.split('/');
    const hit = members.find((m) => m.ref.kind === kind && m.ref.name === name && m.ref.namespace === at);
    let found = hit?.ref.name;
    if (!found && group && version && at && kind && name) {
      const part = (await reader.read(group + '/' + version, at, kind, name)) as Rec | undefined;
      const whole = refs(part?.spec?.dcterms?.isPartOf)[0];
      found = members.find((m) => whole && m.ref.name === whole.name && m.ref.kind === whole.kind)?.ref.name;
    }
    memberOf.set(source, found);
    return found;
  };

  const statements: Stmt[] = [];
  for (const s of (await reader.list(CTX, namespace, 'Statement')) as Rec[]) {
    const a = s.metadata?.annotations ?? {};
    const claim = a[CLAIM];
    const member = typeof a[SOURCE] === 'string' ? await owner(a[SOURCE]) : undefined;
    if (typeof claim !== 'string' || !member) continue;
    statements.push({
      name: s.metadata!.name!, claim, member, revision: String(a[REVISION]),
      subject: s.spec?.subject ?? {}, predicate: s.spec?.predicate ?? {}, object: s.spec?.object ?? {},
    });
  }
  statements.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));

  const resources = new Map<string, Res>();
  const predicates = new Map<string, string>();
  for (const s of statements) {
    for (const t of [s.subject, s.object]) {
      if (!t.name || !t.kind || !t.apiVersion || resources.has(key(t, namespace))) continue;
      const r = (await reader.read(t.apiVersion, t.namespace ?? namespace, t.kind, t.name)) as Rec | undefined;
      resources.set(key(t, namespace), {
        kind: t.kind, labels: strings(r?.spec?.rdfs?.label), alt: strings(r?.spec?.skos?.altLabel),
      });
    }
    const p = s.predicate;
    if (p.name && p.kind && p.apiVersion && !predicates.has(key(p, namespace))) {
      const r = (await reader.read(p.apiVersion, p.namespace ?? namespace, p.kind, p.name)) as Rec | undefined;
      predicates.set(key(p, namespace), strings(r?.spec?.rdfs?.label)[0] ?? p.name);
    }
  }
  return { namespace, members, statements, resources, predicates };
}

// Each written text numbers unnamed things afresh, so the same input gives the same text.
function writer(s: Snapshot, m: Member) {
  const points = Array.from(m.source);
  const cut = (u: Unit) => points.slice(u.range[0], u.range[1]).join('');
  const runs = m.ledger.units.map((u) => words(cut(u)).join(' '));
  // A label names something only if its words appear in order, as one run, within one unit.
  const inSource = (label: string) => {
    const w = words(label).join(' ');
    return !!w && runs.some((r) => (' ' + r + ' ').includes(' ' + w + ' '));
  };
  const numbers = new Map<string, string>();
  const counts = new Map<string, number>();
  const unnamed = (k: string, kind: string) => {
    if (!numbers.has(k)) {
      const n = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, n);
      numbers.set(k, kind + ' ' + n);
    }
    return numbers.get(k)!;
  };
  const subject = (t: Term) => {
    const k = key(t, s.namespace);
    const r = s.resources.get(k);
    const label = r?.labels.find(inSource);
    if (!label) return unnamed(k, t.kind ?? 'Thing');
    const alt = r!.alt.filter(inSource);
    return label + (alt.length ? ' (also: ' + alt.join(', ') + ')' : '');
  };
  const object = (t: Term, predicate: Term) => {
    if (!t.name) return strings(t)[0] ?? String(t.value ?? '');
    if (isType(predicate)) return t.name;
    const r = s.resources.get(key(t, s.namespace));
    const label = r?.labels[0];
    return (label ?? t.name) + (r?.alt.length ? ' (also: ' + r.alt.join(', ') + ')' : '');
  };
  // A background Statement's subject is an object of the claim, so it is named as the claim names it.
  const line = (x: Stmt, background = false) =>
    '- ' + (background ? object(x.subject, {}) : subject(x.subject)) + ' | ' + (s.predicates.get(key(x.predicate, s.namespace)) ?? x.predicate.name) +
    ' | ' + object(x.object, x.predicate);
  const unitLine = (label: string, u: Unit) => `${label} ${u.id}, lines ${u.lines[0]}-${u.lines[1]}: ${cut(u)}`;
  const section = (first: Unit) =>
    [...m.ledger.units].filter((u) => u.kind === 'heading' && u.range[0] < first.range[0]).pop();
  return { cut, line, unitLine, section };
}

function finish(
  s: Snapshot, m: Member, w: ReturnType<typeof writer>, focus: Unit[], context: Unit[], claims: string[], judged: Stmt[]
): Written {
  const byStart = (a: Unit, b: Unit) => a.range[0] - b.range[0];
  focus.sort(byStart);
  context.sort(byStart);
  const heading = w.section(focus[0]!);
  const lines = [
    'Section: ' + (heading ? w.cut(heading).replace(/^#+\s*/, '') : '(none)'),
    ...focus.map((u) => w.unitLine('Unit', u)),
    ...context.map((u) => w.unitLine('Context', u)),
  ];
  const objects = new Set<string>();
  for (const c of claims) {
    const own = judged.filter((x) => x.claim === c);
    lines.push('Claim ' + c + ':', ...(own.length ? own.map((x) => w.line(x)) : ['- (no Statements)']));
    for (const x of own) if (x.object.name && !isType(x.predicate)) objects.add(key(x.object, s.namespace));
  }
  const background = s.statements.filter(
    (x) => x.member === m.ref.name && !claims.includes(x.claim) && objects.has(key(x.subject, s.namespace))
  );
  if (background.length) lines.push('Background, about objects of this claim:', ...background.map((x) => w.line(x, true)));
  const text = lines.join('\n') + '\n';
  if (Buffer.byteLength(text) > LIMIT) return { unchecked: 'over 8 KB' };
  return {
    text,
    statements: judged.map((x) => ({ name: x.name, revision: x.revision })),
    sourceDigest: m.sha256,
    context: [...focus, ...context].map(w.cut).join('\n'),
  };
}

const memberNamed = (s: Snapshot, name: string) => s.members.find((m) => m.ref.name === name);
const contextOf = (m: Member, focus: Unit[], claims: string[]) => {
  const ids = new Set(focus.map((u) => u.id));
  const parents = new Set(focus.map((u) => u.parent).filter((p): p is string => !!p));
  return m.ledger.units.filter(
    (u) => !ids.has(u.id) && (parents.has(u.id) || (u.citedBy ?? []).some((c) => claims.includes(c)))
  );
};

export function writeClaim(s: Snapshot, member: string, id: string): Written {
  const m = memberNamed(s, member);
  if (!m) return { unchecked: 'unknown claim' };
  const focus = m.ledger.units.filter((u) => (u.claims ?? []).includes(id));
  const judged = s.statements.filter((x) => x.member === member && x.claim === id);
  if (!focus.length && !judged.length) return { unchecked: 'unknown claim' };
  if (!judged.length) return { unchecked: 'no statements' };
  if (judged.every((x) => isType(x.predicate))) return { unchecked: 'types only' };
  if (!focus.length) return { unchecked: 'unknown claim' };
  return finish(s, m, writer(s, m), focus, contextOf(m, focus, [id]), [id], judged);
}

export function writeUnit(s: Snapshot, member: string, id: string): Written {
  const m = memberNamed(s, member);
  const unit = m?.ledger.units.find((u) => u.id === id);
  if (!m || !unit) return { unchecked: 'unknown unit' };
  const claims = [...new Set([...(unit.claims ?? []), ...(unit.citedBy ?? [])])].sort();
  const judged = s.statements.filter((x) => x.member === member && claims.includes(x.claim));
  return finish(s, m, writer(s, m), [unit], contextOf(m, [unit], claims), claims, judged);
}

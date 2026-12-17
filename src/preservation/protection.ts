import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import { pinKey, type Pin } from '../memory/policy.ts';
import type { Copy } from '../memory/read.ts';
import type { Manifest } from './manifest.ts';

type Period = Readonly<{ from: number; until: number }>;
type Extract = Readonly<Pick<Copy['provenance'], 'source' | 'start' | 'end' | 'digest'>>;

export type Requirement = Readonly<{
  pin: Pin; manifest: Manifest; purpose: string; boundary: string; period: Period;
  policy: Pin; criteria: Pin; custodian: string;
  // Policy requires the whole representation unless it names a sufficient range.
  extract?: Extract;
}>;

type Terms = Readonly<{ pin: Pin; boundary: string; period?: Period }>;
type Assessor = Readonly<{ issuer: string; authority: Pin }>;

// The service supplies grants and the provenance record independently of
// the attributed judgement and the bytes found at the proposed location.
export type Evidence = Readonly<{
  member: Readonly<{ pin: Pin; digest: string }>;
  source: Readonly<{ pin: Pin; text: string; granted: boolean }>;
  retention: Terms & Readonly<{ revisions?: number }>;
  copy?: Copy; provenance?: Copy['provenance'];
  destination?: Terms & Readonly<{ granted: boolean }>;
  assessor: Assessor & Readonly<{ granted: boolean }>;
  assessment: Assessor & Readonly<{
    pin: Pin; requirement: Requirement; at: number; reasons: readonly string[]; sufficient: boolean;
    reconsideration?: Readonly<{ subsequent: Manifest; reassessed: Manifest }>;
  }>;
}>;

export type Protection = Readonly<{
  kind: 'existing' | 'copy'; source: Pin; digest: string; boundary: string; until: number; copy?: Copy;
}>;

export function validReasons(reasons: readonly string[]) {
  return Array.isArray(reasons) && reasons.length > 0 && reasons.length <= 64 && Array.from(reasons).every(validText);
}

function assessed(r: Requirement, { assessment: a, assessor, member }: Evidence) {
  const { manifest: m, period } = r;
  return [period.from, period.until, a.at].every(Number.isFinite) && period.from < period.until &&
    a.at >= m.recordedAt && a.at < period.until &&
    [r.boundary, r.purpose, r.custodian, a.issuer].every(validText) &&
    [r.pin, a.pin, a.authority, member.pin].every(pin => pin.context === m.proposal.context && pinKey(pin)) &&
    assessor.granted === true && assessor.issuer === a.issuer && pinKey(assessor.authority) === pinKey(a.authority) &&
    a.sufficient === true && validReasons(a.reasons) &&
    isDeepStrictEqual(a.requirement, r) && r.purpose === m.purpose &&
    pinKey(r.policy) === pinKey(m.policy) && pinKey(r.criteria) === pinKey(m.criterion) &&
    m.evidence.some(item => pinKey(item.pin) === pinKey(member.pin) && item.digest === member.digest);
}

function guaranteed(r: Requirement, terms: Terms, pin: Pin): number | undefined {
  const { period } = terms;
  if (period && terms.boundary === r.boundary && pinKey(terms.pin) === pinKey(pin) &&
      Number.isFinite(period.from) && Number.isFinite(period.until) &&
      period.from <= r.period.from && period.until >= r.period.until) return period.until;
}

function address(pin: Pin) {
  return pinKey({ ...pin, identity: 'address', revision: '1' });
}

function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

const byteLimit = 1024 * 1024;

function encode(text: string) {
  if (text.length <= byteLimit && text.isWellFormed() && Buffer.byteLength(text) <= byteLimit) return Buffer.from(text);
}

function interval(bytes: Buffer, { start, end, digest: expected }: Extract) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end || end > bytes.length) return;
  const range = bytes.subarray(start, end);
  // A forgiving decoder could turn a split character into an apparently
  // valid quotation. Hash and compare the original bytes without transcoding.
  if (isUtf8(range) && digest(range) === expected) return range;
}

export function protect(r: Requirement, e: Evidence): Protection | undefined {
  try {
    const { member, source, retention, copy, provenance: p, destination } = e;
    if (source.granted !== true || !assessed(r, e) || pinKey(member.pin) !== pinKey(source.pin)) return;
    const bytes = encode(source.text);
    if (!bytes?.length || digest(bytes) !== member.digest) return;
    const requested = r.extract && pinKey(r.extract.source) === pinKey(member.pin) ? r.extract : undefined;
    if (requested && !interval(bytes, requested)) return;
    const base = { source: member.pin, digest: member.digest, boundary: r.boundary };
    const existing = guaranteed(r, retention, member.pin);
    if (existing !== undefined) return structuredClone({ ...base, kind: 'existing', until: existing });

    if (!copy || !p || destination?.granted !== true || !isDeepStrictEqual(p, copy.provenance)) return;
    const until = guaranteed(r, destination, copy.location);
    if (until === undefined || !pinKey(p.pin) || pinKey(p.location) !== pinKey(copy.location) ||
        address(member.pin) === address(copy.location) || member.pin.identity === copy.location.identity ||
        pinKey(p.source) !== pinKey(member.pin) || p.sourceDigest !== member.digest || p.size !== bytes.length) return;
    const retained = encode(copy.text);
    if (!retained || !interval(bytes, p)?.equals(retained)) return;
    if (retained.length !== bytes.length && (!requested || requested.start !== p.start || requested.end !== p.end)) return;
    return structuredClone({ ...base, kind: 'copy', until, copy });
  } catch {
    return;
  }
}

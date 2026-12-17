import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pinKey, type Access, type Pin } from '../memory/policy.ts';
import type { Copy } from '../memory/read.ts';
import { sameBasis } from '../retrieval/basis.ts';
import { select, type Coverage, type Frame, type Manifest } from './manifest.ts';
import { apply, type Change, type Operation, type Result, type Store, type Transaction } from './operations.ts';
import { protect, validReasons, type Evidence, type Protection, type Requirement } from './protection.ts';

export type Determination = Readonly<{
  entry: Pin; proposal: Pin; mandate: Pin; criterion: Pin; policy: Pin; assessment: Pin;
  examined: readonly Pin[]; additional: readonly Pin[]; effectiveAt: number;
}>;

type Undertaking = Readonly<{
  pin: Pin; authority: Pin; custodian: string; programme: string; boundary: string; policy: Pin;
  from: number; until: number; acceptedAt: number; conditions: boolean; disputed: boolean;
}>;

export type Terms = Readonly<{
  target: Pin; frame: Frame; perspectives: readonly Manifest['perspective'][];
  requirement: Omit<Requirement, 'manifest'>; undertaking: Undertaking;
  assessment: Evidence['assessment']; assessor: Omit<Evidence['assessor'], 'granted'>;
}>;

export type Formation = Readonly<{
  commission: string; generation: number;
  appointment: string; actor: string; graph: Pin; mandate: Pin; entry: Pin; source: Pin;
}>;

// These facts are resolved under the transaction barrier, including the
// current formation projection and the grants on each individual member.
export interface Custody {
  resolve(access: Access, target: Pin): (Terms & Readonly<{
    formation: Formation; capacity: number; reserved: number;
    analystGranted: boolean; assessorGranted: boolean; custodianGranted: boolean;
  }>) | undefined;
  material(access: Access, source: Pin, boundary: string): Pick<Evidence, 'source' | 'retention' | 'destination'> | undefined;
}

export type Retained = Readonly<{
  tag: 'retained'; pin: Pin; source: Pin; text: string; boundary: string; provenance: Copy['provenance'];
}>;

type Secured = Omit<Protection, 'copy'> & Readonly<{ location?: Pin; provenance?: Pin }>;
export type Attachment = Readonly<{
  tag: 'attachment'; pin: Pin; decision: Pin; coverage: Pin; requirement: Terms['requirement'];
  protection: readonly Secured[]; undertaking: Undertaking; authority: Pin;
  assessment: Omit<Evidence['assessment'], 'requirement'>; reservation: Pin; work: Pin;
}>;

export type CommitmentRecord = Attachment
  | Readonly<{ tag: 'decision'; pin: Pin; determination: Determination; formation: Formation;
      recordedAt: number; attachment: Pin; manifests: readonly Omit<Manifest, 'coverage'>[] }>
  | Readonly<{ tag: 'coverage'; pin: Pin; coverage: Coverage }>
  | Readonly<{ tag: 'provenance'; pin: Pin; provenance: Copy['provenance'] }>;

function reference(base: Pin, kind: string, key: unknown): Pin {
  const name = createHash('sha256').update(JSON.stringify(key)).digest('hex');
  return { context: base.context, namespace: base.namespace, apiVersion: base.apiVersion,
    kind, name, identity: kind + '-' + name, revision: '1' };
}

// Material is stored only in inventory. Reconstruct the complete protected
// requirement by resolving the two immutable references for this use.
export function requirementFor(tx: Transaction, duty: Attachment): Requirement | undefined {
  const decision = tx.read('records', duty.decision);
  const view = tx.read('records', duty.coverage);
  if (decision?.tag !== 'decision' || view?.tag !== 'coverage' || pinKey(decision.attachment) !== pinKey(duty.pin)) return;
  const manifest = decision.manifests.find(m => m.perspective === 'considered');
  if (manifest) return { ...duty.requirement, manifest: { ...manifest, coverage: view.coverage } };
}

function secure(tx: Transaction, caller: Access, requirement: Requirement, member: Evidence['member'],
    assessment: Evidence['assessment'], assessor: Evidence['assessor'],
    records: CommitmentRecord[], inventory: Retained[]): Secured | undefined {
  const { boundary } = requirement;
  const material = tx.custody!.material(caller, member.pin, boundary);
  if (!material) return;
  const evidence = { member, ...material, assessment, assessor };
  const existing = protect(requirement, evidence);
  if (existing) return existing;
  const location = material.destination?.pin;
  if (!location || location.context !== member.pin.context || material.destination?.granted !== true ||
      material.source.granted !== true || material.source.text.length > 1024 * 1024) return;
  const saved = tx.read('inventory', location);
  let copy: Copy;
  let provenance: Copy['provenance'];
  if (saved) {
    if (saved.tag !== 'retained' || saved.boundary !== boundary || pinKey(saved.source) !== pinKey(member.pin)) return;
    const destination = tx.maintenance?.destination(caller, location, saved.provenance.pin, boundary);
    if (!destination?.granted || !isDeepStrictEqual(destination, material.destination)) return;
    const record = tx.read('records', saved.provenance.pin);
    if (record?.tag !== 'provenance') return;
    provenance = record.provenance;
    copy = { location, text: saved.text, provenance: saved.provenance };
  } else {
    const text = material.source.text;
    const size = Buffer.byteLength(text);
    const pin = reference(location, 'Preservation', pinKey(location));
    provenance = { pin, location, source: member.pin, size, start: 0, end: size,
      sourceDigest: member.digest, digest: member.digest };
    copy = { location, text, provenance: structuredClone(provenance) };
  }
  const secured = protect(requirement, { ...evidence, copy, provenance });
  if (secured?.kind !== 'copy') return;
  if (!saved) {
    records.push({ tag: 'provenance', pin: provenance.pin, provenance });
    inventory.push({ tag: 'retained', pin: location, source: member.pin, text: copy.text,
      boundary, provenance: copy.provenance });
  }
  const { copy: _, ...terms } = secured;
  return { ...terms, location, provenance: provenance.pin };
}

function prepare(tx: Transaction, caller: Access, op: Operation<Determination>): Change | undefined {
  const { target, payload, basis } = op;
  const facts = tx.custody?.resolve(caller, target);
  if (!facts) return;
  const { formation, undertaking: u, frame, assessment, requirement, perspectives, capacity, reserved } = facts;
  const { period, boundary } = requirement;
  const now = tx.now();
  const { actor, purpose, authority, criterion, policy, examined, additional, effectiveAt } = frame;
  const expected: Determination = { entry: formation.entry, proposal: frame.basis.proposal, mandate: authority,
    criterion, policy, assessment: assessment.pin, examined, additional, effectiveAt };
  if (!isDeepStrictEqual(target, facts.target) || !isDeepStrictEqual(payload, expected) || !sameBasis(frame.basis, basis) ||
      !isDeepStrictEqual({ ...caller, revision: frame.view.revision }, frame.view) ||
      actor !== caller.actor || formation.actor !== actor || purpose !== caller.purpose ||
      pinKey(formation.mandate) !== pinKey(authority) || !examined.some(p => pinKey(p) === pinKey(formation.source)) ||
      facts.analystGranted !== true || facts.assessorGranted !== true || facts.custodianGranted !== true ||
      frame.recordedAt > now || assessment.at > now || assessment.reconsideration !== undefined ||
      !validReasons(assessment.reasons)) return;
  if (![u.pin, u.authority, formation.entry, formation.graph].every(pin => pin.context === caller.context && pinKey(pin)) ||
      ![u.acceptedAt, u.from, u.until].every(Number.isFinite) || u.acceptedAt > now || u.from > period.from ||
      u.until < period.until || period.from > now || now >= period.until || u.disputed !== false || u.conditions !== true ||
      u.programme !== caller.programme || u.boundary !== boundary || pinKey(u.policy) !== pinKey(policy) ||
      u.custodian !== requirement.custodian || !Number.isSafeInteger(capacity) ||
      !Number.isSafeInteger(reserved) || reserved < 0 || reserved >= capacity ||
      !isDeepStrictEqual(perspectives, ['considered', 'available'])) return;

  const selected = perspectives.map(perspective => select({ ...frame, perspective }));
  if (!selected.every(selection => selection.ready)) return;
  const manifest = selected[0]!.manifest;
  const { coverage } = manifest;
  const view = reference(policy, 'Coverage', coverage);
  const prior = tx.read('records', view);
  if (prior && (prior.tag !== 'coverage' || !isDeepStrictEqual(prior.coverage, coverage))) return;
  const records: CommitmentRecord[] = [];
  if (!prior) records.push({ tag: 'coverage', pin: view, coverage });

  const inventory: Retained[] = [];
  const protection: Secured[] = [];
  const full = { ...requirement, manifest };
  const assessor = { ...facts.assessor, granted: facts.assessorGranted };
  for (const member of manifest.evidence) {
    const secured = secure(tx, caller, full, member, assessment, assessor, records, inventory);
    if (!secured) return;
    protection.push(secured);
  }
  const ref = (kind: string) => reference(target, kind, pinKey(target));
  const attachment = ref('Attachment');
  const reservation = ref('Reservation');
  const work = ref('Work');
  const { requirement: _, ...judgement } = assessment;
  records.push({
    tag: 'decision', pin: target, formation, recordedAt: now, determination: expected, attachment,
    manifests: selected.map(({ manifest: { coverage, ...account } }) => account),
  }, {
    tag: 'attachment', pin: attachment, decision: target, coverage: view, requirement, protection,
    assessment: judgement, undertaking: u, authority: u.authority, reservation, work,
  });
  return {
    effect: target, records, inventory,
    reservations: [{ pin: reservation, decision: target, undertaking: u.pin }],
    work: [{ pin: work, attachment, action: 'archive', due: now, cycle: 1, version: 1 }],
    index: protection.map(({ source }) => ({ pin: reference(target, 'Dependency', [pinKey(target), pinKey(source)]),
      subject: source, attachment })),
  };
}

export function determine(store: Store, access: Access, op: Operation<Determination>): Result {
  return apply(store, access, op, (tx, caller, operation) => {
    try {
      return prepare(tx, caller, operation) ?? 'pending';
    } catch {
      return 'pending';
    }
  });
}

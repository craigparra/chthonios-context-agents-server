import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { contextOps } from '../src/execution/context.ts';
import type { Receipt } from '../src/memory/acceptance.ts';
import { advance } from '../src/memory/formation.ts';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import { inspect, retrieve } from '../src/memory/read.ts';
import { submitMemory } from '../src/memory/submission.ts';
import { verify } from '../src/memory/verification.ts';
import type { Attachment, Custody, Determination, Formation, Retained, Terms } from '../src/preservation/commitment.ts';
import { select, type Frame } from '../src/preservation/manifest.ts';
import type { Operation } from '../src/preservation/operations.ts';
import { started } from './execution-fixture.ts';
import { MemoryService } from './memory-service.ts';
import { monday, ordersPin, preservationEvidence, preservationRequirement } from './preservation-fixture.ts';
import { PreservationStore } from './preservation-store.ts';

type Use = Readonly<{ years?: number; view?: string; purpose?: string; boundary?: string; late?: boolean }>;
type Options = Use & Readonly<{ capacity?: number; guarantee?: boolean }>;

const custodian: Access = { actor: 'Orders custodian', context: 'orders', programme: 'Orders',
  recipient: 'Orders Secretariat', purpose: 'maintenance' };

function provenancePin(location: Pin) {
  const name = createHash('sha256').update(JSON.stringify(pinKey(location))).digest('hex');
  return { ...location, kind: 'Preservation', name, identity: 'Preservation-' + name };
}

const material = [
  ['Statement', 'reads', 'Ledger reads this field.'],
  ['Field', 'orderNumber', 'Order number'],
  ['Namespace', 'orders', 'Orders'],
  ['Statement', 'counterexample', 'A different export omits it.'],
  ['Contract', 'qualification', 'Applies to the named export.'],
] as const;

function determinationInputs(frame: Frame, assessment: Pin) {
  const { basis } = frame;
  return [assessment, basis.proposal, ...basis.policies, ...basis.stamps.map(s => s.scope)];
}

export class PreservationService extends MemoryService {
  #terms = new Map<string, Terms>();
  #observation?: { access: Access; receipt: Receipt };
  capacity = 10;
  guarantee = false;
  protectedUntil = 10000;
  exhausted = new Set<string>();
  reassessSince = new Map<string, number>();
  readonly store = new PreservationStore(() => this.policy.now(), {
    canMaintain: (access, duty) => this.#canMaintain(access, duty),
    checkpoint: (access, duty) => {
      const { requirement, assessment, assessor } = this.custodyTerms(duty.decision);
      return {
        requirement, operational: !this.exhausted.has(pinKey(duty.pin)), interval: 30,
        reassessSince: this.reassessSince.get(pinKey(duty.decision)), assessment,
        assessor: { ...assessor, granted: this.permitted({ ...access, actor: assessor.issuer }, assessor.authority, 'assess') },
      };
    },
    destination: (access, pin, provenance, boundary) => ({
      pin, boundary, period: { from: 0, until: this.protectedUntil },
      granted: this.permitted(access, pin, 'verify') && this.permitted(access, provenance, 'verify'),
    }),
    authorised: (access, formation) => this.#analyst(access, formation),
    resolve: (access, target) => this.#resolve(access, target),
    material: (access, source, boundary) => this.#material(access, source, boundary),
  });

  #canMaintain(access: Access, duty?: Attachment) {
    if (!isDeepStrictEqual(access, custodian) ||
        !this.permitted(access, ordersPin('Mandate', 'custody'), 'maintain')) return false;
    if (!duty) return true;
    const { undertaking } = this.custodyTerms(duty.decision);
    return isDeepStrictEqual(undertaking, duty.undertaking) && this.permitted(access, duty.authority, 'maintain') &&
      undertaking.custodian === access.actor && undertaking.programme === access.programme &&
      this.policy.now() >= undertaking.from && this.policy.now() < undertaking.until;
  }

  bindObservation(access: Access, receipt: Receipt) {
    this.#observation = structuredClone({ access, receipt });
    for (const [kind, name, text] of material) {
      const { identity, ...ref } = ordersPin(kind, name);
      this.seedMaterial({ ref: { ...ref, namespace: 'orders' }, text, locations: ['AU'], sensitivity: 'public' },
        false, identity);
    }
  }

  setTerms(target: Pin, terms: Terms) {
    this.#terms.set(pinKey(target), structuredClone(terms));
    this.store.touchProtected();
  }

  custodyTerms(target: Pin) {
    return structuredClone(this.#terms.get(pinKey(target))!);
  }

  #analyst(access: Access, formation: Formation): boolean {
    const { actor, appointment, graph, mandate, commission, generation } = formation;
    const current = this.identity.agents.get(appointment);
    if (access.actor !== actor || current?.state !== 'active' || current.principal !== actor ||
        current.graph !== graph.name || current.commission !== commission || current.generation !== generation ||
        !this.permitted(access, mandate, 'determine')) return false;
    const work = this.policy.currentCommission(access.context, commission, current, 0)?.commission;
    return work?.mandate === mandate.name && work.recipient === appointment && work.programme === access.programme;
  }

  #resolve(access: Access, target: Pin): ReturnType<Custody['resolve']> {
    const facts = this.custodyTerms(target);
    if (!facts || !this.#observation ||
        !determinationInputs(facts.frame, facts.assessment.pin).every(pin => this.permitted(access, pin, 'read'))) return;
    const { receipt } = this.#observation;
    const { intent } = this.activity(this.#observation.access, receipt);
    const { owner: appointment, graph, principal: actor, mandate } = intent.scope;
    const { subject: source } = intent;
    const current = this.identity.agents.get(appointment);
    const entry = inspect(this, access, receipt)?.completed;
    if (!entry || !current?.commission ||
        !retrieve(this, access, entry)?.sources.some(item => pinKey(item.pin) === pinKey(source))) return;
    const formation = { entry, actor, appointment, graph, source, mandate,
      commission: current.commission, generation: current.generation };
    return {
      ...facts, formation,
      capacity: this.capacity, reserved: this.store.reserved(facts.undertaking.pin),
      analystGranted: this.#analyst(access, formation),
      assessorGranted: this.permitted({ ...access, actor: facts.assessor.issuer }, facts.assessor.authority, 'assess'),
      custodianGranted: this.permitted({ ...access, actor: facts.undertaking.custodian }, facts.undertaking.authority, 'accept'),
    };
  }

  #material(access: Access, source: Pin, boundary: string): ReturnType<Custody['material']> {
    if (!source.namespace || this.missing.has(pinKey(source))) return;
    const original = this.exactMaterial({ ...source, namespace: source.namespace });
    if (!original) return;
    const name = createHash('sha256').update(JSON.stringify([boundary, pinKey(source)])).digest('hex');
    const pin = ordersPin('Copy', name);
    const period = { from: 0, until: this.protectedUntil };
    return {
      source: { pin: source, text: original.text, granted: this.permitted(access, source, 'read') },
      retention: { pin: source, boundary, ...(source.kind === 'Mapping' && !this.guarantee ? { revisions: 100 } : { period }) },
      destination: { pin, boundary, period,
        granted: this.permitted(access, source, 'copy') && this.permitted(access, pin, 'retain') &&
          this.permitted(access, pin, 'verify') && this.permitted(access, provenancePin(pin), 'verify') },
    };
  }

  protected override retainedCandidates(access: Access, source: Pin) {
    return this.store.retained(source)
      .filter(({ copy, provenance }) => this.permitted(access, copy.pin, 'read') &&
        this.permitted(access, provenance.pin, 'read'))
      .map(({ copy, provenance }) => ({
        copy: { location: copy.pin, text: copy.text, provenance: copy.provenance }, provenance,
      }));
  }

  permitRetained(access: Access, copy: Retained) {
    for (const pin of [copy.pin, copy.provenance.pin]) this.allowPin(access, pin, 'read', true);
  }

  custody() {
    const { records, reservations, work, inventory } = this.store.inventory();
    return {
      reservations, work: work.filter(row => row.action !== undefined), checks: records.filter(row => row.tag === 'check'),
      retained: inventory.filter(row => row.tag === 'retained'),
      attachments: records.filter(row => row.tag === 'attachment'), coverage: records.filter(row => row.tag === 'coverage'),
      decisions: records.filter(row => row.tag === 'decision'),
    };
  }

  issue(id: string, grant: Access, frame: Frame, entry: Pin, source: Pin, use: Use) {
    const manifest = select({ ...frame, perspective: 'considered' }).manifest;
    const { manifest: _, ...base } = preservationRequirement(manifest);
    const requirement = { ...base, pin: ordersPin('Requirement', id), boundary: use.boundary ?? base.boundary,
      period: { from: 12, until: 12 + (use.years ?? 7) * 365 } };
    // The judgement binds the selected manifest. No material or proposed
    // copy is installed by the assessor.
    const { assessment } = preservationEvidence({ ...requirement, manifest }, source,
      this.#material(grant, source, requirement.boundary)!.source.text);
    const review = { ...assessment, pin: ordersPin('Assessment', id) };
    const undertaking = {
      pin: ordersPin('Undertaking', requirement.boundary), authority: ordersPin('Mandate', 'custody'),
      policy: frame.policy, custodian: requirement.custodian, programme: grant.programme, boundary: requirement.boundary,
      acceptedAt: 1, from: 1, until: 10000, disputed: false, conditions: true,
    };
    const target = ordersPin('Determination', id);
    const op: Operation<Determination> = {
      id, target, owner: grant.programme, basis: frame.basis,
      payload: { entry, proposal: frame.basis.proposal, mandate: frame.authority, criterion: frame.criterion,
        policy: frame.policy, assessment: review.pin, examined: frame.examined, additional: frame.additional,
        effectiveAt: frame.effectiveAt },
    };
    this.setTerms(target, {
      target, frame, perspectives: ['considered', 'available'], requirement, undertaking, assessment: review,
      assessor: { authority: review.authority, issuer: review.issuer },
    });
    this.store.grant(grant, op.owner, target);
    this.store.grantEffect(grant, op.owner, target);
    this.store.setBasis(target, frame.basis);
    this.authoriseRead(grant, this.#observation!.receipt);
    for (const pin of determinationInputs(frame, review.pin)) this.allowPin(grant, pin, 'read', true);
    this.allowPin(grant, frame.authority, 'determine', true);
    this.allowPin({ ...grant, actor: review.issuer }, review.authority, 'assess', true);
    this.allowPin({ ...grant, actor: undertaking.custodian }, undertaking.authority, 'accept', true);
    this.allowPin(custodian, undertaking.authority, 'maintain', 'default');
    this.allowPin({ ...custodian, actor: review.issuer }, review.authority, 'assess', 'default');
    for (const { pin } of frame.members) {
      this.allowPin(custodian, pin, 'read', 'default');
      this.allowPin(grant, pin, 'read', true);
      this.allowPin(grant, pin, 'copy', true);
      const destination = this.#material(grant, pin, requirement.boundary)?.destination;
      if (!destination) continue;
      this.allowPin(grant, destination.pin, 'retain', true);
      for (const access of [grant, custodian]) {
        this.allowPin(access, destination.pin, 'verify', 'default');
        this.allowPin(access, provenancePin(destination.pin), 'verify', 'default');
      }
    }
    return structuredClone({ grant, op });
  }
}

export type OrdersCase = Awaited<ReturnType<typeof ordersCase>>;

export async function ordersCase(options: Options = {}) {
  const service = new PreservationService();
  const { store } = service;
  const { request, handle, mapping7 } = await started({ service, remember: true, terms: { remember: true } });
  const signal = new AbortController().signal;
  const ops = contextOps(service, signal);
  await ops.assemble(handle);
  const { access } = service.authoriseObservation(request, mapping7);
  await ops.readInput(handle, 'readMapping', mapping7);
  service.acknowledgeDelivery(handle);
  const receipt = submitMemory(service, handle, {
    kind: 'remember', requestId: 'ledger-alias', ref: mapping7, interpretation: 'Ledger consumes this alias.',
  }, signal);
  const { intent } = service.activity(access, receipt);
  const reviewer = { ...access, actor: 'reviewer', recipient: 'Secretariat', purpose: 'oversight' };
  const executor = { ...reviewer, actor: 'specialist', purpose: 'formation' };
  service.authoriseFormation(executor, intent);
  while (advance(service, executor, receipt) === 'progress') {}
  if (verify(service, executor, receipt)?.result !== 'verified') throw Error('Unverified mapping');
  service.authoriseRead(reviewer, receipt);
  const entry = inspect(service, reviewer, receipt)!.completed!;
  const source = intent.subject;
  service.bindObservation(access, receipt);
  service.policy.setTime(12);
  service.capacity = options.capacity ?? 10;
  service.guarantee = options.guarantee ?? false;
  const issue = (id: string, use: Use = {}) => {
    const base = monday(source);
    const actor = request.actor;
    const purpose = use.purpose ?? base.purpose;
    const { revision, ...grant } = { ...base.view, actor, purpose, revision: use.view ?? base.view.revision };
    const view = { ...grant, revision };
    const members = base.members.filter(m => !use.late || m.pin.name !== 'counterexample');
    const frame = {
      ...base, authority: intent.scope.mandate, actor, purpose, view, members,
      pages: base.pages.map((page, i) => {
        const rows = members.slice(i * 3, i * 3 + 3);
        return { ...page, view, members: rows.map(m => m.pin), digests: rows.map(m => m.digest) };
      }),
    };
    return service.issue(id, grant, frame, entry, source, use);
  };
  const { grant, op } = issue('ledger', options);
  return { service, store, custodian: structuredClone(custodian), grant, op, operation: op, entry, source, reviewer,
    handle, receipt, executor, request, mapping7, issue };
}

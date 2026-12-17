import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { contextOps } from '../src/execution/context.ts';
import type { ResourceRef } from '../src/execution/terms.ts';
import type { Receipt } from '../src/memory/acceptance.ts';
import { advance } from '../src/memory/formation.ts';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import { inspect, retrieve } from '../src/memory/read.ts';
import { submitMemory } from '../src/memory/submission.ts';
import { verify } from '../src/memory/verification.ts';
import type { LedgerIndex } from '../src/preservation/archive.ts';
import type { Attachment, Custody, Determination, Formation, Retained, Terms } from '../src/preservation/commitment.ts';
import type { Disposed, Disposition } from '../src/preservation/disposition.ts';
import type { Impact } from '../src/preservation/impact.ts';
import { select, type Frame } from '../src/preservation/manifest.ts';
import type { Operation } from '../src/preservation/operations.ts';
import type { Pruning, Review, Rule } from '../src/preservation/pruning.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import type { Query } from '../src/retrieval/discovery.ts';
import { started } from './execution-fixture.ts';
import { MemoryService } from './memory-service.ts';
import { DispositionFile } from './preservation-disposition.ts';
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
  #file?: DispositionFile;
  #survivors: DispositionFile['derived'] = [];
  #index?: Omit<LedgerIndex, 'operational'>;
  #rules = new Map<string, Omit<Rule, 'held' | 'complete' | 'delegated'>>();
  incomplete = new Set<string>();
  holds = new Set<string>();
  #history = new Map<string, Pin[]>();
  recreated = new Set<string>();
  #terms = new Map<string, Terms>();
  #observation?: { access: Access; receipt: Receipt };
  capacity = 10;
  guarantee = false;
  protectedUntil = 10000;
  exhausted = new Set<string>();
  reassessSince = new Map<string, number>();
  readonly store: PreservationStore = new PreservationStore(() => this.policy.now(), {
    disposition: {
      resolve: order => {
        const file = this.#file;
        if (!file || !this.#canMaintain(custodian) || !isDeepStrictEqual(order, file.facts.order.pin)) return;
        const { source, facts } = file;
        const key = pinKey(source);
        const current = this.store.holdings(source);
        const extract = this.memoryCopy(source);
        if (!current || !extract || !source.namespace) return;
        const ref = { ...source, namespace: source.namespace };
        const original = this.submissionMaterial(ref);
        const slots = this.materialSlots(ref);
        if (original && original.identity !== source.identity) return;
        const rows = file.rows(current, extract);
        const historyClear = this.#terms.size <= 64 &&
          file.historyClear(this.store, [...this.#terms.values()], [...this.#rules.values()], extract);
        return { ...facts, rows, original, slots, extract, historyClear, history: this.#history.get(key),
          held: rows.some(row => this.holds.has(pinKey(row.pin))) ||
            current.obligations.some(pin => this.holds.has(pinKey(pin))),
          complete: !this.incomplete.has(key) && current.uses === facts.uses };
      },
      delegated: review => this.#file?.delegated(review) === true,
    },
    stageDisposition: (record, actions) => this.#stageDisposition(record, actions),
    rules: access => {
      if (!this.#canMaintain(access)) return [];
      const curator = { ...access, actor: 'Curator' };
      const mandate = ordersPin('Mandate', 'curation');
      return [...this.#rules.values()].filter(({ source, policy }) =>
        this.permitted(access, source, 'prune') && this.permitted(access, source, 'read') &&
        this.permitted(access, policy, 'read') && this.#present(source))
        .map(rule => ({
          ...rule, complete: !this.incomplete.has(pinKey(rule.source)),
          held: this.holds.has(pinKey(rule.source)) ||
            (this.store.uses(rule.source)?.obligations.some(pin => this.holds.has(pinKey(pin))) ?? true),
          delegated: rule.review?.issuer === curator.actor && isDeepStrictEqual(rule.review.authority, mandate) &&
            this.permitted(curator, mandate, 'prune'),
        }));
    },
    stageRemoval: source => source.namespace ? this.stageRemoval({ ...source, namespace: source.namespace }) : undefined,
    index: () => {
      if (!this.#index) return;
      const { previous } = this.#index;
      return { ...this.#index, operational: this.#present(previous) };
    },
    permitted: (...args) => this.permitted(...args),
    readable: (access, pin) => {
      if (!this.#index || !this.permitted(access, pin, 'read')) return false;
      if (pinKey(pin) === pinKey(this.#index.current)) return this.#present(pin);
      return retrieve(this, access, this.#index.entry)?.sources
        .some(row => pinKey(row.pin) === pinKey(pin)) === true;
    },
    history: source => this.#history.get(pinKey(source)) ?? [],
    canMaintain: (access, duty) => this.#canMaintain(access, duty),
    checkpoint: (access, duty) => {
      const { requirement, assessment, assessor } = this.custodyTerms(duty.decision);
      return {
        requirement, operational: !this.exhausted.has(pinKey(duty.pin)), interval: 30,
        reassessSince: this.reassessSince.get(pinKey(duty.decision)), assessment,
        assessor: { ...assessor, granted: this.permitted({ ...access, actor: assessor.issuer }, assessor.authority, 'assess') },
      };
    },
    destination: (...args) => this.#destination(...args),
    authorised: (access, formation) => this.#analyst(access, formation),
    resolve: (access, target) => this.#resolve(access, target),
    material: (access, source, boundary) => this.#material(access, source, boundary),
  });

  override permitted(access: Access, pin: Pin, operation: string): boolean {
    const assignment = this.#index;
    if (assignment && access.actor === assignment.research.access.actor &&
        access.purpose === assignment.research.purpose) {
      const now = this.policy.now();
      if (!(assignment.from <= now && now < assignment.until)) return false;
    }
    return super.permitted(access, pin, operation);
  }

  protected override submissionMaterial(ref: ResourceRef) {
    const row = super.submissionMaterial(ref);
    if (row && this.recreated.has(pinKey({ ...ref, identity: row.identity }))) {
      return { ...row, identity: 'another incarnation' };
    }
    return row;
  }

  #present(item: Pin) {
    return !!item.namespace && !this.missing.has(pinKey(item)) &&
      !!this.exactMaterial({ ...item, namespace: item.namespace });
  }

  schedulePruning(source: Pin, basis: Basis, options: Partial<Pick<Rule, 'policy' | 'classification' | 'due'>> = {}) {
    const key = pinKey(source);
    if (this.#rules.size >= 64 && !this.#rules.has(key)) throw Error('Too many pruning rules');
    const { policy = ordersPin('Policy', 'pruning'), classification = 'routine', due = this.policy.now() } = options;
    const effect = ordersPin('Pruning', createHash('sha256').update(key).digest('hex'));
    const owner = custodian.actor;
    if (!this.#rules.has(key)) {
      this.store.grant(custodian, owner, source);
      this.store.grantEffect(custodian, owner, effect);
    }
    this.#rules.set(key, structuredClone({ source, policy, classification, due, effect }));
    this.allowPin(custodian, source, 'prune', 'default');
    this.allowPin(custodian, policy, 'read', 'default');
    this.store.setBasis(source, basis);
    this.store.touchProtected();
    return { id: 'prune-' + effect.name, target: source, owner, basis };
  }

  approvePruning({ source, policy, revision }: Pruning): Pruning {
    const key = pinKey(source);
    const rule = this.#rules.get(key)!;
    const basis = { source, policy, revision };
    const authority = ordersPin('Mandate', 'curation');
    const review: Review = {
      pin: ordersPin('Review', randomUUID()), basis, authority, issuer: 'Curator', at: this.policy.now(),
      approved: true, reason: 'Operational use has ended. Keep the protected revision for the Secretariat.',
    };
    this.allowPin({ ...custodian, actor: review.issuer }, authority, 'prune', 'default');
    this.#rules.set(key, structuredClone({ ...rule, review }));
    this.store.touchProtected();
    return { ...basis, decision: review.pin };
  }

  scheduleDisposition(source: Pin, basis: Basis, action: Disposition['action']) {
    const current = this.store.holdings(source);
    if (!current) throw Error('No retained Ledger revision');
    this.#file = new DispositionFile(this, custodian, source, current, action, this.memoryCopy(source));
    return this.#file.request(this, custodian, basis);
  }

  dispositionFacts() {
    return structuredClone(this.#file!.facts);
  }

  setDispositionFacts(facts: DispositionFile['facts']) {
    this.#file!.facts = structuredClone(facts);
    this.store.touchProtected();
  }

  #stageDisposition(record: Disposed, actions: Impact['actions']) {
    const { source } = record;
    const key = pinKey(source);
    const file = this.#file;
    const history = this.#history.get(key) ?? [];
    if (!file || !source.namespace || history.length >= 64 || pinKey(file.source) !== key) return;
    const publish = () => this.#history.set(key, [...history, record.pin]);
    if (record.action === 'retain') return publish;
    const extract = this.memoryCopy(source);
    const remove = new Set(actions.filter(a => a.action === 'remove').map(a => pinKey(a.item)));
    if (!extract || !remove.has(pinKey(extract.location)) || !remove.has(pinKey(extract.provenance.pin)) ||
        file.staging.some(r => !remove.has(pinKey(r.pin)))) return;
    const clear = this.stageCopyRemoval(source, extract.location);
    const survivors = file.surviving(actions);
    if (!clear || !survivors) return;
    const destroy = this.stageDestruction({ ...source, namespace: source.namespace });
    return () => {
      destroy();
      clear();
      this.#survivors = survivors;
      this.#file = undefined;
      publish();
    };
  }

  // Privileged inspection bypasses every reader projection and missing flag.
  inventory() {
    const memory = this.memoryInventory();
    const store = this.store.inventory();
    return structuredClone({
      ...store, ...this.store.indexes(), materials: memory.materials, memory,
      copies: store.inventory, affectedExtracts: memory.copies.map(([, copy]) => copy),
      staging: this.#file?.staging ?? [], derived: this.#file?.derived ?? this.#survivors,
      impact: this.#file?.facts, terms: [...this.#terms], rules: [...this.#rules],
      history: [...this.#history], ledger: this.#index,
    });
  }

  recordHistory(source: Pin, record: Pin) {
    const key = pinKey(source);
    const rows = this.#history.get(key) ?? [];
    if (rows.length >= 64) throw Error('Too many dispositions');
    this.#history.set(key, [...rows, structuredClone(record)]);
    this.store.touchProtected();
  }

  // A bounded Ledger index with an explicit assignment for the Librarian
  // and a separate proposal for the Curator. Neither confers a reviewer read.
  indexLedger({ source, reviewer, receipt, entry, op }: Pick<OrdersCase, 'source' | 'reviewer' | 'receipt' | 'entry' | 'op'>) {
    const { identity, ...ref } = source;
    const current = { ...source, revision: '8' };
    this.seedMaterial({ ref: { ...ref, namespace: 'orders', revision: '8' }, text: 'replacement',
      locations: ['AU'], sensitivity: 'public' }, false, identity);
    const basis = { ...op.basis, temporal: 'current' as const };
    const commission = ordersPin('Commission', 'ledger-research');
    const catalogue = ordersPin('Policy', 'ledger-search');
    const librarian = { ...reviewer, actor: 'Librarian', purpose: 'research Ledger' };
    const curator = { ...reviewer, actor: 'Curator', purpose: 'restore Ledger' };
    const query = (access: Access, grant: Pin): Query => {
      const { context, programme, purpose } = access;
      const remaining = { pages: 4, candidates: 4, bytes: 8192, hits: 2 };
      const limits = { ...remaining, mandatory: 1, depth: 1, fanout: 2 };
      const profile = { context, programme, goalRevision: 'ledger', commission: grant.name, bindings: [grant],
        routes: ['property', 'temporal'] as const, limits, ranking: { name: 'auditor' }, requirements: [] };
      for (const route of profile.routes) this.allowPin(access, grant, route, true);
      this.allowPin(access, current, 'read', true);
      return { access, authority: grant.revision, profile, basis, purpose, seed: 'ledger', remaining };
    };
    for (const access of [librarian, curator]) {
      this.authoriseRead(access, receipt);
      for (const { copy } of this.store.retained(source)) this.permitRetained(access, copy);
    }
    const target = ordersPin('Restoration', 'ledger');
    const restoration = { id: 'restore-ledger', target, basis, owner: curator.actor,
      payload: { item: source, mandate: ordersPin('Mandate', 'restoration') } };
    this.store.setBasis(target, basis);
    this.store.grant(curator, curator.actor, target);
    this.store.grantEffect(curator, curator.actor, target);
    const index = { entry, current, previous: source, routine: query(reviewer, catalogue), research: query(librarian, commission),
      commission, from: this.policy.now(), until: this.policy.now() + 30, curator, restoration };
    this.#index = structuredClone(index);
    this.store.touchProtected();
    return index;
  }

  archiveState() {
    return this.store.atomic(tx => {
      const index = tx.archive!.index()!;
      const decision = tx.read('records', index.restoration.target);
      return { archived: !index.operational && decision?.tag !== 'restoration' };
    });
  }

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

  #destination(access: Access, pin: Pin, provenance: Pin, boundary: string) {
    return { pin, boundary, period: { from: 0, until: this.protectedUntil },
      granted: !this.missing.has(pinKey(pin)) && !this.missing.has(pinKey(provenance)) &&
        this.permitted(access, pin, 'verify') && this.permitted(access, provenance, 'verify') };
  }

  #material(access: Access, source: Pin, boundary: string): ReturnType<Custody['material']> {
    if (!source.namespace || this.missing.has(pinKey(source))) return;
    const original = this.exactMaterial({ ...source, namespace: source.namespace });
    if (!original) return;
    const name = createHash('sha256').update(JSON.stringify([boundary, pinKey(source)])).digest('hex');
    const pin = ordersPin('Copy', name);
    const destination = this.#destination(access, pin, provenancePin(pin), boundary);
    return {
      source: { pin: source, text: original.text, granted: this.permitted(access, source, 'read') },
      retention: { pin: source, boundary, ...(source.kind === 'Mapping' && !this.guarantee
        ? { revisions: 100 } : { period: destination.period }) },
      destination: { ...destination,
        granted: destination.granted && this.permitted(access, source, 'copy') && this.permitted(access, pin, 'retain') },
    };
  }

  protected override retainedCandidates(access: Access, source: Pin) {
    return this.store.retained(source)
      .filter(({ copy, provenance }) => !this.missing.has(pinKey(copy.pin)) &&
        !this.missing.has(pinKey(provenance.pin)) && this.permitted(access, copy.pin, 'read') &&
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

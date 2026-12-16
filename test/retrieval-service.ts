import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Handle, Start, Run, Snapshot } from '../src/execution/admission.ts';
import type { Finish, Report, Ticket } from '../src/execution/journal.ts';
import {
  assess, interrupt, type Assessment, type ChangeNotice, type Proof, type ProofRecord, type Requirement,
} from '../src/retrieval/attention.ts';
import type { Content } from '../src/execution/context.ts';
import { resourceKey, validText, type ExecutionPolicy } from '../src/execution/terms.ts';
import { startPermit } from '../src/identity.ts';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import { retrieve } from '../src/memory/read.ts';
import { sameBasis } from '../src/retrieval/basis.ts';
import type { Hit } from '../src/retrieval/discovery.ts';
import {
  dependencies, levels, offerDependencies, project, type Delivery, type Gap, type Level, type Offer, type Review,
} from '../src/retrieval/disclosure.ts';
import { resolve, type Binding } from '../src/retrieval/policy.ts';
import { inherit, revise, type Note, type NoteOp } from '../src/retrieval/window.ts';
import { allocate } from '../src/retrieval/funding.ts';
import {
  authorised, projectHandover, researchKey, researchPlans,
  type Accepted, type Handover, type Mandate, type Question, type ResearchReceipt,
} from '../src/retrieval/research.ts';
import type { Contract, Packet, Plan, Retrieval, Shortfall } from '../src/retrieval/session.ts';
import { MemoryService } from './memory-service.ts';

type Recall = Omit<Review, 'access'> & Readonly<{ purpose: string; bindings: readonly Binding[] }>;
type ExtractBinding = Pick<Delivery, 'digest' | 'location' | 'range'>;
type Issued = Readonly<{ offer: Offer; record: Recall }>;

export class RetrievalService extends MemoryService implements Retrieval {
  private indexes = new Map<string, (access: Access) => void>();
  indexReads(run: Run, update: (access: Access) => void) {
    this.indexes.set(attemptKey(run), update);
  }

  override allowPin(access: Access, pin: Pin, operation: string, allowed: boolean | 'default') {
    const before = this.permitted(access, pin, operation);
    super.allowPin(access, pin, operation, allowed);
    if ((operation === 'read' || operation === 'manifest') && before !== this.permitted(access, pin, operation)) {
      for (const update of this.indexes.values()) update(access);
    }
  }

  private plans = new Map<string, (start: Start, handle?: Handle) => Plan>();
  private attemptBindings = new Map<string, readonly Binding[]>();
  private shortages = new Map<string, Shortfall[]>();

  seedRetrieval(run: Run, configure: (start: Start, handle?: Handle) => Plan) {
    const expected = structuredClone(run);
    this.plans.set(attemptKey(run), (start, handle) => {
      if (start.actor !== expected.actor || start.appointment !== expected.appointment ||
          start.commission !== expected.commission) throw Error('Unavailable');
      return configure(start, handle);
    });
  }

  retrieval(handle: Handle) {
    this.check(handle);
    const snapshot = this.submissionContext(handle);
    const { start } = snapshot;
    const configure = this.plans.get(attemptKey(start));
    if (!configure) throw Error('Unavailable');
    const { sources, ...configuration } = configure(structuredClone(start), handle);
    const { trigger } = configuration.facts;
    const current = trigger.namespace && this.submissionMaterial({ ...trigger, namespace: trigger.namespace });
    if (!current || current.identity !== trigger.identity) throw Error('Unavailable');
    const plan = { ...structuredClone(configuration), sources: [...sources] };
    const key = attemptKey(start);
    if (!this.attemptBindings.has(key)) this.attemptBindings.set(key, structuredClone(plan.bindings));
    return { snapshot, plan, now: this.policy.now() };
  }

  // Retain even unopened offers and earlier accounts after search or release.
  // Capture only what survived selection and the packet's byte checks.
  recordProjection(handle: Handle, packet: Packet) {
    const { start } = this.submissionContext(handle);
    const inputs = this.inputs(handle);
    const pins = [...packet.brief.required, ...packet.brief.obligations.map(o => o.duty)];
    for (const req of this.applicable(start)) pins.push(req.duty);
    for (const proof of packet.proofs) pins.push(proof.material);
    // The address itself can contain author-supplied text.
    for (const address of packet.recoverable) {
      if (this.note(handle, { ...address, kind: 'recover' }).kind !== 'note') throw Error('Unavailable');
    }
    for (const pin of pins) {
      inputs.set('brief:' + pinKey(pin), { kind: 'brief', pin: structuredClone(pin) });
    }
    for (const offer of packet.offers) {
      const issued = this.offers.get(handle)?.get(offer.id);
      if (!issued || !isDeepStrictEqual(issued.offer, offer)) throw Error('Unavailable');
      const checked = this.review(handle, issued.record.hit)?.checked;
      if (!checked) throw Error('Unavailable');
      inputs.set(offer.id, { kind: 'offer', record: issued.record, dependencies: offerDependencies(issued.record),
        sensitivity: checked.sensitivity, locations: checked.locations });
    }
  }

  recordShortfall(handle: Handle, shortage: Shortfall) {
    this.check(handle);
    const key = attemptKey(this.submissionContext(handle).start);
    const list = this.shortages.get(key) ?? [];
    if (!list.some(row => isDeepStrictEqual(row, shortage))) list.push(structuredClone(shortage));
    this.shortages.set(key, list);
  }

  retrievalShortfalls(run: Run) {
    const { start } = this.inspect(run.actor, run);
    const agent = this.identity.agents.get(start.appointment);
    if (start.actor !== run.actor || start.appointment !== run.appointment || start.commission !== run.commission ||
        agent?.generation !== start.generation || !startPermit(this.policy, agent, start.context, start.actor,
          start.appointment, start.principal, start.commission, 0)) throw Error('Unavailable');
    return structuredClone(this.shortages.get(attemptKey(start)) ?? []);
  }

  validOffer(handle: Handle, offer: Offer, plan: Plan) {
    const issued = this.offers.get(handle)?.get(offer.id);
    if (!issued || !isDeepStrictEqual(offer, issued.offer) || this.policy.now() >= plan.expires) return false;
    const { record } = issued;
    const current = this.review(handle, record.hit);
    return !!current && isDeepStrictEqual(record, current.record) && record.purpose === plan.purpose &&
      isDeepStrictEqual(plan.bindings, record.bindings) && sameBasis(plan.basis, record.basis);
  }

  validateInputs(handle: Handle) {
    const { policies } = this.settings(handle);
    const { plan } = this.retrieval(handle);
    let restrictions: Restrictions = { dependencies: [], sensitivity: 'public',
      locations: policies[0]!.locations.filter(l => policies.every(p => p.locations.includes(l))) };
    for (const input of this.inputs(handle).values()) {
      if (input.kind === 'reuse') {
        if (!this.reuse.has(input.grant)) throw Error('Unavailable');
        continue;
      }
      if (input.kind === 'brief') continue;
      if (input.kind === 'transfer' && !this.canTransfer(input)) throw Error('Unavailable');
      if (input.kind === 'disclosure') {
        const { issued, level, digest, location, range } = this.disclosures.get(input.ref)!;
        const current = this.review(handle, issued.record.hit);
        if (!current || !isDeepStrictEqual(current.record, issued.record) ||
            !isDeepStrictEqual(current.record.bindings, plan.bindings) ||
            !sameBasis(current.record.basis, plan.basis) || current.record.purpose !== plan.purpose) {
          throw Error('Unavailable');
        }
        const item = project(current.view, level, current.checked);
        if (item.kind !== 'delivery' || digest !== item.digest || !isDeepStrictEqual(location, item.location) ||
            !isDeepStrictEqual(range, item.range)) throw Error('Unavailable');
        restrictions = inherit(restrictions, { ...item, dependencies: [input.pin] });
      }
      restrictions = inherit(restrictions, { ...input, dependencies: [] });
    }
    return { locations: restrictions.locations, sensitivity: restrictions.sensitivity };
  }

  receiptsFor(handle: Handle) {
    const start = this.attentionStart(handle);
    const receipts = [];
    for (const { accepted, input } of this.research.values()) {
      const { question, receipt } = accepted;
      if (this.research.get(researchKey(start, question.requestId))?.accepted === accepted &&
          this.authorisedResearch(start, question, accepted) && this.canTransfer(input)) receipts.push(receipt);
    }
    return structuredClone(receipts);
  }

  requestFor(handle: Handle, receipt: string) {
    if (!this.receiptsFor(handle).some(r => r.id === receipt)) return;
    return [...this.research.values()].find(r =>
      r.accepted.receipt.id === receipt)?.accepted.question.requestId;
  }

  // Handles are unforgeable and tied to a single admitted attempt, actor,
  // commission, appointment and generation. No worker supplies Access.
  private recalls = new WeakMap<Handle, Map<string, Recall>>();
  private offers = new WeakMap<Handle, Map<string, Issued>>();
  private disclosures = new Map<string, ExtractBinding & {
    issued: Issued; level: Level; attempt: string; recheck: () => ReturnType<RetrievalService['verifyRecall']>;
  }>();

  private recallLookup = new WeakMap<Handle, (hit: Hit) => Recall | undefined>();
  indexRecalls(handle: Handle, lookup: (hit: Hit) => Recall | undefined) {
    this.recallLookup.set(handle, lookup);
  }

  seedRecall(handle: Handle, record: Recall) {
    const rows = this.recalls.get(handle) ?? new Map<string, Recall>();
    rows.set(pinKey(record.hit.entry), structuredClone(record));
    this.recalls.set(handle, rows);
  }

  private review(handle: Handle, hit: Hit) {
    const { terms, policies } = this.settings(handle);
    const { start } = this.submissionContext(handle);
    const lookup = this.recallLookup.get(handle);
    if (lookup) {
      const record = lookup(hit);
      if (!record || !isDeepStrictEqual(record.hit, hit)) return;
      if (!isDeepStrictEqual(record, this.recalls.get(handle)?.get(pinKey(hit.entry)))) this.seedRecall(handle, record);
    }
    return this.verifyRecall(start, { terms, policies }, this.recalls.get(handle), hit);
  }

  // Use the same reader before fan-out and again before issuing the
  // reason. An isolated read grant does not establish branch visibility.
  visibleRecall(access: Access, record: Pick<Recall, 'entry' | 'target' | 'hit' | 'synopsis' | 'requiredResponses'>) {
    const { entry, target, hit, synopsis, requiredResponses } = record;
    if (![hit.entry, ...hit.origins, target, entry].every(pin =>
      pin.context === access.context && this.permitted(access, pin, 'read'))) return;
    const view = retrieve(this, access, entry);
    if (!view || view.provisional || !view.sources.some(s => pinKey(s.pin) === pinKey(target))) return;
    if (synopsis?.dependencies.some(pin => !view.outputs.some(o =>
      o.role === 'claim' && pinKey(o.pin) === pinKey(pin)))) return;
    if (requiredResponses?.some(pin => !view.responses.some(r => pinKey(r.pin) === pinKey(pin)))) return;
    const original = target.namespace && this.submissionMaterial({ ...target, namespace: target.namespace });
    if (original && original.identity !== target.identity) return;
    return { view, original };
  }

  private verifyRecall(start: Start, { terms, policies }: Pick<ReturnType<RetrievalService['settings']>, 'terms' | 'policies'>,
      recalls: Map<string, Recall> | undefined, hit: Hit) {
    const record = recalls?.get(pinKey(hit.entry));
    if (!record || !isDeepStrictEqual(record.hit, hit) || !validText(record.purpose)) return;
    const profile = resolve(start, terms, policies, record.bindings);
    if (!profile || record.basis.context !== start.context || !sameBasis(record.basis, record.basis) ||
        !hit.routes.length || !hit.routes.every(route => profile.routes.includes(route)) ||
        !isDeepStrictEqual(profile.bindings.map(pinKey), record.basis.policies.map(pinKey))) return;
    const { context, actor, programme, appointment: recipient } = start;
    const access = { context, actor, programme, recipient, purpose: record.purpose };
    const visible = this.visibleRecall(access, record);
    if (!visible) return;
    const { view, original } = visible;
    const sensitivity = original && original.sensitivity === 'restricted' ? 'restricted' : record.sensitivity;
    const locations = record.locations.filter(l => (!original || original.locations.includes(l)) &&
      policies.every(policy => policy.locations.includes(l)));
    if (!locations.length || (sensitivity === 'restricted' && policies.some(p => p.sensitivity !== 'restricted'))) return;
    return { record, view, checked: { ...record, access, sensitivity, locations } };
  }

  offer(handle: Handle, hit: Hit): Offer {
    let result;
    try {
      result = this.review(handle, hit);
    } catch {
      throw Error('Unavailable');
    }
    if (!result || !validText(hit.reason)) throw Error('Unavailable');
    const { record } = result;
    const permitted = levels.filter(level => record.levels.includes(level) &&
      (level !== 'synopsis' || record.synopsis));
    if (!permitted.length) throw Error('Unavailable');
    const offer = { id: randomUUID(), reason: record.hit.reason, levels: permitted };
    const issued = this.offers.get(handle) ?? new Map<string, Issued>();
    issued.set(offer.id, { offer, record });
    this.offers.set(handle, issued);
    return structuredClone(offer);
  }

  open(handle: Handle, id: string, level: Level): Delivery | Gap {
    const gap = { kind: 'gap' } as const;
    try {
      const issued = this.offers.get(handle)?.get(id);
      if (!issued?.offer.levels.includes(level)) return gap;
      const { record } = issued;
      const current = this.review(handle, record.hit);
      if (!current || current.record.purpose !== record.purpose ||
          pinKey(current.record.entry) !== pinKey(record.entry) ||
          pinKey(current.record.target) !== pinKey(record.target) ||
          !isDeepStrictEqual(current.record.bindings, record.bindings) ||
          !isDeepStrictEqual(current.record.synopsis, record.synopsis)) return gap;
      const delivery = project(current.view, level, current.checked);
      if (delivery.kind === 'delivery') {
        const ref = resourceKey(delivery.ref);
        const { digest, location, range } = delivery;
        const { start } = this.submissionContext(handle);
        const settings = this.settings(handle);
        const recalls = this.recalls.get(handle);
        const recheck = () => this.verifyRecall(start, settings, recalls, record.hit);
        this.disclosures.set(ref, { issued: { offer: issued.offer, record: current.record }, level,
          attempt: start.attempt, recheck, ...structuredClone({ digest, location, range }) });
        this.inputs(handle).set(ref, { kind: 'disclosure', ref,
          dependencies: dependencies(current.view, level, current.checked, delivery),
          pin: structuredClone(delivery.pin), sensitivity: delivery.sensitivity, locations: [...delivery.locations] });
      }
      return delivery;
    } catch {
      return gap;
    }
  }

  // Only the controlled service supplies dependencies, including material
  // since released from a prompt and earlier notes read by this attempt.
  private seen = new WeakMap<Handle, Map<string, Input>>();
  private notes = new Map<string, { note: Note; inputs: Map<string, Input> }>();
  private closed = new Set<string>();
  private reuse = new Set<string>();
  private descriptions = new Map<string, Content & { identity: string }>();

  override seedMaterial(content: Content, description = false, identity: string = randomUUID()) {
    super.seedMaterial(content, description, identity);
    if (description) this.descriptions.set(resourceKey(content.ref), structuredClone({ ...content, identity }));
  }

  // Private, service-owned history. The next attempt gets obligations, never
  // a previous worker's free text or a protected scope stamp.
  private requirements = new Map<string, Requirement>();
  private revisions = new Map<string, Requirement>();
  private examinations = new Map<string, { assessment: Positive; epoch: number }>();
  private reports = new Map<string, { handover: Handover; input: Transfer }>();
  private changes = new Map<string, (ChangeNotice & { attempt: string; resolvedBy?: string })[]>();
  private pendingNotifications = new Map<string, ChangeNotice>();
  private turnNotifications = new Map<string, Map<string, ChangeNotice>>();
  private suspended = new Map<string, Start>();
  private resolutions = new Set<string>();

  seedRequirement(req: Requirement) {
    const key = JSON.stringify([req.duty.context, req.responsible, req.id]);
    const revision = JSON.stringify([key, req.revision]);
    const prior = this.revisions.get(revision);
    if (prior && !isDeepStrictEqual(prior, req)) throw Error('Immutable requirement');
    if (prior) return;
    const copy = structuredClone(req);
    this.requirements.set(key, copy);
    this.revisions.set(revision, copy);
  }

  private applicable(start: Start): Requirement[] {
    const delegated = this.researchFor(start)?.accepted;
    const result: Requirement[] = [];
    for (const req of this.requirements.values()) {
      if (req.duty.context !== start.context) continue;
      if (req.responsible === start.appointment) result.push(req);
      else if (req.assurance === 'comparison' && delegated?.question.requestId === req.requestId &&
          delegated.mandate.parent.recipient === req.responsible) {
        result.push({ ...req, responsible: start.appointment, assurance: 'inspection' });
      }
    }
    return result;
  }

  private account(start: Start) {
    // Bind only visible obligation identities. No protected basis or proof
    // contents, even indirectly via a revision derived from their bytes.
    const rows = this.applicable(start).map(r => [r.id, r.revision, pinKey(r.duty)]);
    const revision = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    return { context: start.context, apiVersion: 'memory.chthonios.org/v1', namespace: 'attention',
      kind: 'Account', name: start.attempt, revision };
  }

  // Ordinary pinned inputs already have immutable terms and journal digests.
  // A retrieval reference also needs a fresh projection under current access.
  protected confirmed(snapshot: Snapshot, req: Requirement): ProofRecord['deliveries'] {
    const { start: { actor, attempt, context }, actions } = snapshot;
    const deliveries: ProofRecord['deliveries'][number][] = [];
    for (const action of actions) {
      if (action.pending || action.failure) continue;
      for (const [i, ref] of (action.delivered ?? []).entries()) {
        const disclosure = this.disclosures.get(resourceKey(ref));
        if (req.assurance === 'awareness' && action.reason === 'account' &&
            resourceKey(ref) === resourceKey(this.account(snapshot.start))) {
          deliveries.push({ actor, attempt, ref, pin: req.duty, purpose: 'account', content: req.id, level: 'awareness' });
        } else if (disclosure) {
          const { issued, level, digest, location, range } = disclosure;
          if (disclosure.attempt !== attempt || ref.context !== context) continue;
          const current = disclosure.recheck();
          if (!current || !isDeepStrictEqual(issued.record, current.record) ||
              !sameBasis(current.record.basis, req.basis)) continue;
          const item = project(current.view, level, current.checked);
          if (item.kind === 'delivery' && item.digest === digest && isDeepStrictEqual(item.location, location) &&
              isDeepStrictEqual(item.range, range)) {
            deliveries.push({ ...item, ref, actor, attempt, purpose: issued.record.purpose });
          }
        } else if ((action.kind === 'context' && action.reason === 'initial') ||
            (action.kind === 'read' && action.reason === 'read')) {
          const material = this.submissionMaterial(ref);
          if (material && action.resource && resourceKey(action.resource) === resourceKey(ref) &&
              action.digests?.[i] === createHash('sha256').update(material.text).digest('hex')) {
            deliveries.push({ actor, attempt, purpose: action.reason, ref, pin: { ...ref, identity: material.identity },
              level: 'source', content: material.text });
          }
        }
      }
    }
    return deliveries;
  }

  private evaluate(snapshot: Snapshot, req: Requirement, proof: Proof): Assessment {
    const { start, actions } = snapshot;
    if (this.changes.get(custodianKey(start))?.some(c => c.response === 'invalidate' &&
        c.requirement === req.id && sameBasis(c.basis, req.basis))) return { satisfied: false };
    const record = { ...start, proof, deliveries: this.confirmed(snapshot, req), findings: [] };
    if (req.assurance !== 'comparison') return assess(req, record);
    const row = this.research.get(researchKey(start, req.requestId));
    const report = this.reports.get(reportKey(start, req.requestId));
    if (!row || !report || !this.authorisedResearch(start, row.accepted.question, row.accepted) ||
        !this.canTransfer(report.input) || !actions.some(a => !a.pending && !a.failure &&
          a.delivered?.some(d => resourceKey(d) === resourceKey(report.handover.finding)))) return { satisfied: false };
    const examination = this.assessments(row.accepted.mandate.run).find(a => a.requirement.id === req.id);
    if (!examination) return { satisfied: false };
    return assess(req, { ...record, mandate: row.accepted, findings: [{ handover: report.handover, examination }] });
  }

  private epoch(run: Run, req: Requirement) {
    return this.changes.get(custodianKey(run))?.filter(c =>
      c.response === 'reconsider' && c.requirement === req.id && c.revision === req.revision).length ?? 0;
  }

  // Retain the immutable admitted terms alongside the proofs. Decision
  // checks after settlement must never reactivate the execution handle.
  private proofSettings = new Map<string, Pick<ReturnType<RetrievalService['settings']>, 'terms' | 'policies'>>();

  private currentBindings(start: Start) {
    const key = attemptKey(start);
    const bindings = this.attemptBindings.get(key);
    // Read the current service policy without acquiring a handle or seeding recalls.
    const current = this.plans.get(key)?.(structuredClone(start));
    if (bindings && current && isDeepStrictEqual(bindings, current.bindings)) return bindings;
  }

  decisionFacts(run: Run) {
    const snapshot = this.currentAttempt(run);
    if (!snapshot) return;
    const key = attemptKey(snapshot.start);
    const settings = this.proofSettings.get(key);
    const bindings = this.currentBindings(snapshot.start);
    if (settings && bindings) {
      return structuredClone({ ...settings, bindings, snapshot,
        requirements: this.applicable(snapshot.start), assessments: this.assessments(snapshot.start) });
    }
  }

  recordProof(handle: Handle, proof: Proof): Assessment {
    try {
      const { terms, policies } = this.settings(handle);
      const snapshot = this.submissionContext(handle);
      const req = this.applicable(snapshot.start).find(r => r.id === proof.requirement);
      if (req && terms.retrieval && policies.every(p => p.retrieval)) {
        const key = attemptKey(snapshot.start);
        if (this.plans.has(key)) {
          const { plan } = this.retrieval(handle);
          if (!isDeepStrictEqual(plan.bindings, this.attemptBindings.get(key))) return { satisfied: false };
        }
        const assessment = this.evaluate(snapshot, req, structuredClone(proof));
        if (assessment.satisfied) {
          const epoch = this.epoch(snapshot.start, req);
          const key = JSON.stringify([attemptKey(snapshot.start), req.id, req.revision, assessment.proofRevision]);
          const prior = this.examinations.get(key);
          if (prior && prior.epoch !== epoch) return { satisfied: false };
          this.examinations.set(key, { assessment, epoch });
          this.proofSettings.set(attemptKey(snapshot.start), { terms, policies });
          for (const notice of this.changes.get(custodianKey(snapshot.start)) ?? []) {
            if (notice.response === 'reconsider' && notice.requirement === req.id) {
              notice.resolvedBy ??= snapshot.start.attempt;
            }
          }
          return structuredClone(assessment);
        }
      }
    } catch { /* Invalid, expired and inaccessible inputs all leave work outstanding. */ }
    return { satisfied: false };
  }

  // The decision authority can check committed records after settlement.
  // Never trust a supplied snapshot or revive the old execution capability.
  private currentAttempt(run: Run) {
    const snapshot = this.inspect(run.actor, run);
    const { start, status } = snapshot;
    const agent = this.identity.agents.get(start.appointment);
    if (snapshot.invalidated || (status !== 'running' && status !== 'succeeded') ||
        start.appointment !== run.appointment || start.commission !== run.commission ||
        start.actor !== run.actor || agent?.generation !== start.generation ||
        start.limits.deadline <= this.policy.now() || !this.permitsRun(start) ||
        !startPermit(this.policy, agent, start.context, start.actor, start.appointment,
          start.principal, start.commission, 0)) return;
    return snapshot;
  }

  assessments(run: Run): Positive[] {
    try {
      const snapshot = this.currentAttempt(run);
      if (!snapshot) return [];
      const { start } = snapshot;
      if (this.attemptBindings.has(attemptKey(start)) && !this.currentBindings(start)) return [];
      const current = new Map<string, Positive>();
      for (const { assessment, epoch } of this.examinations.values()) {
        if (assessment.actor !== start.actor || assessment.attempt !== start.attempt ||
            assessment.appointment !== start.appointment) continue;
        const req = this.applicable(start).find(r => isDeepStrictEqual(r, assessment.requirement));
        if (req && epoch === this.epoch(start, req) &&
            isDeepStrictEqual(assessment, this.evaluate(snapshot, req, assessment.proof))) current.set(req.id, assessment);
      }
      return structuredClone([...current.values()]);
    } catch {
      return [];
    }
  }

  private attentionStart(handle: Handle) {
    const { terms, policies } = this.settings(handle);
    if (!terms.retrieval || !policies.every(p => p.retrieval)) throw Error('Unavailable');
    return this.submissionContext(handle).start;
  }

  informationalChanges(handle: Handle) {
    const start = this.attentionStart(handle);
    const requirements = this.applicable(start);
    const changes = this.changes.get(custodianKey(start)) ?? [];
    return requirements.filter(r => changes.some(c => c.response === 'inform' &&
      r.id === c.requirement && r.revision === c.revision && sameBasis(r.basis, c.basis)))
      .map(({ id, revision }) => ({ requirement: id, revision }));
  }

  private applicableChanges(start: Start, requirements: readonly Requirement[]) {
    // Only unresolved examinations and disqualified bases follow the
    // custodian across attempts. A resolved suspension does not recur.
    return (this.changes.get(custodianKey(start)) ?? []).filter(c => {
      if (c.response === 'reconsider') return requirements.some(r => r.id === c.requirement) &&
        (!c.resolvedBy || c.resolvedBy === start.attempt);
      if (c.response === 'invalidate') return requirements.some(r =>
        c.requirement === r.id && sameBasis(c.basis, r.basis));
      return c.attempt === start.attempt;
    });
  }

  attention(handle: Handle) {
    const start = this.attentionStart(handle);
    const satisfied = new Set(this.assessments(start).map(a => a.requirement.id));
    const requirements = this.applicable(start);
    const outstanding = requirements.map(r => r.id).filter(id => !satisfied.has(id));
    const changes = this.applicableChanges(start, requirements)
      .filter(c => c.response !== 'reconsider' || outstanding.includes(c.requirement));
    const pending = new Map<string, ChangeNotice>();
    for (const req of requirements) {
      const key = notificationKey(start, req.id);
      const notice = this.pendingNotifications.get(key);
      if (notice && notice.revision === req.revision && sameBasis(notice.basis, req.basis)) pending.set(key, notice);
    }
    // Snapshot the queue at provider dispatch, before any new notices
    // generated by that call. Preparing a packet alone consumes nothing.
    const last = this.submissionContext(handle).actions.at(-1);
    if (last?.pending && last.kind === 'model') {
      const key = turnKey({ ...start, sequence: last.sequence });
      if (!this.turnNotifications.has(key)) this.turnNotifications.set(key, pending);
    }
    const notifications = [...pending.values()].map(n => n.requirement);
    const response = interrupt([...changes, ...pending.values()]);
    return { account: this.account(start), outstanding, notifications, response };
  }

  override complete(ticket: Ticket, report: Report) {
    super.complete(ticket, report);
    const key = turnKey(ticket);
    const pending = this.turnNotifications.get(key);
    this.turnNotifications.delete(key);
    if (!pending || report.failure !== undefined) return;
    for (const [id, notice] of pending) {
      if (this.pendingNotifications.get(id) === notice) this.pendingNotifications.delete(id);
    }
  }

  change(handle: Handle, changes: readonly ChangeNotice[]) {
    this.check(handle);
    const { start } = this.submissionContext(handle);
    const applicable = this.applicable(start);
    const matched = changes.filter(c => applicable.some(r =>
      c.requirement === r.id && c.revision === r.revision && sameBasis(r.basis, c.basis)));
    const key = custodianKey(start);
    const notices = this.changes.get(key) ?? [];
    for (const change of structuredClone(matched)) {
      if (change.response === 'notify') this.pendingNotifications.set(notificationKey(start, change.requirement), change);
      else notices.push({ ...change, attempt: start.attempt });
    }
    this.changes.set(key, notices);
    const response = interrupt(matched);
    if (response === 'suspend') this.suspended.set(commissionKey(start), start);
    if (response === 'suspend' || response === 'invalidate') {
      this.invalidate({ context: start.context, grant: start.commission }, response);
    }
  }

  liftHold(access: Access, commission: string, resolution: Pin): void {
    const { actor, recipient, context, programme, purpose } = access;
    const key = commissionKey({ context, commission });
    const held = this.suspended.get(key);
    const agent = this.identity.agents.get(recipient);
    if (!held || held.actor !== actor || held.appointment !== recipient || held.programme !== programme ||
        agent?.generation !== held.generation || purpose !== 'resolution' ||
        resolution.context !== context || resolution.kind !== 'Resolution' || resolution.name !== commission ||
        this.resolutions.has(pinKey(resolution)) || !this.permitted(access, resolution, 'resolve') ||
        !startPermit(this.policy, agent, context, actor, recipient, held.principal, commission, 0)) {
      throw Error('Unavailable');
    }
    this.resolutions.add(pinKey(resolution));
    this.suspended.delete(key);
  }

  private blocked(start: Start, operation: Requirement['operation']) {
    // Settlement is also used by ordinary pinned commissions. Only a
    // governing requirement or a blocking response needs proof checks.
    const requirements = this.applicable(start);
    const required = new Set(requirements.filter(r => r.operation === operation).map(r => r.id));
    for (const notice of this.applicableChanges(start, requirements)) {
      if (notice.response === 'invalidate') return true;
      if (notice.response === 'reconsider') required.add(notice.requirement);
    }
    if (!required.size) return false;
    for (const row of this.assessments(start)) required.delete(row.requirement.id);
    return required.size > 0;
  }

  override finish(handle: Handle, finish: Finish) {
    const { start, status, invalidated, invalidationReason } = this.submissionContext(handle);
    if (status === 'running' && !invalidated && finish.status === 'succeeded' &&
        this.blocked(start, 'finding')) {
      this.invalidate({ context: start.context, grant: start.commission }, 'reconsider');
    }
    if (invalidationReason === 'suspend') {
      finish = { status: 'failed', reporter: finish.reporter, failure: 'suspended' };
    }
    return super.finish(handle, finish);
  }

  private mandate?: Mandate;
  private research = new Map<string, ResearchRow>();
  dropResearchReply = false;

  seedResearch(mandate: Mandate) {
    this.mandate = structuredClone(mandate);
  }

  researchReceipts() {
    return structuredClone([...this.research.values()].map(row => row.accepted.receipt));
  }

  private authorisedResearch(start: Start, q: Question, accepted?: Accepted) {
    const mandate = this.mandate;
    if (!mandate || !authorised(start, q, mandate, this.policy.now())) return;
    const { parent, child, run, generation, classRevision } = mandate;
    const { context } = start;
    const author = this.identity.agents.get(start.appointment);
    const delegation = startPermit(this.policy, author, context, start.actor, start.appointment,
      start.principal, start.commission, 0);
    if (author?.generation !== start.generation || !isDeepStrictEqual(delegation?.issued, parent)) return;
    const recipient = this.identity.agents.get(child.recipient);
    const revision = this.identity.currentRevision(context, classRevision);
    if (!recipient || recipient.context !== context || recipient.state !== 'active' ||
        recipient.currentRevision !== classRevision || recipient.generation !== generation ||
        recipient.principal !== run.actor || revision?.lifetime !== 'standing' ||
        !this.policy.standingMandate(recipient, child.programme, child.mandate) ||
        child.budget > revision.limits.budget || child.term > revision.limits.term ||
        !child.inputs.every(i => revision.limits.inputs.includes(i)) ||
        !child.tools.every(t => revision.limits.tools.includes(t))) return;
    if (accepted && (!isDeepStrictEqual(accepted.mandate, mandate) || !isDeepStrictEqual(accepted.question, q) ||
        !isDeepStrictEqual(this.policy.currentCommission(context, child.ref, recipient, 0)?.commission, child))) return;
    return mandate;
  }

  private authorInputs(handle: Handle) {
    const inputs = new Map(this.inputs(handle));
    for (const action of this.submissionContext(handle).actions) {
      if (!['context', 'read', 'loadSkill'].includes(action.kind)) continue;
      for (const ref of action.acquired ?? []) {
        const material = action.reason === 'describeSkill'
          ? this.descriptions.get(resourceKey(ref)) : this.submissionMaterial(ref);
        if (!material) throw Error('Unavailable');
        const pin = { ...ref, identity: material.identity };
        inputs.set(pinKey(pin), { kind: 'material', pin, sensitivity: material.sensitivity,
          locations: material.locations, purpose: action.reason });
      }
    }
    return inputs;
  }

  private canTransfer(input: Transfer) {
    const { access } = input;
    return input.dependencies.every(pin => this.permitted(access, pin, 'read')) &&
      input.disclosures.every(ref => {
        const { issued: { record }, level, digest, location, range } = this.disclosures.get(ref)!;
        const view = retrieve(this, access, record.entry);
        if (!view) return false;
        const item = project(view, level, { ...record, access });
        return item.kind === 'delivery' && item.digest === digest &&
          isDeepStrictEqual(item.location, location) && isDeepStrictEqual(item.range, range);
      });
  }

  private transfer(handle: Handle, access: Access, policies: readonly ExecutionPolicy[]): Transfer | undefined {
    let restrictions: Restrictions = { dependencies: [], sensitivity: 'public',
      locations: policies[0]!.locations.filter(l => policies.every(p => p.locations.includes(l))) };
    const disclosures = new Set<string>();
    for (const input of this.authorInputs(handle).values()) {
      if (input.kind === 'reuse') {
        if (!this.reuse.has(input.grant)) return;
      } else if (input.kind === 'brief') {
        restrictions = inherit(restrictions, { ...restrictions, dependencies: [input.pin] });
      } else if (input.kind === 'material') {
        restrictions = inherit(restrictions, { ...input, dependencies: [input.pin] });
      } else {
        if (input.kind === 'transfer') {
          if (!this.canTransfer(input)) return;
          for (const ref of input.disclosures) disclosures.add(ref);
        }
        if (input.kind === 'disclosure') disclosures.add(input.ref);
        restrictions = inherit(restrictions, input);
      }
    }
    const result = { ...restrictions, kind: 'transfer' as const, access, disclosures: [...disclosures] };
    if (result.locations.length && this.canTransfer(result) &&
        (result.sensitivity === 'public' || policies.every(p => p.sensitivity === 'restricted'))) return result;
  }

  issueResearch(handle: Handle, question: Question) {
    const { terms, policies } = this.settings(handle);
    if (!terms.retrieval || policies.some(p => !p.retrieval)) return;
    const { start } = this.submissionContext(handle);
    if (this.blocked(start, 'research')) return;
    const key = researchKey(start, question.requestId);
    const prior = this.research.get(key);
    const mandate = this.authorisedResearch(start, question, prior?.accepted);
    if (!mandate) return;
    if (prior) return this.canTransfer(prior.input) ? structuredClone(prior.accepted.receipt) : undefined;
    const { child, run } = mandate;
    const { context, programme } = start;
    const input = this.transfer(handle, { context, programme, actor: run.actor,
      recipient: child.recipient, purpose: 'question' }, mandate.policies);
    if (!input) return;
    const receipt = { kind: 'receipt' as const, id: randomUUID() };
    const accepted = structuredClone({ question, mandate, receipt });
    const plans = researchPlans(start, question, child, this.attemptsUsed(start));
    if (!allocate(this.policy.withCommission(context, child), plans)) return;
    this.research.set(key, { accepted, input, start, author: handle });
    if (this.dropResearchReply) {
      this.dropResearchReply = false;
      throw Error('Unavailable');
    }
    return structuredClone(receipt);
  }

  childRun(receipt: ResearchReceipt): Run {
    const row = [...this.research.values()].find(r => r.accepted.receipt.id === receipt.id);
    if (!row || !['failed', 'succeeded'].includes(this.status(row.author)) ||
        !this.authorisedResearch(row.start, row.accepted.question, row.accepted) ||
        !this.canTransfer(row.input)) throw Error('Unavailable');
    const { mandate: { run, terms, child }, question } = row.accepted;
    // Only this explicit harness step makes the committed terms runnable.
    if (!row.ready) {
      this.seedTerms(run, { ...terms, task: [question.question, question.scope, question.deliverable].join('\n') });
      this.allowRead(run.actor, child.programme, run, true);
      row.ready = true;
    }
    return structuredClone(run);
  }

  private researchFor(request: Run) {
    return [...this.research.values()].find(({ accepted: { mandate: { run } } }) =>
      run.context === request.context && run.commission === request.commission);
  }

  protected override permitsRun(request: Run) {
    if (this.suspended.has(commissionKey(request))) return false;
    const row = this.researchFor(request);
    return !row || (row.ready === true && request.attempt === row.accepted.mandate.run.attempt &&
      !!this.authorisedResearch(row.start, row.accepted.question, row.accepted) && this.canTransfer(row.input));
  }

  override check(handle: Handle) {
    super.check(handle);
    if (!this.research.size) return;
    const { start } = this.submissionContext(handle);
    const row = this.researchFor(start);
    if (!row) return;
    if (!this.permitsRun(start)) throw Error('Unavailable');
    row.worker = handle;
    this.inputs(handle).set(row.accepted.receipt.id, row.input);
  }

  readResearch(handle: Handle, requestId: string) {
    const { terms, policies } = this.settings(handle);
    if (!terms.retrieval || policies.some(p => !p.retrieval)) return;
    const { start } = this.submissionContext(handle);
    const row = this.research.get(researchKey(start, requestId));
    if (!row?.worker || !this.authorisedResearch(start, row.accepted.question, row.accepted)) return;
    const snapshot = this.submissionContext(row.worker);
    const handover = projectHandover(requestId, row.accepted, snapshot);
    if (handover.kind === 'gap') return;
    const { context, programme, actor, appointment: recipient } = start;
    const input = this.transfer(row.worker, { context, programme, actor, recipient, purpose: 'handover' }, policies);
    if (!input) return;
    this.inputs(handle).set(row.accepted.receipt.id, input);
    this.reports.set(reportKey(start, requestId), structuredClone({ handover, input }));
    return handover;
  }

  protected inputs(handle: Handle) {
    let inputs = this.seen.get(handle);
    if (!inputs) this.seen.set(handle, inputs = new Map());
    return inputs;
  }

  closeInvestigation(note: Note) {
    this.closed.add(investigationKey(note));
  }

  housekeeping(note: Note) {
    return this.closed.has(investigationKey(note));
  }

  // Controlled fixture check. Archival preserves the exact private version
  // without putting note text or a new read capability into the closure.
  preservedNote(note: Note) {
    const owner = this.identity.agents.get(note.owner);
    const row = this.notes.get(JSON.stringify([investigationKey(note), note.id]));
    return owner?.context === note.context && owner.state === 'archived' &&
      !note.discarded && isDeepStrictEqual(row?.note, note);
  }

  allowNoteReuse(note: Note, commission: string, allowed: boolean) {
    const key = reuseKey(note, commission);
    if (allowed) this.reuse.add(key);
    else this.reuse.delete(key);
  }

  contract(handle: Handle, outstanding: readonly string[], operations: Packet['operations'],
    active: Packet['active'], limit: number): Contract {
    const start = this.attentionStart(handle);
    const { context, programme, actor, appointment: recipient, commission } = start;
    const access = { context, programme, actor, recipient, purpose: 'attention' };
    const proofs: Contract['proofs'][number][] = [];
    if (operations.includes('proof')) for (const req of this.applicable(start)) {
      if (proofs.length >= limit) break;
      const { id, revision, level, material, purpose, operation, assurance, passage } = req;
      if (assurance === 'independent' || !outstanding.includes(id) ||
          !this.permitted(access, req.duty, 'read') || !this.permitted(access, material, 'read')) continue;
      proofs.push({ requirement: id, revision, level, material, purpose, operation, assurance,
        ...(req.assurance === 'comparison' && { requestId: req.requestId }),
        ...(passage && this.confirmed(this.submissionContext(handle), req).some(d =>
          pinKey(d.pin) === pinKey(material) && d.level === level && d.content.includes(passage) &&
          (d.ref.kind !== 'Disclosure' || active.some(a => resourceKey(a.ref) === resourceKey(d.ref)))) && { passage }) });
    }
    const recoverable: Contract['recoverable'][number][] = [];
    if (operations.includes('note')) for (const { note } of this.notes.values()) {
      if (recoverable.length >= limit) break;
      if (note.context !== context || note.owner !== recipient || note.commission !== commission || note.discarded) continue;
      const address = { id: note.id, investigation: note.investigation, expected: note.version, commission };
      if (this.checkedNote(handle, { kind: 'recover', ...address }, true).kind === 'note') recoverable.push(address);
    }
    let research;
    const mandate = this.mandate;
    if (operations.includes('research') && mandate && !this.receiptsFor(handle).length && !this.blocked(start, 'research')) {
      const { scope, deliverable, terms: { deadline, cap: maximum } } = mandate;
      const terms = { scope, deliverable, deadline, maximum };
      if (this.authorisedResearch(start, { ...terms, question: deliverable, requestId: 'preview' })) research = terms;
    }
    return structuredClone({ proofs, recoverable, ...(research && { research }) });
  }

  note(handle: Handle, request: NoteOp): Note | Gap {
    return this.checkedNote(handle, request, false);
  }

  private checkedNote(handle: Handle, request: NoteOp, preview: boolean): Note | Gap {
    const gap = { kind: 'gap' } as const;
    try {
      request = structuredClone(request);
      const { terms, policies, persona } = this.settings(handle);
      const { start } = this.submissionContext(handle);
      const { context, appointment: owner, actor, programme } = start;
      const { investigation, id, expected } = request;
      const commission = request.kind === 'recover' ? request.commission ?? start.commission : start.commission;
      if (!terms.retrieval || !policies.every(p => p.retrieval)) return gap;
      const investigationId = investigationKey({ context, owner, commission, investigation });
      if (this.closed.has(investigationId)) return gap;
      const key = JSON.stringify([investigationId, id]);
      const row = this.notes.get(key);
      const prior = row?.note;
      const inputs = new Map(row?.inputs);
      if (prior && commission !== start.commission) {
        const grant = reuseKey(prior, start.commission);
        inputs.set(grant, { kind: 'reuse', grant });
      }
      if (request.kind === 'save' && expected === (prior?.version ?? 0)) {
        for (const [k, input] of this.authorInputs(handle)) inputs.set(k, input);
      }

      const access = { context, actor, recipient: owner, programme, purpose: 'note' };
      let restrictions: Pick<Note, 'locations' | 'dependencies' | 'sensitivity'> = {
        locations: policies[0]!.locations.filter(l => policies.every(p => p.locations.includes(l))),
        sensitivity: 'public', dependencies: [],
      };
      if (prior) restrictions = inherit(restrictions, prior);
      for (const input of inputs.values()) {
        if (input.kind === 'reuse') {
          if (!this.reuse.has(input.grant)) return gap;
          continue;
        }
        if (input.kind === 'brief') {
          if (!this.permitted(access, input.pin, 'read')) return gap;
          restrictions = inherit(restrictions, { ...restrictions, dependencies: [input.pin] });
          continue;
        }
        if (input.kind === 'offer') {
          const current = this.review(handle, input.record.hit);
          if (!current || !isDeepStrictEqual(input.record, current.record) ||
              !input.dependencies.every(pin => this.permitted(current.checked.access, pin, 'read'))) return gap;
          restrictions = inherit(restrictions, input);
          restrictions = inherit(restrictions, { ...current.checked, dependencies: [] });
          continue;
        }
        if (input.kind === 'note' || input.kind === 'transfer') {
          if (input.kind === 'transfer' && !this.canTransfer(input)) return gap;
          restrictions = inherit(restrictions, input);
          continue;
        }
        const { pin } = input;
        restrictions = inherit(restrictions, { ...input, dependencies: [pin] });
        if (input.kind === 'material') {
          if (!pin.namespace) return gap;
          const resource = resourceKey({ ...pin, namespace: pin.namespace });
          const matches = (ref: Content['ref']) => resourceKey(ref) === resource;
          if (input.purpose === 'persona') {
            if (!matches(persona)) return gap;
          } else if (input.purpose === 'describeSkill' || input.purpose === 'loadSkill') {
            if (!terms.skills.some(matches) || !policies.every(p => p.skills.some(matches))) return gap;
          } else if (!terms.inputs.some(matches) || !this.permitted(access, pin, 'read')) return gap;
          if (this.submissionMaterial({ ...pin, namespace: pin.namespace })?.identity !== pin.identity &&
              input.purpose !== 'describeSkill') return gap;
        } else {
          const { issued, level, digest, location, range } = this.disclosures.get(input.ref)!;
          const current = this.review(handle, issued.record.hit);
          if (!current || !input.dependencies.every(pin => this.permitted(current.checked.access, pin, 'read')) ||
              current.record.purpose !== issued.record.purpose ||
              pinKey(current.record.entry) !== pinKey(issued.record.entry) ||
              pinKey(current.record.target) !== pinKey(pin)) return gap;
          const projected = project(current.view, level, current.checked);
          if (projected.kind !== 'delivery' || projected.digest !== digest ||
              !isDeepStrictEqual(projected.location, location) || !isDeepStrictEqual(projected.range, range)) return gap;
          restrictions = inherit(restrictions, { ...projected, dependencies: input.dependencies });
        }
      }
      if (!restrictions.locations.length ||
          (restrictions.sensitivity === 'restricted' && policies.some(p => p.sensitivity !== 'restricted'))) return gap;

      const note = revise(start, request, prior, restrictions);
      if (!note) return gap;
      if (note.version !== prior?.version) this.notes.set(key, { note, inputs });
      if (!preview && !note.discarded) {
        const seen = this.inputs(handle);
        for (const [k, input] of inputs) seen.set(k, input);
        seen.set(key, { kind: 'note', ...restrictions });
      }
      return structuredClone(note);
    } catch {
      return gap;
    }
  }
}

type Restrictions = Pick<Note, 'sensitivity' | 'locations' | 'dependencies'>;
type Transfer = Restrictions & { kind: 'transfer'; access: Access; disclosures: readonly string[] };
type ResearchRow = {
  accepted: Accepted; start: Start; author: Handle; input: Transfer; ready?: boolean; worker?: Handle;
};

type Input =
  | Transfer
  | { kind: 'brief'; pin: Pin }
  | (Restrictions & { kind: 'offer'; record: Recall })
  | Pick<Note, 'kind' | 'sensitivity' | 'locations' | 'dependencies'>
  | { kind: 'reuse'; grant: string }
  | (Pick<Delivery, 'pin' | 'sensitivity' | 'locations'> & (
    | { kind: 'disclosure'; ref: string; dependencies: readonly Pin[] }
    | { kind: 'material'; purpose?: string }
  ));

type Investigation = Pick<Note, 'context' | 'owner' | 'commission' | 'investigation'>;

function investigationKey({ context, owner, commission, investigation }: Investigation) {
  return JSON.stringify([context, owner, commission, investigation]);
}

function reuseKey(note: Note, commission: string) {
  return JSON.stringify([investigationKey(note), note.id, note.version, commission]);
}

type Positive = Extract<Assessment, { satisfied: true }>;
const turnKey = (ticket: Ticket) => JSON.stringify([ticket.context, ticket.attempt, ticket.sequence]);
const notificationKey = (start: Start, requirement: string) =>
  JSON.stringify([start.context, start.appointment, start.commission, requirement]);
const custodianKey = (run: Run) => JSON.stringify([run.context, run.appointment]);
const attemptKey = (run: Run) => JSON.stringify([run.context, run.attempt]);
const commissionKey = (run: Pick<Run, 'context' | 'commission'>) => JSON.stringify([run.context, run.commission]);
const reportKey = (run: Run, request: string) => JSON.stringify([attemptKey(run), request]);

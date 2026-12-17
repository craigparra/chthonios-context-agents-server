import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Admission, Handle, Proposal, Run } from '../src/execution/admission.ts';
import { allowsRemember, resourceKey, type ResourceRef } from '../src/execution/terms.ts';
import type { Finish, Ticket } from '../src/execution/journal.ts';
import {
  accept, attachRequirements, denied, fundingGaps, inScope, matches, policyIntent,
  type Activity, type Receipt,
} from '../src/memory/acceptance.ts';
import { pinKey, type Access, type Gap, type Intent, type Occurrence, type Pin, type Requirement } from '../src/memory/policy.ts';
import {
  checkRetry, deliveredObservation, observationAllocation, submissionAccess, submissionKey,
  type ObservationFacts, type Remember, type Submission,
} from '../src/memory/submission.ts';
import {
  checkPublication, checkRetention, claimStep, repairGroup, type InvocationResult, type Step,
} from '../src/memory/formation.ts';
import {
  checkTermination, manifestFor, prepareSettlement, verdictFor,
  type Manifest, type Verdict, type VerificationHistory,
} from '../src/memory/verification.ts';
import {
  cancelUndispatched, checkAssignment, determinationFor, type AssessmentScope, type Determination,
} from '../src/memory/assessment.ts';
import { projectRead, type Copy, type ReadStore, type Response } from '../src/memory/read.ts';
import { AssessmentLedger } from './assessment-ledger.ts';
import type { Output } from '../src/memory/profile.ts';
import { completed, type Facts, type ReconciliationStore, type Window, type Work } from '../src/memory/reconcile.ts';
import { ReconciliationIndex } from './reconciliation-index.ts';
import { grantProcessing, outcome, outcomeId, pin, profile, registerMemory } from './memory-fixture.ts';
import { ExecutionFixture } from './execution-service.ts';

function observationGrant({ context, attempt, appointment, actor, commission }: Run, ref: ResourceRef, generation: number) {
  return JSON.stringify([context, attempt, appointment, generation, actor, commission, resourceKey(ref)]);
}

const permissions = ['accept', 'inspect', 'source', 'retain'] as const;
type Permission = typeof permissions[number] | 'execute' | 'repair' | 'verify' | 'settle' | 'terminate'
  | 'resolve' | 'assess' | 'replace';
function permission({ actor, context, programme, purpose, recipient }: Access, key: string, action: string) {
  return JSON.stringify([actor, context, programme, purpose, recipient, key, action]);
}

export class MemoryService extends ExecutionFixture implements ReconciliationStore, Submission, ReadStore {
  private ledger = new AssessmentLedger();
  private grants = new Set<string>();
  private revoked = new Set<string>();
  private funding = new Set<string>();
  private activities = new Map<string, Activity>();
  private operations = new Map<string, Receipt>();
  private groups = new Map<string, Receipt>();
  private shortfalls = new Map<string, Gap[]>();
  acceptanceFault?: 'before' | 'after';

  private observations = new Map<string, ObservationFacts>();
  private dispatched = new WeakMap<Ticket, { handle: Handle; input: Remember; signal: AbortSignal }>();
  private submissions = new Map<string, { ticket: Ticket; receipt: Receipt; grant: string }>();
  submissionFault?: 'unknown';
  beforeSubmissionCommit?: () => void;
  afterSubmissionCommit?: () => void;

  // The protected service approves a destination and a separate allocation
  // before the worker starts. It never needs to know the worker's request ID.
  authoriseObservation(run: Run, ref: ResourceRef) {
    const { actor, context, appointment, commission } = run;
    const { principal, graph, request, generation } = this.identity.agents.get(appointment)!;
    const { programme, mandate, term } = this.policy.commission(context, commission)!;
    const { identity } = this.submissionMaterial(ref)!;
    const subject = { ...ref, identity };
    const access: Access = { actor, context, programme, recipient: appointment, purpose: 'remember' };
    const grant = observationGrant(run, ref, generation);
    const now = this.policy.now();
    const criteria = pin('Criteria', 'retain');
    const facts: ObservationFacts = {
      complete: true, authority: programme, subject, sensitivity: 'public', location: 'AU',
      occurrence: { id: grant, source: subject, programme, trigger: 'mutation', effectiveAt: now, recordedAt: now },
      requirements: [{
        id: 'observation', revision: '1', policy: pin('Policy', 'retention'), from: now, until: term,
        trigger: 'duty-accepted', obligation: 'discretionary', perspective: 'personal', reuse: false, criteria,
        scope: {
          participant: appointment, capacity: 'personal', owner: appointment, graph: pin('Graph', graph),
          mandate: pin('Mandate', mandate), decision: pin('Decision', request.decision),
          principal, author: appointment, custodian: programme,
        },
        procedure: {
          kind: 'retain', pin: pin('Procedure', 'retain'), executor: 'memory-service', criteria,
          constraints: 'internal', assurance: 'routine', inputs: [subject], ceiling: 2,
        },
        funding: { payer: commission, decision: pin('Decision', commission + '-retention') },
      }],
    };
    this.seedObservation(grant, facts);
    for (const action of permissions) this.allowMemory(access, grant, action, true);
    this.funding.add(observationAllocation(grant, facts.requirements[0]!));
    return { access, grant, facts };
  }

  seedObservation(grant: string, facts: ObservationFacts) {
    this.observations.set(grant, structuredClone(facts));
  }

  private canSubmit(access: Access, grant: string) {
    return permissions.every(action => this.grants.has(permission(access, grant, action)));
  }

  enabled(handle: Handle) {
    const { terms, policies } = this.settings(handle);
    const { start } = this.submissionContext(handle);
    return allowsRemember(terms, policies) && terms.inputs.some(ref => {
      const grant = observationGrant(start, ref, start.generation);
      return this.observations.has(grant) && this.canSubmit(submissionAccess(start), grant);
    });
  }

  canInspect(handle: Handle, receipt: Receipt) {
    this.check(handle);
    const { start } = this.submissionContext(handle);
    const row = this.visible(submissionAccess(start), receipt);
    const submission = row && this.submissions.get(row.intent.key);
    return !!submission && submission.ticket.context === start.context && submission.ticket.attempt === start.attempt &&
      isDeepStrictEqual(receipt, submission.receipt);
  }

  private observation(handle: Handle, input: Remember, signal: AbortSignal) {
    const { terms, policies } = this.settings(handle);
    const snapshot = this.submissionContext(handle);
    const access = submissionAccess(snapshot.start);
    const grant = observationGrant(snapshot.start, input.ref, snapshot.start.generation);
    const facts = this.observations.get(grant);
    const material = this.submissionMaterial(input.ref);
    const graph = facts?.requirements[0]?.scope.graph.name;
    if (!allowsRemember(terms, policies) || !facts || !material || !graph || !this.canSubmit(access, grant)) denied();
    const intent = deliveredObservation(snapshot, input, facts, terms, material, this.identity.graphs.get(graph));
    signal.throwIfAborted();
    return { intent, grant, access, facts };
  }

  submit(handle: Handle, input: Remember, signal: AbortSignal): Receipt {
    try {
      input = structuredClone(input);
      signal.throwIfAborted();
      const { start } = this.submissionContext(handle);
      const key = submissionKey(start, input);
      const access = submissionAccess(start);
      if (this.operations.has(key)) {
        const existing = this.recover(access, key);
        if (!existing) denied();
        checkRetry(this.activity(access, existing).intent, input, this.submissionMaterial(input.ref)?.identity);
        return existing;
      }
      const { intent } = this.observation(handle, input, signal);
      const ticket = this.begin(handle, { kind: 'remember', maximum: 1 });
      this.dispatched.set(ticket, { handle, input, signal });
      if (this.submissionFault === 'unknown') {
        this.submissionFault = undefined;
        this.dispatched.delete(ticket);
        this.complete(ticket, { cost: 'unknown', failure: 'adapter' });
        denied();
      }
      try {
        this.beforeSubmissionCommit?.();
        accept(this, access, intent, ticket);
      } catch {
        // A committed ticket is already paid, even if inspection has since
        // been revoked. Never infer rejection from an inaccessible receipt.
        if (this.submissions.get(key)?.ticket !== ticket) {
          this.complete(ticket, { cost: 1, failure: 'rejected' });
          denied();
        }
      } finally {
        this.dispatched.delete(ticket);
      }
      this.afterSubmissionCommit?.();
      signal.throwIfAborted();
      return this.recover(access, key) ?? denied();
    } catch {
      denied();
    }
  }

  private reconciliation = new ReconciliationIndex();
  private clients?: Access[];
  private journalPins = new Map<string, Pin>();

  configureOrders(clients: Access[]) {
    this.clients = structuredClone(clients.filter(a => a.context === 'orders' && a.programme === 'Orders'));
    this.indexJournal();
  }

  override finish(handle: Handle, finish: Finish) {
    const snapshot = super.finish(handle, finish);
    this.indexJournal();
    return snapshot;
  }

  allowReconciliation(access: Access, allowed: boolean | 'default') {
    this.setGrant(this.grants, permission(access, 'history', 'reconcile'), allowed);
  }

  authorisedScan(access: Access) {
    return this.grants.has(permission(access, 'history', 'reconcile'));
  }

  // Initialise each outcome once at commit (or fixture setup for pre-existing
  // finishes). A read or delayed delivery must never grant permission.
  private indexJournal() {
    if (!this.clients) return;
    for (const { snapshot, effectiveAt } of this.committedFinishes('orders', 'Orders')) {
      const id = outcomeId(snapshot.start);
      if (this.journalPins.has(id)) continue;
      const facts = outcome(snapshot, effectiveAt);
      this.journalPins.set(id, facts.subject);
      registerMemory(this, this.clients, facts);
    }
  }

  seedFacts(facts: Facts, open = false) {
    this.ledger.seed(facts, this.activities.values(), this.policy.now());
    this.reconciliation.seed(facts, open);
  }

  private historical(access: Access, id: string) {
    const facts = this.reconciliation.get(access, id);
    if (facts && this.permitted(access, facts.occurrence.source, 'history') &&
        this.permitted(access, facts.subject, 'history')) return facts;
  }

  occurrence(access: Access, id: string) {
    if (!this.authorisedScan(access)) return;
    const facts = this.historical(access, id);
    if (!facts) return;
    // A confirmation limits one group, leaving both the original dispute
    // and every unrelated instruction in the protected historical ledger.
    let { requirements } = facts;
    for (const row of this.activities.values()) {
      if (row.intent.origin !== 'policy' || !matches(row.intent.occurrence, facts.occurrence) ||
          !matches(row.intent.subject, facts.subject) || this.ledger.disputed(row)) continue;
      const current = this.ledger.get(row.intent, row);
      requirements = requirements.filter(rule => current.requirements.some(r => matches(r, rule)));
    }
    return structuredClone({ ...facts, requirements });
  }

  disclose(access: Access, receipt: Receipt) {
    const row = this.visible(access, receipt);
    if (!this.authorisedScan(access) || !row || !this.grants.has(permission(access, row.intent.key, 'source'))) return false;
    return row.intent.origin === 'deliberate' || !!this.historical(access, row.intent.occurrence.id);
  }

  private visibleWork(access: Access, item: Work) {
    return 'receipt' in item ? this.disclose(access, item.receipt) : !!this.historical(access, item.occurrence);
  }

  scan(access: Access, window: Window) {
    const allowed = this.authorisedScan(access);
    return this.reconciliation.scan(access, window, allowed, item => this.visibleWork(access, item));
  }

  markPartial(access: Access, cursor: string) {
    if (!this.authorisedScan(access)) denied();
    this.reconciliation.markPartial(access, cursor);
  }

  outstanding(access: Access, id: string) {
    const item = this.reconciliation.outstanding(access, id);
    if (item && this.authorisedScan(access) && this.visibleWork(access, item)) return item;
  }

  track(access: Access, id: string) {
    if (!this.authorisedScan(access)) denied();
    this.reconciliation.track((this.historical(access, id) ?? denied()).occurrence);
  }

  close(access: Access, id: string) {
    if (!completed(this, access, this.outstanding(access, id) ?? denied())) denied();
    this.reconciliation.close(id);
  }

  authoriseAssessment(access: Access, intent: Intent, grant: true | 'default' = true) {
    for (const action of ['inspect', 'source', 'assess'] as const) this.allowMemory(access, intent.key, action, grant);
  }

  private assessmentGrant(access: Access, key: string, action: 'assess' | 'replace') {
    return this.grants.has(permission(access, key, action)) &&
      this.grants.has(permission(access, key, 'inspect')) && this.grants.has(permission(access, key, 'source'));
  }

  facts(access: Access, rule: Requirement, scope?: AssessmentScope) {
    const facts = this.ledger.lookup(access, rule, this.activities.values(), {
      check: (key, action) => this.assessmentGrant(access, key, action),
      funded: intent => this.funding.has(intent.binding),
      read: request => this.readable(access, { request }),
    }, scope);
    if (this.missing.has(pinKey(facts.occurrence.source))) facts.complete = false;
    if (facts.preservation && this.missing.has(pinKey(facts.preservation.pin))) delete facts.preservation;
    return facts;
  }

  history(access: Access, rule: Requirement, scope?: AssessmentScope) {
    const history = this.ledger.history(rule, this.facts(access, rule, scope));
    // A reused candidate and the policy that assessed it can have different grants.
    for (const decision of history) {
      if (!this.assessmentGrant(access, decision.assessmentKey, 'assess')) denied();
      this.readable(access, decision.activity);
      const criteria = decision.requirement.assessment;
      if (criteria?.candidate) this.readable(access, criteria.candidate);
      if (criteria?.replaces) this.readable(access, criteria.replaces);
    }
    return history;
  }

  recordAssessment(access: Access, decision: Determination, version: number) {
    const row = this.activity(access, decision.activity);
    if (row.version !== version) denied();
    return this.ledger.record(decision, determinationFor(this, access, decision.requirement, row, decision));
  }

  disputed(access: Access, receipt: Receipt) {
    return this.ledger.disputed(this.readable(access, receipt));
  }

  confirm(access: Access, receipt: Receipt, version: number) {
    const row = this.readable(access, receipt);
    if (row.version !== version || !this.grants.has(permission(access, row.intent.key, 'resolve'))) denied();
    this.ledger.resolve(row, access, this.policy.now(), 'confirm');
    row.version++;
  }

  // Explicit denials survive fixture defaults, including grants configured
  // before the matching outcome or deliberate request becomes visible.
  private setGrant(set: Set<string>, key: string, allowed: boolean | 'default') {
    if (allowed === 'default' && this.revoked.has(key)) return;
    if (allowed) {
      this.revoked.delete(key);
      set.add(key);
    } else {
      this.revoked.add(key);
      set.delete(key);
    }
  }

  allowMemory(access: Access, key: string, action: Permission, allowed: boolean | 'default') {
    this.setGrant(this.grants, permission(access, key, action), allowed);
  }

  allowFunding(intent: Intent, allowed: boolean | 'default') {
    const grant = this.submissions.get(intent.key)?.grant;
    const allocation = grant ? observationAllocation(grant, intent) : intent.binding;
    this.setGrant(this.funding, allocation, allowed);
  }

  acceptanceCounts() {
    return { requests: this.activities.size, formationHolds: this.policy.formationHolds() };
  }

  shortfall(access: Access, key: string) {
    const gap = this.shortfalls.get(key)?.[0];
    if (gap && inScope(access, gap.occurrence) && this.grants.has(permission(access, key, 'inspect'))) {
      return structuredClone(gap);
    }
  }

  recover(access: Access, key: string) {
    const receipt = this.operations.get(key);
    if (receipt && this.visible(access, receipt)) return { ...receipt };
  }

  private visible(access: Access, receipt: Receipt) {
    const row = this.activities.get(receipt.request);
    if (!row || !inScope(access, row.intent.occurrence)) return;
    const submission = this.submissions.get(row.intent.key);
    const grants = submission ? [submission.grant, row.intent.key] : [row.intent.key];
    if (grants.some(grant => this.grants.has(permission(access, grant, 'inspect')) &&
        (!submission || this.grants.has(permission(access, grant, 'source'))))) return row;
  }

  activity(access: Access, receipt: Receipt): Activity {
    const row = this.visible(access, receipt);
    if (!row) denied();
    return structuredClone(row);
  }

  missing = new Set<string>();
  private provenance = new Map<string, Copy['provenance']>();
  private copies = new Map<string, Copy>();
  private responses = new Map<string, Response[]>();

  protected memoryInventory() {
    return structuredClone({
      ...this.executionInventory(),
      copies: [...this.copies], provenance: [...this.provenance], responses: [...this.responses],
      activities: [...this.activities], receipts: [...this.operations], groups: [...this.groups],
      observations: [...this.observations], submissions: [...this.submissions], outputs: [...this.written],
      reviews: [...this.reviews], entries: [...this.entryRequests], journalPins: [...this.journalPins],
      missing: [...this.missing],
    });
  }

  protected memoryCopy(source: Pin) {
    return structuredClone(this.copies.get(pinKey(source)));
  }

  protected stageCopyRemoval(source: Pin, location: Pin) {
    const key = pinKey(source);
    const copy = this.copies.get(key);
    if (!copy || pinKey(copy.location) !== pinKey(location) || pinKey(copy.provenance.source) !== key ||
        !isDeepStrictEqual(this.provenance.get(pinKey(copy.provenance.pin)), copy.provenance)) return;
    return () => {
      this.copies.delete(key);
      this.provenance.delete(pinKey(copy.provenance.pin));
    };
  }

  seedResponses(receipt: Receipt, rows: Response[]) {
    this.responses.set(receipt.request, structuredClone(rows));
  }


  seedProvenance(record: Copy['provenance']) {
    const key = pinKey(record.pin);
    if (this.provenance.has(key)) denied();
    this.provenance.set(key, structuredClone(record));
  }

  seedCopy(source: Pin, copy: Copy) {
    this.copies.set(pinKey(source), structuredClone(copy));
  }

  allowPin(access: Access, pin: Pin, operation: string, allowed: boolean | 'default') {
    this.setGrant(this.grants, permission(access, pinKey(pin), operation), allowed);
  }

  permitted(access: Access, pin: Pin, operation: string) {
    return this.grants.has(permission(access, pinKey(pin), operation));
  }

  authoriseRead(access: Access, receipt: Receipt, provisional = false) {
    const { intent, requirements } = this.activities.get(receipt.request) ?? denied();
    this.grants.add(permission(access, receipt.request, 'progress'));
    for (const pin of [intent.scope.graph, intent.subject, intent.occurrence.source,
      intent.procedure.pin, ...intent.procedure.inputs, ...requirements.flatMap(r => [r.policy, r.criteria])]) {
      this.allowPin(access, pin, 'read', true);
    }
    for (const { pin, role } of this.written.get(receipt.request) ?? []) {
      this.allowPin(access, pin, 'read', true);
      if (role === 'entry') {
        this.allowPin(access, pin, 'manifest', true);
        this.allowPin(access, pin, 'provisional', provisional);
      }
    }
  }

  protected retainedCandidates(_access: Access, source: Pin): readonly { copy: Copy; provenance?: Copy['provenance'] }[] {
    const copy = this.copies.get(pinKey(source));
    return copy ? [{ copy, provenance: this.provenance.get(pinKey(copy.provenance.pin)) }] : [];
  }

  private projection(access: Access, request: string) {
    const activity = this.activities.get(request);
    if (!activity || !this.grants.has(permission(access, request, 'progress'))) return;
    const { intent: { subject }, outputRevisions } = activity;
    const outputs = (this.written.get(request) ?? []).filter(o =>
      o.pin.revision === (outputRevisions?.[o.ordinal] ?? '1'));
    const content = subject.namespace && this.exactMaterial({ ...subject, namespace: subject.namespace });
    const material = content ? { pin: { ...content.ref, identity: content.identity }, text: content.text } : undefined;
    const determinations: Determination[] = [];
    for (const scope of this.ledger.assessed(request)) {
      try {
        determinations.push(...this.history(access, scope.requirement, scope).filter(d => d.activity.request === request));
      } catch {
        // A separate assessment or one of its dependencies is inaccessible.
      }
    }
    try {
      const project = (copy?: Copy, provenance?: Copy['provenance']) => projectRead({
        activity, outputs, profile: this.historicalProfile(activity), disputed: this.ledger.disputed(activity),
        history: this.reviews.get(request) ?? { manifests: [], verdicts: [] }, determinations,
        missing: this.missing, material, copy, provenance,
        responses: this.responses.get(request) ?? [],
      }, access, (pin, operation = 'read') => this.permitted(access, pin, operation));
      const original = project();
      if (original?.view && !original.view.sources.length) {
        for (const { copy, provenance } of this.retainedCandidates(access, subject)) {
          const recovered = project(copy, provenance);
          if (recovered?.view?.sources.length) return recovered;
        }
      }
      return original;
    } catch {
      return;
    }
  }

  progress(access: Access, receipt: Receipt) {
    return this.projection(access, receipt.request)?.progress;
  }

  // Index committed entry revisions. The authorised projection still checks
  // the current revision and the integrity of this particular publication.
  private entryRequests = new Map<string, string>();
  private indexEntries(request: string, group: readonly Output[]) {
    for (const output of group) {
      if (output.role === 'entry') this.entryRequests.set(pinKey(output.pin), request);
    }
  }

  private byEntry(access: Access, entry: Pin) {
    if (!this.permitted(access, entry, 'read')) return;
    const request = this.entryRequests.get(pinKey(entry));
    if (!request) return;
    const result = this.projection(access, request);
    if (result?.entry && pinKey(result.entry.pin) === pinKey(entry)) return result;
  }

  resolve(access: Access, entry: Pin) {
    return this.byEntry(access, entry)?.entry;
  }

  view(access: Access, entry: Pin) {
    return this.byEntry(access, entry)?.view;
  }

  private written = new Map<string, Output[]>();
  archived = new Set<string>();
  invocations: string[] = [];
  results = new Map<string, InvocationResult>();
  formationFault?: 'unknown' | 'after';

  authoriseFormation(access: Access, intent: Intent, grant: true | 'default' = true) {
    for (const action of ['inspect', 'source', 'retain', 'execute', 'settle'] as const) {
      this.allowMemory(access, intent.key, action, grant);
    }
    if (intent.procedure.assurance === 'routine') this.allowMemory(access, intent.key, 'verify', grant);
  }

  authoriseVerification(access: Access, intent: Intent, grant: true | 'default' = true) {
    for (const action of ['inspect', 'source', 'retain', 'verify'] as const) {
      this.allowMemory(access, intent.key, action, grant);
    }
  }

  private readable(access: Access, receipt: Receipt) {
    const row = this.visible(access, receipt);
    if (!row) denied();
    const { key } = row.intent;
    if (!this.grants.has(permission(access, key, 'source'))) denied();
    return row;
  }

  profile(access: Access, receipt: Receipt) {
    const intent = this.readable(access, receipt).intent;
    const terms = this.profileFor(intent);
    // A retained plan can describe evidence that is no longer present.
    // Current execution and decisions need the actual records.
    terms.targets = terms.targets.filter(p => !this.missing.has(pinKey(p)));
    terms.investigation = terms.investigation.filter(r => !this.missing.has(pinKey(r.evidence)));
    if (this.missing.has(pinKey(intent.subject))) delete terms.subjectRecord;
    return terms;
  }

  // Only historical reads and disposition can use the record checked at verdict.
  // New work and assessments still require an unambiguous current source.
  private verifiedSubjects = new Map<string, Occurrence>();

  private historicalProfile({ intent, receipt }: Activity) {
    return this.profileFor(intent, this.verifiedSubjects.get(receipt.request));
  }

  private profileFor(intent: Intent, verifiedSubject?: Occurrence) {
    const grant = this.submissions.get(intent.key)?.grant;
    const facts = grant && this.observations.get(grant);
    const target = facts ? facts.subject : this.journalPins.get(intent.occurrence.id);
    const terms = profile(this.identity.graphs, target ? [target] : []);
    terms.graphs = terms.graphs.filter(g => pinKey(g.pin) === pinKey(intent.scope.graph));
    const used = [intent.occurrence.source, intent.subject, ...intent.procedure.inputs].map(pinKey);
    terms.targets = terms.targets.filter(p => used.includes(pinKey(p)));
    if (!matches(intent.subject, intent.occurrence.source)) {
      terms.subjectRecord = verifiedSubject ?? this.ledger.subjectRecord(intent);
    }
    if (intent.procedure.kind !== 'investigate') terms.investigation = [];
    return terms;
  }

  outputHistory(access: Access, receipt: Receipt) {
    this.readable(access, receipt);
    return structuredClone(this.written.get(receipt.request) ?? []);
  }

  outputs(access: Access, receipt: Receipt) {
    const { outputRevisions } = this.readable(access, receipt);
    return this.outputHistory(access, receipt).filter(o => o.pin.revision === (outputRevisions?.[o.ordinal] ?? '1'));
  }

  // Inject damage without going through the normal conditional publication.
  changeOutput(receipt: Receipt, role: Output['role'], ordinal: number, replacement: Output) {
    const records = this.written.get(receipt.request)!;
    const index = records.findLastIndex(o => o.role === role && o.ordinal === ordinal);
    if (index < 0) denied();
    records[index] = structuredClone(replacement);
  }

  private work(access: Access, receipt: Receipt, action: Permission = 'execute') {
    const activity = this.readable(access, receipt);
    const { chain, intent, ceiling } = activity;
    const { key, scope, funding } = intent;
    const grant = this.submissions.get(key)?.grant;
    const allocation = grant ? observationAllocation(grant, intent) : intent.binding;
    const settled = this.reviews.get(receipt.request)?.settlement;
    const disposition = action === 'settle' || action === 'terminate';
    const funded = disposition
      ? settled || this.policy.canDisposeFormation(access.context, chain, receipt.request, ceiling)
      : isDeepStrictEqual(chain, this.policy.fundingChain(access.context, access.programme, funding.payer)) &&
        (settled ? action === 'verify' : this.policy.holds(access.context, chain, receipt.request, ceiling, 'formation'));
    if (!this.grants.has(permission(access, key, action)) ||
        !this.grants.has(permission(access, key, 'retain')) ||
        this.archived.has(pinKey(scope.graph)) || this.identity.agents.get(scope.owner)?.state === 'archived' ||
        !this.funding.has(allocation) || !funded) denied();
    if (intent.origin === 'policy') {
      if (action !== 'terminate' && !(activity.state === 'terminated' && action === 'settle')) {
        policyIntent(access, intent, this.ledger.get(intent, activity));
      }
    } else {
      const { subject } = intent;
      if (!grant || !subject.namespace) denied();
      const facts = this.observations.get(grant) ?? denied();
      const material = this.submissionMaterial({ ...subject, namespace: subject.namespace }) ?? denied();
      checkRetention(intent, facts, material);
    }
    return {
      activity, profile: disposition ? this.historicalProfile(activity) : this.profile(access, receipt),
      outputs: this.outputs(access, receipt),
      now: this.policy.now(), results: this.results,
    };
  }

  claim(proposal: Proposal): Admission;
  claim(access: Access, receipt: Receipt): Step | undefined;
  claim(access: Access | Proposal, receipt?: Receipt) {
    if ('proposal' in access) return super.claim(access);
    if (!receipt) denied();
    const work = this.work(access, receipt);
    const step = claimStep(work, access);
    if (!step) return;
    const { activity } = work;
    const pending = activity.steps[step.ordinal];
    activity.steps[step.ordinal] = { ...pending, ...structuredClone(step) };
    activity.version = step.fence;
    activity.state = 'forming';
    return step;
  }

  publish(access: Access, step: Step, outputs: readonly Output[], cost: number) {
    const work = this.work(access, { request: step.request });
    const { recovered, group, at } = checkPublication(work, access, step, { outputs, cost });
    const { activity, now } = work;
    const pending = activity.steps[step.ordinal]!;
    if (!recovered && cost) {
      this.invocations.push(step.id);
      if (this.formationFault === 'unknown') {
        this.formationFault = undefined;
        pending.at = now;
        pending.uncertain = true;
        activity.version++;
        denied();
      }
    }
    const history = this.written.get(step.request) ?? [];
    this.written.set(step.request, [...history, ...group]);
    this.indexEntries(step.request, group);
    activity.formedAt ??= at;
    activity.steps[step.ordinal] = { ...structuredClone(step), cost };
    activity.version++;
    if (this.formationFault === 'after') {
      this.formationFault = undefined;
      denied();
    }
  }

  repair(access: Access, receipt: Receipt, ordinal: number) {
    const work = this.work(access, receipt);
    const { activity } = work;
    if (!this.grants.has(permission(access, activity.intent.key, 'repair'))) denied();
    const history = this.written.get(receipt.request) ?? denied();
    const { outputRevisions, group } = repairGroup(work, ordinal, history);
    history.push(...group);
    this.indexEntries(receipt.request, group);
    activity.outputRevisions = outputRevisions;
    activity.version++;
  }

  private reviews = new Map<string, VerificationHistory>();
  verificationFault?: 'verdict' | 'settlement';
  beforeVerdictCommit?: () => void;

  verification(access: Access, receipt: Receipt) {
    const { intent } = this.readable(access, receipt);
    const records = this.reviews.get(receipt.request) ?? { manifests: [], verdicts: [] };
    const { subject } = intent;
    const material = intent.origin === 'deliberate' && subject.namespace &&
      this.submissionMaterial({ ...subject, namespace: subject.namespace });
    const sourceDigest = material ? createHash('sha256').update(material.text).digest('hex') : undefined;
    return { ...structuredClone(records), now: this.policy.now(), sourceDigest };
  }

  private conditional(access: Access, receipt: Receipt, version: number, action: Permission) {
    const work = this.work(access, receipt, action);
    if (work.activity.version !== version) denied();
    return { ...work, history: this.verification(access, receipt) };
  }

  recordManifest(access: Access, manifest: Manifest, version: number) {
    const review = this.conditional(access, manifest.activity, version, 'verify');
    const expected = manifestFor(review, access);
    if (!isDeepStrictEqual(manifest, expected)) denied();
    const { activity, history } = review;
    if (history.manifests.at(-1)?.version !== manifest.version) {
      history.manifests.push(structuredClone(expected));
      this.reviews.set(activity.receipt.request, history);
      activity.version++;
    }
    return structuredClone(expected);
  }

  recordVerdict(access: Access, verdict: Verdict, version: number) {
    this.beforeVerdictCommit?.();
    const review = this.conditional(access, verdict.activity, version, 'verify');
    const expected = verdictFor(review, access);
    if (!isDeepStrictEqual(verdict, expected)) denied();
    const { activity, history } = review;
    if (history.verdicts.at(-1)?.manifest !== verdict.manifest) {
      history.verdicts.push(structuredClone(expected));
      this.reviews.set(activity.receipt.request, history);
      if (expected.result === 'verified') {
        const { subjectRecord } = review.profile;
        if (subjectRecord) this.verifiedSubjects.set(activity.receipt.request, structuredClone(subjectRecord));
        activity.state = 'verified';
      }
      activity.version++;
      if (this.verificationFault === 'verdict') {
        this.verificationFault = undefined;
        denied();
      }
    }
    return structuredClone(expected);
  }

  terminate(access: Access, receipt: Receipt, version: number) {
    const { activity, history, now } = this.conditional(access, receipt, version, 'terminate');
    const disputed = this.ledger.disputed(activity);
    checkTermination(activity, disputed);
    if (disputed) this.ledger.resolve(activity, access, now, 'terminate');
    cancelUndispatched(activity);
    history.termination = { authority: structuredClone(access), at: now };
    this.reviews.set(receipt.request, history);
    activity.state = 'terminated';
    activity.version++;
  }

  settle(access: Access, receipt: Receipt, version: number) {
    const review = this.conditional(access, receipt, version, 'settle');
    const { activity, history, now } = review;
    if (history.settlement) return true;
    const { charged, steps } = prepareSettlement(review);
    history.settlement = { charged, authority: structuredClone(access), at: now };
    this.policy.settle(access.context, activity.chain, receipt.request, activity.ceiling, charged, 'formation');
    this.reviews.set(receipt.request, history);
    activity.steps = steps;
    activity.version++;
    if (this.verificationFault === 'settlement') {
      this.verificationFault = undefined;
      denied();
    }
    return true;
  }

  commit(access: Access, intent: Intent, ticket?: Ticket): Receipt {
    try {
      return this.publishAcceptance(structuredClone(access), structuredClone(intent), ticket);
    } catch {
      denied();
    }
  }

  private publishAcceptance(access: Access, proposed: Intent, ticket?: Ticket): Receipt {
    const { key } = proposed;
    let intent: Intent;
    let authority: string;
    let grant = key;
    let apply: (() => void) | undefined;
    if (ticket) {
      const pending = this.dispatched.get(ticket);
      if (!pending) denied();
      const current = this.observation(pending.handle, pending.input, pending.signal);
      if (!isDeepStrictEqual(access, current.access) || !isDeepStrictEqual(proposed, current.intent)) denied();
      intent = current.intent;
      authority = current.facts.authority;
      grant = current.grant;
      apply = this.prepareCompletion(ticket, { cost: 1 });
    } else {
      if (proposed.origin !== 'policy' || !this.grants.has(permission(access, key, 'inspect')) ||
          !this.grants.has(permission(access, key, 'accept'))) denied();
      const accepted = this.groups.get(proposed.group);
      const prior = accepted && this.activities.get(accepted.request);
      const facts = this.ledger.get(proposed, prior);
      intent = policyIntent(access, proposed, facts);
      intent = checkAssignment(this, access, intent, facts, this.activities.values(), prior);
      authority = facts.authority;
    }
    const occupied = this.groups.get(intent.group);
    const previous = occupied && this.activities.get(occupied.request);
    const requirements = attachRequirements(intent, previous);
    if (previous) {
      if (requirements.length !== previous.requirements.length) {
        previous.requirements = requirements;
        previous.version++;
      }
      return { ...previous.receipt };
    }

    const { context, programme } = access;
    const { ceiling } = intent.procedure;
    const allocation = ticket ? observationAllocation(grant, intent) : intent.binding;
    const chain = this.funding.has(allocation) &&
      this.policy.fundingChain(context, programme, intent.funding.payer);
    const receipt = { request: randomUUID() };
    const activity: Activity = {
      receipt, intent, requirements, acceptedAt: this.policy.now(), version: 1,
      chain: chain || [], ceiling, state: 'accepted', steps: [],
    };
    if (this.acceptanceFault === 'before') {
      this.acceptanceFault = undefined;
      denied();
    }
    if (!chain || !this.policy.reserve(context, chain, receipt.request, ceiling, 'formation')) {
      if (!ticket) {
        this.shortfalls.set(key, fundingGaps(intent, authority));
        this.reconciliation.track(intent.occurrence);
      }
      denied();
    }
    if (ticket && apply) {
      apply();
      this.submissions.set(key, { ticket, grant, receipt });
    }
    this.activities.set(receipt.request, activity);
    this.operations.set(key, receipt);
    this.groups.set(intent.group, receipt);
    this.shortfalls.delete(key);
    this.reconciliation.accepted(activity);
    if (ticket && this.clients && access.context === 'orders' && access.programme === 'Orders') {
      grantProcessing(this, this.clients, intent);
    }
    if (this.acceptanceFault === 'after') {
      this.acceptanceFault = undefined;
      denied();
    }
    return { ...receipt };
  }
}

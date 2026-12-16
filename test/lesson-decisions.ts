import assert from 'node:assert/strict';
import type { Access, Pin } from '../src/memory/policy.ts';
import { pinKey } from '../src/memory/policy.ts';
import { assess as assessProof, type Requirement } from '../src/retrieval/attention.ts';
import type { Basis, ScopePage } from '../src/retrieval/basis.ts';
import type { Adoption } from '../src/lessons/adoption.ts';
import type { Certification, CertifiedReview, DecisionGrant, Disposition, Method } from '../src/lessons/certification.ts';
import { challenge, recordUse, type Challenge, type ReviewObligation } from '../src/lessons/impact.ts';
import type { Operation } from '../src/lessons/operations.ts';
import type { Use } from '../src/lessons/records.ts';
import { adoptionScenario, example } from './lesson-fixture.ts';

export type BillingDecisions = ReturnType<typeof fixture>;

export function billingDecisions(level: Adoption['level'] = 'mandatory', allowAlternative = true): BillingDecisions {
  return fixture(level, allowAlternative);
}

export type ActiveBilling = { scenario: ReturnType<typeof adoptionScenario>; appointment: string; graph: Pin };
export function fixture(level: Adoption['level'], allowAlternative: boolean, active?: ActiveBilling) {
  const { store, pin, decide, analyst: initial } = active?.scenario ?? adoptionScenario();
  const analyst = { ...initial, level };
  const { first } = example();
  if (!active) assert.equal(decide(analyst).kind, 'committed');
  const billing = pin('Duty', 'billing-dependency-integrity');
  const orders = pin('Duty', 'orders-plan');
  const earlier = pin('ImpactReviewObligation', 'earlier-mapping-review');
  const subject = pin('Mapping', 'billing-ledger');
  const graph = active?.graph ?? pin('Graph', 'billing-work');
  const decisionGraph = pin('Graph', 'billing-decisions');
  const privateGraph = pin('Graph', 'restricted-assurance');
  const protectedWork = pin('Graph', 'protected-work');
  const originalAuthority = pin('Mandate', 'original-billing-assignment');
  const certAuthority = pin('Mandate', 'certify-billing');
  const dispositionAuthority = pin('Mandate', 'close-billing');
  const reviewAuthority = pin('Mandate', 'assess-billing-finding');
  const protectedAuthority = pin('Mandate', 'protected-assurance');
  const exceptionAuthority = pin('Mandate', 'approve-billing-exception');
  const policy = pin('Policy', 'billing-assurance');
  const criterion = pin('Criterion', 'dependency-integrity');
  const historyPolicy = pin('Policy', 'earlier-assurance');
  const historyContract = pin('Contract', 'settlements-readers');
  const originalFinding = pin('Finding', 'provisional-billing-alias-match');
  const earlierWork = pin('Finding', 'historic-alias-confirmed');
  const ordersScope = pin('Scope', 'orders-changes');
  const billingScope = pin('Scope', 'billing-mapping');
  const dependencyScope = pin('Scope', 'ledger-readers');
  const privateScope = pin('Scope', 'private-billing-review');
  const alias = pin('Source', 'orderNumber-alias');
  const contract = pin('Contract', 'authoritative-ledger-readers');
  const counter = pin('Source', 'second-namespace');
  const restricted = pin('Source', 'protected-briefing');
  const correction = pin('Challenge', 'namespace-ambiguity');
  const earlierTrigger = pin('Challenge', 'earlier-mapping');
  const assignmentPin = pin('Assignment', 'authorise-earlier-review');
  const base: Access = { context: graph.context, programme: 'billing', purpose: analyst.purpose,
    actor: 'Billing analyst', recipient: active?.appointment ?? 'Billing appointment' };
  const certifier = { ...base, actor: 'Certification officer', recipient: 'Billing certifier' };
  const secretariat = { ...base, actor: 'Secretariat', recipient: 'Billing dispositions' };
  const period = { from: 1, until: 90 };
  let now = 20;
  let visibleCollection = 1;
  let protectedCollection = 1;
  let corrected = false;
  let protectedCorrection = false;
  let ordersCollection = 1;
  const submissions: { op: Operation<Certification>; at: number; evidence: Pin[]; independent: string }[] = [];

  function seed(tag: string, target: Pin, payload: unknown, issuer: string, authority: Pin, where: Pin, at: number) {
    store.seed({ tag, pin: target, graph: where, payload, issuer, authority, effectiveAt: at, recordedAt: at });
  }

  function proofRule(method: Method) {
    return {
      id: 'check-reader-' + method, revision: 'r1',
      material: method === 'contract-trace' ? contract : alias, level: 'source' as const, passage: 'Ledger reader',
    };
  }

  function seedPolicy() {
    seed('certification-policy', policy, { purpose: base.purpose, criterion, visibleScopes: [billingScope, dependencyScope],
      protectedScopes: [privateScope], proofs: { 'alias-check': proofRule('alias-check'),
        'justified-departure': proofRule('justified-departure'), 'contract-trace': proofRule('contract-trace') },
      ...(allowAlternative ? { trace: { contract } } : {}) },
    'Policy service', originalAuthority, decisionGraph, 1);
  }

  const assignment = { programme: base.programme, purpose: base.purpose, criterion, subject,
    policy, adoption: analyst.pin, analyst: base.actor, appointment: base.recipient, originalFinding };
  seedPolicy();
  seed('certification-duty', billing, assignment, secretariat.actor, originalAuthority, graph, 2);
  const ordersAuthority = pin('Mandate', 'orders-plan-review');
  const ordersGraph = pin('Graph', 'orders-secretariat');
  const ordersPolicy = pin('Policy', 'orders-plan-compatibility');
  const ordersAssignment = { programme: 'orders', purpose: 'Review the Orders plan against Ledger migration history.',
    criterion: pin('Criterion', 'preserve-ledger-readers'), subject: pin('Plan', 'orders'), policy: ordersPolicy,
    analyst: 'Orders Secretariat', appointment: 'Orders Secretariat appointment',
    originalFinding: pin('Finding', 'orders-ledger-alias') };
  seed('plan-review-policy', ordersPolicy, { purpose: ordersAssignment.purpose, criterion: ordersAssignment.criterion,
    visibleScopes: [ordersScope] }, 'Policy service', ordersAuthority, ordersGraph, 1);
  seed('plan-review-duty', orders, ordersAssignment, secretariat.actor, ordersAuthority, ordersGraph, 2);
  seed('source', alias, { text: 'Ledger reader via orderNumber, assuming a unique alias.' }, 'Service', originalAuthority, graph, 5);
  seed('authoritative-contract', contract, { subject,
    text: 'Contract confirms Billing export as the Ledger reader in the Billing namespace.' }, 'Registry', originalAuthority, graph, 5);
  seed('source', restricted, {}, 'Protected reviewer', protectedAuthority, privateGraph, 5);
  if (!active) seed('assertion', first.pin, first, 'Orders analyst', originalAuthority, analyst.graph, 5);
  if (!active) seed('source', counter, {}, 'Service', originalAuthority, graph, 5);
  const review = pin('ImpactReview', 'earlier-mapping-review');
  if (!active) {
    seed('finding', earlierWork, { duty: pin('Duty', 'historic-check'), subject }, base.actor, analyst.conditions.mandate, graph, 9);
    const historicalUse = pin('LessonUse', 'historic-lesson-use');
    seed('lesson-use', historicalUse, {
      actor: base.actor, source: 'agent', work: earlierWork, lesson: analyst.lesson, adoption: analyst.pin,
      evidence: [alias], relationship: 'relied-upon', at: 10, reasons: ['The alias supplied the result.'],
    } satisfies Use, base.actor, analyst.conditions.mandate, graph, 10);
    seed('lesson-challenge', earlierTrigger, { subject: first.pin, counterevidence: [counter],
      scope: { graphs: [graph], purpose: base.purpose }, authority: originalAuthority,
      reasons: ['Review the earlier mapping separately.'], suspend: false }, 'Curator', originalAuthority, graph, 11);
    seed('impact-review', review, { trigger: earlierTrigger, progress: { coverage: 'earlier-mapping', offset: 1, complete: true } },
      'Curator', originalAuthority, privateGraph, 12);
    seed('impact-review-obligation', earlier, { trigger: earlierTrigger, use: historicalUse, review, graph,
      lesson: analyst.lesson, adoption: analyst.pin, work: earlierWork, requirement: criterion,
      successor: 'Billing successor', authority: originalAuthority } satisfies ReviewObligation,
    'Curator', originalAuthority, graph, 12);
    seed('review-duty-assignment', assignmentPin, { ...assignment, duty: earlier, analyst: 'Billing successor',
      appointment: 'Successor appointment', originalFinding: earlierWork }, secretariat.actor, originalAuthority, graph, 13);
    store.setCertificationAssignment(earlier, assignmentPin);
  }

  function operation<T>(target: Pin, payload: T, access: Access, basis: Basis): Operation<T> {
    store.grant(access, access.actor, target);
    store.grantEffect(access, access.actor, target);
    store.setBasis(target, basis);
    return { id: target.name, target, owner: access.actor, payload, basis };
  }

  function grant(authority: Pin, role: DecisionGrant['role'], actor: string, duty: Pin, where: Pin) {
    store.setCertificationGrant(authority, { role, actor, duty, graph: where,
      programme: base.programme, purpose: base.purpose, period });
  }

  function visibleBasis(target: Pin): Basis {
    return { context: base.context, proposal: target, policies: [target.kind === 'Reaffirmation' ? historyPolicy : policy], temporal: 'current',
      stamps: [{ scope: billingScope, collection: 1 }, { scope: dependencyScope, collection: visibleCollection }] };
  }

  function fullBasis(basis: Basis): Basis {
    return { ...basis, stamps: [...basis.stamps, { scope: privateScope, collection: protectedCollection }] };
  }

  function visibleEvidence(target: Pin) {
    if (target.kind === 'Reaffirmation') return [historyContract, counter];
    return [alias, contract, ...(corrected ? [counter] : [])];
  }

  function protectedEvidence(target: Pin) {
    return [...visibleEvidence(target), restricted, ...(protectedCorrection ? [counter] : [])];
  }

  function pages(basis: Basis, members: Pin[]): ScopePage[] {
    return [{ basis, members: members.slice(0, 1), ready: true, next: 'second' },
      { basis, members: members.slice(1), ready: true, cursor: 'second' }];
  }

  function setScopes(target: Pin) {
    const basis = visibleBasis(target);
    const full = fullBasis(basis);
    store.setBasis(target, basis);
    store.setCertificationScope(target, 'visible', { basis, pages: pages(basis, visibleEvidence(target)) });
    store.setCertificationScope(target, 'protected', { basis: full, pages: pages(full, protectedEvidence(target)) });
  }

  function prepare(method: Method, { noProof = false, duty = billing, wrongRule, proofAt }: { noProof?: boolean; duty?: Pin; wrongRule?: 'id' | 'revision' | 'material'; proofAt?: number } = {}): Operation<Certification> {
    const isOriginal = submissions.length === 0;
    const at = isOriginal ? 17 : now;
    const suffix = String(submissions.length + 1);
    const finding = isOriginal ? originalFinding : pin('Finding', 'billing-' + suffix);
    const target = pin('Certification', 'billing-' + suffix);
    const use = pin('LessonUse', 'billing-' + suffix);
    const basis = visibleBasis(target);
    const evidence = method === 'contract-trace' ? [contract] : wrongRule === 'material' ? [alias, contract] : [alias];
    const access = duty === earlier ? { ...base, actor: 'Billing successor', recipient: 'Successor appointment' } : base;
    seed('finding', finding, { duty, basis, subject, purpose: base.purpose, method, appointment: access.recipient,
      attempt: 'attempt-' + suffix, evidence,
      ...(method === 'contract-trace' ? { revises: duty === billing ? originalFinding : earlierWork } : {}) },
    access.actor, analyst.conditions.mandate, graph, at);
    {
      const row: Use = { actor: access.actor, source: 'agent', work: finding, lesson: analyst.lesson, adoption: analyst.pin,
        evidence, relationship: method === 'alias-check' ? 'relied-upon' : 'rejected', at, reasons: ['Checked the Ledger reader.'] };
      store.setUseAdmission(access, use, { actor: access.actor, source: 'agent', graph, authority: analyst.conditions.mandate,
        work: finding, now: at, evidence, cleared: true, delivered: { lesson: analyst.lesson, adoption: analyst.pin } });
      assert.equal(recordUse(store, access, operation(use, row, access, visibleBasis(use))).kind, 'committed');
    }
    const proofs: Pin[] = [];
    if (!noProof && method !== 'exception') {
      const material = wrongRule === 'material' ? contract : evidence[0]!;
      const ref = { ...material, namespace: material.namespace ?? 'lessons' };
      const assurance = method === 'justified-departure' || (method === 'alias-check' && level === 'consider')
        ? 'consideration' : 'inspection';
      const attempt = 'attempt-' + suffix;
      const requirement: Requirement = { ...proofRule(method), material, duty, responsible: access.recipient,
        basis, purpose: base.purpose, operation: 'approve', assurance,
        ...(wrongRule === 'id' && { id: 'other-reader' }), ...(wrongRule === 'revision' && { revision: 'r2' }) };
      const assessment = assessProof(requirement, { actor: access.actor, appointment: access.recipient, attempt,
        deliveries: [{ actor: access.actor, attempt, purpose: access.purpose, ref, pin: material,
          level: 'source', content: 'Ledger reader is identified by the mapping.' }],
        proof: { requirement: requirement.id, revision: requirement.revision, reference: ref, level: 'source',
          passage: 'Ledger reader', observation: 'The source identifies the Ledger reader.',
          significance: 'The mapping can be compared against the declared dependency.',
          disposition: { effect: 'Depart', reason: 'An independent contract identifies the reader.' }, citations: [ref] },
        findings: [],
      });
      assert.ok(assessment.satisfied);
      const proof = { ...pin('Assessment', 'billing-' + suffix), identity: assessment.proofRevision };
      seed('lesson-assessment', proof, assessment, access.actor, analyst.conditions.mandate, graph, proofAt ?? at);
      proofs.push(proof);
    }
    return submit(method, duty, finding, target, use, evidence, proofs, basis, at);
  }

  function submit(method: Method, duty: Pin, finding: Pin, target: Pin, use: Pin, evidence: Pin[],
    proofs: Pin[], basis: Basis, at: number) {
    const suffix = String(submissions.length + 1);
    now = Math.max(at, now);
    const independent = 'Independent specialist';
    const row: Certification = { duty, finding, method, use, policy: basis.policies[0]!, proofs, basis, review: pin('Review', 'finding-' + suffix),
      ...(method === 'exception' ? { procedure: pin('Exception', 'billing-' + suffix) } : {}) };
    const op = operation(target, row, certifier, basis);
    submissions.push({ op, at, evidence, independent });
    setScopes(target);
    const assurance = { pin: pin('Assurance', 'billing-' + suffix), graph: privateGraph,
      review: pin('Review', 'protected-' + suffix), authority: protectedAuthority, workGraphs: [protectedWork] };
    store.setCertificationAccess(certifier, target, { duty, now, authority: certAuthority, graph: decisionGraph, review: row.review, assurance });
    grant(certAuthority, 'certify', certifier.actor, duty, decisionGraph);
    return op;
  }

  function assess(op: Operation<Certification>, verdict: CertifiedReview['conclusion'] = 'satisfied',
    view: 'both' | 'visible' | 'protected' = 'both', mutate?: (review: CertifiedReview) => CertifiedReview) {
    const { duty, finding, method, review, procedure } = op.payload;
    const { evidence, independent } = submissions.find(row => row.op === op)!;
    const assurance = store.atomic(tx => tx.certification?.admission(certifier, op.target)?.assurance)!;
    function reviewRow(ref: Pin, actor: string, authority: Pin, basis: Basis, members: Pin[]): CertifiedReview {
      const row: CertifiedReview = { pin: ref, actor, mandate: authority, criterion, proposal: op.target, subject: finding,
        evidence: members, basis, duty, purpose: base.purpose, method, period,
        reasons: ['Compared the current evidence against the criterion.'], conclusion: verdict };
      return mutate ? mutate(row) : row;
    }
    if (view !== 'protected') {
      grant(reviewAuthority, 'assess', independent, duty, decisionGraph);
      seed('certification-review', review, reviewRow(review, independent, reviewAuthority, visibleBasis(op.target), visibleEvidence(op.target)),
        independent, reviewAuthority, decisionGraph, now);
      if (procedure) {
        const actor = 'Procedure authority';
        grant(exceptionAuthority, 'approve-exception', actor, duty, decisionGraph);
        seed('procedure-exception', procedure, reviewRow(procedure, actor, exceptionAuthority, visibleBasis(op.target), evidence),
          actor, exceptionAuthority, decisionGraph, now);
      }
    }
    if (view !== 'visible') {
      const actor = 'Protected reviewer';
      grant(protectedAuthority, 'protected-assess', actor, duty, privateGraph);
      seed('certification-review', assurance.review,
        reviewRow(assurance.review, actor, protectedAuthority, fullBasis(visibleBasis(op.target)), protectedEvidence(op.target)),
        actor, protectedAuthority, privateGraph, now);
    }
  }

  function initialProposal() {
    const op = prepare('alias-check');
    assess(op);
    return op;
  }
  let original = active ? undefined : initialProposal();

  function mutate(hidden: boolean, at: number) {
    now = at;
    if (active) seed('source', counter, { text: 'Tax namespace uses orderNumber for an unrelated field.' },
      'Service', originalAuthority, hidden ? protectedWork : graph, now);
    if (hidden) {
      protectedCorrection = true;
      protectedCollection++;
    } else {
      corrected = true;
      visibleCollection++;
    }
    for (const { op } of submissions) {
      setScopes(op.target);
      const grant = store.atomic(tx => tx.certification?.admission(certifier, op.target));
      if (grant) store.setCertificationAccess(certifier, op.target, { ...grant, now });
    }
  }

  function correctNamespace(hidden = false) {
    mutate(hidden, now + 1);
    const where = hidden ? protectedWork : graph;
    const caller = { ...base, actor: 'Curator', recipient: 'Standing curator' };
    const payload: Challenge = { subject: first.pin, counterevidence: [counter],
      scope: { graphs: [where], purpose: base.purpose }, authority: originalAuthority,
      reasons: ['The second namespace reuses the alias for another field.'] };
    store.setChallengeAdmission(caller, correction, { ...payload, graph: where, now, suspend: true });
    assert.equal(challenge(store, caller, operation(correction, payload, caller, visibleBasis(correction))).kind, 'committed');
  }

  function closing(op: Operation<Certification>, duty = op.payload.duty): Operation<Disposition> {
    const target = pin('Disposition', 'close-' + duty.name);
    grant(dispositionAuthority, 'dispose', secretariat.actor, duty, decisionGraph);
    store.setCertificationAccess(secretariat, target, { duty, authority: dispositionAuthority, graph: decisionGraph, now: now + 1 });
    return operation(target, { duty, originalAuthority, qualifyingDecision: op.target,
      disposition: { ref: pinKey(target), actor: secretariat.actor, action: 'close',
        originalDecision: pinKey(originalAuthority) } }, secretariat, visibleBasis(target));
  }

  function workerPlan(method: 'alias-check' | 'contract-trace') {
    const suffix = String(submissions.length + 1);
    const target = pin('Certification', 'billing-' + suffix);
    const finding = method === 'alias-check' ? originalFinding : pin('Finding', 'billing-' + suffix);
    const use = pin('LessonUse', 'billing-' + suffix);
    const basis = visibleBasis(target);
    const requirement: Requirement = { ...proofRule(method), duty: billing, responsible: base.recipient,
      basis, purpose: base.purpose, assurance: 'inspection', operation: 'approve' };
    const evidence = method === 'contract-trace' && corrected ? [contract, counter] : [requirement.material];
    return { target, finding, use, requirement, evidence, basis, method, declaration: pin('Declaration', 'billing-' + suffix) };
  }

  function propose(plan: ReturnType<typeof workerPlan>, proof: Pin, at: number) {
    const { target, finding, use, basis, method, evidence } = plan;
    const op = submit(method, billing, finding, target, use, evidence, [proof], basis, at);
    if (method === 'alias-check') original = op;
    return op;
  }

  function reaffirm(duty: Pin, finding: Pin, use: Pin, proof: Pin, basis: Basis, at: number) {
    return submit('contract-trace', duty, finding, basis.proposal, use, [historyContract], [proof], basis, at);
  }

  return { historyContract, historyPolicy, reaffirm, workerPlan, propose, operation, seed, subject, originalAuthority, criterion, policy, mutate,
    store, pin, get original() { return original ??= initialProposal(); }, base, graph, alias, contract, counter, originalFinding, visibleBasis, certifier, secretariat, billing, orders, earlier, correction, prepare, closing, assess,
    certAuthority, reviewAuthority, protectedAuthority, exceptionAuthority,
    state: (duty: Pin) => store.disposition(duty) ? 'closed' : 'open',
    trace: (duty = billing) => { now += 2; return prepare('contract-trace', { duty }); },
    correctNamespace,
    advanceVisibleEpoch() { visibleCollection++; },
    retainOldProtectedEpoch(op: Operation<Certification>) {
      const basis = fullBasis(visibleBasis(op.target));
      const old = { ...basis, stamps: basis.stamps.map(stamp => stamp.scope === dependencyScope
        ? { ...stamp, collection: stamp.collection - 1 } : stamp) };
      store.setCertificationScope(op.target, 'protected', { basis: old, pages: pages(old, protectedEvidence(op.target)) });
      assess(op, 'satisfied', 'protected', review => ({ ...review, basis: old }));
    },
    occupy(op: Operation<Certification>, view: 'public' | 'protected') {
      const admission = store.atomic(tx => tx.certification?.admission(certifier, op.target))!;
      const destination = view === 'protected' ? admission.assurance! : admission;
      seed('occupied', view === 'protected' ? admission.assurance!.pin : op.target, {}, 'Service',
        destination.authority, destination.graph, now);
    },
    pendingProtectedReview() {
      protectedCollection++;
      setScopes((original ??= initialProposal()).target);
    },
    changeOrders() {
      store.setBasis(orders, { ...visibleBasis(orders), policies: [ordersPolicy], stamps: [{ scope: ordersScope, collection: ++ordersCollection }] });
    },
    holdFinding(op: Operation<Certification>) {
      const target = pin('ImpactReviewObligation', 'review-' + op.target.name);
      seed('impact-review-obligation', target, { trigger: correction, use: op.payload.use, review, graph,
        lesson: analyst.lesson, adoption: analyst.pin, work: op.payload.finding, requirement: criterion,
        successor: base.actor, authority: originalAuthority } satisfies ReviewObligation,
      'Curator', originalAuthority, graph, now);
    },
  };
}

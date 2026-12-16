import assert from 'node:assert/strict';
import { certify, dispose } from '../src/lessons/certification.ts';
import { impact, recordUse, review, type Query, type ReviewBatch } from '../src/lessons/impact.ts';
import type { Use } from '../src/lessons/records.ts';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import { assess, type Requirement } from '../src/retrieval/attention.ts';
import type { BillingDecisions } from './lesson-decisions.ts';
import type { World } from './lesson-appointments.ts';
import { ref } from './lesson-service.ts';

export function history(w: World, b: BillingDecisions, first: 'settlements' | 'returns' = 'settlements') {
  const { analyst } = w.scenario;
  const { pin, store, criterion, historyContract, historyPolicy, originalAuthority, seed } = b;
  const { mandate } = analyst.conditions;
  const graph = pin('Graph', 'earlier-decisions');
  const at = w.policy.now();
  const reader = 'The settlements contract confirms Ledger reader SettlementExport.';
  const subject = pin('Mapping', 'settlements');
  const successor = { ...b.base, actor: 'Billing successor', recipient: 'Successor appointment' };
  const delivered = { lesson: analyst.lesson, adoption: analyst.pin };
  const rule = { id: 'check-settlements', revision: 'r1', material: historyContract,
    level: 'source' as const, passage: 'Ledger reader' };
  const policy = store.read(b.policy)!.payload as object;
  seed('certification-policy', historyPolicy, { ...policy, proofs: { 'contract-trace': rule },
    trace: { contract: historyContract } }, 'Policy service', originalAuthority, graph, at);
  seed('authoritative-contract', historyContract, { subject, text: reader }, 'Registry', originalAuthority, graph, at);

  function link(access: Access, use: Pin, work: Pin, evidence: Pin[], relationship: Use['relationship'],
    reason: string, now: number) {
    const declaration = { actor: access.actor, source: 'agent' as const, work, evidence };
    store.setUseAdmission(access, use, { ...declaration, graph, authority: mandate, delivered, cleared: true, now });
    const row: Use = { ...declaration, ...delivered, relationship, reasons: [reason], at: now };
    assert.equal(recordUse(store, access, b.operation(use, row, access, b.visibleBasis(use))).kind, 'committed');
  }

  function previous(name: string, mapping: Pin, dependent: boolean) {
    const access = { ...b.base, actor: 'Earlier reviewer of ' + name, recipient: name };
    const duty = pin('Duty', name);
    const work = pin('Finding', name);
    const use = pin('LessonUse', name);
    const decision = pin('Decision', name);
    const alias = pin('Source', name);
    seed('source', alias, { subject: mapping, alias: 'orderNumber' }, 'Registry', originalAuthority, graph, at);
    const evidence = [alias];
    if (!dependent) {
      const contract = pin('Contract', name);
      seed('authoritative-contract', contract, { subject: mapping, text: 'Verified Ledger reader ReturnsExport.' },
        'Registry', originalAuthority, graph, at);
      evidence.push(contract);
    }
    const answer = dependent ? 'SettlementExport reads Ledger.' : 'ReturnsExport reads Ledger.';
    seed('finding', work, { duty, subject: mapping, purpose: access.purpose, attempt: name, appointment: name,
      answer, evidence }, access.actor, mandate, graph, at);
    link(access, use, work, evidence, dependent ? 'relied-upon' : 'investigated',
      dependent ? 'The alias supplied the result.' : 'Alias was a lead. The contract established the dependency.', at);
    seed('decision', decision, { finding: work, duty, use, criterion, answer, evidence },
      'Earlier certifier', b.certAuthority, graph, at);
    return { use, work, decision: store.read(decision)! };
  }

  const settlementsFirst = first === 'settlements';
  const returns = pin('Mapping', 'returns');
  const one = previous('record-1', settlementsFirst ? subject : returns, settlementsFirst);
  const two = previous('record-2', settlementsFirst ? returns : subject, !settlementsFirst);
  const [dependent, independent] = settlementsFirst ? [one, two] as const : [two, one] as const;
  const graphs = [analyst.graph, b.graph, graph];

  // Reconcile both pages independently under the protected assessor's own grant.
  function assessPages(curator: Access, proposal: Pin, current: Pin) {
    const proposed = store.read(proposal)!;
    assert.equal(proposed.tag, 'impact-review-proposal');
    const selected = proposed.payload as { query: Query; uses: Pin[]; proof: string };
    assert.equal(proposed.issuer, curator.recipient);
    const confirmed = impact(store, curator, selected.query);
    assert.ok(confirmed.proof && confirmed.proof === selected.proof);
    assert.ok(confirmed.uses.some(item => pinKey(item.pin) === pinKey(dependent.use)));
    assert.deepEqual(selected.uses, [dependent.use]);
    const assessor = { ...b.certifier, actor: 'Impact assessor' };
    const authority = pin('Mandate', 'review-impacts');
    const now = w.policy.now();
    store.setImpactAccess(assessor, w.challenge, { authority, reviewGraph: graph, now, version: '1',
      graphs, protected: true });
    const decisions: ReviewBatch['decisions'][number][] = [];
    const query: Query = { challenge: w.challenge, examined: 2, bytes: 32768, resume: true };
    for (let i = 0; i < 2; i++) {
      const page = impact(store, assessor, query);
      assert.equal(page.state, i ? 'complete' : 'partial');
      assert.ok(page.proof && page.examined === 2);
      const rows = page.uses.map(({ pin: use, use: row }) => {
        if (row.relationship !== 'relied-upon') {
          assert.deepEqual(use, independent.use);
          assert.ok(row.evidence.some(item => store.read(item)?.tag === 'authoritative-contract'));
          return { use, disposition: 'stands' as const, reasons: ['Independent contract verifies ReturnsExport.'] };
        }
        const historic = pinKey(use) === pinKey(selected.uses[0]!);
        if (!historic) assert.deepEqual(use, current);
        const next = historic ? successor.actor : b.base.actor;
        store.setReviewAssignment(w.challenge, use, { graph: historic ? graph : b.graph, requirement: criterion,
          authority: originalAuthority, successor: next });
        return { use, disposition: 'reassess' as const, successor: next, reasons: ['Alias collision affects reliance.'] };
      });
      const target = pin('ImpactReview', 'assess-' + i);
      const batch: ReviewBatch = { query, page: page.proof, authority, decisions: rows };
      assert.equal(review(store, assessor, b.operation(target, batch, assessor, b.visibleBasis(target))).kind, 'committed');
      decisions.push(...(store.read(target)!.payload as ReviewBatch).decisions);
    }
    assert.ok(store.atomic(tx => tx.impact?.reviewProgress(w.challenge)?.complete));
    const pending = store.unresolvedReviews(w.challenge);
    assert.equal(pending.length, 2);
    const obligation = pending.find(row => row.payload.successor === successor.actor)!;
    assert.deepEqual(obligation.payload.use, dependent.use);
    assert.deepEqual(obligation.payload.work, dependent.work);
    const assignment = pin('Assignment', 'settlements-review');
    seed('review-duty-assignment', assignment, { duty: obligation.pin, analyst: successor.actor,
      appointment: successor.recipient, originalFinding: dependent.work, subject, policy: historyPolicy,
      criterion, programme: successor.programme, purpose: successor.purpose, adoption: analyst.pin },
    b.secretariat.actor, originalAuthority, graph, now);
    store.setCertificationAssignment(obligation.pin, assignment);
    return { decisions, obligation };
  }

  function reassess(duty: Pin) {
    const now = w.policy.now();
    const target = pin('Reaffirmation', 'settlements-confirmed');
    const basis = b.visibleBasis(target);
    const work = pin('Finding', 'rechecked-settlements');
    const use = pin('LessonUse', 'rechecked-settlements');
    const { actor, recipient: appointment, purpose } = successor;
    const attempt = 'controlled-settlements-check';
    const material = store.read(historyContract)!;
    const content = (material.payload as { text: string }).text;
    const requirement: Requirement = { ...rule, duty, responsible: appointment, basis, purpose,
      assurance: 'inspection', operation: 'approve' };
    const reference = ref(material.pin);
    const assessment = assess(requirement, { actor, appointment, attempt, findings: [],
      deliveries: [{ actor, attempt, purpose, pin: material.pin, ref: reference, level: rule.level, content }],
      proof: { requirement: rule.id, revision: rule.revision, level: rule.level, passage: rule.passage,
        reference, citations: [reference], observation: content, significance: 'Confirms SettlementExport independently.' } });
    assert.ok(assessment.satisfied);
    const proof = { ...pin('Assessment', attempt), identity: assessment.proofRevision };
    seed('lesson-assessment', proof, assessment, actor, mandate, graph, now);
    seed('finding', work, { duty, basis, purpose, subject, method: 'contract-trace', appointment, attempt,
      evidence: [historyContract], answer: content, revises: dependent.work }, actor, mandate, graph, now);
    link(successor, use, work, [historyContract], 'rejected', 'The contract confirms the original reader.', now);
    const fresh = b.reaffirm(duty, work, use, proof, basis, now);
    b.assess(fresh);
    assert.equal(certify(store, b.certifier, fresh).kind, 'committed');
    assert.equal(b.state(duty), 'open');
    assert.equal(dispose(store, b.secretariat, b.closing(fresh)).kind, 'committed');
    return store.read(target)!;
  }

  return { graphs, assessPages, reassess, prior: [dependent.decision, independent.decision] };
}

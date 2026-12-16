import assert from 'node:assert/strict';
import type { Run } from '../src/execution/admission.ts';
import type { Projection } from '../src/execution/context.ts';
import { executor } from '../src/execution/execute.ts';
import { modelAdapter } from '../src/execution/model.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import { resourceKey, type ResourceRef } from '../src/execution/terms.ts';
import { pinKey } from '../src/memory/policy.ts';
import type { Proof, Requirement } from '../src/retrieval/attention.ts';
import { reconcile, type ScopePage } from '../src/retrieval/basis.ts';
import { decide, determine } from '../src/retrieval/decision.ts';
import type { Command, Packet } from '../src/retrieval/session.ts';
import { decisions } from './retrieval-decisions.ts';
import { orders } from './retrieval-fixture.ts';
import { recollection } from './retrieval-memory.ts';
import type { ReviewFixture } from './retrieval-orders.ts';
import { ScopeStore } from './retrieval-scopes.ts';
import { configure } from './retrieval-session.ts';
import { byTurn } from './scripted-model.ts';

type Turn = (packet: Packet, context: Projection, prompt: string) => object;
const recall = (command: Command) => ({ kind: 'recall', command });
const answer = (answer: string, ...evidence: ResourceRef[]) => ({ kind: 'answer', answer, evidence });
const address = { investigation: 'ledger', id: 'alias' };
const note = 'Check whether earlier migrations kept the alias.';
const earlier = 'Ledger mapping 7';
const current = 'Ledger mapping 8';
const exception = 'Uncovered Ledger consumer';
const oldField = 'orderNumber → alias';
const newField = 'legacy alias retained';
const counterexample = 'bulk export bypasses the alias';
const interim = 'Defer until the Librarian checks the earlier migration.';
const comparison = 'Earlier migration retained orderNumber. This covers only Ledger migration history.';
const approve = 'Recommend approval. The compatibility provision preserves the earlier alias.';
const amend = 'Request amendment. Extend compatibility to bulk export.';

function open(packet: Packet, reason: string, level: 'source' | 'synopsis' = 'source') {
  const offer = packet.offers.find(o => o.reason === reason);
  assert.ok(offer && offer.levels.includes(level), reason);
  return recall({ kind: 'open', offer: offer.id, level });
}

function source(packet: Packet, passage: string) {
  const item = packet.active.find(d => d.level === 'source' && d.content.includes(passage));
  assert.ok(item, passage);
  return item.ref;
}

function initial(context: Projection) {
  const [plan, finding] = context.materials;
  assert.match(plan!.text, /preserve the Ledger alias/);
  assert.match(finding!.text, /orderNumber through the alias in mapping 7/);
  return [plan!.ref, finding!.ref] as const;
}

function proof(packet: Packet, requirement: string, reference: ResourceRef,
  passage?: string, observation?: string, significance?: string, disposition?: Proof['disposition']): Proof {
  const rule = packet.proofs.find(p => p.requirement === requirement);
  assert.ok(rule, requirement);
  const { revision, level } = rule;
  if (rule.assurance === 'consideration') assert.ok(disposition);
  return { requirement, revision, reference, citations: [reference], passage: rule.passage ?? passage,
    observation, significance, disposition, level };
}

function seekHelp(): Turn[] {
  let old: ResourceRef;
  return [
    (packet, context) => {
      initial(context);
      assert.ok(packet.outstanding.includes('compare'));
      assert.equal(packet.active.length, 0);
      return open(packet, earlier, 'synopsis');
    },
    packet => {
      const synopsis = packet.active[0]!;
      assert.equal(synopsis.level, 'synopsis');
      assert.ok(synopsis.qualified && Buffer.byteLength(synopsis.content) < 2048);
      assert.match(synopsis.content, /harmless/);
      assert.match(synopsis.content, /basis has changed/);
      assert.ok(!synopsis.content.includes(oldField));
      return open(packet, earlier);
    },
    packet => {
      old = source(packet, oldField);
      return recall({ kind: 'note', op: { ...address, kind: 'save', text: note, expected: 0 } });
    },
    packet => {
      assert.equal(packet.notes[0]?.text, note);
      return recall({ kind: 'release', ref: old });
    },
    (packet, _, prompt) => {
      assert.ok(!prompt.includes(oldField));
      assert.equal(packet.notes[0]?.text, note);
      const requestId = packet.proofs.find(p => p.assurance === 'comparison')?.requestId;
      assert.ok(requestId && packet.research);
      return recall({ kind: 'research', question: { ...packet.research, requestId,
        question: 'Did the earlier Ledger migration retain compatibility through the alias?' } });
    },
    packet => {
      assert.equal(packet.receipts.length, 1);
      return recall({ kind: 'proof', items: [proof(packet, 'duty', packet.account)] });
    },
    (packet, context) => {
      assert.deepEqual(packet.assessments, [{ satisfied: true }]);
      assert.ok(packet.outstanding.includes('compare'));
      return answer(interim, ...initial(context), old);
    },
  ];
}

function investigate(): Turn[] {
  return [
    (packet, context, prompt) => {
      assert.ok(!prompt.includes(note) && context.task.includes('Did the earlier Ledger migration'));
      assert.ok(packet.offers.some(o => o.reason.includes('Billing')));
      const history = context.materials[0]!;
      assert.equal(history.ref.kind, 'History');
      assert.equal(history.ref.name, 'migration');
      assert.equal(history.ref.revision, '1');
      assert.match(history.text, /Ledger migration retained orderNumber/);
      return recall({ kind: 'proof', items: [proof(packet, 'compare', history.ref, 'orderNumber',
        'Ledger retained the alias.', 'Precedent for compatibility. Billing is unrelated.')] });
    },
    (packet, context) => {
      assert.deepEqual(packet.assessments, [{ satisfied: true }]);
      return answer(comparison, context.materials[0]!.ref);
    },
  ];
}

function recommend(revised: boolean): Turn[] {
  return [
    (packet, context) => {
      initial(context);
      assert.deepEqual(packet.notes, []);
      assert.deepEqual(packet.reports, []);
      assert.equal(packet.outstanding.includes('consumer'), revised);
      // The old note depends on a superseded basis after reconsideration.
      if (revised) return recall({ kind: 'handover', receipt: packet.receipts[0]!.id });
      const [recover] = packet.recoverable;
      assert.ok(recover);
      return recall({ kind: 'note', op: { ...recover, kind: 'recover' } });
    },
    ...(revised ? [] : [(packet: Packet) => {
      assert.equal(packet.notes[0]?.text, note);
      return recall({ kind: 'handover', receipt: packet.receipts[0]!.id });
    }]),
    packet => {
      assert.equal(packet.reports[0]?.answer, comparison);
      assert.deepEqual(packet.reports[0]?.limitations, ['Ledger migration history']);
      return open(packet, earlier);
    },
    packet => open(packet, current),
    ...(revised ? [(packet: Packet) => open(packet, exception)] : []),
    (packet, context) => {
      const [plan, finding] = initial(context);
      const items = [
        proof(packet, 'duty', packet.account),
        proof(packet, 'compare', packet.reports[0]!.finding),
        proof(packet, 'plan', plan, 'preserve', 'Plan keeps alias', 'Covers legacy reads'),
        proof(packet, 'finding', finding, 'mapping 7', 'Ledger used alias', 'Check prior mapping'),
        proof(packet, 'alias', source(packet, oldField), oldField, 'Aliased read', 'Requires compatibility',
          { effect: 'covered', reason: 'Plan retains orderNumber as in the earlier migration.' }),
        proof(packet, 'current', source(packet, newField), newField, 'Alias remains', 'Preserve legacy field'),
      ];
      if (revised) items.push(proof(packet, 'consumer', source(packet, counterexample), counterexample,
        'Bulk export missed', 'Alias alone is insufficient',
        { effect: 'amend', reason: 'Cover bulk export explicitly because it bypasses the alias.' }));
      return recall({ kind: 'proof', items });
    },
    (packet, context) => {
      assert.deepEqual(packet.outstanding, []);
      assert.deepEqual(packet.assessments, Array(revised ? 7 : 6).fill({ satisfied: true }));
      const objection = packet.active.find(d => d.level === 'source' && d.content.includes(counterexample));
      return answer(objection ? amend : approve, ...initial(context), packet.reports[0]!.finding,
        source(packet, oldField), source(packet, newField), ...(objection ? [objection.ref] : []));
    },
  ];
}

// Each attempt owns a fresh executor, provider and supervised process. Only the service survives.
async function perform({ service }: ReviewFixture, run: Run, turns: Turn[]) {
  const packets: Packet[] = [];
  let outputBytes = 0;
  let failure: unknown;
  const steps = turns.map(turn => (prompt: string) => {
    try {
      const context: Projection = JSON.parse(prompt).context;
      const packet = context.recall!;
      packets.push(packet);
      assert.deepEqual(packet.notifications, []);
      assert.deepEqual(packet.brief.obligations, orders().facts.acceptance);
      assert.ok(packet.brief.complete && !packet.gap && !packet.shortfall);
      const result = turn(packet, context, prompt);
      outputBytes = Math.max(outputBytes, Buffer.byteLength(JSON.stringify(result)));
      return result;
    } catch (error) {
      failure = error;
      throw error;
    }
  });
  const provider = byTurn(steps, () => service.policy.setTime(service.policy.now() + 1));
  let worker: ReturnType<typeof launchWorker> | undefined;
  const result = await executor({ service, retrieval: service, now: () => service.policy.now(),
    model: modelAdapter(() => provider), launcher: () => worker = launchWorker() }).run(run);
  if (failure) throw failure; // The provider boundary otherwise hides assertion details.
  assert.equal(result.kind, 'finished');
  assert.ok(worker && (worker.exitCode !== null || worker.signalCode !== null));
  const snapshot = service.inspect(run.actor, run);
  const { start, actions, finish } = snapshot;
  assert.equal(finish?.status, 'succeeded', run.attempt + ' after ' + packets.length + ' turns');
  const promptBytes = provider.doGenerateCalls.map(call => Buffer.byteLength(JSON.stringify(call.prompt)));
  const peak = Math.max(...promptBytes);
  const calls = actions.filter(a => a.kind === 'model').length;
  assert.equal(calls, turns.length);
  assert.equal(promptBytes.length, calls);
  assert.equal(finish.measured, calls * 2);
  assert.equal(finish.charged, finish.measured);
  assert.equal(finish.released, start.reserved - finish.charged);
  assert.deepEqual(service.retrievalShortfalls(run), []);
  const { limits } = start;
  assert.ok(actions.length <= limits.actions && calls <= limits.turns && service.policy.now() < limits.deadline);
  assert.ok(peak <= limits.contextBytes && outputBytes <= limits.outputBytes && finish.charged <= start.reserved);
  assert.deepEqual(actions.filter(a => a.reason === 'search').flatMap(a => a.offered ?? []).map(r => r.name),
    packets[0]!.offers.map(o => o.id));
  assert.deepEqual(actions.flatMap(a => a.claimed ?? []), finish.result.evidence);
  const delivered = actions.flatMap(a => a.delivered ?? []).map(resourceKey);
  assert.ok(finish.result.evidence.every(r => delivered.includes(resourceKey(r))));
  assert.equal(finish.performer, run.appointment);
  assert.ok(!JSON.stringify(snapshot).includes(note));
  const proofs = service.assessments(run);
  const balance = service.policy.balance(run.context, 'root')!;
  assert.deepEqual(service.policy.balance(run.context, 'delegate'), balance);
  return { start, offers: packets[0]!.offers, citations: finish.result.evidence, proofs, balance,
    finding: finish.result.answer, report: packets.at(-1)!.reports[0], promptBytes,
    usage: { actions: actions.length, turns: calls, peak, outputBytes, charged: finish.charged,
      released: finish.released, milliseconds: service.policy.now() - start.startedAt } };
}

export type Trace = Awaited<ReturnType<typeof ledger>>;

export async function ledger(fixture: ReviewFixture, change: 'refutation' | 'billing') {
  const { service, secretariat, librarian, run, childRun, question, plan, history, toSecretariat, toLibrarian } = fixture;
  const { identity, policy } = service;
  const { pins, facts } = orders();
  const { context, programme } = facts;
  const criterion = facts.acceptance[0]!.id;
  identity.seedItem(secretariat.graph, { kind: 'duty', programme, mandate: 'root', owner: secretariat.id,
    reference: criterion, attribution: secretariat.appointmentEvidence, content: 'Check the plan against Ledger.' });
  const scopes = new ScopeStore();
  const store = decisions(service, scopes);
  const access = { ...toSecretariat, purpose: 'decision' };
  for (const action of ['determine', 'decide']) service.allowPin(access, plan, action, true);
  const reserve = { actions: 3, turns: 1, money: 2, bytes: 1024, milliseconds: 2 };
  const reader = { ...toSecretariat, purpose: 'review' };
  const dated = scopes.snapshot('visible');
  const old = await recollection(service, pins.mapping7, oldField + '\nLedger test record • 7'.repeat(570),
    'The migration seems harmless.', earlier);
  const latest = await recollection(service, pins.mapping8, newField, 'Check all consumers.', current);
  const billing = { ...history, identity: 'billing-original', name: 'billing' };
  const unrelated = await recollection(service, billing, 'Billing dropped orderNumber.', 'Different team.',
    'Billing migration with the same alias');
  service.authoriseRead({ ...toLibrarian, purpose: 'review' }, unrelated.receipt);
  for (const recipient of [reader, toLibrarian, toSecretariat]) service.authoriseRead(recipient, old.receipt);
  service.authoriseRead(reader, latest.receipt);
  for (const access of [toLibrarian, toSecretariat]) {
    service.allowPin(access, latest.entry, 'read', true);
  }
  service.allowPin(toSecretariat, unrelated.entry, 'read', true);
  service.allowPin(toSecretariat, billing, 'read', true);
  scopes.mutate('status');
  const rows = [{ ...old, synopsis: { basis: dated, dependencies: old.dependencies } }, latest];

  const common = { duty: pins.duty, responsible: secretariat.id, operation: 'recommend', level: 'source',
    purpose: 'initial', basis: scopes.snapshot('visible') } as const;
  service.seedRequirement({ ...common, id: 'compare', assurance: 'comparison', material: history,
    requestId: question.requestId, revision: 'r9' });
  function configureReview(request: Run, revision: string, extra?: typeof old) {
    const basis = scopes.snapshot('visible');
    const base = { ...common, revision, basis, assurance: 'inspection' } as const;
    const required: Requirement[] = [
      { ...base, id: 'duty', material: pins.duty, assurance: 'awareness', level: 'awareness', purpose: 'account' },
      { ...base, id: 'plan', material: plan },
      { ...base, id: 'finding', material: pins.finding },
      { ...base, id: 'alias', material: pins.mapping7, purpose: 'review', assurance: 'consideration' },
      { ...base, id: 'current', material: pins.mapping8, purpose: 'review' },
    ];
    if (extra) required.push({ ...base, id: 'consumer', material: extra.target, purpose: 'review',
      assurance: 'consideration', passage: counterexample });
    for (const requirement of required) service.seedRequirement(requirement);
    configure(service, request, plan, extra ? [...rows, extra] : rows, { basis, reserve, withoutAcceptanceMemory: true });
  }

  const first = run('first');
  configureReview(first, 'r12');
  const interimReview = await perform(fixture, first, seekHelp());
  assert.equal(interimReview.finding, interim);
  assert.ok(interimReview.promptBytes[3]! > interimReview.promptBytes[4]!);
  assert.equal(interimReview.balance.held, 52);
  const receipts = service.researchReceipts();
  assert.equal(receipts.length, 1);
  const research = childRun(receipts[0]!);
  configure(service, research, history, [unrelated], { basis: common.basis, reserve, withoutAcceptanceMemory: true,
    operations: ['search', 'open', 'release', 'proof'] });
  const investigation = await perform(fixture, research, investigate());
  assert.equal(investigation.finding, comparison);
  assert.equal(investigation.balance.held, 40);
  assert.equal(policy.balance(context, research.commission)?.held, 0);
  const attempts = [interimReview, investigation];
  assert.notEqual(investigation.start.appointment, interimReview.start.appointment);
  assert.notEqual(investigation.start.commission, interimReview.start.commission);

  async function evaluate(request: Run, revision: string, extra?: typeof old) {
    configureReview(request, revision, extra);
    const review = await perform(fixture, request, recommend(!!extra));
    attempts.push(review);
    assert.equal(review.report?.request, question.requestId);
    assert.equal(review.report?.performer, librarian.id);
    assert.deepEqual(review.report?.citations, investigation.citations);
    assert.equal(review.proofs.find(a => a.comparison)?.comparison?.proofRevision, investigation.proofs[0]!.proofRevision);
    for (const assessment of review.proofs) {
      assert.equal(assessment.attempt, request.attempt);
      if (assessment.requirement.assurance !== 'awareness') {
        assert.ok(review.citations.some(r => resourceKey(r) === resourceKey(assessment.proof.reference)));
      }
    }
    assert.equal(review.finding, extra ? amend : approve);
    const snapshot = service.inspect(request.actor, request);
    const determination = determine(store, access, snapshot, { proposal: plan, criterion,
      recommendation: review.finding === approve ? 'approve' : 'amendment',
      proofs: review.proofs.map(a => a.proofRevision) });
    assert.equal(determination.kind, 'determination');
    assert.deepEqual(determination.cited, review.citations);
    return { id: 'decision-' + request.attempt, determination, expected: determination.basis };
  }

  const original = await evaluate(run('second'), 'r12');
  assert.equal(attempts.at(-1)!.balance.held, 20);
  store.review(original.determination, 'independent', 'satisfied');
  store.review(original.determination, 'protected', 'satisfied');
  // Prepare the new source before committing the indexed relationship.
  const extra = change === 'refutation' ? await recollection(service, scopes.refutation,
    counterexample, 'Uncovered consumer.', exception) : undefined;
  // Ordered write barrier. Neither the research result nor this mutation sends a notification.
  if (change === 'billing') service.seedMaterial({ ref: { ...billing, revision: '2' },
    text: 'Billing no longer uses the alias.', sensitivity: 'public', locations: ['AU'] }, false, billing.identity);
  scopes.mutate(change);
  const result = decide(store, access, original);
  if (result.kind === 'stale') {
    assert.deepEqual(store.audit().decisions, []);
    const basis = scopes.snapshot('visible');
    const pages: ScopePage[] = [];
    do { pages.push(scopes.page('visible', pages.at(-1)?.next)); } while (pages.at(-1)?.next);
    const check = reconcile(pages, basis);
    assert.equal(check.kind, 'complete');
    assert.ok(extra && check.members.some(m => pinKey(m) === pinKey(extra.target)));
    service.authoriseRead(reader, extra.receipt);
    service.allowPin({ ...reader, purpose: 'attention' }, extra.target, 'read', true);
    const fresh = await evaluate(run('third'), 'r37', extra);
    assert.notEqual(fresh.determination.id, original.determination.id);
    assert.notDeepEqual(fresh.expected, original.expected);
    assert.equal(decide(store, access, fresh).kind, 'amendment');
  } else {
    assert.equal(result.kind, 'approved');
    assert.deepEqual(decide(store, access, original), result);
    const { commission } = first;
    const cancellation = { ref: 'cancel-final-start', actor: programme, target: secretariat.id, programme,
      commission, mandate: 'root', status: 'cancelled' as const };
    identity.recordOutcome(context, cancellation);
    assert.ok(policy.releaseEarmarks(context, commission, cancellation.ref));
  }

  const audit = store.audit();
  assert.equal(audit.determinations.length, attempts.length - 2);
  assert.equal(audit.attempts.length, audit.determinations.length);
  assert.equal(service.attemptsUsed(first), attempts.length - 1);
  assert.equal(service.attemptsUsed(research), 1);
  assert.deepEqual(audit.determinations[0], original.determination);
  assert.deepEqual(audit.attempts[0]?.outcome, result);
  assert.equal(audit.decisions.length, 1);
  const balance = policy.balance(context, 'root')!;
  assert.equal(balance.spent, attempts.reduce((sum, a) => sum + a.usage.charged, 0));
  assert.equal(balance.held, 0);
  assert.equal(policy.balance(context, first.commission)?.held, 0);
  assert.equal(policy.balance(context, research.commission)?.spent, investigation.usage.charged);
  assert.equal(policy.balance(context, first.commission)?.spent, balance.spent - investigation.usage.charged);
  assert.equal(balance.available, 80 - balance.spent);
  assert.deepEqual(policy.balance(context, 'delegate'), balance);
  const duty = (await identity.closure(secretariat.id)).duties.find(d => d.duty === criterion);
  assert.ok(duty);
  const dispositions = attempts.flatMap(a => a.proofs.filter(p => p.proof.disposition));
  return {
    attempts, dispositions, balance, receipts, requestIds: attempts.flatMap(a => a.report ? [a.report.request] : []),
    performers: attempts.map(({ start }) => start.performer === secretariat.id ? 'Secretariat' :
      start.performer === librarian.id ? 'Librarian' : 'Unknown'),
    determinations: audit.determinations, outcomes: audit.attempts.map(a => a.outcome.kind), decisions: audit.decisions,
    approvals: audit.decisions.filter(d => d.kind === 'approved').length,
    dutyOpen: duty.disposition === undefined,
    refutationConsidered: dispositions.some(p => pinKey(p.requirement.material) === pinKey(scopes.refutation) &&
      p.proof.disposition?.effect === 'amend' && p.proof.passage === counterexample),
    outstandingResearchHolds: policy.balance(context, research.commission)!.held,
  };
}

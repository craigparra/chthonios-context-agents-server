import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Projection } from '../src/execution/context.ts';
import { executor } from '../src/execution/execute.ts';
import { modelAdapter } from '../src/execution/model.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import { resourceKey } from '../src/execution/terms.ts';
import type { Appointment } from '../src/identity.ts';
import { finishLessonUse } from '../src/lessons/actions.ts';
import { adopt, type Adoption } from '../src/lessons/adoption.ts';
import { certify, dispose } from '../src/lessons/certification.ts';
import { origins } from '../src/lessons/contributions.ts';
import { guidance } from '../src/lessons/disclosure.ts';
import type { Contribution, Lesson } from '../src/lessons/records.ts';
import type { Pin } from '../src/memory/policy.ts';
import type { Packet } from '../src/retrieval/session.ts';
import { lessonAppointments, type World } from './lesson-appointments.ts';
import type { BillingDecisions } from './lesson-decisions.ts';
import { history } from './lesson-history.ts';
import * as scripts from './lesson-scripts.ts';
import { ref } from './lesson-service.ts';
import { byTurn } from './scripted-model.ts';

type Job = ReturnType<World['prepare']>;
type Change = 'namespace' | 'unrelated' | 'unavailable' | 'insufficient' | 'review-open';

async function perform(world: World, job: Job, turns: scripts.Turn[]) {
  const { service, policy, store } = world;
  const { run } = job;
  const packets: Packet[] = [];
  const prompts: string[] = [];
  const replies: object[] = [];
  const clock: number[] = [];
  let outputBytes = 0;
  let failure: unknown;
  const steps = turns.map(turn => (prompt: string) => {
    try {
      const context: Projection = JSON.parse(prompt).context;
      const packet = context.recall!;
      packets.push(packet);
      prompts.push(prompt);
      assert.deepEqual(packet.notifications, []);
      assert.ok(packet.brief.complete && !packet.shortfall && !packet.gap);
      if (run.attempt !== 'contribute') assert.ok(!prompt.includes(scripts.privateNote));
      if (job.access.programme === 'billing' && job.access.actor !== 'Curator') {
        assert.doesNotMatch(prompt, /mapping-7|alias-found-reader|first-reader|Orders analyst|Orders-reviewer/);
      }
      const result = turn(context, packet);
      replies.push(result);
      outputBytes = Math.max(outputBytes, Buffer.byteLength(JSON.stringify(result)));
      return result;
    } catch (error) {
      failure = error;
      throw error;
    }
  });
  const count = store.effectCount();
  const provider = byTurn(steps, () => { policy.setTime(policy.now() + 1); clock.push(policy.now()); });
  let worker: ReturnType<typeof launchWorker> | undefined;
  const result = await executor({ service, retrieval: service, now: () => policy.now(),
    model: modelAdapter(() => provider), launcher: () => worker = launchWorker() }).run(run);
  if (failure) throw failure;
  assert.equal(result.kind, 'finished');
  assert.ok(worker && (worker.exitCode !== null || worker.signalCode !== null));
  const snapshot = service.inspect(run.actor, run);
  const { start, actions, finish } = snapshot;
  assert.equal(finish?.status, 'succeeded', run.attempt + ' ' + JSON.stringify(finish));
  assert.equal(start.performer, run.appointment);
  assert.equal(finish.performer, start.performer);
  const peak = Math.max(...provider.doGenerateCalls.map(call => Buffer.byteLength(JSON.stringify(call.prompt))));
  const calls = actions.filter(a => a.kind === 'model').length;
  const { limits } = start;
  assert.equal(calls, turns.length);
  assert.equal(calls, prompts.length);
  assert.ok(actions.length <= limits.actions && calls <= limits.turns && policy.now() < limits.deadline);
  assert.ok(peak <= limits.contextBytes && outputBytes <= limits.outputBytes);
  assert.equal(finish.measured, calls * 2);
  assert.equal(finish.charged, finish.measured);
  assert.equal(finish.released, start.reserved - finish.charged);
  assert.ok(finish.released >= 0);
  assert.deepEqual(service.retrievalShortfalls(run), []);
  assert.ok(actions.every(a => !a.pending && !a.failure));
  const delivered = actions.flatMap(a => a.delivered ?? []);
  assert.deepEqual(actions.flatMap(a => a.claimed ?? []), finish.result.evidence);
  for (const citation of finish.result.evidence) assert.ok(delivered.some(r => resourceKey(citation) === resourceKey(r)));
  const effects = [...new Set(packets.flatMap(p => p.lesson?.receipt?.id ?? []))];
  assert.equal(store.effectCount() - count, effects.length);
  return { ...snapshot, finish, delivered, effects, prompts, packets, replies, clock, proofs: service.assessments(run),
    graph: job.workGraph.name, usage: { peak, outputBytes, calls, actions: actions.length,
      charged: finish.charged, released: finish.released, milliseconds: policy.now() - start.startedAt } };
}

type Attempt = Awaited<ReturnType<typeof perform>>;
function material(world: World, pin: Pin) {
  return { pin, text: JSON.stringify(world.store.read(pin)!.payload) };
}

async function learn(w: World, attempts: Attempt[]) {
  const { service, store, data } = w;
  const first = await w.appoint('first');
  const { analyst, decide } = w.scenario;
  const firstJob = w.prepare(first, 'contribute', { task: 'Inspect mapping 7 and share the confirmed reader.',
    materials: [{ pin: data.mapping7, text: 'Mapping 7 routes orderNumber to the Ledger export.' },
      { pin: data.first.pin, text: 'The export is an indirect Ledger reader.' }],
    commands: [{ action: 'contribute', target: w.first, references: [data.first.pin] }] });

  // Lose the first response between the durable effect and broker publication.
  const submit = service.lesson.bind(service);
  let lost: string | undefined;
  service.lesson = (handle, request) => {
    const card = submit(handle, request);
    if (lost || !card.receipt) return card;
    assert.equal(store.read(w.first)?.tag, 'contribution');
    lost = card.receipt.id;
    const { receipt, ...without } = card;
    return without;
  };
  const recovered = await perform(w, firstJob, scripts.contribute).finally(() => { service.lesson = submit; });
  attempts.push(recovered);
  assert.ok(lost);
  assert.deepEqual(recovered.effects, [lost]);
  assert.equal(store.effectCount(), 1);
  const requests = recovered.actions.filter(a => a.reason === 'lesson');
  assert.deepEqual(requests.map(a => a.digests?.length ?? 0), [0, 1]);
  assert.equal((await w.retire(first)).state, 'archived');

  const second = await w.appoint('second');
  const corroboration = w.prepare(second, 'corroborate', { task: 'Inspect the separate mapping and derived report.',
    materials: [{ pin: data.secondMapping, text: 'The reconciliation service consumes orderNumber via Ledger.' },
      { pin: data.second.pin, text: 'Reconciliation is a second indirect reader.' },
      { pin: data.derivativeReport, text: 'Report from mapping 7 repeats the orderNumber export.' },
      { pin: data.derivative.pin, text: 'The report describes the first reader.' }],
    commands: [{ action: 'contribute', target: w.second, references: [data.second.pin] },
      { action: 'contribute', target: w.copy, references: [data.derivative.pin] }] });
  attempts.push(await perform(w, corroboration, scripts.corroborate));
  assert.equal((await w.retire(second)).state, 'archived');
  assert.equal(first.classGraph, second.classGraph);
  assert.ok([...w.identity.agents.values()].filter(a => a.classGraph === first.classGraph).every(a => a.state === 'archived'));
  const contributions = [w.first, w.second, w.copy];
  const rows = contributions.map(p => {
    const entry = store.read(p)!;
    assert.equal(entry.tag, 'contribution');
    assert.equal(entry.graph.name, first.classGraph);
    assert.ok(!JSON.stringify(entry).includes(scripts.privateNote));
    return entry.payload as Contribution;
  });
  const provenance = origins(rows);
  assert.deepEqual(provenance.unknown, []);
  assert.deepEqual(provenance.independent, [data.first.origins[0], data.second.origins[0]]);
  const curator = await w.appoint('curator');
  const synthesis = w.prepare(curator, 'synthesise', { task: 'Compare origins and propose a bounded technique.',
    materials: contributions.map(p => material(w, p)),
    commands: [{ action: 'propose', target: data.l1.pin, references: contributions }] });
  attempts.push(await perform(w, synthesis, scripts.synthesise));
  assert.deepEqual(store.read(data.l1.pin)?.payload, { ...data.l1, supports: contributions } satisfies Lesson);
  assert.deepEqual(store.activeAdoptions(), []);
  const adoption = { ...analyst, period: { ...analyst.period, from: w.policy.now() } };
  assert.equal(decide({ payload: adoption, determination: { evidence: contributions,
    reasons: ['Two independent mappings support this technique where aliases are unique.'] } }).kind, 'committed');
  const agent = await w.appoint('billing');
  assert.equal(agent.classGraph, first.classGraph);
  return { contributions, adoption, origins: provenance.independent, curator, agent };
}

async function finding(w: World, b: BillingDecisions, agent: Appointment, attempts: Attempt[],
  method: 'alias-check' | 'contract-trace') {
  const { analyst } = w.scenario;
  const { service, store, policy } = w;
  const plan = b.workerPlan(method);
  const { finding, use, requirement, declaration, basis, evidence } = plan;
  const authority = analyst.conditions.mandate;
  const alias = method === 'alias-check';
  const materials = evidence.map(pin => ({ pin, text: (store.read(pin)!.payload as { text: string }).text }));
  const suspended = store.atomic(tx => tx.adoptionHead?.(analyst)?.suspended);
  const task = suspended ? 'Alias reliance is suspended. Trace the Billing contract.' : 'Check the Billing alias.';
  const job = w.prepare(agent, method, { task,
    work: finding, duty: b.billing, authority, adoptions: [analyst.pin], materials,
    commands: [{ action: 'use', target: declaration, references: [...evidence, analyst.pin, analyst.lesson] }] });
  const admission = { actor: b.base.actor, source: 'agent' as const, work: finding, graph: b.graph,
    authority, evidence, cleared: !suspended, delivered: { lesson: analyst.lesson, adoption: analyst.pin } };
  store.setUseAdmission(b.base, declaration, { ...admission, now: policy.now() });
  service.seedRequirement(requirement);
  const result = await perform(w, job, scripts.inspect);
  attempts.push(result);
  const { start, finish, proofs } = result;
  assert.deepEqual(finish.result.evidence, evidence.map(ref));
  assert.equal(proofs.length, 1);
  const [assessment] = proofs;
  assert.deepEqual(assessment!.requirement, requirement);
  const proof = { ...b.pin('Assessment', start.attempt), identity: assessment!.proofRevision };
  const at = policy.now();
  b.seed('lesson-assessment', proof, assessment, start.actor, authority, b.graph, at);
  b.seed('finding', finding, { duty: b.billing, basis, subject: b.subject, purpose: b.base.purpose, method,
    appointment: start.appointment, attempt: start.attempt, evidence, answer: finish.result.answer,
    ...(!alias && { revises: b.originalFinding }) }, start.actor, authority, b.graph, at);
  store.setUseAdmission(b.base, use, { ...admission, now: at });
  store.grant(b.base, start.actor, use);
  store.grantEffect(b.base, start.actor, use);
  store.setBasis(use, b.visibleBasis(use));
  assert.equal(finishLessonUse(store, service, b.base, declaration, use, b.visibleBasis(use)).kind, 'committed');
  return b.propose(plan, proof, at);
}

async function pending(allowAlternative = true) {
  const w = await lessonAppointments();
  const attempts: Attempt[] = [];
  const learned = await learn(w, attempts);
  const b = w.billing(learned.agent, allowAlternative);
  const prior = history(w, b);
  w.grantGuidance(b.base, learned.adoption, allowAlternative, true);
  const original = await finding(w, b, learned.agent, attempts, 'alias-check');
  b.assess(original);
  return { w, attempts, b, original, prior, ...learned };
}

type Pending = Awaited<ReturnType<typeof pending>>;

async function traceImpact({ w, b, attempts, agent, curator, prior, original, adoption }: Pending) {
  const { store, policy, challenge } = w;
  const { base, counter } = b;
  const { graphs } = prior;
  const job = w.prepare(agent, 'challenge', { task: 'Check the second namespace.', duty: b.billing,
    materials: [{ pin: counter, text: (store.read(counter)!.payload as { text: string }).text }],
    adoptions: [adoption.pin], commands: [{ action: 'challenge', target: challenge, references: [adoption.lesson, counter] }] });
  store.setChallengeAdmission(base, challenge, { subject: adoption.lesson, scope: { graphs, purpose: base.purpose },
    graph: job.graph, authority: job.authority, now: policy.now(), suspend: true, counterevidence: [counter] });
  attempts.push(await perform(w, job, scripts.challenge));
  assert.ok(store.atomic(tx => tx.adoptionHead?.(adoption)?.suspended));
  const resumed = await w.appoint('curator');
  assert.equal(resumed.id, curator.id);
  const proposal = b.pin('ReviewProposal', 'earlier-reliance');
  const review = w.prepare(resumed, 'impact', { task: 'Trace affected uses and propose reassessment.',
    materials: [material(w, challenge)], commands: [
      { action: 'impact', target: challenge, references: [challenge], examined: 2 },
      { action: 'review', target: proposal, references: [] },
    ] });
  store.setImpactAccess(review.access, challenge, { graphs, authority: review.authority, reviewGraph: review.graph,
    version: '1', protected: false, now: policy.now() });
  attempts.push(await perform(w, review, scripts.investigate));
  return prior.assessPages(review.access, proposal, original.payload.use);
}

async function succeed({ w, b, attempts, curator, agent, adoption, contributions }: Pending, alternative: boolean) {
  const { data, policy, store, challenge, scenario } = w;
  const prior = store.read(data.l1.pin)!.payload as Lesson;
  const evidence = [...contributions, challenge].map(p => material(w, p));
  const revision = w.prepare(curator, 'revise', { task: 'Revise the technique to account for the namespace collision.',
    materials: [...evidence, { pin: data.l1.pin, text: prior.guidance }],
    commands: [{ action: 'propose', target: data.l2.pin, references: [...contributions, data.l1.pin] }] });
  attempts.push(await perform(w, revision, scripts.synthesise));
  assert.deepEqual(store.read(data.l2.pin)?.payload, { ...data.l2, supports: contributions });
  const replacement = scenario.successor('L2', { mode: 'explicit', change: 'new-procedure' });
  const payload = { ...replacement.payload, period: { ...replacement.payload.period, from: policy.now() } };
  const approved = scenario.prepare({ ...replacement, payload, determination: {
    evidence: [...contributions, challenge], reasons: ['Namespace and contract checks address the collision.'] } });
  assert.equal(store.read(payload.release)?.tag, 'release');
  assert.deepEqual(store.atomic(tx => tx.adoptionHead?.(adoption)), { adoption, suspended: true });
  w.grantGuidance(b.base, payload, alternative, false);
  assert.deepEqual(w.service.select(b.base, [payload.pin], 1), []);
  assert.equal(adopt(store, approved.access, approved.op).kind, 'committed');
  assert.ok(store.atomic(tx => tx.adoptionSuspended?.(adoption)));
  assert.deepEqual(guidance(store, b.base, adoption.pin)?.lesson, data.l1.pin);
  const latest = w.prepare(agent, 'retrieve', { task: 'Read the current procedure.', materials: [],
    adoptions: [adoption.pin, payload.pin], commands: [] });
  const retrieved = await perform(w, latest, scripts.retrieve);
  attempts.push(retrieved);
  assert.deepEqual(retrieved.delivered.filter(r => r.kind === 'Lesson'), [ref(data.l2.pin)]);
}

function current(w: World) {
  const active = w.store.activeAdoptions();
  assert.equal(active.length, 1);
  return (w.store.read(active[0]!)!.payload as Adoption).lesson.revision;
}

function balances(w: World, attempts: Attempt[]) {
  return [...w.commissions].map(([commission, performer]) => {
    const runs = attempts.filter(a => a.start.commission === commission);
    assert.ok(runs.length && runs.every(row => row.start.performer === performer));
    const { start } = runs[0]!;
    assert.equal(w.service.attemptsUsed(start), runs.length);
    const balance = w.policy.balance(start.context, commission)!;
    assert.equal(balance.spent, runs.reduce((sum, run) => sum + run.finish.charged, 0));
    assert.equal(balance.held, 0);
    const issued = w.policy.commission(start.context, commission)!;
    assert.deepEqual(w.policy.balance(start.context, issued.grant), balance);
    return { commission, ...balance };
  });
}

export type Trace = Awaited<ReturnType<typeof rehearse>>;

export async function rehearse(change: Change) {
  const alternative = change !== 'unavailable';
  const branch = await pending(alternative);
  const { w, b, attempts, agent, original, prior } = branch;
  const { store, policy } = w;
  const adoptions = [current(w)];
  const proposals = [original];
  const dutyStates = [b.state(b.billing)];
  const firstFinding = store.read(original.payload.finding);
  const orders = store.read(b.orders)!;
  assert.equal(orders.tag, 'plan-review-duty');
  assert.notDeepEqual(orders.authority, store.read(b.billing)!.authority);
  policy.setTime(policy.now() + 1);
  if (change === 'unrelated') b.changeOrders();
  else b.mutate(false, policy.now()); // Scope commit only. No notification.
  const certifications = [certify(store, b.certifier, original).kind];
  let review: Awaited<ReturnType<typeof traceImpact>> | undefined;
  let reaffirmation;
  if (change !== 'unrelated') {
    assert.deepEqual(certifications, ['stale']);
    assert.equal(store.read(original.target), undefined);
    assert.equal(store.read(w.challenge), undefined);
    assert.equal(b.state(b.billing), 'open');
    review = await traceImpact(branch);
    if (change !== 'review-open') reaffirmation = prior.reassess(review.obligation.pin);
    assert.equal(b.state(b.billing), 'open');
    w.grantGuidance(b.base, branch.adoption, alternative, true);
    const corrected = await finding(w, b, agent, attempts, 'contract-trace');
    proposals.push(corrected);
    b.assess(corrected, change === 'insufficient' ? 'insufficient' : 'satisfied');
    certifications.push(certify(store, b.certifier, corrected).kind);
  }
  dutyStates.push(b.state(b.billing));
  const close = b.closing(proposals.at(-1)!);
  const disposition = dispose(store, b.secretariat, close);
  assert.equal(disposition.kind, certifications.at(-1) === 'committed' ? 'committed' : 'pending');
  dutyStates.push(b.state(b.billing));
  assert.equal(b.state(b.orders), 'open');
  assert.deepEqual(store.read(b.orders), orders);
  if (review) {
    await succeed(branch, alternative);
    adoptions.push(current(w));
    assert.equal(b.state(review.obligation.pin), change === 'review-open' ? 'open' : 'closed');
  }
  for (const decision of prior.prior) assert.deepEqual(store.read(decision.pin), decision);
  assert.deepEqual(store.read(original.payload.finding), firstFinding);
  const accounts = balances(w, attempts);
  const effects = attempts.flatMap(a => a.effects);
  assert.equal(new Set(effects).size, effects.length);
  return { attempts, performers: attempts.map(a => a.start.performer), graphs: attempts.map(a => a.graph),
    deliveries: attempts.map(a => a.delivered), effects, origins: branch.origins, adoptions, certifications, dutyStates,
    findings: proposals.map(p => store.read(p.payload.finding)!), uses: proposals.map(p => store.read(p.payload.use)!),
    decisions: prior.prior, reviewTargets: review?.decisions ?? [], reaffirmation,
    earlierState: review && b.state(review.obligation.pin), balances: accounts,
    outstandingHolds: accounts.reduce((sum, row) => sum + row.held, 0) };
}

// Only committed receipt UUIDs vary. Match their exact journal hashes as well,
// so a changed card or incorrect digest still fails the comparison.
function canonicalReceipts(attempts: Attempt[]) {
  const ids = new Map<string, string>();
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  const hashes = new Map<string, string>();
  for (const { packets } of attempts) for (const { lesson } of packets) {
    if (!lesson?.receipt) continue;
    const { id } = lesson.receipt;
    assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    if (!ids.has(id)) ids.set(id, String(ids.size + 1).padStart(id.length, '0'));
    const card = JSON.stringify(lesson);
    hashes.set(digest(card), digest(card.replaceAll(id, ids.get(id)!)));
  }
  let text = JSON.stringify(attempts);
  assert.ok(!text.includes(scripts.privateNote));
  assert.doesNotMatch(text, /protected-briefing|private-billing-review|namespace-ambiguity|second-namespace|protected-work/);
  for (const [raw, canonical] of [...ids, ...hashes]) text = text.replaceAll(raw, canonical);
  return JSON.parse(text) as Attempt[];
}

export type VisibleTrace = Awaited<ReturnType<typeof observePending>>;

export async function pendingView(hidden: boolean): Promise<VisibleTrace> {
  return observePending(hidden);
}

async function observePending(hidden: boolean) {
  const { w, b, attempts, agent, adoption, original } = await pending();
  const { policy, store, service } = w;
  const initial = attempts.at(-1)!;
  const observe = () => ({
    at: policy.now(),
    offers: service.select(b.base, [adoption.pin], 1),
    scope: store.atomic(tx => tx.certification!.scope(original.target, 'visible')),
  });
  const before = observe();
  policy.setTime(policy.now() + 1);
  if (hidden) b.correctNamespace(true);
  else b.pendingProtectedReview();
  assert.equal(store.read(b.correction)?.tag, hidden ? 'lesson-challenge' : undefined);
  const assurance = store.atomic(tx => tx.certification!.admission(b.certifier, original.target)!.assurance!);
  assert.equal(store.atomic(tx => assurance.workGraphs.some(graph =>
    tx.adoptionSuspended!(adoption, graph, [b.alias]))), hidden);
  const response = certify(store, b.certifier, original);
  assert.deepEqual(response, { kind: 'pending' });
  assert.equal(store.read(original.target), undefined);
  assert.equal(store.read(assurance.pin), undefined);
  assert.equal(b.state(b.billing), 'open');
  w.grantGuidance(b.base, adoption, true, true);
  const after = observe();
  assert.equal(after.scope?.pages.length, 2);
  assert.deepEqual(after.scope, before.scope);
  assert.deepEqual(after.offers, before.offers);
  assert.equal(after.offers[0]?.clearance, 'required');
  const job = w.prepare(agent, 'historical', { task: 'Read historical guidance while clearance is pending.',
    duty: b.billing, materials: [], adoptions: [adoption.pin], commands: [] });
  const read = await perform(w, job, [({ materials }) => {
    assert.equal(materials[0]?.text, after.offers[0]!.content);
    assert.deepEqual(JSON.parse(materials[1]!.text), after.offers[0]);
    return { kind: 'answer', answer: materials[0]!.text, evidence: [materials[0]!.ref] };
  }]);
  assert.ok(balances(w, [...attempts, read]).every(row => row.held === 0));
  return { attempts: canonicalReceipts([initial, read]), response, decision: response.kind,
    alternativeAvailable: after.offers[0]!.alternative, before, after };
}

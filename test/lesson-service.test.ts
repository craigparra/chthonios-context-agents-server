import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { certify, dispose } from '../src/lessons/certification.ts';
import { contextOps } from '../src/execution/context.ts';
import { proposeReview } from './lesson-scripts.ts';
import { history } from './lesson-history.ts';
import { lessonAppointments } from './lesson-appointments.ts';
import { session } from '../src/retrieval/session.ts';
import type { Run } from '../src/execution/admission.ts';
import { ref, type LessonService } from './lesson-service.ts';

test('no active analysts between Orders and Billing', async () => {
  const w = await lessonAppointments();
  const firstTwo = [];
  for (const name of ['first', 'second'] as const) {
    const agent = await w.appoint(name);
    firstTwo.push(await w.retire(agent));
  }
  assert.deepEqual(firstTwo.map(a => a.state), ['archived','archived']);
  const analysts = [...firstTwo, await w.appoint('billing')];
  assert.equal(new Set(analysts.map(a => a.classGraph)).size, 1);
  assert.equal(new Set(analysts.map(a => a.graph)).size, 3);
});

test('one standing slot', async () => {
  const w = await lessonAppointments();
  const curator = await w.appoint('curator');
  const resumed = await w.appoint('curator');
  assert.equal(resumed.id, curator.id);
});

async function offered() {
  const w = await lessonAppointments();
  const agent = await w.appoint('first');
  const { service, data } = w;
  const { run, access } = w.prepare(agent, 'first', { task: 'Investigate alias.',
    materials: [{ pin: data.mapping7, text: 'Ledger reads orderNumber.' },
      { pin: data.first.pin, text: 'Mapping 7 shows an indirect reader.' }],
    commands: [{ action: 'contribute', references: [data.first.pin], target: w.first }] });
  const admission = await admit(service, run);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const signal = new AbortController().signal;
  await contextOps(service, signal).assemble(handle);
  const broker = session(service, handle, signal);
  const initial = broker.begin();
  assert.ok(initial.lesson);
  const request = { ...initial.lesson.bindings[0]!, action: 'contribute' as const,
    references: initial.lesson.references.map(r => r.id), observation: 'Indirect reader', outcome: 'Confirmed' };
  return { w, service, handle, access, broker, request, agent };
}

test('a failed-only commission retires with a failed outcome', async () => {
  const { w, service, handle, agent } = await offered();
  service.finish(handle, { status: 'failed', reporter: 'worker', failure: 'exit' });
  const archived = await w.retire(agent);
  const closure = archived.history.at(-1)!.closure!;
  const permit = w.policy.check({ action: 'outcome', context: agent.context, actor: 'orders',
    current: agent, target: agent.id, ref: closure.outcome! });
  assert.equal(permit?.evidence.outcome?.status, 'failed');
});

test('revoked after offer and same-name recreation both prevent contribution', async () => {
  const { service, handle, access, broker, request, w } = await offered();
  service.acknowledgeDelivery(handle);
  service.allowPin(access, w.data.first.pin, 'read', false);
  assert.throws(() => broker.apply({ kind: 'lesson', request }));
  service.allowPin(access, w.data.first.pin, 'read', true);
  service.recreate(w.data.mapping7, 'replacement');
  assert.throws(() => service.lesson(handle, request));
  const recreatedSourceAccepted = !!w.store.read(w.first);
  assert.equal(recreatedSourceAccepted, false);
});

test('confirmed observation survives retry while note remains private', async () => {
  const { service, handle, broker, request, w } = await offered();
  assert.equal(service.lesson(handle, request).receipt, undefined);
  service.acknowledgeDelivery(handle);
  const saved = broker.apply({ kind: 'note', op: { kind: 'save', id: 'mine', investigation: 'reader',
    expected: 0, text: 'private-note' } });
  assert.equal(saved.notes.length, 1);
  service.acknowledgeDelivery(handle);
  const first = broker.apply({ kind: 'lesson', request });
  assert.ok(first.lesson?.receipt);
  service.acknowledgeDelivery(handle);
  assert.deepEqual(broker.apply({ kind: 'lesson', request }).lesson?.receipt, first.lesson.receipt);
  const privateNoteVisible = JSON.stringify(w.store.read(w.first)).includes('private-note');
  assert.equal(privateNoteVisible, false);
});

async function begin(service: LessonService, run: Run) {
  const admission = await admit(service, run);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const signal = new AbortController().signal;
  await contextOps(service, signal).assemble(handle);
  const broker = session(service, handle, signal);
  const card = broker.begin().lesson!;
  service.acknowledgeDelivery(handle);
  const stop = () => service.finish(handle, { status: 'failed', reporter: 'worker', failure: 'exit' });
  return { handle, broker, card, stop };
}

test('hidden hit before mandatory guidance, missing capacity and revocation after projection', async () => {
  const { w, service, handle, broker, request } = await offered();
  service.acknowledgeDelivery(handle);
  broker.apply({ kind: 'lesson', request });
  service.finish(handle, { status: 'failed', reporter: 'worker', failure: 'exit' });
  const curator = await w.appoint('curator');
  const { l1 } = w.data;
  const synthesis = w.prepare(curator, 'synthesis', { task: 'Compare the observations.',
    materials: [{ pin: w.first, text: JSON.stringify(w.store.read(w.first)!.payload) }],
    commands: [{ action: 'propose', target: l1.pin, references: [w.first] }] });
  const staged = await begin(service, synthesis.run);
  const { guidance, purpose, conditions, limits } = l1;
  const result = staged.broker.apply({ kind: 'lesson', request: { ...staged.card.bindings[0]!, action: 'propose',
    references: staged.card.references.map(r => r.id), guidance, purpose, conditions, limits } });
  assert.ok(result.lesson?.receipt);
  staged.stop();
  const { analyst, decide, pin } = w.scenario;
  assert.equal(decide(analyst).kind, 'committed');
  const agent = await w.appoint('billing');
  const b = w.billing(agent);
  const { base, alias, counter, graph } = b;
  w.store.setGuidanceAccess(base, analyst.pin, { role: analyst.conditions.class.name, conditions: analyst.conditions,
    now: 15, alternative: true, clearanceRequired: false });
  assert.throws(() => service.select(base, [analyst.pin], 0), /Mandatory/);
  const hidden = { ...analyst, pin: pin('Adoption', 'hidden'), graph: pin('Graph', 'hidden'),
    assessment: pin('Review', 'hidden'), endorsement: pin('Endorsement', 'hidden'),
    authority: pin('Mandate', 'hidden'), release: pin('Release', 'hidden') };
  assert.equal(decide(hidden).kind, 'committed');
  assert.deepEqual(service.select(base, [hidden.pin, analyst.pin], 1).map(r => r.lesson), [l1.pin]);
  const use = pin('Declaration', 'use');
  const work = b.originalFinding;
  const job = w.prepare(agent, 'apply', { task: 'Check the reader.', work, duty: b.billing, adoptions: [analyst.pin],
    materials: [{ pin: alias, text: 'Ledger reader via alias' }],
    commands: [{ action: 'use', target: use, references: [alias, analyst.pin, l1.pin] }] });
  w.store.setUseAdmission(base, use, { actor: base.actor, source: 'agent', work, graph,
    authority: job.authority, now: 16, evidence: [alias], cleared: true,
    delivered: { lesson: l1.pin, adoption: analyst.pin } });
  const billing = await begin(service, job.run);
  const usage = billing.broker.apply({ kind: 'lesson', request: { ...billing.card.bindings[0]!, action: 'use',
    references: billing.card.references.map(r => r.id), relationship: 'relied-upon', reason: 'Alias matched.' } });
  assert.ok(usage.lesson?.receipt);
  w.store.setGuidanceAccess(base, analyst.pin, undefined);
  assert.throws(() => service.validateInputs(billing.handle));
  billing.stop();
  for (const material of job.materials.filter(m => ['Lesson', 'Adoption'].includes(m.pin.kind))) {
    assert.throws(() => w.prepare(agent, 'replay-' + material.pin.kind, {
      task: 'Recall old guidance.', materials: [material], commands: [],
    }), /Unavailable/);
  }

  w.store.setGuidanceAccess(base, analyst.pin, { role: analyst.conditions.class.name, conditions: analyst.conditions,
    now: 17, alternative: true, clearanceRequired: false });
  // Reverse the Ledger rehearsal's evidence while retaining the same two use IDs.
  const { graphs } = history(w, b, 'returns');
  b.mutate(false, 18);
  const correction = w.prepare(agent, 'challenge', { task: 'Check new namespace.', duty: b.billing,
    materials: [{ pin: counter, text: 'A different reader uses the same alias.' }], adoptions: [analyst.pin],
    commands: [{ action: 'challenge', target: w.challenge, references: [l1.pin, counter] }] });
  w.store.setChallengeAdmission(base, w.challenge, { subject: l1.pin, scope: { graphs, purpose: base.purpose },
    graph: correction.graph, authority: correction.authority, now: 18, suspend: true, counterevidence: [counter] });
  const changed = await begin(service, correction.run);
  assert.ok(changed.broker.apply({ kind: 'lesson', request: { ...changed.card.bindings[0]!, action: 'challenge',
    references: changed.card.references.map(r => r.id), reason: 'Collision',
    counterexample: changed.card.references.find(r => r.ref.name === counter.name)!.id } }).lesson?.receipt);
  changed.stop();
  const review = pin('ReviewProposal', 'affected');
  const impact = w.prepare(curator, 'impact', { task: 'Trace reliance.',
    materials: [{ pin: w.challenge, text: 'Namespace collision' }], commands: [
      { action: 'impact', target: w.challenge, references: [w.challenge] },
      { action: 'review', target: review, references: [] },
    ] });
  w.store.setImpactAccess(impact.access, w.challenge, { graphs, authority: impact.authority, reviewGraph: impact.graph,
    version: '1', protected: false, now: 19 });
  const trace = await begin(service, impact.run);
  const page = trace.broker.apply({ kind: 'lesson', request: { ...trace.card.bindings[0]!, action: 'impact',
    references: trace.card.references.map(r => r.id) } }).lesson!;
  assert.equal(page.impact?.state, 'complete');
  assert.deepEqual(page.impact.uses, [
    { id: 'LessonUse/record-1/1', relationship: 'investigated' },
    { id: 'LessonUse/record-2/1', relationship: 'relied-upon' },
  ]);
  service.acknowledgeDelivery(trace.handle);
  const selection = proposeReview(page);
  assert.deepEqual(selection.references, ['LessonUse/record-2/1']);
  assert.ok(trace.broker.apply({ kind: 'lesson', request: selection }).lesson?.receipt);
  assert.deepEqual((w.store.read(review)!.payload as { uses: unknown[] }).uses, [pin('LessonUse', 'record-2')]);
  w.store.setImpactAccess(impact.access, w.challenge, undefined);
  assert.throws(() => service.validateInputs(trace.handle));
  trace.stop();
});

test('an assigned analyst can recover the confirmed assessment after settlement', async () => {
  const { w, handle, service, access, agent } = await offered();
  service.acknowledgeDelivery(handle);
  const material = w.data.mapping7;
  const reference = ref(material);
  const { plan, snapshot: { start } } = service.retrieval(handle);
  service.seedRequirement({ id: 'check-reader', revision: '1', duty: plan.facts.acceptance[0]!.duty,
    material, responsible: agent.id, basis: plan.basis, purpose: access.purpose,
    level: 'source', assurance: 'inspection', operation: 'finding' });
  const assessment = service.recordProof(handle, { requirement: 'check-reader', revision: '1', reference,
    level: 'source', passage: 'Ledger reads orderNumber.', observation: 'Ledger reads this field.',
    significance: 'This mapping establishes the dependency.', citations: [reference] });
  assert.equal(assessment.satisfied, true);
  assert.deepEqual(service.assessments(start), [assessment]);
  const settled = service.finish(handle, { status: 'succeeded', reporter: 'worker',
    result: { answer: 'Ledger depends on orderNumber.', evidence: [reference] } });
  assert.equal(settled.status, 'succeeded');
  assert.deepEqual(service.decisionFacts(start)?.assessments, [assessment]);
  assert.deepEqual(service.assessments({ ...start, appointment: 'another' }), []);
});

async function billingReader() {
  const w = await lessonAppointments();
  const agent = await w.appoint('billing');
  const { pin, analyst: adoption, decide } = w.scenario;
  const { l1, mapping7 } = w.data;
  const graph = pin('Graph', 'class-lessons');
  const common = { graph, authority: pin('Mandate', 'curate'), issuer: l1.author, effectiveAt: 1, recordedAt: 1 };
  w.store.seed({ ...common, tag: 'lesson', pin: l1.pin, payload: l1 });
  w.store.seed({ ...common, tag: 'source', pin: mapping7, payload: {} });
  assert.equal(decide(adoption).kind, 'committed');
  const b = w.billing(agent);
  w.grantGuidance(b.base, adoption, true, false);
  return { w, agent, b, adoption };
}

test('expiry after projection prevents selection, continued display and use in the same attempt', async () => {
  const { w, agent, b, adoption } = await billingReader();
  const target = b.pin('Declaration', 'use');
  const job = w.prepare(agent, 'apply', { task: 'Check the reader.', work: b.originalFinding, duty: b.billing,
    adoptions: [adoption.pin], materials: [{ pin: b.alias, text: 'Ledger reader via alias' }],
    commands: [{ action: 'use', target, references: [b.alias, adoption.pin, adoption.lesson] }] });
  w.store.setUseAdmission(b.base, target, { actor: b.base.actor, source: 'agent', work: b.originalFinding,
    graph: b.graph, authority: job.authority, now: w.policy.now(), evidence: [b.alias], cleared: true,
    delivered: { lesson: adoption.lesson, adoption: adoption.pin } });
  const { broker, card, stop } = await begin(w.service, job.run);
  assert.deepEqual(card.actions, ['use']);
  w.policy.setTime(adoption.period.until - 1);
  assert.equal(w.service.select(b.base, [adoption.pin], 1).length, 1);
  w.policy.setTime(adoption.period.until);
  assert.deepEqual(w.service.select(b.base, [adoption.pin], 1), []);
  w.policy.setTime(101);
  assert.deepEqual(w.service.select(b.base, [adoption.pin], 1), []);
  assert.throws(() => broker.current());
  assert.throws(() => broker.apply({ kind: 'lesson', request: { ...card.bindings[0]!, action: 'use',
    references: card.references.map(r => r.id), relationship: 'relied-upon', reason: 'Alias matched.' } }));
  assert.equal(w.store.read(target), undefined);
  stop();
});

test('recommendations outrank informative guidance after required material', async () => {
  const { w, b, adoption } = await billingReader();
  const { pin, decide } = w.scenario;
  const candidates = (['informative', 'recommended', 'consider', 'presumptive'] as const).map(level => {
    const row = { ...adoption, level, pin: pin('Adoption', level), graph: pin('Graph', level),
      assessment: pin('Review', level), endorsement: pin('Endorsement', level),
      authority: pin('Mandate', level), release: pin('Release', level) };
    assert.equal(decide(row).kind, 'committed');
    w.store.setGuidanceAccess(b.base, row.pin, { role: row.conditions.class.name, conditions: row.conditions,
      now: w.policy.now(), alternative: true, clearanceRequired: false });
    return row.pin;
  });
  const levels = (pins: typeof candidates, limit: number) => w.service.select(b.base, pins, limit).map(r => r.level);
  assert.deepEqual(levels(candidates.slice(0, 2), 1), ['recommended']);
  assert.deepEqual(levels([...candidates, adoption.pin], 4), ['mandatory', 'presumptive', 'consider', 'recommended']);
});

test('the service clock governs both assurance reviews and the later disposition', async () => {
  const { w, b } = await billingReader();
  w.policy.setTime(17);
  const original = b.original;
  w.policy.setTime(21);
  for (const view of ['visible', 'protected'] as const) {
    b.assess(original);
    b.assess(original, 'satisfied', view, row => ({ ...row, period: { ...row.period, until: 21 } }));
    assert.deepEqual(certify(w.store, b.certifier, original), { kind: 'pending' });
  }
  b.assess(original);
  assert.equal(certify(w.store, b.certifier, original).kind, 'committed');
  assert.equal(w.store.read(original.target)?.recordedAt, 21);
  const closing = b.closing(original);
  w.policy.setTime(90);
  assert.deepEqual(dispose(w.store, b.secretariat, closing), { kind: 'denied' });
  assert.equal(b.state(b.billing), 'open');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyLesson, finishLessonUse, type Action, type Inputs } from '../src/lessons/actions.ts';
import { pinKey } from '../src/memory/policy.ts';
import type { Store } from '../src/lessons/operations.ts';
import { allowsLessons } from '../src/execution/terms.ts';
import { actionScenario, adoptionScenario, contributionScenario, example } from './lesson-fixture.ts';

test('borrowed reference, archive between calls and only a confirmed delivery supports a proposal', () => {
  const { store, inputs, request, retire, effect, admittedAppointment } = actionScenario();
  const missingGrant = inputs.policies.map((policy, index) =>
    index === 1 ? { ...policy, lessons: undefined } : policy);
  assert.equal(allowsLessons(inputs.terms, missingGrant), false);
  const borrowed = applyLesson(store, inputs, { ...request, references: ['other-appointment'] });
  const unconfirmed = applyLesson(store, { ...inputs, confirmed: [] }, request);
  const authorised = applyLesson(store, inputs, request);
  assert.equal(authorised.kind, 'committed');
  assert.equal(effect()?.issuer, admittedAppointment);
  assert.deepEqual(applyLesson(store, inputs, request), authorised);
  retire();
  const retired = applyLesson(store, inputs, request);
  assert.deepEqual([borrowed.kind, unconfirmed.kind, retired.kind], ['denied', 'denied', 'denied']);
});

test('changed policy, wrong graph, forged review and missing grant are denied', () => {
  const { store, inputs, request, effect } = actionScenario();
  const changed = { ...inputs, policies: inputs.policies.map(policy => ({ ...policy, revision: 'new' })) };
  const wrongGraph = { ...inputs, authoring: { ...inputs.authoring, graph: inputs.authoring.work } };
  const omitted = { ...inputs, policies: inputs.policies.slice(0, -1) };
  const forged = { ...request, action: 'review' as const, reason: 'I approve it' };
  for (const attempt of [changed, wrongGraph, omitted]) {
    assert.equal(applyLesson(store, attempt, request).kind, 'denied');
  }
  assert.equal(applyLesson(store, inputs, forged).kind, 'denied');
  assert.equal(effect(), undefined);
});

test('a declaration links only to the exact finding of a successful attempt', () => {
  const { inputs: actor } = actionScenario();
  const { store, pin, analyst, decide } = adoptionScenario();
  const { mapping7 } = example();
  assert.equal(decide(analyst).kind, 'committed');
  const work = pin('Finding', 'current-finding');
  const declaration = pin('UseProposal', 'declared-use');
  const linked = pin('LessonUse', 'verified-use');
  const graph = analyst.graph;
  const authority = analyst.conditions.mandate;
  const { start } = actor.snapshot;
  const access = { context: start.context, programme: 'billing', purpose: analyst.purpose,
    actor: start.actor, recipient: start.appointment };
  const snapshot = { ...actor.snapshot, start: { ...start, programme: access.programme } };
  const references = [analyst.lesson, analyst.pin, mapping7].map((source, index) =>
    ({ id: 'source-' + index, pin: source, ref: { ...source, namespace: source.namespace! } }));
  const binding = { action: 'use', target: 'declare', requestId: 'declared-use' } as const;
  const request = { ...binding, references: references.map(reference => reference.id), relationship: 'relied-upon',
    reason: 'The mapping confirmed the alias.' } satisfies Action;
  function admitTarget(target: typeof declaration, now = 11, mandate = authority) {
    const basis = { context: access.context, proposal: target, temporal: 'current' as const, policies: [authority],
      stamps: [{ scope: graph, collection: 1 }] };
    store.setBasis(target, basis);
    store.grant(access, start.actor, target);
    store.grantEffect(access, start.actor, target);
    store.setUseAdmission(access, target, { actor: start.actor, source: 'agent', work, graph, authority: mandate,
      delivered: { lesson: analyst.lesson, adoption: analyst.pin }, now, evidence: [mapping7], cleared: true });
    return basis;
  }
  const basis = admitTarget(declaration);
  const linkedBasis = admitTarget(linked);
  const inputs: Inputs = { ...actor, snapshot, now: 11,
    card: { task: 'Declare use of the released lesson.', actions: ['use'], bindings: [binding],
      references: references.map(({ id, ref }) => ({ id, ref })) },
    confirmed: references.map(({ id, pin }) => ({ id, pin })),
    authoring: { purpose: access.purpose, graph, workGraph: graph, work, authority,
      bindings: [{ ...binding, pin: declaration, basis, references: request.references }],
      check: handle => handle === actor.handle },
  };
  const declared = applyLesson(store, inputs, request);
  assert.equal(declared.kind, 'committed');
  admitTarget(declaration, 12);
  assert.deepEqual(applyLesson(store, { ...inputs, now: 12 }, request), declared);
  assert.equal(store.read(declaration)?.tag, 'lesson-use-proposal');
  assert.equal(store.read(linked), undefined);

  const finding = { tag: 'finding', pin: work, graph, issuer: start.actor, authority, recordedAt: 11, effectiveAt: 11,
    payload: { attempt: start.attempt, appointment: start.appointment, evidence: [mapping7] } };
  store.seed(finding);
  const ended = { ...snapshot, status: 'unresolved' as const };
  const succeeded = { ...snapshot, status: 'succeeded' as const,
    finish: { status: 'succeeded' as const, reporter: start.actor, performer: start.appointment,
      elapsed: 1, charged: 0, released: 0, measured: 0, unresolved: [],
      result: { answer: 'Alias verified', evidence: [references[2]!.ref] } } };
  const finish = (record: typeof ended | typeof succeeded, backend: Store = store) =>
    finishLessonUse(backend, { inspect: () => record }, access, declaration, linked, linkedBasis);
  assert.equal(finish(ended).kind, 'denied');
  store.seed({ ...finding, payload: { ...finding.payload, attempt: 'unrelated-attempt' } });
  assert.equal(finish(succeeded).kind, 'denied');
  store.seed(finding);
  let switched = false;
  const changing: Store = { atomic: run => store.atomic(tx => {
    const impact = tx.impact!;
    return run({ ...tx, impact: { ...impact, useAdmission(caller, target) {
      const grant = impact.useAdmission(caller, target);
      if (!switched && pinKey(target) === pinKey(linked)) {
        switched = true;
        admitTarget(linked, 11, pin('Mandate', 'replacement-authority'));
      }
      return grant;
    } } });
  }) };
  assert.equal(finish(succeeded, changing).kind, 'denied');
  assert.equal(switched, true);
  assert.equal(store.read(linked), undefined);
  admitTarget(linked, 11);
  const finished = finish(succeeded);
  assert.equal(finished.kind, 'committed');
  admitTarget(linked, 13);
  assert.deepEqual(finish(succeeded), finished);
  assert.equal(store.read(linked)?.tag, 'lesson-use');
  assert.equal(store.read(linked)?.recordedAt, 11);
});

test('the Curator proposes a revision using the exact delivered predecessor', () => {
  const { inputs: actor } = actionScenario();
  const { store, curate, l2 } = contributionScenario();
  const l1 = example().l1;
  const first = curate(l1);
  const second = curate(l2);
  function proposal(current: typeof first) {
    const { access, admission, op } = current;
    const { payload } = op;
    const start = { ...actor.snapshot.start, actor: access.actor, principal: access.actor, appointment: access.recipient };
    const refs = [...payload.supports, ...(payload.prior ? [payload.prior] : [])];
    const binding = { action: 'propose', requestId: 'synthesis-' + payload.pin.revision, target: 'lesson' } as const;
    const request = { ...binding, guidance: payload.guidance, purpose: payload.purpose, conditions: payload.conditions,
      limits: payload.limits, references: refs.map(pin => pin.revision + '-' + pin.name),
      ...(payload.prior && { predecessor: payload.prior.revision + '-' + payload.prior.name }) } satisfies Action;
    const confirmed = refs.map((pin, index) => ({ id: request.references[index]!, pin }));
    const inputs: Inputs = { ...actor, snapshot: { ...actor.snapshot, start }, confirmed,
      card: { task: 'Propose a lesson.', actions: ['propose'], bindings: [binding], references: confirmed.map(({ id, pin }) =>
        ({ id, ref: { ...pin, namespace: pin.namespace! } })) },
      authoring: { ...actor.authoring, purpose: access.purpose, graph: admission.graph, authority: admission.authority,
        bindings: [{ ...binding, pin: op.target, basis: op.basis, references: request.references }],
        check: (handle, basis) => handle === actor.handle && start === basis },
    };
    return { inputs, request };
  }
  const initial = proposal(first);
  const revision = proposal(second);
  assert.equal(applyLesson(store, initial.inputs, initial.request).kind, 'committed');
  assert.equal(applyLesson(store, { ...revision.inputs, confirmed: revision.inputs.confirmed.slice(0, -1) },
    revision.request).kind, 'denied');
  assert.equal(applyLesson(store, revision.inputs, revision.request).kind, 'committed');
  assert.deepEqual(store.read(l2.pin)?.payload, l2);
});

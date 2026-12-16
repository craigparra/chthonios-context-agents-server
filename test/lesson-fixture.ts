import type { Action, Inputs } from '../src/lessons/actions.ts';
import { orders } from './retrieval-fixture.ts';

import { pinKey, type Access, type Occurrence, type Pin } from '../src/memory/policy.ts';
import { adoptionScopeKey, adopt, type Adoption, type Conditions, type Endorsement, type Review } from '../src/lessons/adoption.ts';

import type { Assertion, Claim, Contribution, Lesson } from '../src/lessons/records.ts';
import type { ContributionWork, LessonAdmission } from '../src/lessons/contributions.ts';
import { release, type Guidance, type GuidanceAccess, type Release } from '../src/lessons/disclosure.ts';
import type { Operation } from '../src/lessons/operations.ts';
import { LessonStore } from './lesson-store.ts';

export function example() {
  const pin = (kind: string, name: string, revision = '1'): Pin => ({
    context: 'ledger', apiVersion: 'context.chthonios.org/v1', namespace: 'orders',
    kind, name, identity: `orders:${name}`, revision,
  });
  const mapping7 = pin('Resource', 'mapping-7', '7');
  const secondMapping = pin('Resource', 'second-mapping');
  const derivativeReport = pin('Resource', 'derivative-report');

  const first: Assertion = {
    pin: pin('Statement', 'alias-found-reader'),
    graph: pin('Graph', 'orders-analyst-one'),
    author: 'Orders analyst one',
    status: 'accepted',
    origins: [{ occurrence: 'inspect-mapping-7', sources: [mapping7] }],
  };
  const second: Assertion = {
    pin: pin('Statement', 'alias-corroborated'),
    graph: pin('Graph', 'orders-analyst-two'),
    author: 'Orders analyst two',
    status: 'accepted',
    origins: [{ occurrence: 'inspect-second-mapping', sources: [secondMapping] }],
  };
  const derivative: Assertion = {
    pin: pin('Statement', 'alias-reported'),
    graph: pin('Graph', 'orders-analyst-two'),
    author: 'Orders analyst two',
    status: 'candidate',
    origins: [{ occurrence: 'inspect-mapping-7', sources: [mapping7], via: [derivativeReport] }],
  };
  const claim: Claim = {
    pin: pin('Claim', 'alias-can-find-readers'),
    assertions: [first.pin, second.pin],
  };
  const l1: Lesson = {
    pin: pin('Lesson', 'alias-tracing', 'L1'),
    steward: 'Curator',
    author: 'Curator',
    guidance: 'Use a matching alias as evidence of an indirect dependency.',
    purpose: 'Find indirect Ledger readers.',
    conditions: ['Within the reviewed mappings.'],
    limits: ['Assumes aliases are unique.'],
    supports: [first.pin, second.pin],
  };
  const l2: Lesson = {
    ...l1,
    pin: pin('Lesson', 'alias-tracing', 'L2'),
    prior: l1.pin,
    guidance: 'Use alias matches as leads and verify namespaces and contracts before confirmation.',
    conditions: ['Within the reviewed mapping family.'],
    limits: ['An alias match alone cannot confirm a dependency.'],
    supports: [first.pin, second.pin],
  };
  return { l1, l2, mapping7, secondMapping, derivativeReport, first, second, derivative, claim };
}

export function contributionScenario() {
  const exampleData = example();
  const store = new LessonStore();
  const pin = (kind: string, name: string): Pin => ({
    ...exampleData.first.pin, kind, name, identity: 'orders:' + name, revision: '1',
  });
  const graph = pin('Graph', 'orders-class');
  const curatorGraph = pin('Graph', 'class-lessons');
  const mandate = pin('Mandate', 'submit-observation');
  const policy = pin('Policy', 'retain-observation');
  const synthesis = pin('Mandate', 'curate-lessons');
  const { first: primary, derivative, second: corroborating, l1, l2 } = exampleData;
  const unverified = { ...primary, pin: pin('Statement', 'indeterminate-origin'), origins: [] };
  const effectiveAt = 10;
  const recordedAt = 11;
  function seed(source: Pin, tag: string, payload: unknown, sourceGraph = graph, issuer = 'service') {
    store.seed({ tag, pin: source, graph: sourceGraph, issuer, authority: mandate, effectiveAt, recordedAt, payload });
  }
  for (const assertion of [primary, derivative, corroborating, unverified]) {
    seed(assertion.pin, 'assertion', assertion, assertion.graph, assertion.author);
  }
  for (const evidence of [exampleData.mapping7, exampleData.secondMapping, exampleData.derivativeReport]) {
    seed(evidence, 'source', {});
  }

  function accessFor(actor: string, recipient: string): Access {
    return { context: graph.context, programme: 'orders', actor, recipient, purpose: 'class-memory' };
  }
  function configure<T extends Contribution | Lesson>(access: Access, admission: LessonAdmission, payload: T) {
    const { pin: target } = payload;
    const { owner, authority, graph: scope } = admission;
    const op: Operation<T> = { id: target.name + ':' + target.revision, owner, target, payload, basis: {
      context: target.context, proposal: target, policies: [authority], temporal: 'current',
      stamps: [{ scope, collection: 1 }],
    } };
    store.setBasis(target, op.basis);
    store.grant(access, owner, target);
    store.grantEffect(access, owner, target);
    store.admit(access, target, admission);
    return { access, admission, op };
  }
  function submission(assertion: Assertion, policyMode = false) {
    const instance = assertion.graph.name;
    const access = policyMode ? accessFor('retention-service', 'retention') : accessFor(assertion.author, instance);
    const scope = {
      author: assertion.author, sourceGraph: assertion.graph, graph, instance, class: 'Dependency analyst',
      classRevision: pin('Class', 'dependency-analyst'), personaRevision: pin('Persona', 'dependency-analyst-persona'),
      custodyEligible: true, delivered: [assertion.pin], effectiveAt, recordedAt,
    };
    const occurrence: Occurrence = {
      id: assertion.pin.name + '-closed', programme: access.programme, source: assertion.pin,
      trigger: 'succeeded', effectiveAt: effectiveAt - 2, recordedAt: recordedAt - 1,
    };
    const admission: LessonAdmission = policyMode
      ? { ...scope, kind: 'policy', authority: policy, owner: pinKey(policy), occurrence }
      : { ...scope, kind: 'deliberate', authority: mandate, owner: access.actor };
    const payload: Contribution = {
      pin: pin('Contribution', assertion.pin.name + (policyMode ? '-policy' : '')),
      assertion, instance, class: scope.class, classRevision: scope.classRevision, personaRevision: scope.personaRevision,
      circumstances: 'Reviewed mappings for indirect Ledger readers.', outcome: 'Followed a matching alias.',
      authority: admission.authority, effectiveAt, recordedAt, mode: admission.kind,
    };
    return { ...configure(access, admission, payload), occurrence };
  }
  const submissions = [primary, derivative, corroborating, unverified].map(assertion => submission(assertion));
  const [first, copy, second, untraced] = submissions.map(submission => submission.op.payload) as
    [Contribution, Contribution, Contribution, Contribution];
  const policySubmission = submission(primary, true);
  const notification: ContributionWork = {
    policy, occurrence: policySubmission.occurrence, access: policySubmission.access, op: policySubmission.op,
  };
  const otherPolicySubmission = submission(corroborating, true);
  const otherPolicyWork = { ...otherPolicySubmission, notification: {
    policy, occurrence: otherPolicySubmission.occurrence, access: otherPolicySubmission.access,
    op: otherPolicySubmission.op,
  } };
  const curate = (lesson: Lesson) => configure(accessFor('Curator', 'standing-curator'), {
    kind: 'curator', author: 'Curator', steward: 'Curator', graph: curatorGraph, authority: synthesis, owner: 'Curator',
    delivered: [primary.pin, corroborating.pin, derivative.pin, ...(lesson.prior ? [l1.pin] : [])],
    effectiveAt, recordedAt,
  }, lesson);
  const curator = curate(l1);
  return {
    first, copy, second, untraced, submissions, store, curator, curate, l2,
    policy, policySubmission, notification, otherPolicyWork,
  };
}

type AdoptionCase = Readonly<{
  payload: Adoption;
  determination?: Pick<Review, 'evidence' | 'reasons'>;
  change?: Review['change'];
  conclusion?: Review['conclusion'];
  expires?: boolean;
  noRelease?: boolean;
  wrongSubject?: boolean;
  selfEndorsed?: boolean;
  staleAssessment?: boolean;
}>;

export function adoptionScenario(shared?: LessonStore, classGraph?: string,
  deployment?: { classRevision: string; personaRevision: string; mandate: string; from: number }) {
  const { l1, l2, mapping7, first } = example();
  const store = shared ?? new LessonStore();
  const pin = (kind: string, name: string, revision = '1'): Pin => ({
    ...first.pin, kind, name, identity: 'ledger:' + name, revision,
  });
  const curator = pin('Graph', 'class-lessons');
  const criterion = pin('Criterion', 'sound-alias-technique');
  const succession = pin('Policy', 'lesson-succession');
  const synthesis = pin('Mandate', 'curate-lessons');
  const period = { from: 1, until: 100 };
  const matching = pin('Skill', 'match-alias');
  const conditionsFor = (className: string, purpose: string): Conditions => ({
    class: pin('Class', className), mandate: pin('Mandate', className),
    persona: pin('Persona', className), purpose, skills: [matching], budget: 100,
    evidence: [pin('Criterion', 'reviewed-mappings')], dependencies: [pin('Resource', 'unique-aliases')],
  });
  function initial(className: string, purpose: string, level: Adoption['level']): Adoption {
    return {
      pin: pin('Adoption', className), graph: pin('Graph', className), conditions: conditionsFor(className, purpose),
      purpose, level, lesson: l1.pin, period: { from: deployment?.from ?? 10, until: 90 }, succession,
      authority: pin('Mandate', className + '-adopt'), assessment: pin('Review', className),
      endorsement: pin('Endorsement', className), release: pin('Release', className), mode: 'explicit',
    };
  }
  const analyst = { ...initial('dependency-analyst', 'dependency checks', 'mandatory'),
    ...(classGraph && { graph: pin('Graph', classGraph) }),
    ...(deployment && { conditions: {
      ...conditionsFor('dependency-analyst', 'dependency checks'),
      class: pin('Class', 'dependency-analyst', deployment.classRevision),
      persona: pin('Persona', 'dependency-analyst', deployment.personaRevision),
      mandate: pin('Mandate', deployment.mandate),
    } }) };
  const architect = initial('architect', 'identify investigation leads', 'recommended');

  function seed<T>(tag: string, target: Pin, payload: T, authority: Pin, issuer: string, at = 1) {
    store.seed({ tag, pin: target, graph: curator, issuer, authority, effectiveAt: at, recordedAt: at, payload });
  }
  if (!shared) seed('lesson', l1.pin, l1, synthesis, l1.author);
  if (!shared) seed('source', mapping7, {}, synthesis, 'service');

  function prepareRelease(adoption: Adoption, text?: string, programme = 'billing') {
    const lesson = store.read(adoption.lesson)?.payload as Lesson;
    const authority = pin('Mandate', 'disclose-' + adoption.release.name);
    const actor = 'Orders disclosure officer';
    const access: Access = {
      context: adoption.graph.context, programme: 'orders', purpose: adoption.purpose,
      actor, recipient: 'review-receipts',
    };
    const payload: Release = {
      pin: adoption.release, graph: adoption.graph, lesson: adoption.lesson, review: adoption.assessment,
      content: text ?? lesson.guidance, assumptions: lesson.conditions, limits: lesson.limits,
      conditions: adoption.conditions, audience: { programme, role: adoption.conditions.class.name },
      purpose: adoption.purpose, authority, period,
    };
    const now = adoption.period.from;
    const op: Operation<Release> = {
      id: 'disclosure:' + adoption.release.identity + ':' + adoption.release.revision,
      owner: actor, target: adoption.release, payload,
      basis: {
        context: access.context, proposal: adoption.release, temporal: 'current', policies: [authority],
        stamps: [{ scope: curator, collection: now }],
      },
    };
    store.setBasis(op.target, op.basis);
    store.grant(access, actor, op.target);
    store.grantEffect(access, actor, op.target);
    store.setDisclosureAuthority(authority, { role: 'discloser', actor, approved: payload, period, now });
    return { access, op };
  }

  function prepare({ payload, determination, change = 'initial', conclusion = 'satisfied', expires, noRelease,
    selfEndorsed, staleAssessment, wrongSubject }: AdoptionCase) {
    const { pin: target, authority, graph, conditions, period: { from: now } } = payload;
    const actor = payload.mode === 'explicit' ? 'Class authority' : 'Curator';
    const access: Access = { actor, context: graph.context, programme: 'billing', recipient: actor, purpose: payload.purpose };
    const basis = {
      context: graph.context, proposal: target, temporal: 'current' as const, policies: [succession],
      stamps: [{ scope: graph, collection: now }],
    };
    const op: Operation<Adoption> = { id: target.identity + ':' + target.revision, owner: actor, target, basis, payload };
    const scope = adoptionScopeKey(payload);
    const specialist = pin('Mandate', conditions.class.name + '-evaluate-aliases');
    const endorser = pin('Mandate', conditions.class.name + '-endorse-aliases');
    store.setBasis(target, basis);
    store.grant(access, op.owner, target);
    store.grantEffect(access, op.owner, target);
    store.setAdoptionScope(payload, {
      graph, conditions, criterion, now, policy: succession, automatic: ['clarification', 'examples'],
      audience: { programme: 'billing', role: conditions.class.name },
    });
    store.setDecisionAuthority(authority, {
      role: payload.mode, actor, scope, period: expires ? { ...period, until: now } : period,
      levels: [payload.level],
    });
    const assessment: Review = {
      pin: payload.assessment, actor: 'Orders-reviewer', mandate: specialist, criterion, proposal: target,
      subject: wrongSubject ? l2.pin : payload.lesson, period, conclusion, change,
      evidence: determination?.evidence ?? [mapping7],
      reasons: determination?.reasons ?? ['private-note: Reviewed the mapping contract.'],
      basis: staleAssessment ? { ...basis, stamps: [{ scope: graph, collection: now - 1 }] } : basis,
    };
    store.setDecisionAuthority(specialist, { role: 'specialist', actor: assessment.actor, scope, period });
    seed('review', assessment.pin, assessment, assessment.mandate, assessment.actor, now);

    const endorsement: Endorsement = {
      pin: payload.endorsement, actor: selfEndorsed ? l1.author : 'Methods officer', authority: endorser,
      lesson: payload.lesson, purpose: payload.purpose, conditions, period,
    };
    store.setDecisionAuthority(endorser, { role: 'endorser', actor: endorsement.actor, scope, period });
    seed('endorsement', endorsement.pin, endorsement, endorsement.authority, endorsement.actor, now);
    if (!noRelease && !expires && !selfEndorsed && !staleAssessment && !wrongSubject &&
        conclusion === 'satisfied' && !store.read(payload.release)) {
      const disclosure = prepareRelease(payload);
      release(store, disclosure.access, disclosure.op);
    }
    return { access, op };
  }

  function successor(name: string, options: Readonly<{
    mode?: Adoption['mode']; change?: Review['change']; conclusion?: Review['conclusion']; skills?: readonly Pin[];
  }> = {}): AdoptionCase {
    const { mode = 'automatic', change = 'clarification', conclusion, skills = analyst.conditions.skills } = options;
    const lesson: Lesson = change === 'new-procedure' ? l2 : {
      ...l1, pin: { ...l1.pin, revision: name }, prior: l1.pin,
      guidance: l1.guidance + ' Check the aliases in the reviewed mappings.',
    };
    if (!shared) seed('lesson', lesson.pin, lesson, synthesis, lesson.author);
    return { change, conclusion, payload: {
      ...analyst, pin: pin('Adoption', name), lesson: lesson.pin, prior: analyst.pin, mode,
      period: { from: 20, until: 90 }, authority: pin('Mandate', name + '-adopt'),
      assessment: pin('Review', name), endorsement: pin('Endorsement', name), release: pin('Release', name),
      conditions: { ...analyst.conditions, skills },
    } };
  }

  function decide(input: Adoption | AdoptionCase) {
    const { access, op } = prepare('payload' in input ? input : { payload: input });
    return adopt(store, access, op);
  }
  return { store, pin, decide, prepare, prepareRelease, analyst, architect, successor };
}

export function disclosureScenario() {
  const scenario = adoptionScenario();
  const { store, analyst, prepare, prepareRelease } = scenario;
  const adoption = prepare({ payload: analyst, noRelease: true });
  const content = 'When tracing dependencies through aliases, check the originating and consuming namespaces before accepting a match.';
  const decision = prepareRelease(analyst, content);
  const billingAccess: Access = {
    context: analyst.pin.context, programme: 'billing', actor: 'Billing analyst',
    recipient: 'billing-appointment', purpose: analyst.purpose,
  };
  const reader: GuidanceAccess = {
    now: 10, role: 'dependency-analyst', conditions: analyst.conditions, clearanceRequired: false, alternative: true,
  };
  store.setGuidanceAccess(billingAccess, analyst.pin, reader);
  const approvedView: Guidance = {
    lesson: analyst.lesson, adoption: analyst.pin, content,
    conditions: ['Within the reviewed mappings.'], limits: ['Assumes aliases are unique.'],
    level: 'mandatory', clearance: 'available', alternative: true,
  };
  return { ...scenario, billingAccess, decision, adoption, approvedView, reader };
}

export function actionScenario() {
  const { store, submissions } = contributionScenario();
  const { access, admission, op } = submissions[0]!;
  if (admission.kind !== 'deliberate') throw Error('Expected deliberate admission');
  const base = orders();
  const terms = { ...base.terms, lessons: true } as const;
  const policies = base.policies.map(policy => ({ ...policy, lessons: true }) as const);
  const start = {
    ...base.start, context: access.context, actor: access.actor, principal: access.actor,
    programme: access.programme, appointment: access.recipient, performer: access.recipient,
    classRevision: admission.classRevision.revision, personaRevision: admission.personaRevision.revision,
  };
  const handle = { owner: Symbol() };
  const { assertion } = op.payload;
  const binding = { action: 'contribute', requestId: 'submission-1', target: 'target-1' } as const;
  const request = { ...binding, references: ['confirmed-assertion'], observation: 'Observed an indirect reader.',
    outcome: 'Verified the alias in the mapping.' } satisfies Action;
  const inputs: Inputs = {
    handle, snapshot: { start, actions: [], invalidated: false, status: 'running' },
    terms, policies, now: admission.effectiveAt,
    remaining: { actions: 4, bytes: 4096, milliseconds: 400, money: 0, turns: 4 },
    card: { task: 'Submit an observation.', actions: ['contribute'], bindings: [binding],
      references: [{ id: 'confirmed-assertion', ref: { ...assertion.pin, namespace: assertion.pin.namespace! } }] },
    confirmed: [{ id: 'confirmed-assertion', pin: assertion.pin }],
    authoring: { purpose: access.purpose, graph: admission.graph, workGraph: assertion.graph, work: assertion.pin,
      authority: admission.authority,
      bindings: [{ ...binding, pin: op.target, basis: op.basis, references: request.references }],
      check: (presented, admitted) => presented === handle && admitted === start },
  };
  return { store, inputs, request, admittedAppointment: start.appointment,
    effect: () => store.read(op.target), retire: () => store.retire(access, op.target) };
}

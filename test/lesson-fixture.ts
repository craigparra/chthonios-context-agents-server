import { pinKey, type Access, type Occurrence, type Pin } from '../src/memory/policy.ts';
import type { Assertion, Claim, Contribution, Lesson } from '../src/lessons/records.ts';
import type { ContributionWork, LessonAdmission } from '../src/lessons/contributions.ts';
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

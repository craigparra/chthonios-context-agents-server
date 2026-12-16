import type { Pin } from '../src/memory/policy.ts';
import type { Assertion, Claim, Lesson } from '../src/lessons/records.ts';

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

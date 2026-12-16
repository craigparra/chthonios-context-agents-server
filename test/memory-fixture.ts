import { createHash } from 'node:crypto';
import type { Copy, Response } from '../src/memory/read.ts';
import type { Receipt } from '../src/memory/acceptance.ts';
import type { Basis } from '../src/memory/assessment.ts';
import type { Profile } from '../src/memory/profile.ts';
import type { Intent, Pin } from '../src/memory/policy.ts';

export function pin(kind: string, name: string, revision = '1'): Pin {
  const group = kind === 'Graph' ? 'prov' : kind === 'Evidence' ? 'eval' : 'fixture';
  return {
    context: 'orders', apiVersion: group + '.chthonios.org/v1', namespace: 'orders',
    kind: kind === 'Graph' ? 'Entity' : kind, name, revision, identity: kind + '-' + name + '-original',
  };
}

export function monday(): Basis {
  const source = pin('Acceptance', 'OrdersPlan');
  const commitment = pin('Commitment', 'plan');
  return {
    complete: true, duty: { commitment, open: true }, authority: 'Orders', subject: { ...source },
    occurrence: {
      id: 'monday', source, programme: 'Orders', trigger: 'duty-accepted',
      effectiveAt: 10, recordedAt: 12,
    },
    requirements: [{
      id: 'continuity', revision: '1', policy: pin('Policy', 'Orders'), from: 1, until: 20,
      trigger: 'duty-accepted', obligation: 'plan-check', perspective: 'office', share: 'plan-record',
      reuse: false, criteria: pin('Criteria', 'continuity'),
      acceptance: {
        commitment, from: 5, until: 20, recordedAt: 11,
        conditions: true, mandate: true, reservation: { winner: 'plan-check' },
        operational: true, disputed: false,
      },
      scope: {
        participant: 'Secretariat', capacity: 'office', owner: 'Secretariat',
        graph: pin('Graph', 'Secretariat'), mandate: pin('Mandate', 'Orders'),
        decision: pin('Decision', 'appoint'), principal: 'secretariat',
        author: 'policy-service', custodian: 'Secretariat',
      },
      procedure: procedure('record'),
      funding: { payer: 'office', decision: pin('Decision', 'office-funds') },
    }],
  };
}

export function procedure(kind: 'record' | 'retain' | 'investigate'): Intent['procedure'] {
  const executor = { record: 'policy-service', retain: 'memory-service', investigate: 'specialist' }[kind];
  return {
    kind, pin: pin('Procedure', kind), executor,
    criteria: pin('Criteria', kind), constraints: 'internal',
    assurance: kind === 'investigate' ? 'independent' : 'routine',
    inputs: kind === 'investigate' ? ['acceptance', 'assignment', 'closure'].map(name => pin('Evidence', name)) : [],
    ceiling: kind === 'investigate' ? 3 : 2,
  };
}

function term(group: string, namespace: string, kind: string, name: string) {
  return { apiVersion: group + '.chthonios.org/v1', namespace, kind, name };
}

export function profile(graphs: ReadonlyMap<string, string> = new Map(), targets: Pin[] = []): Profile {
  const { inputs } = procedure('investigate');
  return {
    graphs: [...new Map([['Secretariat', 'Secretariat'], ...graphs])].map(([name, owner]) =>
      ({ pin: pin('Graph', name), owner })),
    targets: [monday().subject, pin('Acceptance', 'review'), pin('Outcome', 'failed'), pin('Outcome', 'succeeded'),
      ...inputs, ...structuredClone(targets)],
    types: ['episodic', 'prospective', 'semantic'].map(name => ({
      concept: term('skos', 'memory', 'Concept', name),
      scheme: term('skos', 'memory', 'ConceptScheme', 'MemoryTypeScheme'),
    })),
    properties: {
      recalls: term('owl', 'memory', 'ObjectProperty', 'recalls'),
      interpretation: term('owl', 'memory', 'ObjectProperty', 'interpretation'),
      status: term('owl', 'context', 'ObjectProperty', 'status'),
      supports: term('owl', 'eval', 'ObjectProperty', 'supports'),
      refutes: term('owl', 'eval', 'ObjectProperty', 'refutes'),
    },
    candidate: term('skos', 'context', 'Concept', 'candidate'),
    claim: { predicate: term('owl', 'dcterms', 'DatatypeProperty', 'description'), object: 'literal' },
    investigation: [
      { literal: 'The plan check was accepted.', evidence: inputs[0]!, role: 'supports' },
      { literal: 'The Secretariat holds the assignment.', evidence: inputs[1]!, role: 'supports' },
      { literal: 'The plan check has been closed.', evidence: inputs[2]!, role: 'refutes' },
    ],
  };
}

// Tuesday's revision permits retrospective review. Only the bounded Curator
// commission supplies a Friday trigger, with Monday's original as subject.
export function friday(candidate?: Receipt): Basis {
  const facts = monday();
  facts.occurrence = {
    ...facts.occurrence, id: 'friday', source: pin('Acceptance', 'review'), effectiveAt: 50, recordedAt: 51,
  };
  const rule = facts.requirements[0]!;
  rule.policy = pin('Policy', 'Orders', '2');
  rule.revision = '2';
  rule.from = 20;
  rule.until = 60;
  rule.obligation = 'review-plan-check';
  rule.scope.decision = pin('Decision', 'Curator-review');
  rule.scope.mandate = pin('Mandate', 'Curator');
  rule.acceptance = {
    ...rule.acceptance!, commitment: pin('Commitment', 'review'), from: 50, until: 60,
    recordedAt: 51, reservation: { winner: rule.obligation },
  };
  delete rule.share;
  rule.reuse = !!candidate;
  if (candidate) rule.assessment = { candidate };
  return facts;
}

export function discussion(target: Pin): [Response, Response, Response] {
  const statement = (name: string) => ({ ...pin('Statement', name), apiVersion: 'context.chthonios.org/v1' });
  const graph = pin('Graph', 'Overseer');
  const base = { target, graph, status: 'candidate' as const };
  return [
    { ...base, role: 'challenges', pin: statement('objection'), author: 'Overseer', at: 40,
      source: { ...pin('Recollection', 'response'), apiVersion: 'memory.chthonios.org/v1' },
      reason: 'The private assignment contradicts this interpretation.' },
    { ...base, role: 'replaces', pin: statement('correction'), author: 'Secretariat', at: 41,
      source: statement('replacement'), reason: 'The check remains open.' },
    { ...base, role: 'refutes', pin: statement('refutation'), author: 'evaluator', at: 42,
      source: pin('Evidence', 'counterexample'), reason: 'The assignment was rescinded.' },
  ];
}

export function preserved(source: Pin, original: string, start = 0, end = Buffer.byteLength(original)): Copy {
  const name = 'mapping-' + start + '-' + end;
  const location = pin('Copy', name);
  const text = Buffer.from(original).subarray(start, end).toString();
  return {
    location, text, provenance: { pin: pin('Preservation', name), location, source, start, end,
      size: Buffer.byteLength(original), sourceDigest: createHash('sha256').update(original).digest('hex'),
      digest: createHash('sha256').update(text).digest('hex') },
  };
}

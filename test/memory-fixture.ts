import { createHash } from 'node:crypto';
import type { Copy, Response } from '../src/memory/read.ts';
import type { Receipt } from '../src/memory/acceptance.ts';
import type { Basis } from '../src/memory/assessment.ts';
import type { Profile } from '../src/memory/profile.ts';
import type { AttemptKey, Snapshot } from '../src/execution/admission.ts';
import { observe, roles, type Facts } from '../src/memory/reconcile.ts';
import type { MemoryService } from './memory-service.ts';
import { qualify, type Access, type Intent, type Pin } from '../src/memory/policy.ts';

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
export function friday(candidate?: Receipt): Facts {
  const facts: Facts = monday();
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
  facts.commission = {
    trigger: { ...facts.occurrence.source }, subject: { ...facts.subject },
    mandate: { ...rule.scope.mandate }, from: 50, until: 60,
  };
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

export function outcomeId({ context, attempt }: AttemptKey) {
  return JSON.stringify(['finish', context, attempt]);
}

export function outcome({ start, finish }: Snapshot, effectiveAt: number): Facts {
  if (!finish) throw Error('Unfinished attempt');
  const id = outcomeId(start);
  const name = createHash('sha256').update(id).digest('hex');
  const source = { ...pin('Outcome', 'finish-' + name), context: start.context, identity: id };
  const facts = monday();
  delete facts.duty;
  const trigger = finish.status;
  facts.occurrence = { id, trigger, programme: start.programme, source, effectiveAt, recordedAt: effectiveAt };
  facts.subject = source;
  const rule = facts.requirements[0]!;
  const period = { from: 0, until: 20000 };
  const obligation = trigger + '-' + name;
  facts.requirements = [{
    ...rule, ...period, id: trigger + '-account', trigger, obligation,
    policy: pin('Policy', trigger + '-outcomes'), share: 'outcome-account',
    acceptance: { ...rule.acceptance!, ...period, recordedAt: 0, reservation: 'none-required',
      commitment: pin('Commitment', trigger + '-outcomes') },
  }];
  return facts;
}

export function configureMemory(store: MemoryService, clients: Access[]) {
  store.policy.seedProgrammeGrant('orders', {
    ref: 'office', programme: 'Orders', goalRevision: 'goal', issuer: 'Orders', recipient: 'Orders',
    mandate: 'office', inputs: [], tools: [], term: 20000, budget: 10, delegation: true,
  });
  for (const access of clients) store.allowReconciliation(access, 'default');
  store.configureOrders(clients);
}

export function grantProcessing(store: MemoryService, clients: Access[], intent: Intent) {
  const { executor, verifier, assessor, issuer } = roles(intent);
  store.authoriseFormation(executor, intent, 'default');
  store.authoriseVerification(verifier, intent, 'default');
  if (intent.origin === 'policy') {
    store.authoriseAssessment(assessor, intent, 'default');
    store.authoriseAssessment(issuer, intent, 'default');
    store.allowMemory(issuer, intent.key, 'accept', 'default');
  }
  for (const client of clients) {
    store.allowMemory(client, intent.key, 'inspect', 'default');
    store.allowMemory(client, intent.key, 'source', 'default');
  }
}

export function registerMemory(store: MemoryService, clients: Access[], facts: Facts, open = false) {
  store.seedFacts(facts, open);
  for (const client of clients) {
    store.allowPin(client, facts.occurrence.source, 'history', 'default');
    store.allowPin(client, facts.subject, 'history', 'default');
  }
  const { intents } = qualify(facts);
  for (const intent of intents) {
    grantProcessing(store, clients, intent);
    store.allowFunding(intent, 'default');
  }
  return intents;
}

export function ruleSession(store: MemoryService, access: Access, occurrenceId: string) {
  return observe(store, access, occurrenceId);
}

export function route(store: MemoryService, access: Access, occurrenceId: string) {
  return observe(store, access, occurrenceId);
}

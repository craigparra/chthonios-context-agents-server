import type { Start } from '../src/execution/admission.ts';
import type { ExecutionPolicy, Terms } from '../src/execution/terms.ts';
import { pinKey, type Pin } from '../src/memory/policy.ts';
import type { Binding, DutyFacts } from '../src/retrieval/policy.ts';

export type OrdersFacts = Readonly<{
  start: Start;
  terms: Terms;
  policies: readonly ExecutionPolicy[];
  bindings: readonly Binding[];
  facts: DutyFacts;
  pins: Readonly<Record<'plan' | 'duty' | 'finding' | 'mapping7' | 'mapping8' | 'correction', Pin>>;
}>;

export function orders(): OrdersFacts {
  const scope = { context: 'orders', programme: 'Orders', goalRevision: 'orders-goal-r1' };
  function pin(kind: string, name: string, revision = '1') {
    return {
      context: scope.context, namespace: 'orders', apiVersion: 'context.chthonios.org/v1',
      kind, name, revision, identity: kind + '-' + name + '-original',
    };
  }
  const plan = pin('Plan', 'orders');
  const duty = pin('Duty', 'check-ledger');
  const finding = pin('Finding', 'ledger-alias');
  const mapping7 = pin('Mapping', 'ledger', '7');
  const mapping8 = pin('Mapping', 'ledger', '8');
  const correction = pin('Correction', 'alias-qualification');
  const limits = {
    attempts: 3, cap: 20, deadline: 10000, turns: 16, actions: 32,
    messageBytes: 65536, contextBytes: 32768, outputBytes: 4096,
  };
  const terms: Terms = {
    ...limits, revision: 'review-r1', readerRevision: 'reader-r1', retrieval: true,
    task: 'Review the Orders plan against the Ledger alias finding.', result: 'finding-with-evidence',
    models: ['standard'], inputs: [plan], initial: [], trigger: plan, skills: [],
  };
  const policies: ExecutionPolicy[] = ['class-r1', 'delegate-r1', 'root-r1'].map(revision => ({
    revision, retrieval: true, models: terms.models, providers: ['scripted'], locations: ['AU'],
    sensitivity: 'public', skills: [],
  }));
  const actor = 'secretariat';
  const appointment = 'secretariat-appointment';
  const commission = 'Orders-review';
  const start: Start = {
    ...scope, appointment, commission, actor, principal: actor, performer: appointment, attempt: 'first',
    classRevision: 'secretariat-r1', personaRevision: 'persona-r1', generation: 1, version: 1,
    limits, termsRevision: terms.revision, policyRevisions: policies.map(p => p.revision),
    runtime: process.version, reserved: limits.cap, startedAt: 1, chain: [commission, 'delegate', 'root'],
    evidence: {
      id: commission, actor, action: 'start', target: appointment, authority: 'root', ruleRevision: 'constitution-r1',
      reason: 'Approved commission', effectiveTime: 0, order: 1,
    },
  };
  function binding(level: Binding['level'], owner: string, ownerRevision: string): Binding {
    return {
      ...scope, level, owner, ownerRevision, pin: pin('RetrievalPolicy', level),
      routes: ['graph', 'property', 'temporal', 'association', 'semantic'],
      limits: { mandatory: 32, pages: 4, candidates: 24, depth: 3, fanout: 8, bytes: 4096 },
      ranking: { name: level }, requirements: ['check-ledger'],
    };
  }
  const bindings = [
    binding('class', start.classRevision, policies[0]!.revision),
    binding('mandate', start.evidence.authority, policies.at(-1)!.revision),
    binding('commission', commission, terms.revision),
  ];
  const facts: DutyFacts = {
    ...scope, commission, complete: true, trigger: plan, acceptance: [{ id: 'check-ledger', duty }],
    acceptanceMemory: pin('Memory', 'accepted-ledger'), constraints: [mapping8],
    links: new Map([
      [pinKey(duty), [finding]], [pinKey(plan), [duty]], [pinKey(finding), [mapping7, correction]],
      [pinKey(mapping7), []], [pinKey(mapping8), []], [pinKey(correction), [finding]],
    ]),
  };
  return { start, terms, policies, bindings, facts, pins: { plan, duty, finding, mapping7, mapping8, correction } };
}

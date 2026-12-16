import type { Run } from '../src/execution/admission.ts';
import { resourceKey, type ExecutionPolicy, type ResourceRef, type Terms } from '../src/execution/terms.ts';
import { registry } from '../src/identity.ts';
import type { Question, ResearchReceipt } from '../src/retrieval/research.ts';
import { orders } from './retrieval-fixture.ts';
import { ledger, type Trace } from './retrieval-rehearsal.ts';
import { RetrievalService } from './retrieval-service.ts';
import { request } from './service.ts';

export type ReviewFixture = Awaited<ReturnType<typeof reviewOrders>>;

export async function rehearse(change: 'refutation' | 'billing'): Promise<Trace> {
  return ledger(await reviewOrders({ ledgerReview: true }), change);
}

export async function reviewOrders({ ledgerReview = false } = {}) {
  const service = new RetrievalService();
  const { policy, identity } = service;
  const { terms, policies, pins, start } = orders();
  const { context, programme, goalRevision } = start;
  const platform = registry(identity, context, 'platform', policy);
  const plan = { ...pins.plan, namespace: 'orders' };
  const finding = { ...pins.finding, namespace: 'orders' };
  const initial = ledgerReview ? [plan, finding] : [plan];
  const history = { ...plan, name: 'migration', kind: 'History', identity: 'migration-original' };
  const material = { sensitivity: 'public', locations: ['AU'] } as const;
  service.seedMaterial({ ...material, ref: plan, text: 'Orders will preserve the Ledger alias.' }, false, plan.identity);
  if (ledgerReview) service.seedMaterial({ ...material, ref: finding,
    text: 'One month ago Ledger read orderNumber through the alias in mapping 7.' }, false, finding.identity);
  const appendix = ledgerReview ? ' Migration audit • retained.\n'.repeat(650) : '';
  service.seedMaterial({ ...material, ref: history, text: 'The earlier Ledger migration retained orderNumber.' + appendix },
    false, history.identity);
  const limits = { tools: ['readMapping'], term: 20000 };
  const common = { ...limits, programme, goalRevision, mandate: 'root', issuer: programme };
  const grants = policies.slice(1);
  for (const [i, ref] of ['delegate', 'root'].entries()) {
    policy.seedProgrammeGrant(context, { ...common, inputs: [...initial, history].map(resourceKey),
      ref, recipient: programme, budget: 80, delegation: true, ...(i === 0 && { parent: 'root' }) });
    service.seedPolicy(context, 'grant', ref, grants[i]!);
  }

  async function appoint(name: string, inputs: ResourceRef[], budget: number, execution: ExecutionPolicy) {
    const revision = name + '-review-r1';
    const original = identity.currentRevision(context, 'secretariat-r1')!;
    const agentClass = { ...original.agentClass, name };
    const personaVersion = name + '-persona-r1';
    identity.seedRevision(context, revision, {
      ...original, approval: 'approve-' + revision, agentClass, personaVersion,
      limits: { ...limits, inputs: inputs.map(resourceKey), budget, delegation: name === 'secretariat' },
    });
    const appointment = { ...request, revision, principal: name, requestId: 'appoint-' + name, decision: 'seat-' + name };
    const id = identity.approveAppointment(context, appointment, 'constitution');
    policy.bind(context, id, name);
    const agent = await platform.appoint(appointment);
    const persona = { ...agentClass, context, kind: 'Persona', revision: personaVersion };
    service.seedMaterial({ ...material, ref: persona, text: 'You are the Orders ' + name + '.' }, false, personaVersion);
    service.seedPolicy(context, 'class', revision, execution);
    service.seedCatalogue(context, revision, { preferred: 'standard', catalogue: [{
      model: 'standard', provider: 'scripted', sensitivity: 'public', location: 'AU',
      tools: true, reasoning: ['low'], contextBytes: 32768, maximum: 2,
    }] });
    return { agent, persona: { ...persona, identity: personaVersion } };
  }

  const researchPolicy = { ...policies[0]!, revision: 'librarian-policy-r1' };
  const reviewer = await appoint('secretariat', initial, 60, policies[0]!);
  const researcher = await appoint('librarian', [history], 12, researchPolicy);
  const secretariat = reviewer.agent;
  const librarian = researcher.agent;
  const parent = { ...common, grant: 'delegate', ref: start.commission, recipient: secretariat.id,
    inputs: initial.map(resourceKey), budget: 60, delegation: true };
  policy.seedCommission(context, parent);
  function run(attempt: string): Run {
    const request = { context, attempt, actor: secretariat.principal, appointment: secretariat.id, commission: parent.ref };
    service.allowRead(request.actor, programme, request, true);
    return request;
  }
  const review: Terms = { ...terms, turns: 10, actions: 48, inputs: initial,
    initial: ledgerReview ? initial : [], trigger: plan };
  service.seedTerms(run('first'), review);
  const question: Question = {
    requestId: 'alias-history', question: 'Did the earlier Ledger migration retain compatibility through the alias?',
    scope: 'Ledger migration history', deliverable: 'Historical comparison with citations', deadline: 9000, maximum: 12,
  };
  const child = { ...parent, ref: 'Orders-history', recipient: librarian.id, inputs: [resourceKey(history)],
    delegation: false, budget: 12 };
  const research: Terms = { ...review, revision: 'history-r1', attempts: 1, turns: 6, cap: 12,
    inputs: [history], initial: [], trigger: history, task: question.deliverable, deadline: question.deadline };
  service.seedResearch({
    parent, child, generation: librarian.generation, classRevision: librarian.currentRevision,
    run: { context, attempt: 'research', actor: librarian.principal, appointment: librarian.id, commission: child.ref },
    scope: question.scope, deliverable: question.deliverable, terms: research, policies: [researchPolicy, ...grants],
  });
  const toLibrarian = { context, programme, actor: librarian.principal, recipient: librarian.id, purpose: 'question' };
  const toSecretariat = { context, programme, actor: secretariat.principal, recipient: secretariat.id, purpose: 'handover' };
  // Each visible duty, constraint, linked record and comparison has an
  // exact purpose-specific grant, independent of ordinary worker reads.
  const packetFacts = [plan, pins.finding, pins.duty, pins.mapping7, pins.mapping8, pins.correction, history];
  for (const access of [toLibrarian, toSecretariat, { ...toSecretariat, purpose: 'note' },
    { ...toSecretariat, purpose: 'attention' }]) {
    for (const pin of packetFacts) service.allowPin(access, pin, 'read', true);
  }
  for (const pin of [pins.duty, history]) service.allowPin({ ...toLibrarian, purpose: 'attention' }, pin, 'read', true);
  service.allowPin(toLibrarian, reviewer.persona, 'read', true);
  for (const pin of [reviewer.persona, researcher.persona]) service.allowPin(toSecretariat, pin, 'read', true);
  service.allowPin({ ...toLibrarian, purpose: 'note' }, history, 'read', true);
  const childRun = (receipt: ResearchReceipt): Run => service.childRun(receipt);
  return { service, secretariat, librarian, run, childRun, question, plan, history, toLibrarian, toSecretariat };
}

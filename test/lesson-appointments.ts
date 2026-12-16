import type { Run } from '../src/execution/admission.ts';
import { resourceKey } from '../src/execution/terms.ts';
import { registry, type Appointment, type GraphItem, type Request } from '../src/identity.ts';
import type { Action, ActionBinding } from '../src/lessons/actions.ts';
import type { Adoption } from '../src/lessons/adoption.ts';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import { fixture } from './lesson-decisions.ts';
import { adoptionScenario, example } from './lesson-fixture.ts';
import { alias, LessonService, ref } from './lesson-service.ts';
import { orders } from './retrieval-fixture.ts';
import { request } from './service.ts';

export type World = Awaited<ReturnType<typeof lessonAppointments>>;
type Role = 'first' | 'second' | 'billing' | 'curator';
type Material = { pin: Pin; text: string };
type Command = { action: Action['action']; target: Pin; references: Pin[]; examined?: number };
type Job = { task: string; materials: Material[]; commands: Command[]; work?: Pin; authority?: Pin;
  graph?: Pin; duty?: Pin; adoptions?: Pin[]; capacity?: number };

export async function lessonAppointments() {
  const service = new LessonService();
  const { store, policy, identity } = service;
  let scenario = adoptionScenario(store);
  const { pin } = scenario;
  const data = example();
  const context = data.first.pin.context;
  const platform = registry(identity, context, 'platform', policy);
  const requests = {} as Record<Role, Request>;
  const commissions = new Map<string, string>();
  const first = pin('Contribution', 'first-reader');
  const second = pin('Contribution', 'second-reader');
  const copy = pin('Contribution', 'derived-reader');
  const challenge = pin('Challenge', 'namespace-ambiguity');
  const billingInputs = [pin('Source', 'orderNumber-alias'), pin('Contract', 'authoritative-ledger-readers'),
    pin('Source', 'second-namespace'), data.l1.pin, data.l2.pin, scenario.analyst.pin, pin('Adoption', 'L2')];
  const limits = { tools: [], term: 20000, budget: 100, delegation: false };
  const publicText = { sensitivity: 'public', locations: ['AU'] } as const;
  const execution = { ...orders().policies[0]!, lessons: true } as const;
  const contextBytes = 65536;
  policy.setTime(15);
  for (const name of ['dependency-analyst', 'curator']) {
    const standing = name === 'curator';
    const agentClass = { ...identity.currentRevision('orders', 'secretariat-r1')!.agentClass, name };
    const revision = name + '-r1';
    const personaVersion = name + '-persona-r1';
    const allowed = standing ? [first, second, copy, challenge, data.l1.pin, data.derivative.pin] :
      [data.first.pin, data.second.pin, data.derivative.pin, data.mapping7, data.secondMapping,
        data.derivativeReport, ...billingInputs];
    identity.seedRevision(context, revision, { agentClass, personaVersion, approval: 'approve-' + revision,
      lifetime: standing ? 'standing' : 'temporary', limits: { ...limits, inputs: allowed.map(p => resourceKey(ref(p))) } });
    service.seedPolicy(context, 'class', revision, execution);
    service.seedMaterial({ ...publicText, text: 'You are the ' + name + '.',
      ref: { ...agentClass, context, kind: 'Persona', revision: personaVersion } }, false, personaVersion);
    service.seedCatalogue(context, revision, { preferred: 'standard', catalogue: [{
      model: 'standard', provider: 'scripted', ...publicText, location: 'AU',
      tools: true, reasoning: ['low'], contextBytes, maximum: 2,
    }] });
  }

  for (const [role, principal] of Object.entries({
    first: data.first.author, second: data.second.author, billing: 'Billing analyst', curator: 'Curator',
  })) {
    const standing = role === 'curator';
    requests[role as Role] = { ...request, principal, decision: 'seat-' + role, requestId: 'appoint-' + role,
      revision: standing ? 'curator-r1' : 'dependency-analyst-r1',
      ...(!standing && { programme: role === 'billing' ? 'billing' : 'orders' }) };
  }

  const graph = (agent: Appointment) => pin('Graph', agent.graph);
  async function appoint(role: Role) {
    const seat = requests[role];
    const prior = [...identity.agents.values()].find(a => a.request.requestId === seat.requestId);
    if (prior) return platform.appoint(seat);
    const id = identity.approveAppointment(context, seat, seat.programme ? 'panel-grant' : 'constitution');
    policy.bind(context, id, seat.principal);
    const agent = await platform.appoint(seat);
    if (!seat.programme) return agent;
    if (scenario.analyst.graph.name !== agent.classGraph) scenario = adoptionScenario(store, agent.classGraph, {
      classRevision: agent.currentRevision, personaRevision: agent.currentPersona, mandate: 'billing-mandate', from: policy.now(),
    });
    const programme = seat.programme;
    const mandate = role + '-mandate';
    const commission = role + '-commission';
    const inputs = role === 'billing' ? billingInputs : role === 'first' ? [data.first.pin, data.mapping7] :
      [data.second.pin, data.secondMapping, data.derivative.pin, data.derivativeReport];
    issue(agent, commission, programme, mandate, inputs);
    const assign = { action: 'assign', actor: programme, commission, decision: 'issue-' + role } as const;
    identity.approveChange(context, id, assign);
    const current = await registry(identity, context, programme, policy).change(id, assign);
    if (role === 'first' || role === 'second') {
      const duty: GraphItem = { owner: id, programme, mandate, kind: 'duty', reference: 'retain-' + role,
        attribution: current.history.at(-1)!.evidence, content: 'Preserve the source and observation in ' + current.graph };
      identity.seedItem(current.graph, duty);
      const assertion = { ...data[role], graph: graph(current) };
      for (const row of [assertion, ...(role === 'second' ? [{ ...data.derivative, graph: graph(current) }] : [])]) {
        store.seed({ tag: 'assertion', pin: row.pin, payload: row, issuer: row.author, graph: row.graph,
          authority: pin('Mandate', mandate), effectiveAt: 10, recordedAt: 10 });
      }
      for (const source of inputs.filter(p => p.kind === 'Resource')) {
        store.seed({ tag: 'source', pin: source, payload: {}, issuer: programme, graph: graph(current),
          authority: pin('Mandate', mandate), effectiveAt: 9, recordedAt: 9 });
      }
    }
    return current;
  }

  function issue(agent: Appointment, commission: string, programme: string, mandate: string, pins: Pin[]) {
    const bounds = { ...limits, inputs: pins.map(p => resourceKey(ref(p))), programme, mandate,
      goalRevision: programme + '-goal-r1', issuer: programme };
    policy.seedProgrammeGrant(context, { ...bounds, ref: mandate, recipient: programme, delegation: true });
    policy.seedCommission(context, { ...bounds, ref: commission, grant: mandate, recipient: agent.id });
    service.seedPolicy(context, 'grant', mandate, { ...execution, revision: mandate + '-r1' });
    commissions.set(commission, agent.id);
  }

  async function retire(agent: Appointment) {
    const issued = policy.commission(context, agent.commission!)!;
    const { programme, mandate } = issued;
    if (policy.balance(context, issued.ref)?.held !== 0) throw Error('Unsettled work');
    const status = service.terminalStatus(agent);
    for (const row of (await identity.closure(agent.id)).duties) {
      const duty = (await identity.item(agent.graph, programme, row.duty))!;
      const transfer = { action: 'transfer', actor: programme, ref: 'transfer-' + row.duty,
        originalDecision: row.originalDecision, acceptance: { participant: 'Secretariat', decision: 'accept-' + row.duty } } as const;
      identity.approveDisposition(context, agent.id, programme, duty);
      identity.recordDisposition(context, duty, transfer);
      identity.acceptTransfer(context, duty, transfer);
    }
    identity.recordOutcome(context, { ref: 'outcome-' + issued.ref, actor: programme, target: agent.id,
      status, programme, mandate, commission: issued.ref });
    const retire = { action: 'retire', actor: programme, decision: 'archive-' + issued.ref } as const;
    identity.approveChange(context, agent.id, retire);
    return registry(identity, context, programme, policy).change(agent.id, retire);
  }

  const seeded = new Set<string>();
  function prepare(agent: Appointment, attempt: string, job: Job) {
    const actor = agent.principal;
    const permitted = agent.request.programme === 'orders' ? ['contribute'] :
      agent.request.programme === 'billing' ? ['use', 'challenge'] : ['propose', 'impact', 'review'];
    if (job.commands.some(c => !permitted.includes(c.action))) throw Error('Unavailable');
    const programme = agent.request.programme ?? 'billing';
    const commission = agent.commission ?? 'curator-' + attempt;
    const purpose = scenario.analyst.purpose;
    const access = { context, actor, programme, recipient: agent.id, purpose };
    if (agent.request.programme === 'billing' &&
        job.materials.some(m => m.pin.kind === 'Lesson' || m.pin.kind === 'Adoption')) throw Error('Unavailable');
    const releases = service.select(access, job.adoptions ?? [], job.capacity ?? 8);
    const materials = [...job.materials, ...releases.flatMap(row => [
      { pin: row.lesson, text: row.content }, { pin: row.adoption, text: JSON.stringify(row) },
    ])];
    const pins = materials.map(m => m.pin);
    if (!agent.commission) issue(agent, commission, programme, commission + '-mandate', pins);
    const issued = policy.commission(context, commission)!;
    const run: Run = { context, attempt, actor, appointment: agent.id, commission };
    const workGraph = graph(agent);
    const destination = job.graph ?? (agent.commission ? pin('Graph', agent.classGraph) : pin('Graph', 'class-lessons'));
    const authority = job.authority ?? pin('Mandate', issued.mandate);
    const duty = job.duty ?? pin('Duty', commission);
    const trigger = pins[0]!;
    const inputs = (agent.request.programme === 'billing' ? billingInputs : pins).map(ref);
    const persona = { ...identity.currentRevision(context, agent.currentRevision)!.agentClass,
      kind: 'Persona', context, identity: agent.currentPersona, revision: agent.currentPersona };
    for (const { pin, text } of materials) service.ensureMaterial(pin, text);
    for (const p of [...pins, persona, duty]) for (const reason of [purpose, 'note', 'attention']) {
      service.allowPin({ ...access, purpose: reason }, p, 'read', true);
    }
    service.allowRead(actor, programme, run, true);
    if (!seeded.has(commission)) service.seedTerms(run, { ...orders().terms, contextBytes, messageBytes: 131072, lessons: true,
      task: job.task, attempts: 10, actions: 64, turns: 24, cap: 40, revision: attempt + '-r1',
      inputs, initial: inputs, trigger: ref(trigger) });
    seeded.add(commission);
    const bindings: ActionBinding[] = job.commands.map(({ action, target, references, examined }, i) => {
      const basis: Basis = { context, proposal: target, temporal: 'current', policies: [authority],
        stamps: [{ scope: destination, collection: 1 }] };
      if (action !== 'impact') {
        store.setBasis(target, basis);
        store.grant(access, actor, target);
        store.grantEffect(access, actor, target);
      }
      const common = { owner: actor, graph: destination, authority, author: actor, delivered: references,
        effectiveAt: policy.now(), recordedAt: policy.now() };
      if (action === 'contribute') store.admit(access, target, { ...common, kind: 'deliberate',
        instance: agent.id, sourceGraph: workGraph, class: agent.classGraph, custodyEligible: true,
        classRevision: pin('Class', 'dependency-analyst', agent.currentRevision), personaRevision: persona });
      if (action === 'propose') store.admit(access, target, { ...common, kind: 'curator', steward: actor });
      return { action, target: alias(target), requestId: action + '-' + i, pin: target,
        basis, references: references.map(alias),
        ...(action === 'impact' && { query: { challenge: target, examined: examined ?? 32, bytes: 32768 } }) };
    });
    service.assign({ task: job.task, access, run, materials, releases, authoring: { purpose, authority, graph: destination,
      workGraph, work: job.work ?? trigger, bindings } });
    service.seedRetrieval(run, start => {
      const { goalRevision } = start;
      const current = orders().bindings.map(b => ({ ...b, context, programme, goalRevision, requirements: [],
        pin: { ...b.pin, context }, owner: b.level === 'commission' ? commission :
          b.level === 'class' ? agent.currentRevision : issued.mandate,
        ownerRevision: b.level === 'commission' ? start.termsRevision :
          b.level === 'class' ? start.policyRevisions[0]! : start.policyRevisions.at(-1)! }));
      return { bindings: current, facts: { context, programme, commission, goalRevision, complete: true, trigger,
        acceptance: [{ id: duty.name, duty }], constraints: releases.map(row => row.adoption),
        links: new Map([...pins, duty].map(p => [pinKey(p), []])) },
        basis: { context, temporal: 'current', proposal: trigger, policies: current.map(b => b.pin),
          stamps: [{ scope: workGraph, collection: 1 }] },
        purpose, authority: issued.mandate, sources: [], operations: ['note', 'proof', 'lesson'], expires: start.limits.deadline,
        reserve: { actions: 1, turns: 0, money: 0, milliseconds: 1, bytes: 0 },
        nextCall: { actions: 1, turns: 1, money: 2, milliseconds: 1, bytes: 0 } };
    });
    return { run, access, authority, bindings, graph: destination, workGraph, materials };
  }

  function grantGuidance(access: Access, adoption: Adoption, alternative: boolean, clearanceRequired: boolean) {
    const agent = identity.agents.get(access.recipient);
    const commission = agent?.commission && policy.commission(context, agent.commission);
    const { conditions } = adoption;
    if (!agent || !commission || agent.classGraph !== adoption.graph.name || agent.principal !== access.actor ||
        commission.programme !== access.programme || commission.mandate !== conditions.mandate.name ||
        agent.currentRevision !== conditions.class.revision || agent.currentPersona !== conditions.persona.revision) {
      throw Error('Unavailable');
    }
    store.setGuidanceAccess(access, adoption.pin, { role: conditions.class.name, conditions, now: policy.now(),
      alternative, clearanceRequired });
  }

  function billing(agent: Appointment, alternative = true) {
    if (!store.read(scenario.analyst.pin) || agent.request.programme !== 'billing') throw Error('Missing adoption');
    return fixture('mandatory', alternative, { scenario, appointment: agent.id, graph: graph(agent) });
  }
  return { service, store, identity, policy, registry: platform, requests, commissions, get scenario() { return scenario; }, data,
    first, second, copy, challenge, appoint, retire, prepare, billing, graph, grantGuidance };
}

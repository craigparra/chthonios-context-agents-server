import { registry } from '../src/identity.ts';
import { admit, type Run } from '../src/execution/admission.ts';
import { resourceKey, type ResourceRef, type Terms, type ExecutionPolicy } from '../src/execution/terms.ts';
import { analyst } from './service.ts';
import { ExecutionFixture } from './execution-service.ts';

type Options = {
  service?: ExecutionFixture;
  context?: string;
  terms?: Partial<Terms>;
  remember?: true;
  restricted?: boolean;
  rootPolicy?: Partial<ExecutionPolicy>;
  omit?: 'terms' | 'class' | 'grant';
};

export type Fixture = Awaited<ReturnType<typeof scenario>>;

export async function scenario({
  service = new ExecutionFixture(), context = 'orders', terms: overrides, omit, restricted, rootPolicy, remember,
}: Options = {}) {
  const { identity, policy } = service;
  const platform = registry(identity, context, 'platform', policy);
  const mapping7: ResourceRef = {
    context, apiVersion: 'context.chthonios.org/v1', namespace: 'orders',
    kind: 'Mapping', name: 'ledger', revision: '7',
  };
  const skill: ResourceRef = {
    context, apiVersion: 'context.chthonios.org/v1', namespace: 'context-kit',
    kind: 'Skill', name: 'chth-ctx-research', revision: '1',
  };
  const terms: Terms = {
    readerRevision: 'reader-r1',
    revision: 'ledger-r1', task: 'Does Ledger read the order number?', result: 'finding-with-evidence',
    inputs: [mapping7], initial: [], skills: [skill], models: ['standard', 'local'],
    attempts: 2, cap: 7, deadline: 10000, turns: 8, actions: 16,
    messageBytes: 65536, contextBytes: 32768, outputBytes: 4096, ...overrides,
  };
  const execution: ExecutionPolicy = {
    ...(remember && { remember }),
    revision: 'policy-r1', models: ['standard', 'local'], providers: ['scripted', 'local'],
    locations: ['AU'], sensitivity: 'restricted', skills: [skill],
  };
  const revision = 'ledger-analyst-r1';
  const limits = { inputs: [resourceKey(mapping7)], tools: ['readMapping'], term: 20000, budget: 10 };
  identity.seedRevision(context, revision, {
    ...identity.currentRevision(context, 'analyst-r1')!, approval: 'ledger-approval',
    limits: { ...limits, delegation: false },
  });
  const { agentClass, personaVersion } = identity.currentRevision(context, revision)!;
  const persona = { ...agentClass, kind: 'Persona', context, revision: personaVersion };
  const common = { sensitivity: 'public', locations: ['AU'] } as const;
  service.seedMaterial({ ...common, ref: persona, text: 'You are the Ledger analyst for Orders.' });
  service.seedMaterial({ ...common, ref: skill, text: 'Research evidence in an approved source.' }, true);
  service.seedMaterial({ ...common, ref: skill, text: 'Cite the exact mapping revision you read.' });
  service.seedMaterial({ ...common, ref: mapping7, text: 'Ledger reads order number → orderNumber.',
    sensitivity: restricted ? 'restricted' : 'public' });
  const capability = { sensitivity: 'public' as const, location: 'AU', tools: true, contextBytes: 32768, maximum: 2, reasoning: ['low'] };
  service.seedCatalogue(context, revision, {
    preferred: 'standard', catalogue: [
      { ...capability, model: 'standard', provider: 'scripted' },
      { ...capability, model: 'local', provider: 'local', sensitivity: 'restricted' },
    ],
  });
  if (omit !== 'class') service.seedPolicy(context, 'class', revision, execution);
  const bounds = { ...limits, programme: 'Orders', goalRevision: 'orders-goal-r1', mandate: 'root', issuer: 'Orders' };
  for (const ref of ['root', 'delegate']) {
    policy.seedProgrammeGrant(context, {
      ...bounds, ref, recipient: 'Orders', delegation: true, ...(ref === 'delegate' ? { parent: 'root' } : {}),
    });
    if (omit !== 'grant' || ref !== 'root') service.seedPolicy(context, 'grant', ref,
      ref === 'root' ? { ...execution, ...rootPolicy } : execution);
  }

  async function assign(commission: string, actor: string, attempt: string) {
    const appointmentRequest = {
      ...analyst, revision, principal: actor, requestId: 'appoint-' + commission, decision: 'approve-' + commission,
    };
    const appointment = identity.approveAppointment(context, appointmentRequest, 'panel-grant');
    policy.bind(context, appointment, actor);
    await platform.appoint(appointmentRequest);
    policy.seedCommission(context, {
      ...bounds, ref: commission, grant: 'delegate', delegation: false, recipient: appointment,
    });
    const change = { action: 'assign', decision: 'assign-' + commission, commission, actor: 'Orders' } as const;
    identity.approveChange(context, appointment, change);
    await registry(identity, context, 'Orders', policy).change(appointment, change);
    const request: Run = { context, attempt, actor, appointment, commission };
    if (omit !== 'terms') service.seedTerms(request, terms);
    service.allowRead(actor, 'Orders', request, true);
    return request;
  }
  const request = await assign('C1', 'ledger-analyst', 'first');
  const sibling = await assign('C2', 'second-analyst', 'sibling');
  async function suspend() {
    const change = { action: 'suspend', actor: 'platform', decision: 'suspend-C1' } as const;
    identity.approveChange(context, request.appointment, change);
    return platform.change(request.appointment, change);
  }
  return { service, request, sibling, suspend, mapping7, skill, terms };
}

export async function started(options?: Options) {
  const fixture = await scenario(options);
  const admission = await admit(fixture.service, fixture.request);
  if (admission.kind !== 'created') throw Error('Expected new attempt');
  return { ...fixture, handle: admission.handle };
}

// One standing appointment serving two programmes in the same server context.
export async function panels() {
  const { service, terms, mapping7, skill } = await scenario();
  const { identity, policy } = service;
  const { context } = mapping7;
  const other = { ...mapping7, namespace: 'procurement' };
  const limits = { tools: ['readMapping'], term: 20000, budget: 10, delegation: false };
  const revision = 'research-secretariat-r1';
  const original = identity.currentRevision(context, 'secretariat-r1')!;
  identity.seedRevision(context, revision, {
    ...original, approval: 'research-approval',
    limits: { ...limits, inputs: [mapping7, other].map(resourceKey) },
  });
  const appointmentRequest = {
    revision, appointer: 'platform', principal: 'secretariat', overseer: 'board',
    requestId: 'appoint-secretariat', decision: 'approve-secretariat',
  };
  const appointment = identity.approveAppointment(context, appointmentRequest, 'constitution');
  const actor = appointmentRequest.principal;
  policy.bind(context, appointment, actor);
  await registry(identity, context, 'platform', policy).appoint(appointmentRequest);
  const common = { sensitivity: 'public', locations: ['AU'] } as const;
  service.seedMaterial({ ...common, text: 'Find the cited mapping.',
    ref: { ...original.agentClass, kind: 'Persona', context, revision: original.personaVersion } });
  service.seedMaterial({ ...common, ref: other, text: 'Ledger reads purchase number → purchaseNumber.' });
  const execution = {
    ...common, revision, models: ['standard'], providers: ['scripted'], skills: [skill],
  };
  service.seedPolicy(context, 'class', revision, execution);
  service.seedCatalogue(context, revision, {
    preferred: 'standard', catalogue: [{ model: 'standard', provider: 'scripted', sensitivity: 'public',
      location: 'AU', tools: true, contextBytes: 32768, maximum: 2, reasoning: [] }],
  });
  function issue(programme: string, input: ResourceRef, mandate: string) {
    const commission = programme + '-review';
    const bounds = { ...limits, inputs: [resourceKey(input)], programme, mandate, issuer: programme,
      goalRevision: programme.toLowerCase() + '-goal-r1' };
    if (programme === 'Procurement') {
      policy.seedProgrammeGrant(context, { ...bounds, ref: mandate, recipient: programme, delegation: true });
      service.seedPolicy(context, 'grant', mandate, execution);
    }
    policy.seedCommission(context, { ...bounds, ref: commission, grant: mandate, recipient: appointment });
    const request = { context, actor, appointment, commission, attempt: commission + '-1' };
    service.seedTerms(request, { ...terms, task: 'Inspect the mapping for ' + programme, inputs: [input] });
    service.allowRead(actor, programme, request, true);
    return { service, request, skill, mapping7: input };
  }
  return { service, orders: issue('Orders', mapping7, 'root'),
    procurement: issue('Procurement', other, 'procurement-root') };
}

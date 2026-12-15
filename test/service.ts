import {
  appointmentId,
  classOwner,
  registry,
  type Appointment,
  type Change,
  type GraphItem,
  type IdentityStore,
  type Request,
  type Revision,
} from '../src/identity.ts';
import { TestPolicy } from './policy.ts';

// Both workers see the same records, but never share object references. Only
// the service can claim a vacant key or replace a specific generation.
export class TestService implements IdentityStore {
  agents = new Map<string, Appointment>();
  graphs = new Map<string, string>();
  private revisions = new Map<string, Revision>();
  private classLifetimes = new Map<string, Revision['lifetime']>();
  private graphScopes = new Map<string, string>();
  private items = new Map<string, GraphItem>();
  readonly policy = new TestPolicy();
  beforeWrite: ((record: Appointment) => void) | undefined;
  interrupt = false;

  approveAppointment(
    context: string,
    request: Request,
    authority: 'constitution' | 'constitutional-delegation' | 'panel-grant',
  ) {
    const revision = this.revisions.get(JSON.stringify([context, request.revision]));
    if (!revision) throw Error('Unknown approved revision');
    const target = appointmentId(context, revision, request.requestId);
    this.policy.approve(
      { action: 'appoint', context, actor: request.appointer, target, request, revision },
      authority,
      'Approved appointment',
    );
    return target;
  }

  approveRead(context: string, target: string, actor: string) {
    this.policy.approve({ action: 'read', context, actor, target }, 'registry-oversight', 'Approved lookup');
  }

  approveReview(context: string, target: string, actor: string, record: GraphItem) {
    const { programme, reference: item, mandate } = record;
    this.policy.approve(
      { action: 'review', context, actor, target, programme, item, mandate },
      'programme-review',
      'Approved evidence review',
    );
  }

  approveChange(context: string, target: string, change: Change) {
    const authority = change.action === 'assign' ? 'programme-assignment'
      : change.actor === 'platform' ? 'constitution' : 'panel-grant';
    const reason = change.action === 'suspend' ? 'Approved suspension' : 'Approved lifecycle change';
    this.policy.approve({ action: 'change', context, actor: change.actor, target, change }, authority, reason);
  }

  approveStart(context: string, target: string, principal: string, commission: string, expiresAt?: number) {
    if (expiresAt !== undefined && !Number.isFinite(expiresAt)) throw Error('Expected a finite expiry');
    const registered = this.agents.get(target);
    if (registered?.context !== context || registered.principal !== principal) throw Error('Wrong principal');
    if (this.policy.commission(context, commission)) throw Error('Commission is immutable');
    const mandate = JSON.stringify(['fixture-mandate', target, commission]);
    const bounds = {
      programme: 'Orders', goalRevision: 'orders-goal-r1', mandate,
      inputs: [], tools: [], term: expiresAt ?? Number.MAX_SAFE_INTEGER, budget: 1,
    };
    this.policy.seedProgrammeGrant(context, {
      ...bounds, ref: mandate, issuer: 'Orders', recipient: 'Orders', delegation: true,
    });
    this.policy.seedCommission(context, {
      ...bounds, ref: commission, issuer: 'Orders', recipient: target, grant: mandate, delegation: false,
    });
  }

  withdraw(id: string, context = 'orders') {
    this.policy.setWithdrawn(id, true, context);
  }

  restore(id: string, context = 'orders') {
    this.policy.setWithdrawn(id, false, context);
  }

  seedItem(graph: string, record: GraphItem) {
    if (!this.graphs.has(graph) || this.graphs.get(graph) !== record.owner) throw Error('Wrong graph owner');
    const key = JSON.stringify([graph, record.programme, record.reference]);
    if (this.items.has(key)) throw Error('Graph item is immutable');
    this.items.set(key, structuredClone(record));
  }

  async item(graph: string, programme: string, item: string) {
    const record = this.items.get(JSON.stringify([graph, programme, item]));
    if (record && this.graphs.get(graph) === record.owner) return structuredClone(record);
    return undefined;
  }

  seedRevision(context: string, id: string, revision: Revision) {
    const key = JSON.stringify([context, id]);
    if (this.revisions.has(key)) throw Error('Revision is immutable');
    this.revisions.set(key, structuredClone(revision));
    this.policy.advance(context);
    // The original class establishes its lifetime. Inconsistent later fixtures
    // remain available for testing fail-closed resolution.
    const owner = classOwner(context, revision.agentClass);
    if (!this.classLifetimes.has(owner)) this.classLifetimes.set(owner, revision.lifetime);
  }

  async revision(context: string, id: string) {
    const revision = this.revisions.get(JSON.stringify([context, id]));
    if (!revision) return undefined;
    if (this.classLifetimes.get(classOwner(context, revision.agentClass)) !== revision.lifetime) {
      throw Error('Conflicting class lifetime');
    }
    return structuredClone(revision);
  }
  async read(id: string) {
    return structuredClone(this.agents.get(id));
  }
  async write(record: Appointment, expected: number | undefined, version: number) {
    const hook = this.beforeWrite;
    this.beforeWrite = undefined;
    hook?.(structuredClone(record));
    if (version !== this.policy.version(record.context)) return 'stale' as const;
    if (this.agents.get(record.id)?.generation !== expected) return 'conflict' as const;
    this.agents.set(record.id, structuredClone(record));
    if (expected === undefined) {
      this.graphScopes.set(record.classGraph, record.context);
      this.graphScopes.set(record.graph, record.context);
    }
    return 'ok' as const;
  }
  async ensureGraph(graph: string, owner: string, version: number) {
    const context = this.graphScopes.get(graph);
    if (context === undefined || version !== this.policy.version(context)) {
      throw Error('Stale graph allocation authority');
    }
    if (this.graphs.has(graph) && this.graphs.get(graph) !== owner) throw Error('Wrong owner');
    this.graphs.set(graph, owner);
    if (this.interrupt && !owner.startsWith('class-')) {
      this.interrupt = false;
      throw Error('Interrupted after allocation');
    }
  }
}

export const request: Request = {
  revision: 'secretariat-r1',
  requestId: 'appoint-1',
  principal: 'orders-coordinator',
  decision: 'approval-1',
  appointer: 'platform',
  overseer: 'board',
};
export const analyst: Request = {
  ...request,
  revision: 'analyst-r1',
  requestId: 'appoint-2',
  principal: 'ledger-analyst',
  decision: 'analyst-approval',
  programme: 'Orders',
  appointer: 'platform',
};

export function setup() {
  const service = new TestService();
  for (const context of ['orders', 'other']) {
    for (const name of ['secretariat', 'analyst']) {
      service.seedRevision(context, name + '-r1', {
        agentClass: {
          namespace: 'orders',
          apiVersion: 'dcterms.chthonios.org/v1',
          kind: 'AgentClass',
          name,
        },
        lifetime: name === 'secretariat' ? 'standing' : 'temporary',
        personaVersion: name + '-0123456789ab',
      });
    }
  }
  for (const context of ['orders', 'other']) {
    const standing = context === 'orders' ? request : { ...request, decision: 'other-context-approval' };
    for (const [input, authority] of [[standing, 'constitution'], [analyst, 'panel-grant']] as const) {
      if (context === 'other' && input === analyst) continue;
      const target = service.approveAppointment(context, input, authority);
      service.policy.bind(context, target, input.principal);
      service.approveRead(context, target, 'platform');
    }
  }
  const worker = (actor = 'platform') => registry(service, 'orders', actor, service.policy);
  return { service, worker };
}

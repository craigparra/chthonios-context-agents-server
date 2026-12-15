import {
  classOwner,
  registry,
  type Appointment,
  type IdentityStore,
  type Request,
  type Revision,
} from '../src/identity.ts';

// Both workers see the same records, but never share object references. Only
// the service can claim a vacant key or replace a specific generation.
export class TestService implements IdentityStore {
  agents = new Map<string, Appointment>();
  graphs = new Map<string, string>();
  private revisions = new Map<string, Revision>();
  private classLifetimes = new Map<string, Revision['lifetime']>();
  interrupt = false;

  seedRevision(context: string, id: string, revision: Revision) {
    const key = JSON.stringify([context, id]);
    if (this.revisions.has(key)) throw Error('Revision is immutable');
    this.revisions.set(key, structuredClone(revision));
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
  async write(record: Appointment, expected: number | undefined) {
    if (this.agents.get(record.id)?.generation !== expected) return false;
    this.agents.set(record.id, structuredClone(record));
    return true;
  }
  async ensureGraph(graph: string, owner: string) {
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
  appointer: 'panel',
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
  const worker = () => registry(service, 'orders', () => true);
  return { service, worker };
}

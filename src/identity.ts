import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

// The store resolves these immutable definitions within one server context.
// A revision belongs to a stable class with a fixed lifetime.
type Ref = { apiVersion: string; namespace: string; kind: string; name: string };

export type Revision = {
  agentClass: Ref;
  lifetime: 'standing' | 'temporary';
  personaVersion: string;
};

export type Request = {
  revision: string;
  requestId: string;
  principal: string;
  decision: string;
  appointer: string;
  overseer: string;
};

export type Change = { decision: string; actor: string } & (
  | { action: 'suspend' | 'reinstate' | 'retire' }
  | { action: 'bind'; principal: string }
);

export type Appointment = {
  id: string;
  context: string;
  request: Request;
  classGraph: string;
  graph: string;
  personaVersion: string;
  principal: string;
  state: 'pending' | 'active' | 'suspended' | 'archived';
  generation: number;
  history: Change[];
};

export interface IdentityStore {
  revision(context: string, id: string): Promise<Revision | undefined>;
  read(id: string): Promise<Appointment | undefined>;
  // Atomically compare the stored generation and write. Undefined means create only.
  write(record: Appointment, expected: number | undefined): Promise<boolean>;
  // Repeated allocation must verify the same owner and preserve existing content.
  ensureGraph(graph: string, owner: string): Promise<void>;
}

type Decision =
  | { action: 'appoint'; context: string; request: Request; revision: Revision }
  | { action: 'start'; current: Appointment; commission: string }
  | { action: 'change'; current: Appointment; change: Change };

function key(prefix: string, ...parts: string[]) {
  return prefix + '-' + createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export function classOwner(context: string, { apiVersion, namespace, kind, name }: Ref) {
  return key('class', context, apiVersion, namespace.toLowerCase(), kind, name.toLowerCase());
}

function verifyWinner(found: Appointment | undefined, reserved: Appointment): Appointment {
  if (
    !found ||
    found.context !== reserved.context ||
    found.id !== reserved.id ||
    !isDeepStrictEqual(found.request, reserved.request) ||
    found.personaVersion !== reserved.personaVersion ||
    found.classGraph !== reserved.classGraph ||
    found.graph !== reserved.graph
  ) {
    throw Error('Appointment conflict');
  }
  return found;
}

function required(...values: string[]) {
  if (values.some((v) => typeof v !== 'string' || !v.trim() || !v.isWellFormed())) {
    throw Error('Missing or invalid identity field');
  }
}

function transition(current: Appointment, change: Change): Appointment {
  if (current.state === 'pending' || current.state === 'archived')
    throw Error('Inactive appointment');
  const next = {
    ...current,
    generation: current.generation + 1,
    history: [...current.history, change],
  };
  switch (change.action) {
    case 'suspend':
      if (current.state !== 'active') throw Error('Expected active appointment');
      next.state = 'suspended';
      break;
    case 'reinstate':
      if (current.state !== 'suspended') throw Error('Expected suspended appointment');
      next.state = 'active';
      break;
    case 'bind':
      required(change.principal);
      next.principal = change.principal;
      break;
    case 'retire':
      next.state = 'archived';
      break;
    default:
      throw Error('Unknown lifecycle action');
  }
  return next;
}

// The caller supplies a trusted policy check. A request's actor and decision IDs
// are references for that check, never proof of authority.
export function registry(
  store: IdentityStore,
  context: string,
  authorised: (d: Decision) => boolean,
) {
  required(context);
  async function read(id: string) {
    const found = await store.read(id);
    if (found && (found.context !== context || found.id !== id))
      throw Error('Wrong appointment scope');
    return found;
  }

  async function appoint(input: Request): Promise<Appointment> {
    const request = structuredClone(input);
    required(
      request.requestId,
      request.revision,
      request.principal,
      request.appointer,
      request.decision,
      request.overseer,
    );
    const revision = await store.revision(context, request.revision);
    if (!revision) throw Error('Unknown class revision');
    const { apiVersion, namespace, kind, name } = revision.agentClass;
    required(apiVersion, namespace, kind, name, revision.personaVersion);
    if (revision.lifetime !== 'standing' && revision.lifetime !== 'temporary')
      throw Error('Unknown class lifetime');
    const owner = classOwner(context, revision.agentClass);
    // The standing slot does not depend on a request, worker, revision or principal.
    const id =
      revision.lifetime === 'standing'
        ? key('standing', owner)
        : key('temporary', owner, request.requestId);
    const pending: Appointment = {
      id,
      context,
      request,
      classGraph: key('memory', owner),
      graph: key('memory', id),
      principal: request.principal,
      personaVersion: revision.personaVersion,
      state: 'pending',
      generation: 0,
      history: [],
    };
    const check = () => {
      if (authorised({ action: 'appoint', context, request, revision }) !== true)
        throw Error('No appointment authority');
    };
    check();
    // Reserve the identity before allocating either graph. Other workers can
    // finish the same request after a crash, but cannot replace its contents.
    if (!(await store.write(pending, undefined))) {
      const found = verifyWinner(await store.read(id), pending);
      if (found.state !== 'pending') return found;
    }
    await store.ensureGraph(pending.classGraph, owner);
    await store.ensureGraph(pending.graph, id);
    check();
    const active: Appointment = { ...pending, state: 'active', generation: 1 };
    if (await store.write(active, 0)) return active;
    const winner = verifyWinner(await store.read(id), pending);
    if (winner.state === 'pending') throw Error('Activation conflict');
    return winner;
  }

  async function change(id: string, input: Change): Promise<Appointment> {
    const change = structuredClone(input);
    required(change.actor, change.decision);
    const current = await read(id);
    if (!current) throw Error('Unknown appointment');
    if (authorised({ action: 'change', current, change }) !== true)
      throw Error('No lifecycle authority');
    const prior = current.history.find((entry) => entry.decision === change.decision);
    if (prior && isDeepStrictEqual(prior, change)) return current;
    if (prior || current.request.decision === change.decision) throw Error('Decision conflict');
    const next = transition(current, change);
    if (!(await store.write(next, current.generation))) throw Error('Concurrent lifecycle change');
    return next;
  }

  // A point-in-time check, not a reservation of authority or resources.
  async function eligible(id: string, principal: string, commission: string): Promise<boolean> {
    required(principal, commission);
    const current = await read(id);
    return (
      current?.state === 'active' &&
      current.principal === principal &&
      authorised({ action: 'start', current, commission }) === true
    );
  }

  return { read, appoint, change, eligible };
}

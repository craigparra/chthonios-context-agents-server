import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { checkPermit, type Evidence, type Policy, type Query } from './authority.ts';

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
  appointmentEvidence: Evidence;
  history: (Change & { evidence: Evidence })[];
};

export interface IdentityStore {
  revision(context: string, id: string): Promise<Revision | undefined>;
  read(id: string): Promise<Appointment | undefined>;
  // Compare the policy version and generation atomically. Undefined means create only.
  write(
    record: Appointment,
    expected: number | undefined,
    version: number,
  ): Promise<'ok' | 'conflict' | 'stale'>;
  // Verify the current policy and the owner without replacing existing contents.
  ensureGraph(graph: string, owner: string, version: number): Promise<void>;
}

function key(prefix: string, ...parts: string[]) {
  return prefix + '-' + createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export function classOwner(context: string, { apiVersion, namespace, kind, name }: Ref) {
  return key('class', context, apiVersion, namespace.toLowerCase(), kind, name.toLowerCase());
}

export function appointmentId(context: string, revision: Revision, requestId: string) {
  const owner = classOwner(context, revision.agentClass);
  return revision.lifetime === 'standing'
    ? key('standing', owner)
    : key('temporary', owner, requestId);
}

function verifyWinner(found: Appointment | undefined, reserved: Appointment): Appointment {
  if (
    !found ||
    found.context !== reserved.context ||
    found.id !== reserved.id ||
    !isDeepStrictEqual(found.request, reserved.request) ||
    !isDeepStrictEqual(found.appointmentEvidence, reserved.appointmentEvidence) ||
    found.personaVersion !== reserved.personaVersion ||
    found.classGraph !== reserved.classGraph ||
    found.graph !== reserved.graph ||
    (found.state === 'pending' &&
      (found.principal !== reserved.request.principal || found.generation !== 0 || found.history.length !== 0))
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

function changeFields(input: Change): Change {
  const { actor, decision, action } = input;
  return action === 'bind'
    ? { actor, decision, action, principal: input.principal }
    : { actor, decision, action };
}

function transition(current: Appointment, change: Change, evidence: Evidence): Appointment {
  if (current.state === 'pending' || current.state === 'archived')
    throw Error('Inactive appointment');
  const next = {
    ...current,
    generation: current.generation + 1,
    history: [...current.history, { ...change, evidence }],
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

export function registry(store: IdentityStore, context: string, actor: string, policy: Policy) {
  required(context, actor);

  function requirePermit(query: Query) {
    const permit = checkPermit(policy, query);
    if (!permit) throw Error('No authority for ' + query.action);
    return permit;
  }

  async function readStored(id: string) {
    const found = await store.read(id);
    if (found && (found.context !== context || found.id !== id))
      throw Error('Wrong appointment scope');
    return found;
  }

  async function read(id: string) {
    const found = await readStored(id);
    requirePermit({ action: 'read', context, actor, target: id });
    return found;
  }

  async function appoint(input: Request): Promise<Appointment> {
    const request: Request = {
      revision: input.revision,
      requestId: input.requestId,
      principal: input.principal,
      decision: input.decision,
      appointer: input.appointer,
      overseer: input.overseer,
    };
    required(
      request.requestId,
      request.revision,
      request.principal,
      request.appointer,
      request.decision,
      request.overseer,
    );
    if (request.appointer !== actor) throw Error('No appointment authority');
    const revision = await store.revision(context, request.revision);
    if (!revision) throw Error('Unknown class revision');
    const { apiVersion, namespace, kind, name } = revision.agentClass;
    required(apiVersion, namespace, kind, name, revision.personaVersion);
    if (revision.lifetime !== 'standing' && revision.lifetime !== 'temporary')
      throw Error('Unknown class lifetime');
    const owner = classOwner(context, revision.agentClass);
    // The standing slot does not depend on a request, worker, revision or principal.
    const id = appointmentId(context, revision, request.requestId);
    const query: Query = { action: 'appoint', actor, context, target: id, request, revision };
    const existing = await readStored(id);
    const permit = requirePermit(query);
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
      appointmentEvidence: permit.evidence,
      history: [],
    };
    // Skip the create on a retry of a reservation that already exists.
    let reservation = existing ?? pending;
    if (existing) {
      verifyWinner(existing, pending);
    } else {
      const result = await store.write(pending, undefined, permit.version);
      if (result === 'stale') throw Error('Stale appointment authority');
      if (result === 'conflict') {
        reservation = verifyWinner(await readStored(id), pending);
        requirePermit(query);
      }
    }
    if (reservation.state !== 'pending') return reservation;
    await store.ensureGraph(reservation.classGraph, owner, permit.version);
    await store.ensureGraph(reservation.graph, id, permit.version);
    const activation = requirePermit(query);
    if (!isDeepStrictEqual(activation.evidence, reservation.appointmentEvidence)) {
      throw Error('Inconsistent appointment authority');
    }
    const active: Appointment = { ...reservation, state: 'active', generation: 1 };
    const result = await store.write(active, reservation.generation, activation.version);
    if (result === 'ok') return active;
    if (result === 'stale') throw Error('Stale activation authority');
    const winner = verifyWinner(await readStored(id), reservation);
    requirePermit(query);
    if (winner.state === 'pending') throw Error('Activation conflict');
    return winner;
  }

  async function change(id: string, input: Change): Promise<Appointment> {
    const change = changeFields(input);
    required(change.actor, change.decision);
    if (change.actor !== actor) throw Error('No lifecycle authority');
    const current = await readStored(id);
    if (!current) throw Error('Unknown appointment');
    const prior = current.history.find((entry) => entry.decision === change.decision);
    if (prior && !isDeepStrictEqual(changeFields(prior), change)) throw Error('Decision conflict');
    if (current.request.decision === change.decision) throw Error('Decision conflict');
    const permit = requirePermit({ action: 'change', context, actor, target: id, current, change });
    if (prior) return current;
    const next = transition(current, change, permit.evidence);
    const result = await store.write(next, current.generation, permit.version);
    if (result === 'stale') throw Error('Stale lifecycle authority');
    if (result === 'conflict') throw Error('Concurrent lifecycle change');
    return next;
  }

  // A point-in-time check leaves resources and authority unchanged.
  async function eligible(id: string, principal: string, commission: string): Promise<boolean> {
    required(principal, commission);
    if (principal !== actor) return false;
    const current = await readStored(id);
    return (
      current?.state === 'active' &&
      current.principal === principal &&
      checkPermit(policy, {
        action: 'start', context, actor, target: id, current, principal, commission,
      }) !== undefined
    );
  }

  return { read, appoint, change, eligible };
}

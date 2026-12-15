import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { checkPermit, type Evidence, type Permit, type Policy, type Query } from './authority.ts';
import { transition } from './lifecycle.ts';

// The store resolves these immutable definitions within one server context.
// A revision belongs to a stable class with a fixed lifetime.
type Ref = { apiVersion: string; namespace: string; kind: string; name: string };

type ClassDefinition = {
  agentClass: Ref;
  lifetime: 'standing' | 'temporary';
  personaVersion: string;
};

export type Limits = Readonly<{
  inputs: readonly string[];
  tools: readonly string[];
  term: number;
  budget: number;
  delegation: boolean;
}>;

export type Revision = Readonly<ClassDefinition & {
  approval: string;
  limits: Limits;
}>;

export type Definition = Limits & {
  revision: ClassDefinition;
  programme: string;
  goalRevision: string;
  grant: string;
};

export type Request = {
  revision: string;
  requestId: string;
  principal: string;
  decision: string;
  appointer: string;
  overseer: string;
  programme?: string;
};

export type Change = { decision: string; actor: string } & (
  | { action: 'suspend' | 'reinstate' }
  | { action: 'retire' }
  | { action: 'bind'; principal: string }
  | { action: 'adopt'; revision: string }
  | { action: 'assign'; commission: string }
);

export type DutyDisposition = Readonly<{
  ref: string;
  actor: string;
  action: 'close' | 'transfer' | 'escalate';
  originalDecision: string;
  acceptance?: Readonly<{ participant: string; decision: string }>;
}>;

export type TerminalOutcome = Readonly<{
  ref: string;
  actor: string;
  target: string;
  programme: string;
  commission?: string;
  mandate?: string;
  status: 'completed' | 'failed' | 'cancelled' | 'expired';
}>;

type IndexedDuty = Readonly<{
  programme: string;
  mandate: string;
  duty: string;
  originalDecision: string;
  disposition?: DutyDisposition;
}>;

export type Closure = Readonly<{
  version: number;
  outcome?: string;
  duties: readonly IndexedDuty[];
}>;

type HistoryEntry = { evidence: Evidence } & (
  | (Extract<Change, { action: 'retire' }> & { closure: Closure })
  | (Exclude<Change, { action: 'retire' }> & { closure?: never })
);

export type Appointment = {
  id: string;
  context: string;
  request: Request;
  classGraph: string;
  graph: string;
  personaVersion: string;
  currentRevision: string;
  currentPersona: string;
  principal: string;
  state: 'pending' | 'active' | 'suspended' | 'archived';
  generation: number;
  appointmentEvidence: Evidence;
  commission?: string;
  history: HistoryEntry[];
};

export type GraphItem = Readonly<{
  kind: 'finding' | 'duty';
  programme: string;
  mandate: string;
  owner: string;
  reference: string;
  attribution: Evidence;
  content: string;
}>;

export interface IdentityStore {
  revision(context: string, id: string): Promise<Revision | undefined>;
  read(id: string): Promise<Appointment | undefined>;
  // Return the exact item only if its recorded owner still owns the graph.
  item(graph: string, programme: string, item: string): Promise<GraphItem | undefined>;
  // Return the complete duty index and terminal outcome reference at one facts version.
  closure(id: string): Promise<Closure>;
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

const temporaryKeyPrefix = 'temporary';

export function appointmentId(context: string, revision: Revision, requestId: string) {
  const owner = classOwner(context, revision.agentClass);
  return revision.lifetime === 'standing'
    ? key('standing', owner)
    : key(temporaryKeyPrefix, owner, requestId);
}

function isTemporary(id: string) {
  return id.startsWith(temporaryKeyPrefix + '-');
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
      (found.principal !== reserved.request.principal ||
        found.currentRevision !== reserved.request.revision ||
        found.currentPersona !== reserved.personaVersion ||
        found.generation !== 0 || found.history.length !== 0 || found.commission !== undefined))
  ) {
    throw Error('Appointment conflict');
  }
  return found;
}

function validIdentity(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.isWellFormed();
}

function required(...values: string[]) {
  if (!values.every(validIdentity)) throw Error('Missing or invalid identity field');
}

function validClass(revision: ClassDefinition | undefined): revision is ClassDefinition {
  const ref = revision?.agentClass;
  return !!ref &&
    (revision.lifetime === 'standing' || revision.lifetime === 'temporary') &&
    [ref.apiVersion, ref.namespace, ref.kind, ref.name, revision.personaVersion].every(validIdentity);
}

function validRevision(revision: Revision | undefined): revision is Revision {
  return validClass(revision) && validIdentity(revision.approval) && validLimits(revision.limits);
}

function validDefinition(proposal: Definition) {
  return validClass(proposal.revision) && validLimits(proposal) &&
    [proposal.programme, proposal.goalRevision, proposal.grant].every(validIdentity);
}

function validLimits(proposal: Limits) {
  return !!proposal && Array.isArray(proposal.inputs) && proposal.inputs.every(validIdentity) &&
    Array.isArray(proposal.tools) && proposal.tools.every(validIdentity) &&
    Number.isFinite(proposal.term) && proposal.term >= 0 &&
    Number.isFinite(proposal.budget) && proposal.budget >= 0 &&
    typeof proposal.delegation === 'boolean';
}

function changeFields(input: Change): Change {
  const { actor, decision, action } = input;
  switch (action) {
    case 'bind': return { actor, decision, action, principal: input.principal };
    case 'adopt': return { actor, decision, action, revision: input.revision };
    case 'assign': return { actor, decision, action, commission: input.commission };
    default: return { actor, decision, action };
  }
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

  async function review(id: string, programme: string, item: string): Promise<GraphItem> {
    required(id, programme, item);
    const found = await readStored(id);
    const query: Query = { action: 'review', context, actor, target: id, programme, item };
    const approved = requirePermit(query);
    if (!found || found.state === 'pending' || found.graph !== key('memory', id)) {
      throw Error('No authority for review');
    }
    const record = await store.item(found.graph, programme, item);
    const current = requirePermit(query);
    if (
      !record || record.owner !== id || record.programme !== programme || record.reference !== item ||
      (record.kind !== 'finding' && record.kind !== 'duty') ||
      record.mandate !== approved.evidence.review?.mandate || !isDeepStrictEqual(current.evidence, approved.evidence)
    ) {
      throw Error('No authority for review');
    }
    return record;
  }

  async function canDispose(id: string, programme: string, duty: string): Promise<boolean> {
    required(id, programme, duty);
    const found = await readStored(id);
    if (!found || (found.state !== 'active' && found.state !== 'suspended') || found.graph !== key('memory', id)) {
      return false;
    }
    const query: Query = { action: 'dispose', context, actor, target: id, programme, item: duty };
    const approved = checkPermit(policy, query);
    if (!approved) return false;
    const record = await store.item(found.graph, programme, duty);
    const current = checkPermit(policy, query);
    return record?.kind === 'duty' && record.owner === id && record.programme === programme &&
      record.reference === duty && record.mandate === approved.evidence.disposition?.mandate &&
      isDeepStrictEqual(current, approved);
  }

  async function verifyDuty(current: Appointment, indexed: IndexedDuty, version: number): Promise<IndexedDuty> {
    const { programme, mandate, duty, originalDecision, disposition } = indexed;
    const invalidDuty = () => Error('Missing or invalid duty disposition');
    if (![programme, mandate, duty, originalDecision].every(validIdentity) || !disposition) throw invalidDuty();
    const record = await store.item(current.graph, programme, duty);
    if (
      record?.kind !== 'duty' || record.owner !== current.id || record.programme !== programme ||
      record.reference !== duty || record.mandate !== mandate || record.attribution.id !== originalDecision
    ) throw invalidDuty();

    const { ref, action, actor, acceptance } = disposition;
    if (
      ![ref, actor].every(validIdentity) || disposition.originalDecision !== originalDecision ||
      (action !== 'close' && action !== 'transfer' && action !== 'escalate')
    ) throw invalidDuty();
    const approval = checkPermit(policy, { action: 'dispose', context, actor, target: current.id, programme, item: duty });
    if (approval?.version !== version || approval.evidence.disposition?.mandate !== mandate) throw invalidDuty();
    const scope = { context, target: current.id, programme, mandate, item: duty, disposition };
    if (checkPermit(policy, { ...scope, action: 'disposition', actor })?.version !== version) throw invalidDuty();
    if (action === 'transfer') {
      if (
        !acceptance || ![acceptance.participant, acceptance.decision].every(validIdentity) ||
        checkPermit(policy, { ...scope, action: 'accept', actor: acceptance.participant })?.version !== version
      ) throw invalidDuty();
    } else if (acceptance !== undefined) {
      throw invalidDuty();
    }

    // Project the retained references explicitly. The duty body stays in its programme graph.
    return {
      programme, mandate, duty, originalDecision,
      disposition: {
        ref, action, actor, originalDecision,
        ...(acceptance ? { acceptance: { participant: acceptance.participant, decision: acceptance.decision } } : {}),
      },
    };
  }

  function approvedOutcome(current: Appointment, ref: string, version: number) {
    const permit = checkPermit(policy, { action: 'outcome', context, actor, target: current.id, current, ref });
    const outcome = permit?.evidence.outcome;
    const programme = current.request.programme;
    if (
      permit?.version !== version || !outcome || outcome.ref !== ref || outcome.target !== current.id ||
      !validIdentity(outcome.actor) || !validIdentity(programme) || current.appointmentEvidence.programme !== programme ||
      outcome.programme !== programme || outcome.commission !== current.commission
    ) return false;
    if (current.commission === undefined) return outcome.status === 'cancelled' && outcome.mandate === undefined;

    const issued = policy.commission(context, current.commission);
    return issued?.ref === current.commission && issued.recipient === current.id &&
      issued.programme === programme && validIdentity(issued.mandate) && outcome.mandate === issued.mandate &&
      (outcome.status === 'completed' || outcome.status === 'failed' ||
        outcome.status === 'cancelled' || outcome.status === 'expired');
  }

  async function verifyClosure(current: Appointment, permit: Permit): Promise<Closure> {
    if (current.graph !== key('memory', current.id)) throw Error('Invalid closure graph');
    const { version, outcome, duties } = await store.closure(current.id);
    if (version !== permit.version) throw Error('Stale closure authority');
    if (isTemporary(current.id)) {
      if (!validIdentity(outcome) || !approvedOutcome(current, outcome, version)) {
        throw Error('Missing or invalid terminal outcome');
      }
    } else if (outcome !== undefined) {
      throw Error('Unexpected terminal outcome');
    }
    const seen = new Set<string>();
    const verified: IndexedDuty[] = [];
    for (const duty of duties) {
      const key = JSON.stringify([duty.programme, duty.duty]);
      if (seen.has(key)) throw Error('Duplicate indexed duty');
      seen.add(key);
      verified.push(await verifyDuty(current, duty, version));
    }
    return { version, ...(outcome ? { outcome } : {}), duties: verified };
  }

  async function canDefine(proposal: Definition): Promise<boolean> {
    if (!validDefinition(proposal)) return false;
    return checkPermit(policy, {
      action: 'define', context, actor, target: classOwner(context, proposal.revision.agentClass), proposal,
    }) !== undefined;
  }

  async function appoint(input: Request): Promise<Appointment> {
    const request: Request = {
      revision: input.revision,
      requestId: input.requestId,
      principal: input.principal,
      decision: input.decision,
      appointer: input.appointer,
      overseer: input.overseer,
      ...(input.programme !== undefined ? { programme: input.programme } : {}),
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
    if (!validRevision(revision)) throw Error('Invalid class revision');
    if (revision.lifetime === 'temporary' ? !validIdentity(request.programme) : request.programme !== undefined) {
      throw Error('Invalid appointment programme');
    }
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
      currentRevision: request.revision,
      currentPersona: revision.personaVersion,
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

  function authoriseChange(current: Appointment, change: Change) {
    const prior = current.history.find((entry) => entry.decision === change.decision);
    if (prior && !isDeepStrictEqual(changeFields(prior), change)) throw Error('Decision conflict');
    if (current.request.decision === change.decision) throw Error('Decision conflict');
    const permit = requirePermit({ action: 'change', context, actor, target: current.id, current, change });
    if (change.action === 'assign') {
      const programme = current.request.programme;
      const issued = policy.commission(context, change.commission);
      if (
        !isTemporary(current.id) || !validIdentity(programme) ||
        current.appointmentEvidence.programme !== programme ||
        issued?.ref !== change.commission || issued.issuer !== actor || issued.recipient !== current.id ||
        issued.programme !== programme || permit.evidence.assignment?.programme !== programme ||
        permit.evidence.assignment.commission !== change.commission ||
        !validIdentity(issued.mandate) || permit.evidence.assignment.mandate !== issued.mandate
      ) {
        throw Error('No authority for assignment');
      }
      if (prior && current.commission !== change.commission) throw Error('Inconsistent commission binding');
    }
    if (prior && !isDeepStrictEqual(prior.evidence, permit.evidence)) {
      throw Error('Inconsistent lifecycle authority');
    }
    return { permit, prior };
  }

  async function change(id: string, input: Change): Promise<Appointment> {
    const change = changeFields(input);
    required(change.actor, change.decision);
    if (change.actor !== actor) throw Error('No lifecycle authority');
    if (change.action === 'assign') required(change.commission);
    const current = await readStored(id);
    if (!current) throw Error('Unknown appointment');
    const { permit, prior } = authoriseChange(current, change);
    if (prior) return current;

    let revision: Revision | undefined;
    if (change.action === 'adopt') {
      required(change.revision);
      const original = await store.revision(context, current.request.revision);
      revision = await store.revision(context, change.revision);
      if (!validRevision(original) || !validRevision(revision)) throw Error('Unknown or invalid class revision');
      if (
        revision.lifetime !== original.lifetime ||
        classOwner(context, revision.agentClass) !== classOwner(context, original.agentClass)
      ) {
        throw Error('Revision belongs to a different class or lifetime');
      }
    }
    if (change.action === 'bind') required(change.principal);
    const closure = change.action === 'retire' && current.state !== 'pending' && current.state !== 'archived'
      ? await verifyClosure(current, permit)
      : undefined;
    const next = transition(current, change, permit, revision, closure);
    const result = await store.write(next, current.generation, permit.version);
    if (result === 'stale') throw Error('Stale lifecycle authority');
    if (result === 'conflict') {
      if (change.action === 'assign') {
        const winner = verifyWinner(await readStored(id), current);
        if (authoriseChange(winner, change).prior) return winner;
      }
      throw Error('Concurrent lifecycle change');
    }
    return next;
  }

  // A point-in-time check leaves resources and authority unchanged.
  async function eligible(id: string, principal: string, commission: string): Promise<boolean> {
    required(principal, commission);
    if (principal !== actor) return false;
    const current = await readStored(id);
    return !!startPermit(policy, current, context, actor, id, principal, commission);
  }

  return { read, review, canDispose, canDefine, appoint, change, eligible };
}

export function startPermit(
  policy: Policy, current: Appointment | undefined, context: string, actor: string,
  id: string, principal: string, commission: string, additional?: number,
) {
  if (principal !== actor || current?.context !== context || current.id !== id) return undefined;
  if (current?.state !== 'active' || current.principal !== principal) return undefined;
  const issued = policy.commission(context, commission);
  if (issued?.ref !== commission || issued.recipient !== id) return undefined;
  const programme = current.request.programme;
  // The identity key also identifies temporary records created before programme binding.
  if (isTemporary(id) && (
    !validIdentity(programme) || current.appointmentEvidence.programme !== programme ||
    current.commission !== commission || issued.programme !== programme
  )) return undefined;
  const permit = checkPermit(policy, {
    action: 'start', context, actor, target: id, current, principal, commission, ...(additional === undefined ? {} : { additional }),
  });
  return permit !== undefined && permit.evidence.authority === issued.mandate ? { permit, issued } : undefined;
}

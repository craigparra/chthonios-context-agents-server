import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Receipt } from '../memory/acceptance.ts';
import { submitMemory, type Submission } from '../memory/submission.ts';
import { session, type Effect, type Packet, type Retrieval, type Session } from '../retrieval/session.ts';
import { admit, type Activation, type Handle, type Run, type Snapshot, type Start } from './admission.ts';
import { contextOps, type ContextService, type Reader } from './context.ts';
import { guard, type DispatchEffect } from './guard.ts';
import type { Finish } from './journal.ts';
import { modelReport, promptBytes, type ModelAdapter } from './model.ts';
import { parseDecision, type Request, type Response } from './protocol.ts';
import { selectModel } from './selection.ts';
import { supervise, type Launcher } from './supervisor.ts';
import { resourceKey, type ResourceRef } from './terms.ts';

export type Dependencies = {
  service: ContextService & { remaining(handle: Handle): number };
  memory?: Submission;
  retrieval?: Retrieval;
  model: ModelAdapter;
  now(): number;
  reader?: Reader;
  skills?: Reader;
  launcher?: Launcher;
};
export type RunResult =
  | { kind: 'denied'; reason: string }
  | { kind: 'existing' | 'finished'; snapshot: Snapshot };

const reporter = 'agent-server';

// The policy clock can jump or stand still. Bound elapsed time independently,
// including queued effects immediately before the timer callback gets to run.
function deadline(start: Start, clock: () => number) {
  const controller = new AbortController();
  const end = start.limits.deadline;
  function now() {
    try {
      const value = clock();
      if (Number.isSafeInteger(value)) return value;
    } catch { /* Without a valid time there is no authority to continue. */ }
    controller.abort();
    return end;
  }
  const until = performance.now() + Math.max(0, end - Math.max(now(), start.startedAt));
  let timer: NodeJS.Timeout | undefined;
  function check() {
    const left = Math.min(end - now(), until - performance.now());
    if (!(left > 0)) controller.abort();
    return left;
  }
  function arm() {
    const left = check();
    if (left > 0) timer = setTimeout(arm, Math.min(2 ** 31 - 1, Math.ceil(left)));
  }
  arm();
  return { signal: controller.signal, check, now, close: () => clearTimeout(timer) };
}

async function execute(
  { service, memory, retrieval, model, reader = service, skills = reader, launcher }: Dependencies,
  handle: Handle, start: Start, caller: AbortSignal, authority: AbortSignal,
  timeout: ReturnType<typeof deadline>, settle: (finish: Finish, recheck?: () => void) => Snapshot['status'],
) {
  const { messageBytes, outputBytes } = start.limits;
  const child = new AbortController();
  const signal = AbortSignal.any([authority, caller, timeout.signal, child.signal]);
  const stopChild = () => child.abort();
  const gate = guard(service, signal);
  const receipts: Receipt[] = [];
  let broker: Session | undefined;
  let seq = 0;
  let sendingPacket = false;
  let remember = false;
  let failure = 'context';
  function check() {
    timeout.check();
    gate.check(handle);
    // Check both before building a prompt and at the actual provider or IPC send.
    if (remember && (!memory?.enabled(handle) || !receipts.every(receipt => memory.canInspect(handle, receipt)))) {
      failure = 'remember';
      throw Error('Memory operation denied');
    }
  }
  function attention(effect: Effect) {
    const response = broker?.boundary(effect);
    if (response) {
      failure = response === 'suspend' ? 'suspended' : response;
      throw Error('Unavailable');
    }
  }
  const atDispatch = (
    dispatch: DispatchEffect, effectCheck = () => broker?.check('substantive'),
  ): DispatchEffect => effect => {
    check();
    effectCheck();
    return dispatch(() => {
      // Opening the action can itself change authority before the actual send.
      if (remember || broker) check();
      effectCheck();
      return effect();
    });
  };
  const ops = contextOps(service, signal, {
    get revision() { return reader.revision; },
    read(query, abort, dispatch) {
      const adapter = query.purpose === 'loadSkill' || query.purpose === 'describeSkill' ? skills : reader;
      const initial = query.purpose === 'persona' || query.purpose === 'initial';
      return adapter.read(query, abort, atDispatch(dispatch, initial ? () => attention('commence') : undefined));
    },
  }, memory);
  const history: string[] = [];
  let lastLesson: Packet['lesson'];
  let current: string | undefined;
  let pending: Promise<Response> | undefined;

  function project(packet?: Packet) {
    const context = ops.current(handle);
    if (packet) context.projection.recall = packet;
    if (receipts.length) context.projection.receipts = structuredClone(receipts);
    context.current = current;
    context.bytes = promptBytes(context, isDeepStrictEqual(lastLesson, packet?.lesson) ? history : []);
    return context;
  }

  function choose(kind: 'initial' | 'switch' | 'turn', requested?: string) {
    check();
    const context = project(broker?.current());
    if (!isDeepStrictEqual(lastLesson, context.projection.recall?.lesson)) history.length = 0;
    lastLesson = context.projection.recall?.lesson;
    if (broker) {
      const { locations, sensitivity } = broker.restrictions();
      context.locations = context.locations.filter(l => locations.includes(l));
      if (sensitivity === 'restricted') context.sensitivity = sensitivity;
    }
    const { policy } = context;
    const selection = selectModel(policy, context, service.remaining(handle), timeout.now(), requested);
    // An unrecognised identifier can be arbitrary text copied from a disclosure.
    const known = policy.catalogue.find(c => c.model === requested);
    const settings = { ...policy.trial, ...(known && { model: known.model }) };
    if (kind !== 'turn' || selection.kind === 'constraint') {
      const ticket = service.begin(handle, {
        kind: 'select', maximum: 0, requested: settings, reason: selection.reason,
        selected: selection.kind === 'selected' ? selection : undefined,
      });
      service.complete(ticket, { cost: 0 });
    }
    if (selection.kind === 'constraint') {
      failure = 'model-constraint';
      throw Error('Model unavailable');
    }
    if (kind !== 'turn') current = selection.model;
    return { selection, context };
  }

  function confirmed(evidence: readonly ResourceRef[]) {
    const refs = new Set(ops.current(handle).delivered.map(resourceKey));
    return evidence.every(ref => refs.has(resourceKey(ref)) || broker?.canCite(ref));
  }

  async function turn(): Promise<Response> {
    failure = 'model';
    const { selection, context } = choose('turn');
    if (selection.reason === 'reselect') return { kind: 'reselect' };
    const checkModel = () => {
      if (!broker) return;
      broker.check('model');
      const { locations, sensitivity } = broker.restrictions();
      if (!locations.includes(selection.location) ||
          (sensitivity === 'restricted' && context.sensitivity !== 'restricted')) throw Error('Model unavailable');
    };
    checkModel();
    const requested = { model: selection.model, reasoning: selection.reasoning };
    const input = { selection, context, history: [...history], outputBytes };
    const maximum = model.maximumCharge(input);
    if (maximum > selection.maximum) throw Error('Charge exceeds policy');
    const reply = await gate.deferred(handle, {
      kind: 'model', maximum, reason: selection.reason, requested, selected: selection,
    }, (abort, dispatch) => model.generate(input, abort, atDispatch(dispatch, checkModel)), value => {
      const report = modelReport(value);
      if (report.failure) return report;
      try {
        if (Buffer.byteLength(value.text) <= outputBytes) {
          const decision = parseDecision(value.text);
          if (decision.kind === 'recall' && (!context.projection.recall?.operations.includes(decision.command.kind) ||
              Buffer.byteLength(JSON.stringify(decision)) > Math.min(outputBytes, messageBytes))) {
            failure = 'invalid-output';
            return { ...report, failure };
          }
          if (decision.kind === 'recall' && decision.command.kind === 'lesson' &&
              Buffer.byteLength(JSON.stringify({ channel: '0'.repeat(36), seq: seq + 1, body: decision })) > messageBytes) {
            failure = 'invalid-output';
            return { ...report, failure };
          }
          if (decision.kind === 'remember' && !remember) {
            failure = 'remember';
            return { ...report, failure };
          }
          if (decision.kind === 'answer') {
            if (!confirmed(decision.evidence)) throw Error('Invalid finding');
            report.claimed = decision.evidence;
          }
          return report;
        }
      } catch { /* Reject malformed candidates while retaining reported usage. */ }
      failure = 'invalid-output';
      return { ...report, failure };
    });
    history.push(reply.text);
    return { kind: 'ok', text: reply.text };
  }

  async function dispatch(request: Request): Promise<Response> {
    check();
    seq++;
    sendingPacket = request.kind === 'recall';
    switch (request.kind) {
      case 'turn':
        // Only the next validated turn confirms receipt of init or a resource reply.
        service.acknowledgeDelivery(handle);
        return turn();
      case 'recall': {
        failure = 'retrieval';
        if (!broker) throw Error('Unavailable');
        const { command } = request;
        if (command.kind === 'research' || (command.kind === 'note' && command.op.kind !== 'recover') ||
            (command.kind === 'lesson' && command.request.action !== 'impact')) {
          attention('substantive');
        }
        // Decisions may quote any input. Drop copies before sizing a replacement.
        if (command.kind === 'release' || command.kind === 'note' || command.kind === 'lesson') {
          history.length = 0;
        }
        return { kind: 'recall', packet: broker.apply(command) };
      }
      case 'remember': {
        broker?.check('substantive');
        failure = 'remember';
        if (!remember || !memory) throw Error('Memory operation denied');
        const receipt = submitMemory(memory, handle, request, signal);
        receipts.push(receipt);
        broker?.current();
        return { kind: 'accepted', receipt };
      }
      case 'switch': {
        failure = 'switch';
        const { selection } = choose('switch', 'model' in request ? request.model : undefined);
        return { kind: 'ok', model: selection.model };
      }
      case 'describeSkill':
      case 'loadSkill':
      case 'read': {
        failure = 'resource';
        broker?.check('substantive');
        const material = request.kind === 'read' ? await ops.readInput(handle, request.tool, request.ref)
          : await ops[request.kind](handle, request.ref);
        broker?.current();
        return { kind: 'ok', text: material.text };
      }
      case 'stop':
        failure = 'stopped';
        return { kind: 'cancel' };
      case 'answer': {
        failure = 'invalid-output';
        const { projection } = ops.current(handle);
        const { answer, evidence } = request;
        const result = { answer, evidence };
        const raw = JSON.stringify(result);
        if (projection.result !== 'finding-with-evidence' || Buffer.byteLength(raw) > outputBytes) {
          throw Error('Invalid finding');
        }
        function validateFinding() {
          check();
          attention('finish');
          broker?.check('finish');
          if (!confirmed(evidence)) throw Error('Invalid finding');
        }
        const reference = JSON.stringify([start.context, start.programme, start.attempt, 'finding']);
        const digest = createHash('sha256').update(raw).digest('hex');
        validateFinding();
        const status = settle({ reporter, status: 'succeeded', result, outputs: [{ reference, digest }] },
          broker && validateFinding);
        return { kind: status === 'succeeded' ? 'end' : 'cancel' };
      }
    }
  }

  try {
    if (retrieval) {
      const { terms, policies } = service.settings(handle);
      if (terms.retrieval === true && policies.length >= 2 && policies.every(p => p.retrieval === true)) {
        failure = 'retrieval';
        broker = session(retrieval, handle, signal);
        attention('commence');
      }
    }
    const { projection, policy } = await ops.assemble(handle);
    remember = projection.remember === true;
    const initial = { projection, messageBytes, fixedModel: policy.trial?.model };
    if (broker) {
      broker.measure((packet, frameKind) => {
        const context = project(packet);
        if (seq && !sendingPacket && !frameKind) return { bytes: context.bytes, messageBytes: 0 };
        const body = seq === 0 && !frameKind ? { kind: 'init', initial: { ...initial, projection: context.projection } }
          : { kind: 'recall', packet };
        // Reserve the reply sequence for a lesson offered in init or a model
        // turn. An actual recall dispatch already knows its reply sequence.
        const replySeq = frameKind && !sendingPacket ? seq + (seq === 0 ? 2 : 1) : seq;
        // The supervisor's randomUUID channel is always 36 ASCII bytes.
        const frame = JSON.stringify({ channel: '0'.repeat(36), seq: replySeq, body });
        return { bytes: context.bytes, messageBytes: Buffer.byteLength(frame) };
      });
      broker.begin();
    }
    initial.projection = choose('initial').context.projection;
    const exit = await supervise(initial,
      (request, abort) => {
        abort.addEventListener('abort', stopChild, { once: true });
        return pending = dispatch(request);
      }, signal, launcher, () => {
        check();
        broker?.check(seq && !sendingPacket ? 'reply' : 'disclose');
      });
    if (exit !== 'dispatch' && exit !== 'cancelled') failure = exit;
    // The child can exit while guard is still accounting for a cancelled call.
    await pending?.catch(() => {});
  } catch { /* Retain only the operation category, never private adapter errors. */ }
  if (timeout.signal.aborted || timeout.now() >= start.limits.deadline) return 'deadline';
  if (authority.aborted) return 'authority';
  if (caller.aborted) return 'cancelled';
  return failure;
}

export function executor(deps: Dependencies) {
  async function run(request: Run, signal = new AbortController().signal, activation?: Activation): Promise<RunResult> {
    const { service } = deps;
    const admission = await admit(service, request, activation);
    if (admission.kind !== 'created') return admission;
    const { handle, snapshot: { start } } = admission;
    let finishing = false;
    let timeout: ReturnType<typeof deadline> | undefined;
    function settle(finish: Finish, recheck?: () => void) {
      finishing = true;
      try {
        return service.finish(handle, finish).status;
      } catch {
        // Reconcile a lost acknowledgement before repeating this exact write once.
        const status = service.status(handle);
        if (status !== 'running') return status;
        if (finish.status === 'succeeded') {
          timeout?.check();
          if (timeout?.signal.aborted || signal.aborted) {
            service.invalidate({ context: start.context, grant: start.commission },
              timeout?.signal.aborted ? 'deadline' : 'cancelled');
          }
        }
        try { recheck?.(); } catch {
          return service.finish(handle, { status: 'failed', reporter, failure: 'authority' }).status;
        }
        return service.finish(handle, finish).status;
      }
    }

    let failure = 'setup';
    try {
      const authority = service.signal(handle);
      timeout = deadline(start, deps.now);
      failure = await execute(deps, handle, start, signal, authority, timeout, settle);
    } catch { /* An observed setup failure still consumes this attempt. */ }
    finally { timeout?.close(); }
    if (!finishing) {
      try { settle({ reporter, status: 'failed', failure }); }
      catch { /* A lost supervisor cannot settle or release its reservation. */ }
    }
    try {
      const snapshot = service.inspect(start.actor, start);
      return { kind: snapshot.finish ? 'finished' : 'existing', snapshot };
    } catch {
      return { kind: 'denied', reason: 'Inspection denied' };
    }
  }
  return { run };
}

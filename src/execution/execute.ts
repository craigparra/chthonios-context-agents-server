import { createHash } from 'node:crypto';
import type { Receipt } from '../memory/acceptance.ts';
import { submitMemory, type Submission } from '../memory/submission.ts';
import { admit, type Activation, type Handle, type Run, type Snapshot, type Start } from './admission.ts';
import { contextOps, type ContextService, type Reader } from './context.ts';
import { guard, type DispatchEffect } from './guard.ts';
import type { Finish } from './journal.ts';
import { modelReport, promptBytes, type ModelAdapter } from './model.ts';
import { parseDecision, type Request, type Response } from './protocol.ts';
import { selectModel } from './selection.ts';
import { supervise, type Launcher } from './supervisor.ts';
import { resourceKey } from './terms.ts';

export type Dependencies = {
  service: ContextService & { remaining(handle: Handle): number };
  memory?: Submission;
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
  { service, memory, model, reader = service, skills = reader, launcher }: Dependencies,
  handle: Handle, start: Start, caller: AbortSignal, authority: AbortSignal,
  timeout: ReturnType<typeof deadline>, settle: (finish: Finish) => Snapshot['status'],
) {
  const { messageBytes, outputBytes } = start.limits;
  const child = new AbortController();
  const signal = AbortSignal.any([authority, caller, timeout.signal, child.signal]);
  const stopChild = () => child.abort();
  const gate = guard(service, signal);
  const receipts: Receipt[] = [];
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
  const atDispatch = (dispatch: DispatchEffect): DispatchEffect => effect => {
    check();
    return dispatch(() => {
      // Opening the action can itself change authority before the actual send.
      if (remember) check();
      return effect();
    });
  };
  const ops = contextOps(service, signal, {
    get revision() { return reader.revision; },
    read(query, abort, dispatch) {
      const adapter = query.purpose === 'loadSkill' || query.purpose === 'describeSkill' ? skills : reader;
      return adapter.read(query, abort, atDispatch(dispatch));
    },
  }, memory);
  const history: string[] = [];
  let current: string | undefined;
  let pending: Promise<Response> | undefined;

  function choose(kind: 'initial' | 'switch' | 'turn', requested?: string) {
    check();
    const context = ops.current(handle);
    if (receipts.length) context.projection.receipts = structuredClone(receipts);
    context.current = current;
    context.bytes = promptBytes(context, history);
    const { policy } = context;
    const selection = selectModel(policy, context, service.remaining(handle), timeout.now(), requested);
    const settings = { ...policy.trial, ...(requested && { model: requested }) };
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

  async function turn(): Promise<Response> {
    failure = 'model';
    const { selection, context } = choose('turn');
    if (selection.reason === 'reselect') return { kind: 'reselect' };
    const requested = { model: selection.model, reasoning: selection.reasoning };
    const input = { selection, context, history: [...history], outputBytes };
    const maximum = model.maximumCharge(input);
    if (maximum > selection.maximum) throw Error('Charge exceeds policy');
    const reply = await gate.deferred(handle, {
      kind: 'model', maximum, reason: selection.reason, requested, selected: selection,
    }, (abort, dispatch) => model.generate(input, abort, atDispatch(dispatch)), value => {
      const report = modelReport(value);
      if (report.failure) return report;
      try {
        if (Buffer.byteLength(value.text) <= outputBytes) {
          const decision = parseDecision(value.text);
          if (decision.kind === 'remember' && !remember) {
            failure = 'remember';
            return { ...report, failure };
          }
          if (decision.kind === 'answer') report.claimed = decision.evidence;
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
    switch (request.kind) {
      case 'turn':
        // Only the next validated turn confirms receipt of init or a resource reply.
        service.acknowledgeDelivery(handle);
        return turn();
      case 'remember': {
        failure = 'remember';
        if (!remember || !memory) throw Error('Memory operation denied');
        const receipt = submitMemory(memory, handle, request, signal);
        receipts.push(receipt);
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
        const material = request.kind === 'read' ? await ops.readInput(handle, request.tool, request.ref)
          : await ops[request.kind](handle, request.ref);
        return { kind: 'ok', text: material.text };
      }
      case 'stop':
        failure = 'stopped';
        return { kind: 'cancel' };
      case 'answer': {
        failure = 'invalid-output';
        const { delivered, projection } = ops.current(handle);
        const { answer, evidence } = request;
        const result = { answer, evidence };
        const raw = JSON.stringify(result);
        const refs = new Set(delivered.map(resourceKey));
        if (projection.result !== 'finding-with-evidence' || Buffer.byteLength(raw) > outputBytes ||
            !evidence.every(ref => refs.has(resourceKey(ref)))) throw Error('Invalid finding');
        const reference = JSON.stringify([start.context, start.programme, start.attempt, 'finding']);
        const digest = createHash('sha256').update(raw).digest('hex');
        check();
        const status = settle({ reporter, status: 'succeeded', result, outputs: [{ reference, digest }] });
        return { kind: status === 'succeeded' ? 'end' : 'cancel' };
      }
    }
  }

  try {
    const { projection, policy } = await ops.assemble(handle);
    remember = projection.remember === true;
    choose('initial');
    const exit = await supervise({ projection, messageBytes, fixedModel: policy.trial?.model },
      (request, abort) => {
        abort.addEventListener('abort', stopChild, { once: true });
        return pending = dispatch(request);
      }, signal, launcher, check);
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
    function settle(finish: Finish) {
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

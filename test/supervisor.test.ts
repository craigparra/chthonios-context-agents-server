import assert from 'node:assert/strict';
import { ChildProcess, fork } from 'node:child_process';
import test, { type TestContext } from 'node:test';
import { contextOps } from '../src/execution/context.ts';
import { launchWorker, supervise, type Launcher } from '../src/execution/supervisor.ts';
import { started } from './execution-fixture.ts';

const bound = { timeout: 5000 };

async function setup(t: TestContext, fault?: string) {
  const controller = new AbortController();
  const { service, handle, mapping7 } = await started();
  const { projection } = await contextOps(service, controller.signal).assemble(handle);
  const initial = { projection, messageBytes: 65536 };
  const text = JSON.stringify({ kind: 'answer', answer: 'Yes', evidence: [mapping7] });
  const active = new Set<ChildProcess>();
  t.after(() => { for (const child of active) child.kill('SIGKILL'); });
  let child: ChildProcess;
  const launch: Launcher = () => {
    child = fault ? fork(new URL('./fixtures/execution-child.ts', import.meta.url), [fault], {
      env: {}, execArgv: [], stdio: 'ignore',
    }) : launchWorker();
    active.add(child);
    child.once('exit', () => active.delete(child));
    return child;
  };
  return { initial, text, launch, active, controller, signal: controller.signal, child: () => child };
}

test('production worker runs separately without parent secrets, flags or streams and closes after end', bound, async t => {
  const { initial, launch, signal, child, active, text } = await setup(t);
  // Observe the actual environment passed to Node without making the worker report credentials.
  const spawn = t.mock.method(ChildProcess.prototype as unknown as {
    spawn(options: { envPairs: string[] }): number;
  }, 'spawn');
  let closed = false;
  const requests: string[] = [];
  process.env.SUPERVISOR_TEST_SECRET = 'sentinel';
  process.execArgv.push('--invalid-parent-flag');
  try {
    const exit = await supervise(initial, async request => {
      requests.push(request.kind);
      return request.kind === 'turn' ? { kind: 'ok', text } : { kind: 'end' };
    }, signal, () => launch().once('close', () => { closed = true; }));
    assert.equal(exit, 'ended');
  } finally {
    delete process.env.SUPERVISOR_TEST_SECRET;
    process.execArgv.pop();
  }
  assert.equal(spawn.mock.calls[0]!.arguments[0].envPairs.some(pair => pair.startsWith('SUPERVISOR_TEST_SECRET=')), false);
  assert.deepEqual(requests, ['turn', 'answer']);
  assert.notEqual(child().pid, process.pid);
  assert.equal(child().spawnargs.length, 2);
  assert.deepEqual(child().stdio.slice(0, 3), [null, null, null]);
  assert.equal(child().exitCode, 0);
  assert.equal(closed, true);
  assert.equal(active.size, 0);
});

test('launch failures and invalid initialization never dispatch', bound, async t => {
  const { initial, signal } = await setup(t);
  let launches = 0;
  const fail = () => { launches++; throw Error('private'); };
  const dispatch = async () => { throw Error('unexpected'); };
  assert.equal(await supervise({ ...initial, messageBytes: 2 }, dispatch, signal, fail), 'protocol');
  assert.equal(await supervise(initial, dispatch, signal, fail), 'launch');
  assert.equal(launches, 1);
  assert.equal(await supervise(initial, dispatch, signal, () =>
    fork('missing', [], { execPath: '/missing-node-for-supervisor-test', stdio: 'ignore' })), 'launch');
});

for (const fault of ['crash', 'disconnect', 'forged', 'oversize', 'duplicate']) {
  test(`${fault} fails closed and reaps the worker`, bound, async t => {
    const { initial, signal, launch, child, active } = await setup(t, fault);
    const calls: AbortSignal[] = [];
    const exit = await supervise(initial, (_, pending) => {
      calls.push(pending);
      return new Promise(() => {});
    }, signal, launch);
    assert.equal(exit, ['crash','disconnect'].includes(fault) ? 'worker' : 'protocol');
    assert.equal(calls.length, fault === 'duplicate' ? 1 : 0);
    assert(calls.every(call => call.aborted));
    assert.equal(active.size, 0);
    if (fault === 'disconnect') assert.equal(child().signalCode, 'SIGKILL');
  });
}

test('parent disconnect reaps the actual worker even when Node omits close', bound, async t => {
  const { initial, launch, child, active, signal } = await setup(t);
  let actions = 0;
  const exit = await supervise(initial, () => {
    actions++;
    return new Promise(() => {});
  }, signal, () => {
    const worker = launch();
    worker.once('message', () => worker.disconnect());
    return worker;
  });
  assert.equal(exit, 'worker');
  assert.equal(actions, 0);
  assert.equal(active.size, 0);
  assert.equal(child().exitCode, 0);
});

test('deadline aborts pending work and forces a hung worker to exit without awaiting dispatch', bound, async t => {
  const { initial, launch, child, active, controller, signal } = await setup(t, 'hang');
  const ready = Promise.withResolvers<AbortSignal>();
  const running = supervise(initial, (_, pending) => {
    ready.resolve(pending);
    return new Promise(() => {});
  }, signal, launch);
  const pending = await ready.promise;
  controller.abort(new DOMException('Deadline', 'TimeoutError'));
  assert.equal(await running, 'cancelled');
  assert.equal(pending.aborted, true);
  assert.equal(active.size, 0);
  assert.equal(child().signalCode, 'SIGKILL');
});

test('intentional cancellation wins when the first request crosses shutdown', bound, async t => {
  const { initial, launch, controller, signal, active } = await setup(t);
  let actions = 0;
  const exit = await supervise(initial, async () => {
    actions++;
    throw Error('private');
  }, signal, () => launch().once('message', () => controller.abort()));
  assert.equal(exit, 'cancelled');
  assert.equal(actions, 0);
  assert.equal(active.size, 0);
});

test('final synchronous check can withhold either initialization or a ready reply', bound, async t => {
  for (const deny of [1, 2]) {
    const { initial, launch, signal, active, text } = await setup(t);
    let checks = 0;
    const requests: string[] = [];
    const exit = await supervise(initial, async request => {
      requests.push(request.kind);
      return { kind: 'ok', text };
    }, signal, launch, () => {
      if (++checks === deny) throw Error('withdrawn');
    });
    assert.equal(exit, 'dispatch');
    assert.deepEqual(requests, deny === 1 ? [] : ['turn']);
    assert.equal(active.size, 0);
  }
});

test('committed answer survives immediate exit and a deadline at exit', bound, async t => {
  const { initial, launch, active, text, controller, signal } = await setup(t, 'answer');
  const terminal: string[] = [];
  const exit = await supervise(initial, async request => {
    if (request.kind === 'turn') return { kind: 'ok', text };
    terminal.push(request.kind);
    return { kind: 'end' };
  }, signal, () => launch().once('exit', () => controller.abort()));
  assert.equal(exit, 'ended');
  assert.deepEqual(terminal, ['answer']);
  assert(signal.aborted);
  assert.equal(active.size, 0);
});

test('cancellation beats dispatch failure and releases the real worker without force', bound, async t => {
  const { initial, launch, controller, signal, active, child } = await setup(t);
  const exit = await supervise(initial, async () => {
    controller.abort();
    throw Error('private');
  }, signal, launch);
  assert.equal(exit, 'cancelled');
  assert.equal(child().exitCode, 0);
  assert.equal(active.size, 0);
});

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { executor, type Dependencies, type RunResult } from '../src/execution/execute.ts';
import { modelAdapter } from '../src/execution/model.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import { scenario, panels, type Fixture } from './execution-fixture.ts';
import { completion, decisions, scriptedModel } from './scripted-model.ts';

function ledger({ mapping7, skill }: Pick<Fixture, 'mapping7' | 'skill'>) {
  const load = { kind: 'loadSkill', ref: skill };
  const read = { kind: 'read', tool: 'readMapping', ref: mapping7 };
  const answer = { kind: 'answer', answer: 'Yes, Ledger reads the order number.', evidence: [mapping7] };
  return { load, read, answer };
}

function setup({ service, request }: Pick<Fixture, 'service' | 'request'>, steps: object[], overrides?: Partial<Dependencies>) {
  const standard = decisions(steps);
  const local = decisions(steps, 'local');
  const deps: Dependencies = {
    service, now: () => service.policy.now(), model: modelAdapter(id => id === 'local' ? local : standard),
    ...overrides,
  };
  return { standard, local, deps, run: (signal?: AbortSignal) => executor(deps).run(request, signal) };
}

function finished(result: RunResult) {
  assert.equal(result.kind, 'finished');
  assert.ok(result.snapshot.finish);
  return result.snapshot;
}

test('racing Ledger clients share one supervised attempt, measured calls, finding and exit', async () => {
  const fixture = await scenario({ terms: { trial: { reasoning: 'low' } } });
  const { service, request, mapping7 } = fixture;
  const { load, read, answer } = ledger(fixture);
  let launches = 0;
  let exits = 0;
  let finishes = 0;
  const finish = service.finish.bind(service);
  service.finish = (handle, input) => {
    finishes++;
    return finish(handle, input);
  };
  const { run, standard } = setup(fixture, [load, read, answer], {
    launcher() {
      launches++;
      return launchWorker().once('exit', () => { exits++; });
    },
  });
  const [first, duplicate] = await Promise.all([run(), run()]);
  assert.equal(duplicate.kind, 'existing');
  assert.equal(duplicate.snapshot.status, 'running');
  const record = finished(first);
  assert.equal(record.finish?.status, 'succeeded');
  const { result, outputs, reporter, charged } = record.finish;
  assert.deepEqual(result, { answer: answer.answer, evidence: [mapping7] });
  assert.equal(outputs?.[0]?.digest, createHash('sha256').update(JSON.stringify(result)).digest('hex'));
  assert.match(outputs![0]!.reference, /orders.*first/);
  assert.equal(record.start.performer, request.appointment);
  assert.equal(reporter, 'agent-server');
  assert.equal(charged, 6);
  assert.ok(record.actions.some(a => a.kind === 'loadSkill'));
  const mapping = record.actions.find(a => a.kind === 'read');
  assert.equal(mapping?.tool, 'readMapping');
  assert.equal(mapping.toolRevision, 'reader-r1');
  assert.equal(mapping.resource?.revision, '7');
  const calls = record.actions.filter(a => a.kind === 'model');
  assert.equal(calls[0]?.requested?.model, 'standard');
  assert.equal(calls[0]?.requested?.reasoning, 'low');
  assert.equal(calls[0]?.selected?.model, 'standard');
  assert.equal(calls[0]?.reported?.model, 'observed-model');
  assert.deepEqual(calls[2]?.claimed, [mapping7]);
  assert.doesNotMatch(JSON.stringify(record), /Cite the exact|orderNumber/);
  assert.match(JSON.stringify(standard.doGenerateCalls[2]?.prompt), /Cite the exact.*orderNumber.*loadSkill/);
  assert.deepEqual(await run(), { kind: 'existing', snapshot: record });
  service.allowRead(request.actor, 'Orders', request, false);
  assert.equal((await run()).kind, 'denied');
  assert.deepEqual([service.attemptsUsed(request), launches, standard.doGenerateCalls.length, finishes, exits],
    [1, 1, 3, 1, 1]);
});

test('newly restricted material forces a switch without consuming a generation or leaking the read', async () => {
  const fixture = await scenario({ restricted: true, terms: { turns: 3 } });
  const { load, read, answer } = ledger(fixture);
  const { run, standard, local } = setup(fixture, [load, read, answer]);
  const record = finished(await run());
  assert.equal(record.status, 'succeeded');
  assert.deepEqual(record.actions.filter(a => a.kind === 'model').map(a => a.selected?.model),
    ['standard', 'standard', 'local']);
  assert.ok(record.actions.some(a => a.reason === 'reselect' && a.selected?.model === 'local'));
  assert.equal(standard.doGenerateCalls.length, 2);
  assert.doesNotMatch(JSON.stringify(standard.doGenerateCalls), /orderNumber/);
  assert.match(JSON.stringify(local.doGenerateCalls[0]?.prompt), /orderNumber.*loadSkill/);
});

test('requested switch retains evidence and records requested settings separately', async () => {
  const fixture = await scenario();
  const { read, answer } = ledger(fixture);
  const { run, local } = setup(fixture, [read, { kind: 'switch', model: 'local', reason: 'review locally' }, answer]);
  const record = finished(await run());
  assert.equal(record.status, 'succeeded');
  assert.ok(record.actions.some(a => a.reason === 'requested' && a.requested?.model === 'local'));
  assert.match(JSON.stringify(local.doGenerateCalls[0]?.prompt), /orderNumber.*review locally/);
});

test('unavailable pinned model and forbidden switch cannot fall back or disclose data', async () => {
  for (const model of ['absent', 'standard']) {
    const fixture = await scenario({ restricted: true, terms: { trial: { model } } });
    const { read, answer } = ledger(fixture);
    const { run, local, standard } = setup(fixture, [read, answer]);
    const record = finished(await run());
    assert.equal(record.status, 'failed');
    assert.equal(record.actions.at(-1)?.reason, 'no eligible model');
    assert.equal(local.doGenerateCalls.length, 0);
    assert.equal(standard.doGenerateCalls.length, model === 'standard' ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(standard.doGenerateCalls), /orderNumber/);
  }
});

test('only a delivered exact input revision may support a well-formed finding', async () => {
  const template = await scenario();
  const { load, read, answer } = ledger(template);
  for (const steps of [[answer], [read, { ...answer, evidence: [{ ...template.mapping7, revision: '8' }] }],
    [load, { ...answer, evidence: [template.skill] }], [read, { ...answer, answer: ' ' }],
    [read, { ...answer, evidence: [] }], [read, { ...answer, invented: true }]]) {
    const fixture = await scenario();
    const record = finished(await setup(fixture, steps).run());
    assert.equal(record.status, 'failed');
    assert.ok(!('result' in record.finish!));
    assert.equal(record.finish?.measured, steps.length * 2);
  }
});

test('forbidden reads and unpinned skills do not dispatch', async () => {
  const template = await scenario();
  const { load, read } = ledger(template);
  for (const step of [{ ...read, tool: 'write' }, { ...read, ref: { ...read.ref, revision: '8' } },
    { ...load, ref: { ...load.ref, revision: 'latest' } }]) {
    const record = finished(await setup(await scenario(), [step]).run());
    assert.equal(record.status, 'failed');
    assert.ok(!record.actions.some(a => a.kind === 'read' || a.kind === 'loadSkill'));
  }
});

test('failed spawn consumes the last attempt and a failed child can only retry with a new ID', async () => {
  for (const attempts of [1, 2]) {
    const fixture = await scenario({ terms: { attempts } });
    const { service, request } = fixture;
    const { read, answer } = ledger(fixture);
    const { run, deps } = setup(fixture, [read, answer], {
      launcher() {
        if (attempts === 1) throw Error('private launch error');
        const child = launchWorker();
        child.kill('SIGKILL');
        return child;
      },
    });
    const record = finished(await run());
    assert.equal(record.finish?.status, 'failed');
    assert.equal(record.finish.failure, attempts === 1 ? 'launch' : 'worker');
    assert.equal(service.attemptsUsed(request), 1);
    assert.equal((await run()).kind, 'existing');
    const retry = { ...request, attempt: 'retry' };
    service.allowRead(request.actor, 'Orders', retry, true);
    const next = await executor({ ...deps, launcher: launchWorker }).run(retry);
    if (attempts === 1) assert.equal(next.kind, 'denied');
    else assert.equal(finished(next).status, 'succeeded');
  }
});

for (const [limit, bound, calls] of [
  ['cap', 3, 1], ['turns', 1, 1], ['actions', 1, 0], ['messageBytes', 10, 0],
  ['contextBytes', 10, 0], ['outputBytes', 10, 1],
] as const) test(`exhausting ${limit} prevents further generation`, async () => {
  const fixture = await scenario({ terms: { [limit]: bound } });
  const { read, answer } = ledger(fixture);
  const { run, standard } = setup(fixture, [read, answer]);
  const record = finished(await run());
  assert.equal(record.status, 'failed');
  assert.equal(standard.doGenerateCalls.length, calls);
  assert.ok(record.finish!.charged <= record.start.reserved);
  assert.equal(fixture.service.policy.balance('orders', 'root')?.held, 0);
});

test('real deadline stops a non-cooperating initial reader even with a frozen service clock', { timeout: 2000 }, async () => {
  const fixture = await scenario({ terms: { deadline: 30 } });
  let signal: AbortSignal | undefined;
  const record = finished(await setup(fixture, [], { reader: {
    revision: fixture.service.revision,
    read: (_, abort, dispatch) => dispatch(() => {
      signal = abort;
      return new Promise(() => {});
    }),
  } }).run());
  assert.equal(signal?.aborted, true);
  assert.equal(record.finish?.status, 'failed');
  assert.equal(record.finish.failure, 'deadline');
  assert.equal(fixture.service.policy.now(), record.start.startedAt);
  assert.ok(record.finish.elapsed >= 30);
  assert.equal(record.actions[0]?.pending, false);
});

test('cancellation interrupts the actual in-flight provider and holds its full unknown cost', { timeout: 3000 }, async () => {
  const fixture = await scenario();
  const controller = new AbortController();
  const dispatched = Promise.withResolvers<AbortSignal>();
  const provider = scriptedModel(async ({ abortSignal }) => {
    dispatched.resolve(abortSignal!);
    return new Promise(() => {});
  });
  const pending = setup(fixture, [], { model: modelAdapter(() => provider) }).run(controller.signal);
  const observed = await dispatched.promise;
  controller.abort();
  const record = finished(await pending);
  assert.equal(observed.aborted, true);
  assert.equal(record.status, 'failed');
  assert.equal(record.finish?.charged, 2);
  assert.equal(record.actions.at(-1)?.pending, false);
});

test('loss of inspection rights while running prevents disclosure of a committed result', async () => {
  const fixture = await scenario();
  const { request, service } = fixture;
  const { read, answer } = ledger(fixture);
  const provider = scriptedModel(async () => {
    service.allowRead(request.actor, 'Orders', request, false);
    return completion(JSON.stringify(provider.doGenerateCalls.length === 1 ? read : answer));
  });
  const result = await setup(fixture, [], { model: modelAdapter(() => provider) }).run();
  assert.equal(result.kind, 'denied');
  service.allowRead(request.actor, 'Orders', request, true);
  assert.equal(service.inspect(request.actor, request).status, 'succeeded');
});

test('same Secretariat, independent simultaneous grants, mapping names, histories and withdrawals',
  { timeout: 6000 }, async () => {
    for (const timing of ['before', 'after', 'restored']) {
      const { orders, procurement, service } = await panels();
      assert.equal(orders.request.appointment, procurement.request.appointment);
      const ready = Promise.withResolvers<void>();
      const proceed = Promise.withResolvers<void>();
      const first = ledger(orders);
      const second = ledger(procurement);
      const a = setup(orders, [first.read, first.answer], {
        reader: { revision: service.revision, async read(query, signal, dispatch) {
          if (query.purpose !== 'read') return service.read(query, signal, dispatch);
          const data = timing === 'after' ? await service.read(query, signal, dispatch) : undefined;
          ready.resolve();
          await proceed.promise;
          return data ?? service.read(query, signal, dispatch);
        } },
      });
      const b = setup(procurement, [second.read, second.answer], {
        reader: { revision: service.revision, async read(query, signal, dispatch) {
          if (query.purpose === 'read') {
            await ready.promise;
            service.identity.withdraw('root');
            if (timing === 'restored') service.identity.restore('root');
            proceed.resolve();
          }
          return service.read(query, signal, dispatch);
        } },
      });
      const [left, right] = await Promise.all([a.run(), b.run()]);
      const failed = finished(left);
      const success = finished(right);
      assert.equal(failed.status, 'failed');
      assert.equal(success.status, 'succeeded');
      assert.equal(failed.start.principal, success.start.principal);
      assert.equal(failed.actions.some(a => a.kind === 'read'), timing === 'after');
      assert.equal(failed.actions.find(a => a.kind === 'read')?.delivered, undefined);
      assert.equal(a.standard.doGenerateCalls.length, 1);
      const prompts = JSON.stringify(b.standard.doGenerateCalls);
      assert.match(prompts, /purchaseNumber/);
      assert.doesNotMatch(prompts, /orderNumber|Orders/);
      assert.equal(service.policy.balance('orders', 'root')?.spent, 2);
      assert.equal(service.policy.balance('orders', 'procurement-root')?.spent, 4);
      service.allowRead(orders.request.actor, 'Orders', orders.request, false);
      assert.equal((await a.run()).kind, 'denied');
      assert.equal((await b.run()).kind, 'existing');
    }
  });

test('end is sent only after the single successful settlement, even when cancellation immediately follows', async () => {
  const fixture = await scenario();
  const { service } = fixture;
  const controller = new AbortController();
  let finishes = 0;
  const settle = service.finish.bind(service);
  service.finish = (handle, finish) => {
    finishes++;
    const snapshot = settle(handle, finish);
    controller.abort();
    return snapshot;
  };
  const { read, answer } = ledger(fixture);
  const record = finished(await setup(fixture, [read, answer]).run(controller.signal));
  assert.equal(record.status, 'succeeded');
  assert.equal(finishes, 1);
});

test('initial model eligibility and later selection include contract and decision history bytes', async () => {
  const base = await scenario();
  const { read, answer } = ledger(base);
  const { run, standard } = setup(base, [read, answer]);
  assert.equal(finished(await run()).status, 'succeeded');
  for (const [index, call] of standard.doGenerateCalls.entries()) {
    const contextBytes = Buffer.byteLength(JSON.stringify(call.prompt)) - 1;
    const limited = setup(await scenario({ terms: { contextBytes } }), [read, answer]);
    const record = finished(await limited.run());
    assert.equal(record.status, 'failed');
    assert.equal(record.actions.at(-1)?.reason, 'no eligible model');
    assert.equal(limited.standard.doGenerateCalls.length, index);
  }
});

test('withdrawal at SDK resolution blocks the actual provider dispatch', async () => {
  const fixture = await scenario();
  const standard = decisions([ledger(fixture).read]);
  const model = modelAdapter(() => {
    fixture.service.identity.withdraw('root');
    return standard;
  });
  const record = finished(await setup(fixture, [], { model }).run());
  assert.equal(record.status, 'failed');
  assert.equal(record.actions.some(a => a.kind === 'model'), false);
  assert.equal(standard.doGenerateCalls.length, 0);
});

test('reported model IDs must be strings before entering the execution record', async () => {
  const fixture = await scenario();
  const provider = scriptedModel(completion(JSON.stringify({ kind: 'stop', reason: 'done' }),
    { response: { modelId: ['observed-model'] as unknown as string } }));
  const record = finished(await setup(fixture, [], { model: modelAdapter(() => provider) }).run());
  assert.equal(record.actions.at(-1)?.kind, 'model');
  assert.equal(record.actions.at(-1)?.reported?.model, undefined);
});

test('unavailable execution clock after claim fails closed and settles the known start', async () => {
  const fixture = await scenario();
  const { run, standard } = setup(fixture, [], { now() { throw Error('private'); } });
  const record = finished(await run());
  assert.equal(record.status, 'failed');
  assert.equal(record.finish?.charged, 0);
  assert.equal(standard.doGenerateCalls.length, 0);
  assert.equal(fixture.service.policy.balance('orders', 'root')?.held, 0);
});

test('confirmed supervisor loss leaves an unresolved start and its hold with no replacement launch', async () => {
  const fixture = await scenario();
  const { service, request } = fixture;
  const settings = service.settings.bind(service);
  service.settings = handle => {
    const data = settings(handle);
    service.confirmLoss(handle);
    return data;
  };
  let launches = 0;
  const { run, deps } = setup(fixture, [], { launcher() { launches++; return launchWorker(); } });
  for (const client of [run, run]) {
    const result = await client();
    assert.equal(result.kind, 'existing');
    assert.equal(result.snapshot.status, 'unresolved');
    assert.equal(result.snapshot.finish, undefined);
  }
  assert.equal(launches, 0);
  assert.equal(service.policy.balance('orders', 'root')?.held, 7);
  assert.equal((await executor(deps).run({ ...request, attempt: 'another' })).kind, 'denied');
});

test('provider completion after child death cannot release material or open another call', { timeout: 4000 }, async () => {
  const fixture = await scenario();
  const { request, service } = fixture;
  const dispatched = Promise.withResolvers<AbortSignal>();
  const reply = Promise.withResolvers<ReturnType<typeof completion>>();
  const provider = scriptedModel(async ({ abortSignal }) => {
    dispatched.resolve(abortSignal!);
    return reply.promise;
  });
  let child: ReturnType<typeof launchWorker>;
  const { run } = setup(fixture, [], {
    model: modelAdapter(() => provider),
    launcher: () => child = launchWorker(),
  });
  const pending = run();
  const signal = await dispatched.promise;
  child!.kill('SIGKILL');
  const record = finished(await pending);
  assert.equal(signal.aborted, true);
  assert.equal(record.finish?.status, 'failed');
  assert.equal(record.finish.failure, 'worker');
  assert.deepEqual(record.finish.unresolved, [record.actions.length]);
  assert.equal(record.finish.charged, 2);
  reply.resolve(completion(JSON.stringify(ledger(fixture).read)));
  await new Promise(resolve => setImmediate(resolve));
  const observed = service.inspect(request.actor, request);
  assert.equal(observed.actions.some(a => a.kind === 'read'), false);
  assert.equal(observed.finish?.charged, 2);
  assert.equal(observed.actions.at(-1)?.measurements[0]?.cost, 2);
  assert.equal(provider.doGenerateCalls.length, 1);
});

test('a release check rejects a completed reply when the clock jumps before IPC', async t => {
  const fixture = await scenario();
  const { service, terms } = fixture;
  const complete = service.complete.bind(service);
  let now = 0;
  service.complete = (ticket, report) => {
    complete(ticket, report);
    if (report.reported) now = terms.deadline;
  };
  const { read, answer } = ledger(fixture);
  const sent: string[] = [];
  const record = finished(await setup(fixture, [read, answer], {
    now: () => now,
    launcher() {
      const child = launchWorker();
      const send = child.send.bind(child);
      t.mock.method(child, 'send', (...args: Parameters<typeof send>) => {
        sent.push(JSON.parse(String(args[0])).body.kind);
        return send(...args);
      });
      return child;
    },
  }).run());
  assert.equal(record.finish?.status, 'failed');
  assert.equal(record.finish.failure, 'deadline');
  assert.equal(record.finish.charged, 2);
  assert.deepEqual(sent, ['init', 'cancel']);
});

test('lost acknowledgment of a committed result cannot trigger a conflicting failure', async () => {
  const fixture = await scenario();
  const { service } = fixture;
  const { read, answer } = ledger(fixture);
  const finish = service.finish.bind(service);
  const attempts: string[] = [];
  service.finish = (handle, input) => {
    attempts.push(input.status);
    finish(handle, input);
    throw Error('Lost acknowledgement');
  };
  const record = finished(await setup(fixture, [read, answer]).run());
  assert.equal(record.status, 'succeeded');
  assert.deepEqual(attempts, ['succeeded']);
});

test('transient supervisor setup failure consumes one attempt and releases the entire hold', async () => {
  const fixture = await scenario();
  const { request, service } = fixture;
  const signal = service.signal.bind(service);
  service.signal = handle => {
    service.signal = signal;
    throw Error('Private setup fault');
  };
  let launches = 0;
  const { run } = setup(fixture, [], { launcher() { launches++; return launchWorker(); } });
  const record = finished(await run());
  assert.equal(record.finish?.status, 'failed');
  assert.equal(record.finish.failure, 'setup');
  assert.equal(record.finish.released, 7);
  assert.equal(service.policy.balance('orders', 'root')?.held, 0);
  assert.equal(service.attemptsUsed(request), 1);
  assert.equal((await run()).kind, 'existing');
  assert.equal(launches, 0);
});

test('an oversized read reply is acquired by the parent but never delivered to the worker', async () => {
  const fixture = await scenario({ terms: { messageBytes: 2400 } });
  const { service, mapping7 } = fixture;
  const { read, answer } = ledger(fixture);
  const { run, standard } = setup(fixture, [read, answer], {
    reader: { revision: service.revision, async read(query, signal, dispatch) {
      const data = await service.read(query, signal, dispatch);
      return query.purpose === 'read' ? { ...data, text: 'x'.repeat(3200) } : data;
    } },
  });
  const record = finished(await run());
  assert.equal(record.finish?.status, 'failed');
  assert.equal(record.finish.failure, 'protocol');
  assert.equal(standard.doGenerateCalls.length, 1);
  const action = record.actions.find(a => a.kind === 'read');
  assert.ok(action);
  assert.equal(action.delivered, undefined);
  assert.deepEqual(action.acquired, [mapping7]);
  assert.match(action.digests![0]!, /^[a-f0-9]{64}$/);
});

test('worker handoff requires a valid follow-up request for initial material, skills and reads', async () => {
  const { mapping7 } = await scenario();
  const fixture = await scenario({ terms: { initial: [mapping7] } });
  const { load, read, answer } = ledger(fixture);
  const { run } = setup(fixture, [load, read, answer]);
  const record = finished(await run());
  assert.equal(record.status, 'succeeded');
  const materials = record.actions.filter(a => a.resource);
  assert.deepEqual(materials.map(a => a.reason), ['persona', 'initial', 'loadSkill', 'read']);
  for (const action of materials) {
    assert.deepEqual(action.acquired, [action.resource]);
    assert.deepEqual(action.delivered, [action.resource]);
  }

  for (const failure of ['launch', 'worker']) {
    const failed = await scenario({ terms: { initial: [mapping7] } });
    const attempt = setup(failed, [], {
      launcher() {
        if (failure === 'launch') throw Error('Unavailable');
        // The fault worker accepts init and exits without acknowledging it.
        return fork(new URL('./fixtures/execution-child.ts', import.meta.url), ['crash'], {
          env: {}, execArgv: [], stdio: 'ignore',
        });
      },
    });
    const failedRecord = finished(await attempt.run());
    assert.equal(failedRecord.finish?.status, 'failed');
    assert.equal(failedRecord.finish.failure, failure);
    assert.deepEqual(failedRecord.actions.filter(a => a.resource).map(a => a.delivered), [undefined, undefined]);
  }
});

for (const status of ['succeeded', 'failed'] as const) {
  test('a pre-commit error reconciles the same ' + status + ' finish without relaunch', async () => {
    const fixture = await scenario({ terms: { cap: 5 } });
    const { service, request } = fixture;
    const { read, answer } = ledger(fixture);
    const finish = service.finish.bind(service);
    const proposals: unknown[] = [];
    service.finish = (handle, input) => {
      proposals.push(structuredClone(input));
      if (proposals.length === 1) throw Error('Pre-commit failure');
      return finish(handle, input);
    };
    let launches = 0;
    const { run, standard } = setup(fixture, [read, answer], {
      launcher() {
        launches++;
        if (status === 'failed') throw Error('Launch failed');
        return launchWorker();
      },
    });
    const record = finished(await run());
    assert.equal(record.status, status);
    if (record.finish?.status === 'failed') assert.equal(record.finish.failure, 'launch');
    assert.equal(proposals.length, 2);
    assert.deepEqual(proposals[0], proposals[1]);
    assert.equal(launches, 1);
    assert.equal(standard.doGenerateCalls.length, status === 'succeeded' ? 2 : 0);
    assert.equal(service.policy.balance('orders', 'root')?.held, 0);
    assert.equal(service.policy.balance('orders', 'root')?.spent, status === 'succeeded' ? 4 : 0);
    const retry = { ...request, attempt: 'retry' };
    service.allowRead(request.actor, 'Orders', retry, true);
    assert.equal(finished(await setup({ service, request: retry }, [read, answer]).run()).status, 'succeeded');
  });
}

test('a persistent settlement error is bounded and keeps the reservation', async () => {
  const fixture = await scenario();
  const { service } = fixture;
  let proposals = 0;
  service.finish = () => { proposals++; throw Error('Unavailable'); };
  const result = await setup(fixture, [], { launcher() { throw Error('Launch failed'); } }).run();
  assert.equal(result.kind, 'existing');
  assert.equal(result.snapshot.status, 'running');
  assert.equal(proposals, 2);
  assert.equal(service.policy.balance('orders', 'root')?.held, 7);
});

test('cancellation before settlement reconciliation prevents successful delivery', async () => {
  const fixture = await scenario();
  const { service } = fixture;
  const { read, answer } = ledger(fixture);
  const controller = new AbortController();
  const finish = service.finish.bind(service);
  service.finish = () => {
    service.finish = finish;
    controller.abort();
    throw Error('Pre-commit failure');
  };
  const record = finished(await setup(fixture, [read, answer]).run(controller.signal));
  assert.equal(record.finish?.status, 'failed');
  assert.equal(record.finish.failure, 'cancelled');
  assert.equal(record.finish.charged, 4);
});

test('an unapproved reader revision cannot receive initial or requested inputs', async () => {
  const { mapping7 } = await scenario();
  const fixture = await scenario({ terms: { initial: [mapping7] } });
  const { service } = fixture;
  const { read, answer } = ledger(fixture);
  let reads = 0;
  const record = finished(await setup(fixture, [read, answer], {
    reader: {
      revision: 'reader-r2',
      async read(query, signal, dispatch) {
        reads++;
        return service.read(query, signal, dispatch);
      },
    },
  }).run());
  assert.equal(record.status, 'failed');
  assert.equal(reads, 0);
  assert.equal(record.actions.length, 0);
});

test('settlement after a pre-commit error neither requires nor grants result access', async () => {
  const fixture = await scenario();
  const { service, request } = fixture;
  const { read, answer } = ledger(fixture);
  const finish = service.finish.bind(service);
  service.finish = () => {
    service.finish = finish;
    service.allowRead(request.actor, 'Orders', request, false);
    throw Error('Pre-commit failure');
  };
  const result = await setup(fixture, [read, answer]).run();
  assert.equal(result.kind, 'denied');
  assert.equal(service.policy.balance('orders', 'root')?.held, 0);
  service.allowRead(request.actor, 'Orders', request, true);
  assert.equal(service.inspect(request.actor, request).status, 'succeeded');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchServer, type Options } from '../src/dispatch/server.ts';
import { modelAdapter } from '../src/execution/model.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import { configuration, observationFixture, sample } from './dispatch-fixture.ts';
import { DispatchService } from './dispatch-service.ts';
import { scenario } from './execution-fixture.ts';
import { decisions } from './scripted-model.ts';

function setup(store: DispatchService, steps: object[] = []) {
  const service = store.execution;
  const model = decisions(steps);
  const workers = { launches: 0, exits: 0 };
  const options: Options = {
    verify: sample().verify, contexts: ['orders'], source: store, store,
    clock: { now: Date.now, every(ms, tick) {
      const timer = setInterval(tick, ms);
      return () => clearInterval(timer);
    } },
    execution: {
      service, now: () => service.policy.now(), model: modelAdapter(() => model),
      launcher() {
        workers.launches++;
        return launchWorker().once('exit', () => { workers.exits++; });
      },
    },
    limits: { depth: 5, predicates: 10, candidates: 20, pending: 1, dispatches: 2, attempts: 2, maxEffects: 10 },
    refreshMs: 30_000, ttlMs: 60_000, bodyBytes: 4096,
  };
  return { options, model, workers };
}

async function post(url: string, { rawHeaders, body }: Pick<ReturnType<typeof sample>, 'rawHeaders' | 'body'> = sample()) {
  const headers = new Headers();
  for (let i = 0; i < rawHeaders.length; i += 2) headers.set(rawHeaders[i]!, rawHeaders[i + 1]!);
  const response = await fetch(url + '/events', { method: 'POST', headers, body: body.toString() });
  assert.equal(await response.text(), '');
  return response.status;
}

function message(id: string, type: string, verb: string, resource: object) {
  return {
    rawHeaders: ['Authorization', 'Bearer synthetic', 'Content-Type', 'application/json',
      'ce-specversion', '1.0', 'ce-source', 'urn:chthonios:orders', 'ce-id', id, 'ce-type', type, 'ce-verb', verb],
    body: Buffer.from(JSON.stringify(resource)),
  };
}

test('repeat Event IDs are observable and a Statement requests review without commissioning or running', async t => {
  const { service, store, config, binding, actor } = await observationFixture();
  const initiate = { ...binding, id: 'request', response: 'initiate' as const, grant: 'request-grant', policy: 'review' };
  const subscription = structuredClone(config.subscriptions[0]!);
  const apiVersion = 'context.chthonios.org/v1';
  const kind = 'Statement';
  subscription.resource.metadata.name = 'request-review';
  subscription.resource.spec = {
    match: { apiVersion, kind, verbs: ['create'], fields: { 'spec.review': true } },
    response: { type: 'initiate' },
  };
  config.subscriptions.push(subscription);
  config.approvals.push({ ...config.approvals[0]!, subscription, level: 'commissioning-policy' });
  config.bindings.push(initiate);
  config.revision++;
  store.replace(config);
  store.grant(initiate, actor);
  const resource = { apiVersion, kind, namespace: 'orders', name: 'claim', revision: '4' };
  const notice = { context: 'orders', source: 'urn:chthonios:orders', type: 'org.chthonios.context.v1.Statement',
    id: 'statement', verb: 'create', resource };
  store.trustRevision(notice, initiate.subject);
  store.offer('claim-review', { ...initiate, notice, contributors: [] }, { revision: resource }, 100);
  const { options, model, workers } = setup(store);
  const issued = t.mock.method(service.policy, 'seedCommission');
  const server = dispatchServer(options);
  t.after(() => server.close());
  const url = await server.start();
  assert.equal(await post(url), 202);
  assert.equal(await post(url), 202);
  assert.equal(await post(url, message('statement', notice.type, 'create', {
    apiVersion, kind, metadata: { name: 'claim', namespace: 'orders', annotations: { 'iac.chthonios.org/revision': '4' } },
    spec: { context: binding.subject, review: true, note: 'private-marker' },
  })), 202);
  await server.idle();
  assert.deepEqual(store.observations.map(o => o.notice.id), Array(2).fill('7f45dd62-6854-4c4a-9247-79df9894bc91'));
  assert.deepEqual(store.requests.map(r => r.opportunity), ['claim-review']);
  assert.deepEqual([issued.mock.callCount(), workers.launches, model.doGenerateCalls.length], [0, 0, 0]);
  assert.doesNotMatch(JSON.stringify([store.observations, store.requests, server.counts()]), /private-marker|Bearer /);
});

async function duringDispatch(server: ReturnType<typeof dispatchServer>, reached: Promise<void>) {
  const active = await Promise.race([reached.then(() => true), server.idle().then(() => false)]);
  assert.ok(active, 'Dispatch ended before the expected handoff');
}

function holdCommit(store: DispatchService) {
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  store.beforeCommit = () => { reached.resolve(); return release.promise; };
  return { reached: reached.promise, release: release.resolve };
}

test('withdrawing Orders after matching leaves the shared Secretariat free to serve Procurement', async t => {
  const { service, store, config, binding, actor } = await observationFixture();
  const procurement = { ...binding, id: 'procurement', grant: 'procurement-grant',
    programme: 'Procurement', mandate: 'procurement-root' };
  config.bindings.push(procurement);
  const other = [...service.identity.agents.values()].find(a => a.commission === 'C2')!;
  const { id, context, generation, currentRevision, state, commission } = other;
  config.appointments.push({ id, context, generation, currentRevision, state, commission, programme: 'Orders' });
  config.classes.push({ ...config.classes[0]!, revision: currentRevision, lifetime: 'temporary' });
  config.approvals.push({ ...config.approvals[0]!, classRevision: currentRevision });
  const analyst = { ...binding, id: 'second', grant: 'other-grant', appointment: id, generation, commission,
    classRevision: currentRevision, subject: { ...binding.subject, name: 'other-corpus' } };
  config.bindings.push(analyst);
  config.revision++;
  store.replace(config);
  store.grant(procurement, actor);
  store.access(procurement, actor, true);
  store.grant(analyst, other.principal);
  store.access(analyst, other.principal, true);
  const barrier = holdCommit(store);
  const server = dispatchServer(setup(store).options);
  t.after(() => { barrier.release(); return server.close(); });
  assert.equal(await post(await server.start()), 202);
  await duringDispatch(server, barrier.reached);
  service.policy.setWithdrawn('root', true);
  barrier.release();
  await server.idle();
  const effects = store.observations;
  assert.deepEqual([effects.filter(o => o.programme === 'Orders').length,
    effects.filter(o => o.programme === 'Procurement' && o.principal === actor).length,
    effects.filter(o => o.appointment === id).length], [0, 1, 0]);
  assert.equal(server.counts().denied, 2);
});

test('disabling a selected route while a POST is in flight denies commit and refreshes the next match', async t => {
  const { store, config } = await observationFixture();
  const barrier = holdCommit(store);
  const server = dispatchServer(setup(store).options);
  t.after(() => { barrier.release(); return server.close(); });
  const url = await server.start();
  assert.equal(await post(url), 202);
  await duringDispatch(server, barrier.reached);
  config.approvals = [];
  config.revision++;
  store.replace(config);
  barrier.release();
  await server.idle();
  assert.equal(await post(url), 202);
  await server.idle();
  assert.deepEqual([server.counts().denied, server.counts().unmatched, store.observations.length], [1, 1, 0]);
});

async function ledger(fail = false) {
  const { service, request, sibling, skill, mapping7 } = await scenario();
  const { context, apiVersion, kind, name, namespace, revision } = mapping7;
  const config = configuration();
  const store = new DispatchService(service);
  const native = config.subscriptions[0]!;
  native.resource.metadata.name = 'resume-ledger';
  native.resource.spec = { match: { apiVersion, kind, verbs: ['update'] }, response: { type: 'resume' } };
  const review = structuredClone(native);
  const workflow = 'org.chthonios.context.evidence.review';
  review.resource.metadata.name = 'resume-review';
  review.resource.spec.match.ceType = workflow;
  config.subscriptions.push(review);
  const classRevision = service.identity.agents.get(request.appointment)!.currentRevision;
  Object.assign(config.classes[0]!, { revision: classRevision, lifetime: 'temporary' });
  config.approvals = config.subscriptions.map(subscription =>
    ({ context, classRevision, subscription, level: 'responsibility' }));
  const type = 'org.chthonios.context.v1.Mapping';
  const resource = { apiVersion, kind, name, namespace, revision };
  const notice = { context, source: 'urn:chthonios:orders', id: 'mapping-7', type, verb: 'update', resource };
  const template = config.bindings[0]!;
  config.appointments = [];
  config.bindings = [];
  store.trustRevision(notice, template.subject);
  for (const { appointment, commission, actor, attempt } of [request, sibling]) {
    const { generation, currentRevision, state } = service.identity.agents.get(appointment)!;
    config.appointments.push({ context, id: appointment, generation, currentRevision, state, commission, programme: 'Orders' });
    const binding = { ...template, generation, appointment, commission, mandate: 'root', classRevision,
      id: commission, grant: 'resume-' + commission, response: 'resume' as const };
    config.bindings.push(binding);
    store.access(binding, actor, true);
    store.grant(binding, actor);
    const expected = commission === 'C1' ? resource : { ...resource, revision: '8' };
    store.wait('ledger-' + commission, { ...binding, notice, contributors: [] }, { revision: expected }, attempt);
  }
  store.replace(config);
  const body = { apiVersion, kind, metadata: { name, namespace, annotations: { 'iac.chthonios.org/revision': '7' } },
    spec: { text: 'private-marker' } };
  const update = message('mapping-7', type, 'update', body);
  const explicit = message('review', workflow, 'update', body);
  explicit.rawHeaders.push('x-chth-causation-id', 'mapping-7');
  const answer = { kind: 'answer', answer: 'Ledger reads the order number.', evidence: [mapping7] };
  // Citing an unread mapping fails the supervised attempt without revoking authority.
  const steps = fail ? [answer] : [{ kind: 'loadSkill', ref: skill },
    { kind: 'read', tool: 'readMapping', ref: mapping7 }, answer];
  return { ...setup(store, steps), service, request, sibling, mapping7, update, explicit };
}

test('native and workflow POSTs acknowledge before one Ledger worker reads mapping 7 and exits', async t => {
  const { options, model, workers, service, request, sibling, mapping7, update, explicit } = await ledger();
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const duplicate = Promise.withResolvers<string>();
  const claim = service.claim.bind(service);
  service.claim = proposal => {
    const result = claim(proposal);
    if (result.kind === 'existing') duplicate.resolve(result.snapshot.status);
    return result;
  };
  const generate = model.doGenerate.bind(model);
  model.doGenerate = async input => {
    reached.resolve();
    await release.promise;
    return generate(input);
  };
  const settled = t.mock.method(service.policy, 'settle');
  const server = dispatchServer(options);
  t.after(() => { release.resolve(); return server.close(); });
  const url = await server.start();
  const nativeStatus = await post(url, update);
  await duringDispatch(server, reached.promise);
  const workflowStatus = await post(url, explicit);
  assert.equal(await Promise.race([duplicate.promise, server.idle()]), 'running');
  const completedAtAck = !!service.inspect(request.actor, request).finish;
  assert.deepEqual([nativeStatus, workflowStatus, completedAtAck], [202, 202, false]);
  release.resolve();
  await server.idle();
  const counters = server.counts();
  const prompts = model.doGenerateCalls.map(call => call.prompt);
  const record = service.inspect(request.actor, request);
  assert.deepEqual([service.attemptsUsed(request), workers.launches, prompts.length, settled.mock.callCount(), workers.exits],
    [1, 1, 3, 1, 1]);
  assert.deepEqual([counters.dispatched, counters.denied, service.attemptsUsed(sibling)], [2, 2, 0]);
  assert.deepEqual(service.handoffs.map(h => [h.principal, h.commission]), [['ledger-analyst', 'C1']]);
  assert.equal(record.finish?.status, 'succeeded');
  assert.deepEqual(record.finish.result.evidence, [mapping7]);
  assert.doesNotMatch(JSON.stringify(prompts.slice(0, 2)), /orderNumber/);
  assert.match(JSON.stringify(prompts[2]), /Cite the exact.*orderNumber/);
  assert.doesNotMatch(JSON.stringify([prompts, counters, record, service.handoffs]), /private-marker|Bearer /);
});

test('a failed worker counts once and a duplicate retrieves its authorised result without another charge', async t => {
  const { options, workers, service, request, update } = await ledger(true);
  const settled = t.mock.method(service.policy, 'settle');
  const server = dispatchServer(options);
  t.after(() => server.close());
  const url = await server.start();
  assert.equal(await post(url, update), 202);
  await server.idle();
  assert.equal(service.inspect(request.actor, request).status, 'failed');
  assert.deepEqual([server.counts().failed, server.counts().dispatched], [1, 0]);
  assert.equal(await post(url, update), 202);
  await server.idle();
  assert.deepEqual([server.counts().failed, server.counts().dispatched], [1, 1]);
  assert.deepEqual([workers.launches, settled.mock.callCount(), workers.exits], [1, 1, 1]);
});

test('overload and shutdown discard pending notifications while restart preserves service facts', async t => {
  const { store } = await observationFixture();
  const { options } = setup(store);
  options.limits.dispatches = 1;
  const barrier = holdCommit(store);
  const first = dispatchServer(options);
  t.after(() => { barrier.release(); return first.close(); });
  const url = await first.start();
  assert.equal(await post(url), 202);
  await duringDispatch(first, barrier.reached);
  assert.equal(await post(url), 202);
  assert.equal(await post(url), 202);
  const closing = first.close();
  barrier.release();
  await closing;
  assert.equal(first.app.server.listening, false);
  const { accepted, dropped, dispatched } = first.counts();
  assert.deepEqual([accepted, dropped.capacity, dropped.shutdown, dispatched], [3, 1, 1, 1]);
  const next = dispatchServer(options);
  t.after(() => next.close());
  const restarted = await next.start();
  await next.idle();
  assert.deepEqual([next.counts().accepted, store.observations.length], [0, 1]);
  assert.equal(await post(restarted), 202);
  await next.idle();
  assert.deepEqual([next.counts().dispatched, store.observations.length], [1, 2]);
});

test('invalid server bounds fail immediately instead of silently losing matching or refresh', async () => {
  const { store } = await observationFixture();
  const { options } = setup(store);
  for (const invalid of [{ refreshMs: options.ttlMs }, { ttlMs: 1 }, { refreshMs: 0 },
    { ttlMs: 1.5 }, { bodyBytes: 0 }, { bodyBytes: Number.POSITIVE_INFINITY }]) {
    assert.throws(() => dispatchServer({ ...options, ...invalid }), RangeError);
  }
  for (const key of Object.keys(options.limits)) {
    assert.throws(() => dispatchServer({ ...options, limits: { ...options.limits, [key]: 0 } }), RangeError);
  }
});

test('failed listener startup releases the watch and timer and closes dispatch', async t => {
  const { store } = await observationFixture();
  const { options } = setup(store);
  let watching = false;
  let ticking = false;
  options.source = {
    load: context => store.load(context),
    watch() { watching = true; return () => { watching = false; }; },
  };
  options.clock.every = () => { ticking = true; return () => { ticking = false; }; };
  const server = dispatchServer(options);
  t.after(() => server.close());
  server.app.addHook('onReady', async () => { throw Error('startup failed'); });
  await assert.rejects(server.start(), /startup failed/);
  assert.deepEqual([watching, ticking, server.app.server.listening], [false, false, false]);
  await assert.rejects(server.start());
});

test('closing during initial loading never exposes a late listener', async () => {
  const { store, config } = await observationFixture();
  const { options } = setup(store);
  const load = Promise.withResolvers<typeof config>();
  store.load = () => load.promise;
  const server = dispatchServer(options);
  const starting = server.start();
  assert.equal(server.app.server.listening, false);
  await server.close();
  load.resolve(config);
  try {
    await assert.rejects(starting);
    assert.equal(server.app.server.listening, false);
  } finally {
    if (server.app.server.listening) server.app.server.close();
  }
});

test('shutdown during Fastify startup closes even a late bind', async () => {
  const { store } = await observationFixture();
  const server = dispatchServer(setup(store).options);
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  server.app.addHook('onReady', async () => { ready.resolve(); await release.promise; });
  const started = server.start();
  await ready.promise;
  const stopping = server.close();
  release.resolve();
  await Promise.all([stopping, assert.rejects(started)]);
  assert.equal(server.app.server.listening, false);
});

test('throwing watch and timer cleanup still closes the listener and drains work before reporting both errors', async t => {
  const { store } = await observationFixture();
  const { options } = setup(store);
  const barrier = holdCommit(store);
  const watchError = Error('unsubscribe failed');
  const timerError = Error('timer cleanup failed');
  let unwatched = 0;
  let cancelled = 0;
  options.source = {
    load: context => store.load(context),
    watch: () => () => { unwatched++; throw watchError; },
  };
  options.clock.every = () => () => { cancelled++; throw timerError; };
  const server = dispatchServer(options);
  t.after(() => {
    barrier.release();
    if (server.app.server.listening) server.app.server.close();
  });
  assert.equal(await post(await server.start()), 202);
  await duringDispatch(server, barrier.reached);
  const closing = server.close();
  const result = closing.catch(error => error);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual([unwatched, cancelled], [1, 1]);
  assert.equal(await Promise.race([result, Promise.resolve('pending')]), 'pending');
  barrier.release();
  const error = await result;
  assert.equal(server.app.server.listening, false);
  assert.equal(store.observations.length, 1);
  assert.ok(error instanceof AggregateError);
  assert.deepEqual(error.errors, [watchError, timerError]);
  await assert.rejects(server.close(), e => e === error);
  assert.deepEqual([unwatched, cancelled], [1, 1]);
});

test('failed startup preserves the startup error alongside a shutdown failure', async () => {
  const { store } = await observationFixture();
  const { options } = setup(store);
  const startup = Error('startup failed');
  const cleanup = Error('timer cleanup failed');
  options.clock.every = () => () => { throw cleanup; };
  const server = dispatchServer(options);
  server.app.addHook('onReady', async () => { throw startup; });
  const error = await server.start().catch(reason => reason);
  assert.equal(server.app.server.listening, false);
  assert.ok(error instanceof AggregateError);
  assert.deepEqual(error.errors, [startup, cleanup]);
  await assert.rejects(server.close(), e => e === cleanup);
});

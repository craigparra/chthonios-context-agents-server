import assert from 'node:assert/strict';
import test from 'node:test';
import { delegate, type Effect } from '../src/dispatch/delegation.ts';
import { respond } from '../src/dispatch/responses.ts';
import { readPublication } from '../src/dispatch/publication.ts';
import { compile, type Configuration } from '../src/dispatch/subscriptions.ts';
import { configuration, publication, sample } from './dispatch-fixture.ts';
import { panels, scenario } from './execution-fixture.ts';
import { ExecutionFixture } from './execution-service.ts';
import { DispatchService } from './dispatch-service.ts';

const limits = { depth: 5, predicates: 10, candidates: 20 };

function select(config: Configuration, event = publication()) {
  const hits = compile(config, limits).match(event).hits;
  const groups = delegate(event, hits, 10);
  assert.ok(groups !== 'overflow' && groups.length === 1);
  return groups[0]!.effects;
}

test('resume bypasses the commit port and service failures remain private', async () => {
  const [effect] = select(configuration());
  const store = {
    async commit() { throw Error('private note'); },
    async resolve() { throw Error('private note'); },
  };
  assert.equal(await respond(store, effect!), 'failed');
  assert.equal(await respond(store, { ...effect!, response: 'resume' }), 'denied');
});

async function setup(temporary = false, alter?: (config: Configuration) => void) {
  const { service, request } = temporary ? await scenario({ service: new ExecutionFixture() }) : (await panels()).orders;
  const { appointment, actor } = request;
  const current = service.identity.agents.get(appointment)!;
  const { generation, currentRevision, state, commission } = current;
  const config = configuration();
  const binding = config.bindings[0]!;
  Object.assign(binding, { appointment, classRevision: currentRevision, mandate: 'root', generation, commission });
  config.appointments = [{ id: appointment, context: 'orders', generation, currentRevision, state, commission,
    programme: current.request.programme }];
  Object.assign(config.classes[0]!, { revision: currentRevision, lifetime: temporary ? 'temporary' : 'standing' });
  config.approvals[0]!.classRevision = currentRevision;
  alter?.(config);
  const store = new DispatchService(service);
  store.replace(config);
  store.access(binding, actor, true);
  for (const b of config.bindings) store.grant(b, actor);
  const event = publication();
  event.resource.spec = { time: 1797379200000, note: 'private note', context: 'prompt text' };
  event.resourceId = 'first-incarnation';
  const effects = select(config, event);
  const observe = effects.find(e => e.response === 'observe')!;
  return { store, service, config, event, current, actor, binding, observe, effects };
}

test('scope proof and permission meet at commit, with independent safe observations per POST', async () => {
  const { store, observe, binding, current } = await setup();
  const { notice, subject } = observe;
  const missingProof = await respond(store, observe);
  store.trustRevision(notice, subject);
  const send = (changes: Partial<Effect['notice']>) => respond(store, { ...observe, notice: { ...notice, ...changes } });
  const forgedParent = await send({ graphHint: { ...subject, namespace: 'procurement' } });
  const unknownMove = await send({ resourceId: 'replacement' });
  const unversioned = { ...notice, resource: { ...notice.resource, revision: undefined }, resourceKey: undefined };
  assert.equal(await send(unversioned), 'denied');
  assert.equal(await send({ graphHint: null }), 'denied');
  assert.equal(await send({ context: 'another' }), 'denied');
  assert.equal(await send({ occurrenceTime: 42 }), 'denied');
  assert.equal(await send({ resource: { ...notice.resource, revision: '2' } }), 'denied');
  assert.equal(await send({ graphHint: undefined }), 'dispatched');
  assert.equal(await respond(store, observe), 'dispatched');
  store.trustPublication(unversioned, subject, 'completed');
  const verifiedOccurrence = await send(unversioned);
  assert.equal(verifiedOccurrence, 'dispatched');
  store.withdraw(binding.context, binding.grant);
  const revoked = await respond(store, observe);
  assert.deepEqual([forgedParent, unknownMove, missingProof, revoked], Array(4).fill('denied'));
  assert.equal(store.observations.length, 3);
  assert.equal(store.observations[0]!.graph, current.graph);
  assert.deepEqual(store.observations[0]!.subscriptions, [observe.contributors[0]!.subscription]);
  assert.doesNotMatch(JSON.stringify(store.observations), /private note|prompt text/);
});

test('an occurrence cannot override contradictory scope, incarnation, time, identity or revision evidence', async () => {
  for (const change of ['scope', 'resource', 'revision', 'time', 'id', 'type', 'parent']) {
    const { store, observe } = await setup();
    const { notice, subject } = observe;
    store.trustRevision(notice, subject);
    const proof = structuredClone(notice);
    const graph = { ...subject };
    if (change === 'scope') graph.name = 'moved';
    if (change === 'resource') proof.resource.name = 'other';
    if (change === 'revision') proof.resource.revision = '2';
    if (change === 'time') proof.occurrenceTime = 0;
    if (change === 'id') proof.resourceId = 'deleted';
    if (change === 'type') proof.type = 'org.chthonios.context.evidence.review';
    if (change === 'parent') proof.graphHint = { ...subject, name: 'different' };
    store.trustPublication(proof, graph, 'completed');
    assert.equal(await respond(store, observe), 'denied', change);
    assert.equal(store.observations.length, 0);
  }
});

test('withdrawal, expiry or reassignment during preparation prevents a protected write', async () => {
  type Fixture = Awaited<ReturnType<typeof setup>>;
  const changes: Record<string, (f: Fixture) => void> = {
    principal: f => { f.current.principal = 'other'; },
    unbound: f => f.service.policy.unbind('orders', f.current.id, f.actor),
    grant: f => f.store.withdraw('orders', f.binding.grant),
    mandate: f => f.service.policy.setWithdrawn('root', true),
    expired: f => f.service.policy.setTime(20000),
    graph: f => { f.service.identity.graphs.delete(f.current.graph); },
    access: f => f.store.access(f.binding, f.actor, false),
    generation: f => { f.current.generation++; },
    suspended: f => { f.current.state = 'suspended'; },
    class: f => { f.current.currentRevision = 'analyst-r1'; },
    'temporary assignment': f => { f.current.commission = 'C2'; },
    'temporary grant chain': f => f.service.policy.setWithdrawn('delegate', true),
    'temporary closure': f => f.service.policy.setWithdrawn('C1', true),
  };
  for (const [name, change] of Object.entries(changes)) {
    const f = await setup(name.startsWith('temporary'));
    const { store, observe } = f;
    store.trustRevision(observe.notice, observe.subject);
    assert.equal(await respond(store, observe), 'dispatched', name);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    store.beforeCommit = () => { reached.resolve(); return release.promise; };
    const pending = respond(store, observe);
    await reached.promise;
    change(f);
    release.resolve();
    assert.equal(await pending, 'denied', name);
    assert.equal(store.observations.length, 1);
  }
});

test('current selector, approval, binding and immutable subscription revisions govern stale matches', async () => {
  for (const change of ['approval', 'selector', 'binding', 'revision', 'source', 'predicate']) {
    const { store, config, observe, binding } = await setup();
    store.trustRevision(observe.notice, observe.subject);
    const subscription = config.subscriptions[0]!;
    if (change === 'approval') config.approvals = [];
    if (change === 'selector') config.classes[0]!.subscriptionSelector = {};
    if (change === 'binding') binding.revision = 'new';
    if (change === 'source') config.sources = [];
    if (change === 'revision') subscription.revision = 'new';
    if (change === 'predicate') subscription.resource.spec.match.name = 'other';
    if (config.approvals.length) config.approvals[0]!.subscription = structuredClone(subscription);
    config.revision++;
    const changes: string[] = [];
    const stop = store.watch(context => changes.push(context));
    if (change === 'predicate') {
      assert.throws(() => store.replace(config));
    } else {
      store.replace(config);
      assert.deepEqual(changes, ['orders']);
      assert.deepEqual(await store.load('orders'), config);
      assert.equal(await respond(store, observe), 'denied', change);
    }
    stop();
    assert.equal(store.observations.length, 0);
  }
});

test('one complete contributor suffices but a current approval and an unrelated grant cannot combine', async () => {
  for (const complete of [true, false]) {
    const { store, config, observe } = await setup(false, config => {
      config.bindings.push({ ...config.bindings[0]!, id: 'second', grant: 'other' });
    });
    store.trustRevision(observe.notice, observe.subject);
    store.withdraw('orders', 'observation-grant');
    if (!complete) {
      config.bindings.pop();
      config.revision++;
      store.replace(config);
    }
    assert.equal(await respond(store, observe), complete ? 'dispatched' : 'denied');
    assert.equal(store.observations.length, complete ? 1 : 0);
  }
});

function commissioning(config: Configuration) {
  config.bindings.push({ ...config.bindings[0]!, id: 'initiate', grant: 'commissioning-grant',
    response: 'initiate', policy: 'review' });
  for (const path of ['native', 'explicit']) {
    const sub = structuredClone(config.subscriptions[0]!);
    sub.resource.metadata.name = 'initiate-' + path;
    sub.resource.spec.response.type = 'initiate';
    if (path === 'explicit') sub.resource.spec.match.ceType = 'org.chthonios.context.evidence.review';
    config.subscriptions.push(sub);
    config.approvals.push({ ...config.approvals[0]!, level: 'commissioning-policy', subscription: structuredClone(sub) });
  }
}

test('native and explicit publications race for one request with no model, commission or worker', async t => {
  const { store, config, service, effects, observe, event } = await setup(false, commissioning);
  const calls = t.mock.method(service, 'begin');
  const issued = t.mock.method(service.policy, 'seedCommission');
  const admissions = t.mock.method(service, 'claim');
  const native = effects.find(e => e.response === 'initiate')!;
  const [explicit] = select(config, { ...event, id: 'routed', type: 'org.chthonios.context.evidence.review' });
  store.trustRevision(observe.notice, observe.subject);
  store.offer('review-1', native, { revision: native.notice.resource }, 100);
  assert.equal(await respond(store, observe), 'dispatched');
  const release = Promise.withResolvers<void>();
  store.beforeCommit = () => release.promise;
  const pending = [respond(store, native), respond(store, explicit!)];
  release.resolve();
  assert.deepEqual((await Promise.all(pending)).sort(), ['denied', 'dispatched']);
  assert.deepEqual([store.observations.length, store.requests.length, calls.mock.callCount()], [1, 1, 0]);
  assert.deepEqual([issued.mock.callCount(), admissions.mock.callCount()], [0, 0]);
  assert.equal(store.requests[0]!.opportunity, 'review-1');
  assert.equal(store.requests[0]!.policy, 'review');
  assert.doesNotMatch(JSON.stringify(store.requests), /private note|prompt text/);
});

test('require a single unexpired opportunity in the exact scope and a separate live commissioning grant', async () => {
  for (const change of ['expired', 'ambiguous', 'mandate', 'programme', 'policy', 'revision', 'withdrawn', 'wrong grant']) {
    const { store, effects, service, actor, observe } = await setup(false, commissioning);
    const request = effects.find(e => e.response === 'initiate')!;
    store.trustRevision(request.notice, request.subject);
    const scope = structuredClone(request);
    const revision = { ...request.notice.resource };
    if (change === 'revision') revision.revision = '8';
    if (change === 'policy') scope.policy = 'other';
    if (change === 'programme') scope.programme = 'other';
    if (change === 'mandate') scope.mandate = 'other';
    if (change === 'ambiguous') store.offer('other', scope, { revision }, 100);
    store.offer('review-1', scope, { revision }, 100);
    store.beforeCommit = async () => {
      if (change === 'expired') service.policy.setTime(100);
      if (change === 'withdrawn') store.withdraw('orders', 'commissioning-grant');
      if (change === 'wrong grant') store.grant({ ...request.contributors[0]!.binding, response: 'observe' }, actor);
    };
    assert.equal(await respond(store, request), 'denied', change);
    assert.equal(store.requests.length, 0);
    assert.equal(await respond(store, observe), 'dispatched');
  }
});

test('an unversioned occurrence is bound to its publication and only wakes the expected opportunity', async () => {
  const { store, effects } = await setup(false, commissioning);
  const request = effects.find(e => e.response === 'initiate')!;
  const { notice } = request;
  delete notice.resource.revision;
  delete notice.resourceKey;
  store.trustPublication(notice, request.subject, 'first');
  store.offer('later', request, { occurrence: 'second' }, 100);
  assert.equal(await respond(store, request), 'denied');
  store.offer('matching', request, { occurrence: 'first' }, 100);
  assert.equal(await respond(store, { ...request, notice: { ...notice, id: 'unrelated' } }), 'denied');
  assert.equal(await respond(store, request), 'dispatched');
  assert.deepEqual(store.requests.map(r => r.opportunity), ['matching']);
});

test('detached notices cannot carry payloads or substitute a different resource for an exact interest', async () => {
  const { store, observe } = await setup(false, config => {
    config.subscriptions[0]!.resource.spec.match.name = 'ingest-completed-7fa291';
    config.approvals[0]!.subscription = structuredClone(config.subscriptions[0]!);
  });
  const { notice, subject } = observe;
  store.trustRevision(notice, subject);
  Object.assign(notice, { note: 'private note' });
  assert.equal(await respond(store, observe), 'dispatched');
  assert.doesNotMatch(JSON.stringify(store.observations), /private note/);
  delete notice.resourceKey;
  notice.resource.name = 'different';
  store.trustRevision(notice, subject);
  assert.equal(await respond(store, observe), 'denied');
});

test('a response grant has its own exclusive expiry even under a live mandate', async () => {
  const { store, service, actor, binding, observe } = await setup();
  store.trustRevision(observe.notice, observe.subject);
  store.grant(binding, actor, 10);
  assert.equal(await respond(store, observe), 'dispatched');
  service.policy.setTime(10);
  assert.equal(await respond(store, observe), 'denied');
});

for (const order of ['old first', 'replacement first']) {
  test(`a reused revision needs an unambiguous incarnation or trusted publication (${order})`, async () => {
    const { store, observe } = await setup();
    const { notice, subject } = observe;
    const other = { ...subject, namespace: 'procurement' };
    const old = { ...notice, graphHint: other };
    const replacement = { ...notice, id: 'replacement-post', resourceId: 'second-incarnation' };
    const proofs = [old, replacement];
    if (order === 'replacement first') proofs.reverse();
    for (const proof of proofs) store.trustRevision(proof, proof.graphHint!);
    const delayed = { ...notice, resourceId: undefined, graphHint: undefined };
    const send = (notice: Effect['notice']) => respond(store, { ...observe, notice });
    assert.equal(await send(delayed), 'denied');
    assert.equal(await send({ ...delayed, graphHint: subject }), 'denied');
    assert.equal(await send(notice), 'denied');
    assert.equal(await send(replacement), 'dispatched');
    store.trustPublication(old, other, 'old');
    store.trustPublication(replacement, subject, 'new');
    assert.equal(await send(delayed), 'denied');
    assert.equal(await send({ ...delayed, id: 'replacement-post' }), 'dispatched');
    assert.equal(store.observations.length, 2);
  });

  test(`conflicting publication proofs cannot replace each other (${order})`, async () => {
    const { store, observe } = await setup();
    const { notice, subject } = observe;
    store.trustRevision(notice, subject);
    const occurrences = ['old', 'new'];
    if (order === 'replacement first') occurrences.reverse();
    for (const occurrence of occurrences) store.trustPublication(notice, subject, occurrence);
    assert.equal(await respond(store, observe), 'denied');
    assert.equal(store.observations.length, 0);
  });
}

test('two incarnations in the same graph still require disambiguation, repeated proofs do not', async () => {
  const { store, observe } = await setup();
  const { notice, subject } = observe;
  const anonymous = { ...observe, notice: { ...notice, resourceId: undefined, graphHint: undefined } };
  store.trustRevision(notice, subject);
  store.trustRevision(structuredClone(notice), subject);
  assert.equal(await respond(store, anonymous), 'dispatched');
  store.trustRevision({ ...notice, resourceId: 'replacement' }, subject);
  assert.equal(await respond(store, anonymous), 'denied');
  store.trustPublication(anonymous.notice, subject, 'completed');
  store.trustPublication(structuredClone(anonymous.notice), subject, 'completed');
  assert.equal(await respond(store, anonymous), 'dispatched');
});

test('a broker resource ID must agree with the independently trusted revision', async () => {
  const { store, config, observe } = await setup();
  store.trustRevision(observe.notice, observe.subject);
  const { rawHeaders, body, verify } = sample();
  const broker = rawHeaders.slice(0, rawHeaders.indexOf('ce-cid'));
  for (const id of ['other', 'first-incarnation']) {
    const bytes = Buffer.from(JSON.stringify({ ...JSON.parse(body.toString()), id }));
    const [effect] = select(config, readPublication(broker, bytes, verify));
    assert.equal(await respond(store, effect!), id === 'other' ? 'denied' : 'dispatched');
  }
  assert.deepEqual(store.observations.map(o => o.notice.resourceId), ['first-incarnation']);
});

test('an unversioned Event accepts a JSON round-tripped publication proof', async () => {
  const { store, config, event } = await setup();
  delete (event.resource.metadata.annotations as Record<string, string>)['iac.chthonios.org/revision'];
  const [effect] = select(config, event);
  store.trustPublication(JSON.parse(JSON.stringify(effect!.notice)), effect!.subject, 'first');
  assert.equal(await respond(store, effect!), 'dispatched');
  effect!.notice.resource.revision = undefined;
  store.trustPublication(effect!.notice, effect!.subject, 'first');
  assert.equal(await respond(store, effect!), 'dispatched');
});

test('global revision proofs and opportunities agree when an absent namespace is omitted', async () => {
  const { store, config, event } = await setup(false, commissioning);
  config.sources[0]!.catalogue[0]!.namespaced = false;
  config.revision++;
  store.replace(config);
  delete event.resource.metadata.namespace;
  const request = select(config, event).find(e => e.response === 'initiate')!;
  const proof = JSON.parse(JSON.stringify(request.notice));
  store.trustRevision(proof, request.subject);
  store.offer('review', request, { revision: { ...request.notice.resource, namespace: undefined } }, 100);
  assert.equal(await respond(store, request), 'dispatched');
});

for (const order of ['old first', 'replacement first']) {
  test(`a delayed publication cannot consume the replacement's commissioning opportunity (${order})`, async () => {
    const { store, effects } = await setup(false, commissioning);
    const old = effects.find(e => e.response === 'initiate')!;
    const replacement = { ...old, notice: { ...old.notice, id: 'new', resourceId: 'second-incarnation' } };
    const proofs = [old, replacement];
    if (order === 'replacement first') proofs.reverse();
    for (const proof of proofs) store.trustRevision(proof.notice, proof.subject);
    store.offer('review-new', replacement, { revision: replacement.notice.resource }, 100);
    assert.equal(await respond(store, old), 'denied');
    assert.equal(await respond(store, replacement), 'dispatched');
    assert.deepEqual(store.requests.map(r => r.notice.resourceId), ['second-incarnation']);
  });
}

test('a sender cannot substantiate a pinned identity with an anonymous revision proof', async () => {
  const { store, effects } = await setup(false, commissioning);
  const request = effects.find(e => e.response === 'initiate')!;
  store.offer('review', request, { revision: request.notice.resource }, 100);
  store.trustRevision({ ...request.notice, resourceId: undefined }, request.subject);
  assert.equal(await respond(store, request), 'denied');
  store.trustRevision(request.notice, request.subject);
  assert.equal(await respond(store, request), 'dispatched');
});

test('an unpinned opportunity cannot select between two publication records reusing a revision', async () => {
  const { store, effects } = await setup(false, commissioning);
  const request = effects.find(e => e.response === 'initiate')!;
  const { notice, subject } = request;
  store.offer('review', { ...request, notice: { ...notice, resourceId: undefined } }, { revision: notice.resource }, 100);
  store.trustPublication(notice, subject, 'old');
  store.trustPublication({ ...notice, id: 'new', resourceId: 'second-incarnation' }, subject, 'new');
  assert.equal(await respond(store, request), 'denied');
  store.offer('review-old', request, { occurrence: 'old' }, 100);
  assert.equal(await respond(store, request), 'dispatched');
  assert.deepEqual(store.requests.map(r => r.opportunity), ['review-old']);
});

test('a catalogue scope change invalidates a previously selected namespaced Event', async () => {
  const { store, observe, config } = await setup();
  store.trustRevision(observe.notice, observe.subject);
  config.sources[0]!.catalogue[0]!.namespaced = false;
  config.revision++;
  store.replace(config);
  assert.equal(await respond(store, observe), 'denied');
  assert.equal(store.observations.length, 0);
});

test('an anonymous notice cannot choose between identified and unidentified revision proofs', async () => {
  const { store, observe } = await setup();
  const anonymous = { ...observe, notice: { ...observe.notice, resourceId: undefined } };
  store.trustRevision(anonymous.notice, observe.subject);
  store.trustRevision(observe.notice, observe.subject);
  assert.equal(await respond(store, anonymous), 'denied');
  assert.equal(await respond(store, observe), 'dispatched');
});

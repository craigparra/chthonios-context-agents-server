import assert from 'node:assert/strict';
import test from 'node:test';
import { delegate, type Effect } from '../src/dispatch/delegation.ts';
import { respond, resumeWith } from '../src/dispatch/responses.ts';
import { compile } from '../src/dispatch/subscriptions.ts';
import { admit } from '../src/execution/admission.ts';
import { executor } from '../src/execution/execute.ts';
import { modelAdapter } from '../src/execution/model.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import { DispatchService } from './dispatch-service.ts';
import { configuration, publication } from './dispatch-fixture.ts';
import { scenario } from './execution-fixture.ts';
import { decisions } from './scripted-model.ts';

test('an activation cannot fall back to ordinary admission when resume is unsupported', async () => {
  const { service, request } = await scenario();
  Object.defineProperty(service, 'prepareResume', { value: undefined });
  const result = await admit(service, request, { activation: Symbol() });
  assert.equal(result.kind, 'denied');
  assert.equal(service.attemptsUsed(request), 0);
  assert.equal((await admit(service, request)).kind, 'created');
});

test('a failing resume lookup stays private and a forged activation cannot start the executor', async () => {
  const { service, request, agent, update } = await setup();
  const store = {
    async commit() { throw Error('not a commit'); },
    async resolve() { throw Error('private failure'); },
  };
  assert.equal(await respond(store, update, async () => 'dispatched'), 'failed');
  const resume = resumeWith(agent);
  assert.equal(await resume(request, { activation: Symbol() }), 'denied');
  assert.equal(service.attemptsUsed(request), 0);
});

async function setup(trigger = true) {
  const { service, request, mapping7, sibling, terms } = await scenario({ omit: 'terms', terms: { cap: 4 } });
  service.seedTerms(request, { ...terms, ...(trigger && { trigger: mapping7 }) });
  service.seedTerms(sibling, terms);
  const { context, appointment, commission, actor } = request;
  const { generation, currentRevision, state } = service.identity.agents.get(appointment)!;
  const config = configuration();
  const binding = config.bindings[0]!;
  Object.assign(binding, { appointment, classRevision: currentRevision, mandate: 'root', generation, commission,
    response: 'resume', grant: 'resume-grant' });
  config.appointments = [{ id: appointment, context, generation, currentRevision, state, commission, programme: 'Orders' }];
  Object.assign(config.classes[0]!, { revision: currentRevision, lifetime: 'temporary' });
  const { apiVersion, kind, name, namespace } = mapping7;
  const native = config.subscriptions[0]!;
  native.resource.metadata.name = 'resume-ledger';
  native.resource.spec = { match: { apiVersion, kind, verbs: ['update'] }, response: { type: 'resume' } };
  const workflow = structuredClone(native);
  workflow.resource.metadata.name = 'resume-review';
  const ceType = 'org.chthonios.context.evidence.review';
  workflow.resource.spec.match.ceType = ceType;
  config.subscriptions.push(workflow);
  config.approvals = config.subscriptions.map(subscription =>
    ({ context, classRevision: currentRevision, subscription: structuredClone(subscription), level: 'responsibility' }));
  const index = compile(config, { depth: 5, predicates: 10, candidates: 20 });
  const store = new DispatchService(service);
  store.replace(config);
  store.access(binding, actor, true);
  store.grant(binding, actor);
  function effect(revision = '7', explicit = false) {
    const event = {
      ...publication(), type: explicit ? ceType : 'org.chthonios.context.v1.Mapping', verb: 'update',
      id: explicit ? 'review' : 'mapping-' + revision,
      resource: { apiVersion, kind, metadata: { name, namespace, annotations: {
        'iac.chthonios.org/revision': revision, 'context.chthonios.org/workflow': 'shared',
      } }, spec: { note: 'private snapshot' } },
    };
    const groups = delegate(event, index.match(event).hits, 10);
    assert.ok(groups !== 'overflow' && groups.length === 1);
    return groups[0]!.effects[0]!;
  }
  function disable() {
    config.approvals = [];
    config.revision++;
    store.replace(config);
  }
  const update = effect();
  store.trustRevision(update.notice, update.subject);
  const answer = { kind: 'answer', answer: 'Yes', evidence: [mapping7] };
  const read = { kind: 'read', tool: 'readMapping', ref: mapping7 };
  const model = decisions(trigger ? [answer] : [read, answer]);
  let launches = 0;
  const agent = executor({
    service, now: () => service.policy.now(), model: modelAdapter(() => model),
    launcher: () => { launches++; return launchWorker(); },
  });
  const send = (target: Effect = update) => respond(store, target, resumeWith(agent));
  return { service, store, request, sibling, update, effect, disable, binding, config,
    model, agent, send, launches: () => launches };
}

test('one activation owns the launch and only the controlled trigger reaches the model', async t => {
  const { store, service, request, update, effect, model, send, launches } = await setup();
  store.wait('ledger-7', update, { revision: update.notice.resource }, request.attempt);
  const settle = t.mock.method(service.policy, 'settle');
  const prepared = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const prepare = service.prepareResume.bind(service);
  let count = 0;
  service.prepareResume = async (...args) => {
    const proposal = await prepare(...args);
    if (++count === 2) prepared.resolve();
    await release.promise;
    return proposal;
  };
  const pending = Promise.all([send(), send(effect('7', true))]);
  await prepared.promise;
  assert.equal(service.attemptsUsed(request), 0);
  release.resolve();
  assert.deepEqual(await pending, ['dispatched', 'dispatched']);
  assert.equal(await send(), 'dispatched');
  assert.deepEqual([service.attemptsUsed(request), launches(), settle.mock.callCount()], [1, 1, 1]);
  const record = service.inspect(request.actor, request);
  assert.equal(record.finish?.status, 'succeeded');
  assert.deepEqual(record.finish.result.evidence.map(ref => ref.revision), ['7']);
  assert.match(JSON.stringify(model.doGenerateCalls[0]?.prompt), /orderNumber/);
  assert.doesNotMatch(JSON.stringify([model.doGenerateCalls, record]), /private snapshot|resume-grant|mapping-7/);
  assert.deepEqual(service.handoffs.map(h => [h.wait, h.notice.id, h.subscriptions[0]?.name]),
    [['ledger-7', 'mapping-7', 'resume-ledger']]);
});

test('a changed wait, binding, grant or commission between preparation and claim leaves no hold', async () => {
  type Fixture = Awaited<ReturnType<typeof setup>>;
  const changes: Record<string, (f: Fixture) => void> = {
    disabled: f => f.disable(),
    binding: f => {
      f.binding.revision = 'binding-r2';
      f.config.revision++;
      f.store.replace(f.config);
    },
    expired: f => { f.service.policy.now = () => 10; },
    grant: f => f.store.withdraw('orders', f.binding.grant),
    replacement: f => f.store.grant(f.binding, f.request.actor),
    access: f => f.store.access(f.binding, f.request.actor, false),
    closed: f => f.service.policy.setWithdrawn('C1', true),
    delegated: f => f.service.policy.setWithdrawn('delegate', true),
    retired: f => f.store.endWait('orders', 'ledger-7'),
    ambiguous: f => f.store.wait('duplicate', f.update, { revision: f.update.notice.resource }, 'other'),
  };
  for (const [name, change] of Object.entries(changes)) {
    const f = await setup();
    const { store, request, service, update, binding } = f;
    store.grant(binding, request.actor, 10);
    store.wait('ledger-7', update, { revision: update.notice.resource }, request.attempt);
    const resolved = await store.resolve(update);
    assert.ok(resolved);
    const proposal = await service.prepareResume(resolved.request, resolved.activation);
    change(f);
    assert.equal(service.claim(proposal).kind, 'denied', name);
    const { held, spent } = service.policy.balance('orders', 'root')!;
    assert.deepEqual([held, spent, service.attemptsUsed(request), service.handoffs.length], [0, 0, 0, 0], name);
  }
});

test('a capability binds a service and copied request, never just a readable attempt key', async () => {
  const { service, store, request, sibling, update, disable } = await setup();
  store.wait('ledger-7', update, { revision: update.notice.resource }, request.attempt);
  const resolved = await store.resolve(update);
  assert.ok(resolved);
  const { activation } = resolved;
  assert.deepEqual(resolved.request, request);
  assert.equal((await admit(service, request, { ...activation })).kind, 'denied');
  assert.equal((await admit((await scenario()).service, request, activation)).kind, 'denied');
  assert.equal((await admit(service, sibling, activation)).kind, 'denied');
  assert.equal((await admit(service, { ...request, actor: 'other' }, activation)).kind, 'denied');
  resolved.request.attempt = 'substitution';
  assert.equal((await admit(service, resolved.request, activation)).kind, 'denied');
  const proposal = await service.prepareResume(request, activation);
  assert.equal(service.claim({ ...proposal }).kind, 'denied');
  const first = service.claim(proposal);
  assert.equal(first.kind, 'created');
  service.confirmLoss(first.handle);
  const prior = service.claim(proposal);
  assert.equal(prior.kind, 'existing');
  assert.equal(prior.snapshot.status, 'unresolved');
  service.allowRead(request.actor, 'Orders', request, false);
  assert.equal(service.claim(proposal).kind, 'denied');
  service.allowRead(request.actor, 'Orders', request, true);
  disable();
  assert.equal(service.claim(proposal).kind, 'denied');
});

test('a new wait cannot inherit a plain attempt or a different wait with the same ID', async () => {
  for (const plain of [true, false]) {
    const { service, store, request, update, send } = await setup();
    const expected = { revision: update.notice.resource };
    if (plain) assert.equal((await admit(service, request)).kind, 'created');
    else {
      store.wait('first', update, expected, request.attempt);
      assert.equal(await send(), 'dispatched');
      store.endWait('orders', 'first');
    }
    store.wait('other', update, expected, request.attempt);
    assert.equal(await send(), 'denied');
    assert.equal(service.attemptsUsed(request), 1);
  }
});

test('a mismatched or absent revision cannot satisfy a pinned trigger, even with occurrence proof', async () => {
  const { service, store, request, effect, send, launches } = await setup();
  for (const revision of ['8', '']) {
    const target = effect(revision);
    store.trustPublication(target.notice, target.subject, 'recorded');
    store.wait('wait-' + revision, target, { occurrence: 'recorded' }, request.attempt);
    assert.equal(await send(target), 'denied');
    store.endWait('orders', 'wait-' + revision);
  }
  assert.deepEqual([service.attemptsUsed(request), launches()], [0, 0]);
});

test('only the expected occurrence or revision can satisfy a fresh authorised wait', async () => {
  const { service, store, update, request, effect, send, launches } = await setup(false);
  store.wait('ledger-7', update, { occurrence: 'recorded' }, request.attempt);
  assert.equal(await send(), 'denied');
  store.trustPublication(update.notice, update.subject, 'recorded');
  assert.equal(await send(), 'dispatched');
  store.endWait('orders', 'ledger-7');
  const later = effect('8');
  store.trustRevision(later.notice, later.subject);
  store.wait('ledger-8', later, { revision: later.notice.resource }, 'second');
  const second = { ...request, attempt: 'second' };
  service.allowRead(request.actor, 'Orders', second, true);
  assert.equal(await send(), 'denied');
  assert.equal(await send(later), 'dispatched');
  assert.equal(service.inspect(request.actor, second).status, 'succeeded');
  assert.deepEqual([service.attemptsUsed(request), launches()], [2, 2]);
});

for (const change of ['subscription', 'mandate']) {
  test('after worker launch only execution authority governs a change to the ' + change, async () => {
    const { service, store, request, update, model, send, disable, launches } = await setup();
    store.wait('ledger-7', update, { revision: update.notice.resource }, request.attempt);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const generate = model.doGenerate.bind(model);
    model.doGenerate = async input => {
      reached.resolve();
      await release.promise;
      return generate(input);
    };
    const pending = send();
    await reached.promise;
    assert.equal(launches(), 1);
    if (change === 'subscription') disable();
    else service.policy.setWithdrawn('root', true);
    release.resolve();
    assert.equal(await pending, change === 'subscription' ? 'dispatched' : 'failed');
    const record = service.inspect(request.actor, request);
    assert.equal(record.status, change === 'subscription' ? 'succeeded' : 'failed');
    assert.equal(await send(), 'denied');
    assert.equal(launches(), 1);
  });
}

test('a grant shared by two routes cannot move an activation to a different approved contributor', async () => {
  const { service, store, update, request } = await setup();
  const config = await store.load('orders');
  const [native] = config.approvals;
  const other = structuredClone(native!);
  other.subscription.resource.metadata.name = 'another-ledger-route';
  config.subscriptions.push(other.subscription);
  config.approvals.push(other);
  config.revision++;
  store.replace(config);
  update.contributors.push({
    ...update.contributors[0]!,
    subscription: { ...update.contributors[0]!.subscription, name: 'another-ledger-route' },
  });
  store.wait('ledger-7', update, { revision: update.notice.resource }, request.attempt);
  config.approvals = [native!];
  config.revision++;
  store.replace(config);
  const resolved = await store.resolve(update);
  assert.ok(resolved);
  const proposal = await service.prepareResume(request, resolved.activation);
  config.approvals = [other];
  config.revision++;
  store.replace(config);
  assert.equal(service.claim(proposal).kind, 'denied');
  assert.equal(service.attemptsUsed(request), 0);
});

for (const order of ['old first', 'replacement first']) {
  test(`only the pinned incarnation can resolve and claim the wait (${order})`, async () => {
    const { store, request, update, service } = await setup();
    const old = { ...update, notice: { ...update.notice, resourceId: 'old' } };
    const replacement = { ...update, notice: { ...update.notice, id: 'new-post', resourceId: 'new' } };
    const proofs = [old, replacement];
    if (order === 'replacement first') proofs.reverse();
    for (const proof of proofs) store.trustRevision(proof.notice, proof.subject);
    store.wait('new', replacement, { revision: replacement.notice.resource }, request.attempt);
    assert.equal(await store.resolve(old), undefined);
    const resolved = await store.resolve(replacement);
    assert.ok(resolved);
    const proposal = await service.prepareResume(request, resolved.activation);
    store.wait('old', old, { revision: old.notice.resource }, 'another-attempt');
    assert.equal(service.claim(proposal).kind, 'created');
    assert.deepEqual(service.handoffs.map(h => [h.wait, h.notice.resourceId]), [['new', 'new']]);
  });
}

test('a newly ambiguous unpinned revision blocks claim even when the sender supplies an ID', async () => {
  const { store, request, update, service } = await setup();
  store.wait('anonymous', update, { revision: update.notice.resource }, request.attempt);
  const old = { ...update, notice: { ...update.notice, resourceId: 'old' } };
  store.trustRevision(old.notice, old.subject);
  const resolved = await store.resolve(old);
  assert.ok(resolved);
  const proposal = await service.prepareResume(request, resolved.activation);
  store.trustRevision({ ...old.notice, resourceId: 'new' }, old.subject);
  assert.equal(service.claim(proposal).kind, 'denied');
  assert.equal(service.attemptsUsed(request), 0);
  assert.deepEqual(service.handoffs, []);
});

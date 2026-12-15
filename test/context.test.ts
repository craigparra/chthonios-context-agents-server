import assert from 'node:assert/strict';
import test from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { contextOps, type Reader } from '../src/execution/context.ts';
import { selectModel } from '../src/execution/selection.ts';
import type { Terms } from '../src/execution/terms.ts';
import { scenario, started } from './execution-fixture.ts';

test('malformed trial settings cannot silently run without a pin', async () => {
  for (const trial of [[], 'standard', { unsupported: true }]) {
    const { service, request } = await scenario({ terms: { trial: trial as Terms['trial'] } });
    assert.equal((await admit(service, request)).kind, 'denied');
  }
});

test('only exact approved reads become evidence, with separate pinned skill description and guidance', async () => {
  const { service, handle, request, mapping7, skill } = await started();
  service.seedMaterial({ ref: { ...mapping7, namespace: 'procurement' }, text: 'Private Procurement mapping',
    sensitivity: 'restricted', locations: ['AU'] });
  const ops = contextOps(service, new AbortController().signal);
  const initial = await ops.assemble(handle);
  assert.deepEqual(initial.projection.offered, [mapping7]);
  assert.deepEqual(initial.delivered, []);
  assert.deepEqual(initial.projection.materials, []);
  assert.equal(initial.projection.persona.ref.revision, 'analyst-0123456789ab');
  for (const patch of [{ context: 'other' }, { namespace: 'procurement' }, { kind: 'Other' },
    { apiVersion: 'foreign/v1' }, { revision: '8' }, { name: 'unlisted' }]) {
    await assert.rejects(ops.readInput(handle, 'readMapping', { ...mapping7, ...patch }));
    await assert.rejects(ops.loadSkill(handle, { ...skill, ...patch }));
  }
  await assert.rejects(ops.readInput(handle, 'list', mapping7));
  const description = await ops.describeSkill(handle, skill);
  const guidance = await ops.loadSkill(handle, skill);
  assert.notEqual(description.text, guidance.text);
  assert.deepEqual(ops.current(handle).delivered, []);
  const mapping = await ops.readInput(handle, 'readMapping', mapping7);
  assert.ok(!mapping.text.includes('Procurement'));
  assert.equal(mapping.bytes, Buffer.byteLength(mapping.text));
  const context = ops.current(handle);
  assert.deepEqual(context.delivered, [mapping7]);
  assert.equal(context.bytes, Buffer.byteLength(JSON.stringify(context.projection)));
  const { actions } = service.inspect(request.actor, request);
  assert.deepEqual(actions.map(a => a.kind), ['context', 'loadSkill', 'loadSkill', 'read']);
  assert.deepEqual(actions.at(-1)?.acquired, [mapping7]);
  assert.equal(actions.at(-1)?.delivered, undefined);
  assert.match(actions.at(-1)!.digests![0]!, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(actions).includes(mapping.text));
});

test('trigger and initial references resolve only once, before handoff', async () => {
  const { mapping7 } = await scenario();
  const { service, handle } = await started({ terms: { initial: [mapping7], trigger: mapping7 } });
  const context = await contextOps(service, new AbortController().signal).assemble(handle);
  assert.deepEqual(context.delivered, [mapping7]);
  assert.deepEqual(context.projection.trigger, mapping7);
  assert.equal(context.projection.materials.length, 1);
});

test('withdrawal during setup blocks the actual read', async () => {
  const { service, handle, suspend, mapping7, request } = await started();
  const ops = contextOps(service, new AbortController().signal, {
    revision: service.revision,
    async read(query, signal, dispatch) {
      if (query.purpose === 'read') await suspend();
      return service.read(query, signal, dispatch);
    },
  });
  await ops.assemble(handle);
  await assert.rejects(ops.readInput(handle, 'readMapping', mapping7));
  assert.equal(service.inspect(request.actor, request).actions.length, 1);
});

test('bounded reads reject a substituted revision and oversized context before delivery', async () => {
  const { service, handle, request, mapping7 } = await started();
  const ops = contextOps(service, new AbortController().signal, {
    revision: service.revision,
    async read(query, signal, dispatch) {
      const data = await service.read(query, signal, dispatch);
      return query.purpose === 'read' ? { ...data, ref: { ...data.ref, revision: '8' } } : data;
    },
  });
  await ops.assemble(handle);
  await assert.rejects(ops.readInput(handle, 'readMapping', mapping7));
  assert.deepEqual(ops.current(handle).delivered, []);
  assert.equal(service.inspect(request.actor, request).actions.at(-1)?.delivered, undefined);
  const small = await started({ terms: { contextBytes: 1 } });
  await assert.rejects(contextOps(small.service, new AbortController().signal).assemble(small.handle));
});

test('new restricted evidence forces local reselection and forbids a switch back', async () => {
  const { service, handle, mapping7 } = await started({ restricted: true });
  const ops = contextOps(service, new AbortController().signal);
  const initial = await ops.assemble(handle);
  const { policy } = initial;
  const preferred = selectModel(policy, initial, 7, 0);
  assert.equal(preferred.kind, 'selected');
  assert.equal(preferred.model, 'standard');
  await ops.readInput(handle, 'readMapping', mapping7);
  const context = { ...ops.current(handle), current: preferred.model };
  const next = selectModel(policy, context, 5, 1);
  assert.equal(next.kind, 'selected');
  assert.equal(next.model, 'local');
  assert.equal(next.reason, 'reselect');
  assert.equal(selectModel(policy, context, 5, 1, 'standard').kind, 'constraint');
  assert.equal(selectModel({ ...policy, trial: { model: 'standard' } }, context, 5, 1).kind, 'constraint');
});

test('selection enforces all policies, explicit switches, trial settings, capacity, time and budget', async () => {
  const { service, handle } = await started();
  const context = await contextOps(service, new AbortController().signal).assemble(handle);
  const { policy } = context;
  const local = selectModel(policy, context, 7, 0, 'local');
  assert.equal(local.kind, 'selected');
  assert.equal(local.model, 'local');
  assert.equal(selectModel(policy, { ...context, current: 'local' }, 7, 0).reason, 'retain');
  const fallback = selectModel({ ...policy, providers: ['local'] }, context, 7, 0);
  assert.equal(fallback.kind, 'selected');
  assert.equal(fallback.model, 'local');
  assert.equal(selectModel(policy, context, 1, 0).kind, 'constraint');
  assert.equal(selectModel(policy, context, 7, policy.deadline).kind, 'constraint');
  assert.equal(selectModel(policy, { ...context, bytes: policy.contextBytes + 1 }, 7, 0).kind, 'constraint');
  for (const change of [{ trial: { model: 'absent' } }, { trial: { reasoning: 'invalid' } },
    { locations: ['US'] }, { models: [] }, { catalogue: policy.catalogue.map(c => ({ ...c, tools: false })) },
    { catalogue: policy.catalogue.map(c => ({ ...c, contextBytes: 2 })) }]) {
    assert.equal(selectModel({ ...policy, ...change }, context, 7, 0).kind, 'constraint');
  }
  assert.equal(selectModel({ ...policy, trial: { model: 'standard' } }, context, 7, 0, 'local').kind, 'constraint');
});

test('a root grant can narrow skills and providers independently of the class or child grant', async () => {
  const { service, handle, skill } = await started({
    rootPolicy: { providers: ['local'], skills: [] }, terms: { trial: { reasoning: 'low' } },
  });
  const ops = contextOps(service, new AbortController().signal);
  const context = await ops.assemble(handle);
  assert.deepEqual(context.projection.skills, []);
  await assert.rejects(ops.describeSkill(handle, skill));
  const choice = selectModel(context.policy, context, 3, 0);
  assert.equal(choice.kind, 'selected');
  assert.equal(choice.model, 'local');
  assert.equal(choice.reasoning, 'low');
  assert.equal(choice.revision, 'policy-r1');
});

test('a caller cannot reduce context bytes below the approved projection to bypass capacity', async () => {
  const { service, handle } = await started();
  const context = await contextOps(service, new AbortController().signal).assemble(handle);
  const policy = { ...context.policy, catalogue: context.policy.catalogue.map(c => ({ ...c, contextBytes: 2 })) };
  assert.equal(selectModel(policy, { ...context, bytes: 1 }, 7, 0).kind, 'constraint');
});

test('a fixed reasoning setting requires exact membership in a valid catalogue array', async () => {
  const { service, handle } = await started({ terms: { trial: { reasoning: 'lo' } } });
  const context = await contextOps(service, new AbortController().signal).assemble(handle);
  const { policy } = context;
  for (const malformed of ['low', ['lo', ' '], ['lo', 1], null]) {
    const catalogue = policy.catalogue.map(c => ({ ...c, reasoning: malformed as readonly string[] }));
    assert.equal(selectModel({ ...policy, catalogue }, context, 7, 0).kind, 'constraint');
  }
});

test('a commission cannot authorise an unpinned reader', async () => {
  const { service, request } = await scenario({ terms: { readerRevision: '' } });
  assert.equal((await admit(service, request)).kind, 'denied');
});

test('reader revision is rechecked at the actual mapping read', async () => {
  const { service, handle, request, mapping7 } = await started();
  const reader = {
    revision: 'reader-r1',
    async read(query, signal, dispatch) {
      if (query.purpose === 'read') reader.revision = 'reader-r2';
      return service.read(query, signal, dispatch);
    },
  } satisfies Reader;
  const ops = contextOps(service, new AbortController().signal, reader);
  await ops.assemble(handle);
  await assert.rejects(ops.readInput(handle, 'readMapping', mapping7));
  assert.equal(service.inspect(request.actor, request).actions.some(a => a.kind === 'read'), false);
});

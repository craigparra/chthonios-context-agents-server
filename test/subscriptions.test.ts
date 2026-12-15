import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import test from 'node:test';
import { compile, type Configuration } from '../src/dispatch/subscriptions.ts';
import { configuration, publication } from './dispatch-fixture.ts';

const limits = { depth: 4, predicates: 12, candidates: 1000 };
const review = 'org.chthonios.context.evidence.review';

function approve(config: Configuration) {
  config.approvals[0]!.subscription = structuredClone(config.subscriptions[0]!);
  return config;
}

function statements() {
  const config = configuration();
  config.subscriptions[0]!.resource.spec.match = {
    apiVersion: 'context.chthonios.org/v1', kind: 'Statement', verbs: ['create', 'update'],
    fields: {
      'spec.subject.apiVersion': 'foaf.chthonios.org/v1', 'spec.subject.kind': 'Person',
      'spec.object.apiVersion': 'foaf.chthonios.org/v1', 'spec.object.kind': 'Organization',
    },
  };
  return approve(config);
}

function statement() {
  const spec = {
    subject: { apiVersion: 'foaf.chthonios.org/v1', kind: 'Person', namespace: 'orders', name: 'person' },
    object: { apiVersion: 'foaf.chthonios.org/v1', kind: 'Organization' },
    context: { apiVersion: 'prov.chthonios.org/v1', namespace: 'orders', kind: 'Entity', name: 'corpus' },
  };
  return {
    ...publication(), type: 'org.chthonios.context.v1.Statement',
    resource: {
      apiVersion: 'context.chthonios.org/v1', kind: 'Statement',
      metadata: { namespace: 'orders', name: 'membership' }, spec,
    },
  };
}

test('only the exact Statement bucket is evaluated', () => {
  const config = statements();
  for (let i = 0; i < 1000; i++) {
    const other = configuration();
    other.subscriptions[0]!.resource.metadata.name = 'other-' + i;
    config.subscriptions.push(other.subscriptions[0]!);
    config.approvals.push(approve(other).approvals[0]!);
  }
  const index = compile(config, limits);
  assert.equal(index.match(publication()).hits.length, 1000);
  const event = statement();
  let totalExamined = 0;
  for (let i = 0; i < 10_000; i++) {
    const { examined, hits } = index.match({ ...event, id: String(i) });
    assert.equal(hits.length, 1);
    totalExamined += examined;
  }
  assert.equal(totalExamined, 10_000);
  for (const change of [{ context: 'elsewhere' }, { source: 'urn:elsewhere' }, { verb: 'delete' },
    { type: review }, { resource: { ...event.resource, apiVersion: 'other.org/v1' } },
    { resource: { ...event.resource, kind: 'Event' } }]) {
    assert.equal(index.match({ ...event, ...change }).examined, 0);
  }
  assert.equal(index.match({ ...event, verb: 'update' }).hits.length, 1);
  event.resource.spec.subject.apiVersion = 'other.org/v1';
  assert.equal(index.match(event).hits.length, 0);
});

test('a native first occurrence, an update and an explicit workflow match independently', () => {
  const event = publication();
  const series = { ...event, verb: 'update', resource: { ...event.resource, spec: { series: { count: 2 } } } };
  const legacy = publication();
  delete legacy.resource.metadata.annotations;
  const explicit = { ...event, type: review };
  const index = compile(configuration(), limits);
  assert.deepEqual([event, series, legacy, explicit].map(e => index.match(e).hits.length), [1, 0, 0, 0]);

  const config = configuration();
  const match = config.subscriptions[0]!.resource.spec.match;
  match.ceType = review;
  const workflow = compile(approve(config), limits);
  assert.deepEqual([event, explicit].map(e => workflow.match(e).hits.length), [0, 1]);

  delete match.ceType;
  delete match.annotations;
  match.fields = { 'spec.reason': 'IngestCompleted' };
  assert.equal(compile(approve(config), limits).match(legacy).hits.length, 1);
  match.verbs = ['update'];
  match.fields = { 'spec.series.count': 2 };
  const repeated = compile(approve(config), limits);
  assert.equal(repeated.match({ ...series, verb: 'create' }).hits.length, 0);
  assert.equal(repeated.match(series).hits.length, 1);
  const wrongType = { ...event.resource, spec: { series: { count: '2' } } };
  assert.equal(repeated.match({ ...series, resource: wrongType }).hits.length, 0);
});

test('class selection requires every label and approval of the exact version, labels and content', () => {
  const event = publication();
  const changes: ((c: Configuration) => void)[] = [
    c => delete c.classes[0]!.subscriptionSelector,
    c => c.classes[0]!.subscriptionSelector = {},
    c => c.classes[0]!.subscriptionSelector = { matchLabels: {} },
    c => c.classes[0]!.subscriptionSelector!.matchLabels!.status = 'inactive',
    c => c.classes[0]!.namespace = 'other',
    c => c.approvals = [],
    c => c.approvals[0]!.level = 'responsibility',
    c => c.approvals[0]!.classRevision = 'other',
    c => c.approvals[0]!.context = 'other',
    c => c.subscriptions[0]!.revision = 'sub-r2',
    c => c.subscriptions[0]!.resource.metadata.labels.extra = 'new',
    c => c.subscriptions[0]!.resource.spec.match.verbs.push('update'),
    c => c.appointments[0]!.currentRevision = 'other',
    c => c.appointments[0]!.generation++,
    c => c.appointments[0]!.state = 'suspended',
    c => c.appointments[0]!.context = 'other',
    c => c.bindings[0]!.context = 'other',
    c => c.bindings[0]!.response = 'resume',
    c => c.bindings[0]!.classRevision = 'other',
  ];
  for (const change of changes) {
    const config = configuration();
    change(config);
    assert.equal(compile(config, limits).match(event).hits.length, 0, change.toString());
  }
});

test('a temporary assignment must bind the same programme and commission', () => {
  const config = configuration();
  config.classes[0]!.lifetime = 'temporary';
  const appointment = config.appointments[0]!;
  const binding = config.bindings[0]!;
  const count = () => compile(config, limits).match(publication()).hits.length;
  assert.equal(count(), 0);
  binding.commission = 'C1';
  appointment.programme = 'Orders';
  assert.equal(count(), 0);
  appointment.commission = 'C2';
  assert.equal(count(), 0);
  appointment.commission = 'C1';
  assert.equal(count(), 1);
  binding.programme = 'elsewhere';
  assert.equal(count(), 0);
});

test('each response requires its own approval level and complete target', () => {
  for (const type of ['resume', 'initiate'] as const) {
    const config = configuration();
    config.subscriptions[0]!.resource.spec.response.type = type;
    approve(config);
    const binding = config.bindings[0]!;
    binding.response = type;
    const count = () => compile(config, limits).match(publication()).hits.length;
    config.approvals[0]!.level = type === 'resume' ? 'responsibility' : 'commissioning-policy';
    assert.equal(count(), 0);
    if (type === 'resume') binding.commission = 'C1';
    else binding.policy = 'policy';
    assert.equal(count(), 1);
    config.approvals[0]!.level = type === 'resume' ? 'commissioning-policy' : 'responsibility';
    assert.equal(count(), 0);
  }
});

test('stable hits expose only detached references and bindings', () => {
  const config = configuration();
  config.bindings.push({ ...config.bindings[0]!, id: 'another', grant: 'another-grant' });
  const event = publication();
  const index = compile(config, limits);
  const { hits } = index.match(event);
  assert.deepEqual(hits.map(h => h.binding.id), ['another', 'binding']);
  assert.deepEqual(hits[1], {
    subscription: {
      context: 'orders', namespace: 'agent-system', apiVersion: 'agent.chthonios.org/v1',
      kind: 'AgentSubscription', name: 'observe-ingest-completion', revision: 'sub-r1',
    },
    response: 'observe', binding: config.bindings[0],
  });
  config.bindings.reverse();
  const expected = compile(config, limits).match(event).hits;
  hits[0]!.binding.subject.name = 'changed';
  config.bindings[1]!.subject.name = 'changed';
  config.subscriptions[0]!.resource.spec.match.annotations!['context.chthonios.org/process'] = 'changed';
  assert.deepEqual(index.match(event).hits, expected);
});

test('ambiguous current identities invalidate the snapshot', () => {
  for (const key of ['classes', 'subscriptions', 'bindings', 'appointments', 'sources'] as const) {
    const config = configuration();
    const list: unknown[] = config[key];
    list.push(structuredClone(list[0]));
    assert.throws(() => compile(config, limits), key);
  }
});

test('an exact type must be permitted for its body kind on this source', () => {
  const config = configuration();
  const second = structuredClone(config.sources[0]!);
  second.source = 'urn:second';
  second.native = [];
  second.workflows[review] = [{ kind: 'Statement', apiVersion: 'context.chthonios.org/v1' }];
  config.sources.push(second);
  for (const type of ['org.chthonios.iac.v1.Event', review]) {
    config.subscriptions[0]!.resource.spec.match.ceType = type;
    const index = compile(approve(config), limits);
    const event = { ...publication(), type };
    assert.equal(index.match(event).hits.length, 1);
    assert.equal(index.match({ ...event, source: second.source }).examined, 0);
  }
  second.workflows['org.chthonios.iac.v1.Event'] = [];
  assert.throws(() => compile(config, limits));
});

test('match records reject executable, malformed or unbounded conditions even on unapproved revisions', () => {
  for (const invalid of [
    { verbs: [] }, { verbs: [' '] }, { script: 'private' }, { operator: 'or' }, { fields: /private/ },
    { fields: [] }, { fields: { 'spec.time': { gt: 1 } } }, { fields: { 'spec.time': ['x'] } },
    { fields: { 'spec.time': NaN } }, { fields: { 'spec.time': 1.5 } },
    { fields: { 'spec.time': Number.MAX_SAFE_INTEGER + 1 } }, { fields: { 'spec.test': () => true } },
    { fields: { 'spec.test': /a/ } }, { fields: { 'spec.test': null } },
    { labels: JSON.parse('{"__proto__":"private"}') }, { annotations: { x: false } },
    ...['spec', 'metadata.name', 'spec.a.b.c.d', 'spec..time', 'spec.constructor.key', 'spec.prototype',
      'spec.__proto__', 'spec.a[1]', 'spec.*', 'spec.$expr', 'spec.test()'].map(path => ({ fields: { [path]: 'x' } })),
  ]) {
    const config = configuration();
    Object.assign(config.subscriptions[0]!.resource.spec.match, invalid);
    assert.throws(() => compile(config, limits), error => error instanceof Error && !error.message.includes('private'),
      JSON.stringify(invalid));
  }
  for (const key of ['process', 'transition', 'workflow']) {
    for (const version of [undefined, '2']) {
      const config = configuration();
      const annotations: Record<string, string> = { ['context.chthonios.org/' + key]: 'ingest' };
      if (version) annotations['context.chthonios.org/protocol'] = version;
      config.subscriptions[0]!.resource.spec.match.annotations = annotations;
      assert.throws(() => compile(config, limits));
    }
  }
});

test('source, resource, revision, scope and limits are validated before installing the snapshot', () => {
  const changes: ((c: Configuration) => void)[] = [
    c => c.revision = 1.5,
    c => c.sources[0]!.context = 'other',
    c => c.sources[0]!.native.push('unknown'),
    c => c.sources[0]!.workflows[review]!.push({ apiVersion: 'other.org/v1', kind: 'Event' }),
    c => Object.assign(c.subscriptions[0]!.resource, { kind: 'Other' }),
    c => Object.assign(c.subscriptions[0]!.resource.spec.response, { script: 'x' }),
    c => c.bindings[0]!.subject.kind = '',
    c => c.bindings[0]!.subject.apiVersion = 'incomplete',
    c => c.bindings[0]!.grant = '',
  ];
  for (const change of changes) {
    const config = configuration();
    change(config);
    assert.throws(() => compile(config, limits), change.toString());
  }
  const config = configuration();
  config.bindings.push({ ...config.bindings[0]!, id: 'other' });
  for (const low of [{ candidates: 1 }, { candidates: Infinity }, { predicates: 2 }, { depth: 1.5 }]) {
    assert.throws(() => compile(config, { ...limits, ...low }));
  }
});

test('Statement terms require a complete type, and a namespace and name for individuals', () => {
  for (const term of ['subject', 'predicate', 'object', 'context']) {
    const config = statements();
    const fields: Record<string, string> = {};
    config.subscriptions[0]!.resource.spec.match.fields = fields;
    const prefix = 'spec.' + term;
    fields[prefix + '.kind'] = 'Person';
    assert.throws(() => compile(config, limits));
    fields[prefix + '.apiVersion'] = 'foaf.chthonios.org/v1';
    fields[prefix + '.name'] = 'person';
    assert.throws(() => compile(config, limits));
    fields[prefix + '.namespace'] = 'orders';
    delete fields[prefix + '.kind'];
    assert.throws(() => compile(config, limits));
  }
  const config = statements();
  const fields = config.subscriptions[0]!.resource.spec.match.fields!;
  Object.assign(fields, {
    'spec.context.apiVersion': 'prov.chthonios.org/v1', 'spec.context.kind': 'Entity',
    'spec.context.namespace': 'orders', 'spec.context.name': 'corpus',
  });
  const index = compile(approve(config), limits);
  const event = statement();
  assert.equal(index.match(event).hits.length, 1);
  event.resource.spec.context.namespace = 'other';
  assert.equal(index.match(event).hits.length, 0);
});

test('literal metadata and typed scalar paths require own properties at every step', () => {
  const config = configuration();
  Object.assign(config.subscriptions[0]!.resource.spec.match, {
    namespace: 'orders', name: 'ingest-completed-7fa291', labels: { 'example.org/flag': 'on' },
    fields: { 'spec.context.ready': true },
  });
  const index = compile(approve(config), limits);
  const event = publication();
  event.resource.metadata.labels = { 'example.org/flag': 'on' };
  event.resource.spec = { context: { ready: true } };
  assert.equal(index.match(event).hits.length, 1);
  for (const metadata of [{ namespace: 'other' }, { name: 'other' }, { labels: { 'example.org/flag': 'off' } },
    { labels: Object.create({ 'example.org/flag': 'on' }) }]) {
    const resource = { ...event.resource, metadata: { ...event.resource.metadata, ...metadata } };
    assert.equal(index.match({ ...event, resource }).hits.length, 0);
  }
  for (const spec of [Object.create({ context: { ready: true } }), { context: Object.create({ ready: true }) },
    { context: { ready: 'true' } }, { context: { ready: 1 } }, { context: [] }, {}]) {
    assert.equal(index.match({ ...event, resource: { ...event.resource, spec } }).hits.length, 0);
  }
});

test('validate every match record, including the independent approval copies', () => {
  const config = configuration();
  const spec = config.subscriptions[0]!.resource.spec;
  spec.match = Object.create(spec.match);
  assert.throws(() => compile(config, limits));

  const stale = configuration();
  stale.approvals[0]!.subscription.resource.spec.match.fields = { 'spec.*': true };
  assert.throws(() => compile(stale, limits));
});

test('native and explicit routing require the catalogue scope for each source', () => {
  const event = publication();
  const global = publication();
  delete global.resource.metadata.namespace;
  for (const type of [event.type, review]) {
    const config = configuration();
    config.subscriptions[0]!.resource.spec.match.ceType = type;
    const other = structuredClone(config.sources[0]!);
    other.source = 'urn:global';
    other.catalogue[0]!.namespaced = false;
    config.sources.push(other);
    const index = compile(approve(config), limits);
    for (const source of [event.source, other.source]) {
      const counts = [event, global].map(e => index.match({ ...e, type, source }).hits.length);
      assert.deepEqual(counts, source === event.source ? [1, 0] : [0, 1]);
    }
  }
});

test('a non-enumerable predicate cannot silently broaden an approved match', () => {
  for (const key of ['labels', 'annotations', 'fields'] as const) {
    const config = configuration();
    for (const sub of [config.subscriptions[0]!, config.approvals[0]!.subscription]) {
      sub.resource.spec.match[key] = Object.defineProperty({}, key === 'fields' ? 'spec.reason' : 'required',
        { value: 'restricted', enumerable: false });
    }
    assert.throws(() => compile(config, limits));
  }
});

test('oversized routing fails within a bounded heap before allocating nine million pairs', async () => {
  const worker = new Worker(new URL('./fixtures/oversized-routing.ts', import.meta.url), {
    resourceLimits: { maxOldGenerationSizeMb: 96 },
  });
  const [code] = await once(worker, 'exit');
  assert.equal(code, 0);
});

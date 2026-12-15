import assert from 'node:assert/strict';
import test from 'node:test';
import { delegate } from '../src/dispatch/delegation.ts';
import { compile, type Binding, type Hit } from '../src/dispatch/subscriptions.ts';
import { configuration, publication } from './dispatch-fixture.ts';

function interest(change: Partial<Binding> = {}): Hit {
  const config = configuration();
  config.appointments[0]!.id = 'Secretariat';
  config.bindings[0]!.appointment = 'Secretariat';
  const [hit] = compile(config, { depth: 5, predicates: 10, candidates: 10 }).match(publication()).hits;
  assert.ok(hit);
  Object.assign(hit.binding, change);
  hit.response = hit.binding.response;
  return hit;
}

test('one Secretariat receives independent scoped effects', () => {
  const event = publication();
  event.resource.spec = { note: 'private note' };
  event.resource.metadata.labels = { token: 'secret credential' };
  const first = interest();
  const second = interest({ id: 'other', revision: 'b2', grant: 'another' });
  second.subscription = { ...second.subscription, name: 'also', revision: 's2' };
  const hits = [first, second, first,
    interest({ id: 'request', response: 'initiate', policy: 'review' }),
    interest({ id: 'procurement', programme: 'Procurement', mandate: 'procurement-mandate' })];
  const groups = delegate(event, hits, 3);
  assert.ok(groups !== 'overflow');
  assert.equal(groups.length, 1);
  const effects = groups[0]!.effects;
  assert.deepEqual(effects.map(e => [e.programme, e.response, e.policy]), [
    ['Orders', 'initiate', 'review'], ['Orders', 'observe', undefined], ['Procurement', 'observe', undefined],
  ]);
  assert.deepEqual(effects[1]!.contributors, [first, second]);
  assert.deepEqual(delegate(event, hits.toReversed(), 3), groups);
  assert.doesNotMatch(JSON.stringify(groups), /private note|secret credential/);
  assert.equal(delegate(event, hits, 2), 'overflow');
});

test('temporary assignments, contexts, mandates, graphs and policy targets stay separate', () => {
  const hits = [
    interest({ context: 'other' }), interest({ appointment: 'A', commission: '1' }),
    interest({ appointment: 'B', commission: '2' }), interest({ appointment: 'A', commission: '2' }),
    interest(), interest({ mandate: 'other' }), interest({ programme: 'other' }),
    interest({ subject: { ...interest().binding.subject, namespace: 'other' } }),
    interest({ response: 'initiate', policy: 'review' }), interest({ response: 'initiate', policy: 'approve' }),
  ];
  const groups = delegate(publication(), hits, 10);
  assert.ok(groups !== 'overflow');
  assert.deepEqual(groups.map(g => [g.context, g.appointment, g.effects.length]), [
    ['orders', 'A', 2], ['orders', 'B', 1], ['orders', 'Secretariat', 6], ['other', 'Secretariat', 1],
  ]);
  assert.equal(delegate(publication(), hits, 9), 'overflow');
  assert.deepEqual(delegate(publication(), hits.toReversed(), 10), groups);
});

function notice(event = publication()) {
  const groups = delegate(event, [interest()], 1);
  assert.ok(groups !== 'overflow');
  return groups[0]!.effects[0]!.notice;
}

test('only qualified references and occurrence metadata leave the matcher', () => {
  const event = publication();
  event.cause = 'previous';
  event.resourceId = 'db-id';
  event.resource.spec = { time: 123, context: { private: 'secret credential' }, note: 'private note' };
  assert.deepEqual(notice(event), {
    context: 'orders', source: 'urn:chthonios:orders', id: event.id, cause: 'previous', correlation: event.correlation,
    type: 'org.chthonios.iac.v1.Event', verb: 'create', timestamp: 1797379200000, occurrenceTime: 123,
    resourceId: 'db-id', resource: { apiVersion: 'iac.chthonios.org/v1', namespace: 'orders', kind: 'Event',
      name: 'ingest-completed-7fa291', revision: '1' },
    resourceKey: '["orders","iac.chthonios.org/v1","orders","Event","ingest-completed-7fa291","1"]',
    graphHint: { apiVersion: 'prov.chthonios.org/v1', namespace: 'orders', kind: 'Entity', name: 'corpus' },
  });
});

test('only scoped usable revisions provide keys', () => {
  const event = publication();
  for (const value of [0, 47, '01']) {
    event.resource.metadata.annotations = { 'iac.chthonios.org/revision': value };
    assert.equal(notice(event).resource.revision, String(value));
    assert.ok(notice(event).resourceKey);
  }
  for (const value of [undefined, null, ' ', -1, 2.5, 2 ** 53, {}, true]) {
    event.resource.metadata.annotations = { 'iac.chthonios.org/revision': value };
    assert.equal(notice(event).resource.revision, undefined);
    assert.equal(notice(event).resourceKey, undefined);
  }
  event.resource.metadata.annotations = { 'iac.chthonios.org/revision': '2' };
  delete event.resource.metadata.namespace;
  assert.equal(notice(event).resourceKey, undefined);
  assert.equal(notice(event).resource.revision, '2');
});

test('Statement context is projected and invalid or conflicting hints remain distinguishable from absence', () => {
  const event = publication();
  event.resource.apiVersion = 'context.chthonios.org/v1';
  event.resource.kind = 'Statement';
  const graph = interest().binding.subject;
  event.resource.spec = { context: { ...graph, private: 'secret credential' }, time: 123 };
  assert.deepEqual(notice(event).graphHint, graph);
  assert.equal(notice(event).occurrenceTime, undefined);
  event.resource.spec = { context: { ...graph, name: 'other' } };
  assert.equal(notice(event).graphHint, null);
  delete event.resource.metadata.annotations;
  for (const context of [null, 'bad', [], { name: 'corpus' }]) {
    event.resource.spec = { context };
    assert.equal(notice(event).graphHint, null);
  }
  event.resource.spec = {};
  assert.equal(notice(event).graphHint, undefined);
  for (const parent of [null, {}, 'malformed', 'prov.chthonios.org/v1//Entity/corpus']) {
    event.resource.metadata.annotations = { 'iac.chthonios.org/parent-resource': parent };
    assert.equal(notice(event).graphHint, null);
  }
});

test('deduplication retains each exact pairing of subscription and binding revisions', () => {
  const first = interest();
  const changed = interest({ revision: 'binding-r2' });
  const revised = interest();
  revised.subscription = { ...first.subscription, revision: 'sub-r2' };
  const groups = delegate(publication(), [changed, revised, first, structuredClone(first)], 1);
  assert.ok(groups !== 'overflow');
  assert.deepEqual(groups[0]!.effects[0]!.contributors, [first, revised, changed]);
});

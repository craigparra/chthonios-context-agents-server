import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argsFor, Failure, matchRoute, parseRoute } from '../src/live/routes.ts';

const route = (agent: object, name = 'r') => ({ apiVersion: 'agent.chthonios.org/v1', kind: 'AgentRoute', metadata: { name, namespace: 'context-requests' }, spec: { agent } });

test('a route reads as its kind stores it', () => {
  const kit = { namespace: 'context-kit', apiVersion: 'kit.chthonios.org/v1' };
  assert.deepEqual(parseRoute(route({ task: 'grade', takes: 'refs', tool: 'write_answer', args: '{"name": "context.refs.0.name"}',
    skill: { ...kit, kind: 'Skill', name: 'task-grade' }, persona: { ...kit, kind: 'PersonaProfile', name: 'marker' },
    profile: 'routine', emit: 'record', record: 'record_grade' })), {
    name: 'r', task: 'grade', takes: [{ input: 'refs', optional: false }], tool: 'write_answer', args: { name: 'context.refs.0.name' },
    skill: 'task-grade', persona: 'marker', profile: 'routine', emit: 'record', record: 'record_grade',
  });
});

test('a record step needs emit: record, a record tool and a skill', () => {
  const skill = { name: 's' };
  assert.throws(() => parseRoute(route({ task: 't', skill, emit: 'record' })), /record tool/);
  assert.throws(() => parseRoute(route({ task: 't', skill, emit: 'result', record: 'x' })), /emit: record/);
  assert.throws(() => parseRoute(route({ task: 't', tool: 'y', emit: 'record', record: 'x' })), /needs a skill/);
});

test('takes may be one input or several, each optional with ?', () => {
  const take = (input: string, optional = false) => ({ input, optional });
  assert.deepEqual(parseRoute(route({ task: 't', takes: 'text', tool: 'x', emit: 'result' })).takes, [take('text')]);
  assert.deepEqual(parseRoute(route({ task: 't', takes: ['refs', 'text?'], skill: { name: 's' }, emit: 'result' })).takes,
    [take('refs'), take('text', true)]);
  assert.throws(() => parseRoute(route({ task: 't', takes: 'poem', tool: 'x', emit: 'result' })), /unknown input poem/);
});

test('a route may limit the kinds of its refs, and carries its praxis label', () => {
  const r = route({ task: 't', takes: 'refs', refKinds: 'iac.chthonios.org/v1/Event', skill: { name: 's' }, emit: 'result' });
  (r.metadata as any).labels = { praxis: 'poetry' };
  const parsed = parseRoute(r);
  assert.deepEqual(parsed.refKinds, ['iac.chthonios.org/v1/Event']);
  assert.equal(parsed.praxis, 'poetry');
});

test('a route with neither tool nor skill, or with unreadable args, is refused', () => {
  assert.throws(() => parseRoute(route({ task: 't', emit: 'result' })), /tool or a skill/);
  assert.throws(() => parseRoute(route({ task: 't', tool: 'x', args: '{nope', emit: 'result' })));
  assert.throws(() => parseRoute(route({ task: 't', tool: 'x', emit: 'shout' })));
});

test('a task must match exactly one route', () => {
  const routes = [route({ task: 'a', tool: 'x', emit: 'result' }, 'one'), route({ task: 'b', tool: 'x', emit: 'result' }, 'two'),
    route({ task: 'b', tool: 'y', emit: 'result' }, 'three')].map(parseRoute);
  assert.equal(matchRoute(routes, 'a').name, 'one');
  assert.throws(() => matchRoute(routes, 'c'), (e: unknown) => e instanceof Failure && e.message === 'route' && /no route/.test(String((e as Failure).detail)));
  assert.throws(() => matchRoute(routes, 'b'), (e: unknown) => e instanceof Failure && /two, three/.test(String((e as Failure).detail)));
});

test('args follow dotted paths into the request, and leave out what is missing', () => {
  const r = parseRoute(route({ task: 't', tool: 'x', args: '{"namespace": "context.refs.0.namespace", "part": "context.refs.0.part"}', emit: 'result' }));
  assert.deepEqual(argsFor(r, { context: { refs: [{ namespace: 'h' }] } }), { namespace: 'h' });
  assert.deepEqual(argsFor(r, { context: { refs: [{ namespace: 'h', part: 'p1' }] } }), { namespace: 'h', part: 'p1' });
  assert.deepEqual(argsFor(r, { context: {} }), {});
});

test('a route may give a timeout in seconds', () => {
  assert.equal(parseRoute(route({ task: 't', tool: 'x', emit: 'result', timeout: 420 })).timeout, 420);
  assert.equal(parseRoute(route({ task: 't', tool: 'x', emit: 'result', timeout: '420' })).timeout, 420);
  assert.equal(parseRoute(route({ task: 't', tool: 'x', emit: 'result', timeout: 1 })).timeout, 1);
  assert.equal(parseRoute(route({ task: 't', tool: 'x', emit: 'result', timeout: 3600 })).timeout, 3600);
  assert.equal(parseRoute(route({ task: 't', tool: 'x', emit: 'result', timeout: '3600' })).timeout, 3600);
  assert.equal(Object.hasOwn(parseRoute(route({ task: 't', tool: 'x', emit: 'result' })), 'timeout'), false);
});

test('a timeout outside 1 to 3600 is refused', () => {
  for (const timeout of [0, 3601, 1.5, -1, 'abc', '', '0', '3601', '10000', '1.5', ' 5', '5s', '0420', null, true, [5]])
    assert.throws(() => parseRoute(route({ task: 't', tool: 'x', emit: 'result', timeout })), Error, JSON.stringify(timeout));
});

// The Chthonios server sends null for the labels of a resource that has none.
test('a route without labels is read', () => {
  const route = parseRoute({ metadata: { name: 'plain', labels: null }, spec: { agent: { task: 'plain', tool: 'a_tool', emit: 'result' } } });
  assert.equal(route.task, 'plain');
  assert.equal(route.praxis, undefined);
});

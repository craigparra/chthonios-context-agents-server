import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { argsFor, Failure, matchRoute, parseRoute } from '../src/live/routes.ts';

const examples = JSON.parse(readFileSync(new URL('fixtures/routes.json', import.meta.url), 'utf8')) as any[];
const route = (agent: object, name = 'r') => ({ apiVersion: 'agent.chthonios.org/v1', kind: 'AgentRoute', metadata: { name, namespace: 'context-requests' }, spec: { agent } });

test("every example route in the pack's agent vocabulary reads", () => {
  const routes = examples.map(parseRoute);
  assert.deepEqual(routes.map((r) => r.task), ['check-corpus', 'check-claim', 'check-unit', 'summarise-check', 'ledger-field']);
  const claim = routes[1]!;
  assert.deepEqual(claim, {
    name: 'check-claim', task: 'check-claim', takes: [{ input: 'claim', optional: false }], tool: 'write_claim',
    args: { namespace: 'context.claim.namespace', member: 'context.claim.member', claim: 'context.claim.id' },
    skill: 'task-evidence-check', profile: 'routine', emit: 'verdict',
  });
  assert.deepEqual(routes[3]!.takes, undefined);
  assert.deepEqual([routes[4]!.tool, routes[4]!.args], ['write_statement', { namespace: 'context.statement.namespace', name: 'context.statement.name' }]);
});

test('takes may be one input or several, each optional with ?', () => {
  const take = (input: string, optional = false) => ({ input, optional });
  assert.deepEqual(parseRoute(route({ task: 't', takes: 'corpus', tool: 'x', emit: 'result' })).takes, [take('corpus')]);
  assert.deepEqual(parseRoute(route({ task: 't', takes: ['claim', 'unit'], tool: 'x', emit: 'result' })).takes, [take('claim'), take('unit')]);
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
  const r = parseRoute(route({ task: 't', tool: 'x', args: '{"namespace": "context.claim.namespace", "again": "context.again"}', emit: 'result' }));
  assert.deepEqual(argsFor(r, { context: { claim: { namespace: 'h' } } }), { namespace: 'h' });
  assert.deepEqual(argsFor(r, { context: { claim: { namespace: 'h' }, again: true } }), { namespace: 'h', again: true });
});

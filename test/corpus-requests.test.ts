import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { resolveProfile } from '../src/live/provider.ts';
import { taskServer, taskSettings } from '../src/live/tasks.ts';
import { handbookReader } from './handbook-fixture.ts';
import { add, fixture, headers, namespace, request, requests, token } from './live-fixture.ts';
import { endpoint, submitted } from './live-http.ts';

const handbook = 'context-bench-supplier-handbook-r4';
const member = 'supplier-handbook';
const both = '---\nverdicts: entailed, overstated\nruns: 1\ntakes: statement, claim\nreports: correction\n---\n';
const units = '---\nverdicts: complete, incomplete\nruns: 1\ntakes: unit\nreports: omissions\n---\n';

async function setup(t: TestContext, replies: string[], options: object = {}) {
  const f = fixture();
  add(f.records, 'task-faithful', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', both);
  add(f.records, 'task-complete', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', units);
  const { calls, routine } = await endpoint(t, (call) =>
    JSON.stringify({ kind: 'answer', answer: replies.shift(), evidence: [submitted(call).ref] })
  );
  const store = { ...f.store, ...handbookReader() };
  const config = taskSettings.parse({ requests, source: 'urn:ledger-demo', profile: 'routine', ...options });
  const server = taskServer(config, token, store, store, (id) => resolveProfile(routine, { ROUTINE_KEY: 'test' }, id));
  t.after(() => server.app.close());
  const ask = async (task: string, context: object) => {
    const body = request(task);
    body.spec.context = { task, ...context } as typeof body.spec.context;
    f.records.set(requests + '/Event/' + body.metadata.name, body);
    assert.equal((await server.app.inject({ method: 'POST', url: '/events', headers, payload: body })).statusCode, 202);
    await server.idle();
    return (f.records.get(requests + '/Event/result-' + body.metadata.name) as { spec: { reason: string; context: Record<string, any> } }).spec;
  };
  return { ask, calls };
}

test('a request for one claim judges the claim as code wrote it out', async (t) => {
  const { ask, calls } = await setup(t, ['entailed: yes']);
  const out = await ask('faithful', { claim: { namespace: handbook, member, id: 's02-c01' } });
  assert.equal(out.reason, 'TaskCompleted', JSON.stringify(out.context));
  assert.equal(out.context.verdict, 'entailed');
  assert.equal(out.context.judged.member, member);
  assert.equal(out.context.judged.sourceDigest, '3218befee5edd57335b4ca274d5961d176cba707f377fe96c47fcef1353b56a2');
  assert.equal(out.context.judged.statements.length, 7);
  assert.match(out.context.judged.text, /^Claim s02-c01:$/m);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.body, /Claim s02-c01:/);
});

test('a request for one unit gives the omissions found in that unit', async (t) => {
  const { ask } = await setup(t, ['incomplete: misses it.\n- exception | "Except in emergencies" | add the exception']);
  const out = await ask('complete', { unit: { namespace: handbook, member, id: 'u6-de25' } });
  assert.equal(out.context.verdict, 'incomplete');
  assert.deepEqual(out.context.omissions, [{ kind: 'exception', words: 'Except in emergencies', add: 'add the exception' }]);
});

test('a task refuses what it does not take', async (t) => {
  const { ask, calls } = await setup(t, []);
  const out = await ask('faithful', { unit: { namespace: handbook, member, id: 'u6-de25' } });
  assert.equal(out.context.failure, 'task input');
  assert.equal((await ask('complete', { statement: { namespace, name: 'mapping' } })).context.failure, 'task input');
  assert.equal(calls.length, 0);
});

test('a task that takes claims still takes one Statement, as before', async (t) => {
  const { ask, calls } = await setup(t, ['entailed: yes']);
  const out = await ask('faithful', { statement: { namespace, name: 'mapping' } });
  assert.equal(out.reason, 'TaskCompleted');
  assert.equal(out.context.judged, undefined);
  assert.match(calls[0]!.body, /const ledgerId = order\.orderNumber/);
});

test('a request names exactly one thing to judge', async (t) => {
  const { ask } = await setup(t, []);
  const out = await ask('faithful', {
    statement: { namespace, name: 'mapping' }, claim: { namespace: handbook, member, id: 's02-c01' },
  });
  assert.equal(out.context.failure, 'request format');
  assert.equal((await ask('faithful', {})).context.failure, 'request format');
});

test('without corpora any namespace may be judged; with it, only those listed', async (t) => {
  const open = await setup(t, ['entailed: yes']);
  assert.equal((await open.ask('faithful', { claim: { namespace: handbook, member, id: 's02-c01' } })).reason, 'TaskCompleted');
  const listed = await setup(t, [], { corpora: [namespace] });
  const out = await listed.ask('faithful', { claim: { namespace: handbook, member, id: 's02-c01' } });
  assert.equal(out.context.failure, 'statement namespace');
});

test('a claim that cannot be judged fails with its reason and costs nothing', async (t) => {
  const { ask, calls } = await setup(t, []);
  assert.equal((await ask('faithful', { claim: { namespace: handbook, member, id: 's01-c02' } })).context.failure, 'no statements');
  assert.equal((await ask('faithful', { claim: { namespace: handbook, member, id: 's01-c03' } })).context.failure, 'types only');
  assert.equal((await ask('faithful', { claim: { namespace: 'elsewhere', member, id: 's01-c03' } })).context.failure, 'corpus');
  assert.equal(calls.length, 0);
});

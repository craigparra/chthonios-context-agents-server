import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { taskServer, taskSettings } from '../src/live/tasks.ts';
import { resolveProfile } from '../src/live/provider.ts';
import { add, fixture, headers, namespace, request, requests, token } from './live-fixture.ts';
import { endpoint, submitted, type Call } from './live-http.ts';

const config = taskSettings.parse({ requests, corpora: [namespace], source: 'urn:ledger-demo', profile: 'routine' });
const answer = (call: Call) =>
  JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] });

async function setup(t: TestContext, options: object = {}, respond: (call: Call) => string | undefined = answer) {
  const f = fixture();
  add(f.records, 'task-ledger-field', 'Skill', 'SKILL.md', 'PersonaProfile/analyst');
  const { calls, routine } = await endpoint(t, respond);
  const start = () => {
    const server = taskServer({ ...config, ...options }, token, f.store, f.store, (id) =>
      resolveProfile(routine, { ROUTINE_KEY: 'test' }, id)
    );
    t.after(() => server.app.close());
    return server;
  };
  const server = start();
  const post = (payload: object, to = server) =>
    to.app.inject({ method: 'POST', url: '/events', headers, payload });
  const send = async (body: ReturnType<typeof request>) => {
    f.records.set(requests + '/Event/' + body.metadata.name, body);
    assert.equal((await post(body)).statusCode, 202);
  };
  const result = (body: ReturnType<typeof request>) =>
    f.records.get(requests + '/Event/result-' + body.metadata.name) as
      | { metadata: { labels: object }; spec: { reason: string; context: Record<string, any> } }
      | undefined;
  return { ...f, calls, server, start, post, send, result };
}

test('a request names a released task, whose own agent works on the current Statement', async (t) => {
  const { calls, server, send, result } = await setup(t);
  const body = request();
  await send(body);
  await server.idle();
  const { spec } = result(body)!;
  assert.equal(spec.reason, 'TaskCompleted');
  assert.equal(spec.context.answer, 'orderNumber');
  assert.equal(spec.context.request, body.metadata.name);
  assert.equal(spec.context.task, 'ledger-field');
  assert.deepEqual([spec.context.evidence[0].name, spec.context.evidence[0].revision], ['mapping', '7']);
  assert.match(spec.context.versions.persona, /^analyst-[a-f0-9]{12}$/);
  assert.match(spec.context.versions.skill, /^task-ledger-field-[a-f0-9]{12}$/);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.body, /Hosted task-ledger-field/);
  assert.match(calls[0]!.body, /Hosted analyst/);
  assert.doesNotMatch(calls[0]!.body, /SECRET WORDING/);
});

test('the agent receives the claim beside its evidence, as data', async (t) => {
  const { calls, records, server, send, result } = await setup(t);
  const mapping = records.get(namespace + '/Statement/mapping') as { spec: object };
  const ref = (ns: string, name: string) => ({ apiVersion: 'x/v1', kind: 'Entity', namespace: ns, name });
  for (const [object, expected] of [
    [{ value: 'Reads "orderNumber"', language: 'en' }, 'Reads "orderNumber"'],
    [ref('ledger', 'order-number'), 'ledger:order-number'],
    ['plain', 'plain'],
    [{ amount: 3 }, { amount: 3 }],
  ] as const) {
    mapping.spec = { subject: ref('ledger', 'reader'), predicate: ref('dcterms', 'description'), object };
    const body = request();
    await send(body);
    await server.idle();
    assert.equal(result(body)!.spec.reason, 'TaskCompleted');
    assert.deepEqual(JSON.parse(submitted(calls.at(-1)!).text), {
      claim: { subject: 'ledger:reader', predicate: 'dcterms:description', object: expected },
      evidence: 'const ledgerId = order.orderNumber',
    });
  }
});

test('releasing another task makes it available without a restart', async (t) => {
  const { records, server, send, result } = await setup(t);
  const early = request('newcomer');
  await send(early);
  await server.idle();
  assert.equal(result(early)!.spec.reason, 'TaskFailed');
  assert.equal(result(early)!.spec.context.failure, 'task release');
  add(records, 'reviewer', 'PersonaProfile', 'PERSONA.md');
  add(records, 'task-newcomer', 'Skill', 'SKILL.md', 'PersonaProfile/reviewer');
  const later = request('newcomer');
  await send(later);
  await server.idle();
  assert.equal(result(later)!.spec.reason, 'TaskCompleted');
  assert.match(result(later)!.spec.context.versions.persona, /^reviewer-/);
});

test('repeated delivery, before or after a restart, never pays twice', async (t) => {
  const { calls, server, start, post, send } = await setup(t);
  const body = request();
  await send(body);
  await post(body);
  await server.idle();
  await post(body);
  await server.idle();
  const next = start();
  await post(body, next);
  await next.idle();
  assert.equal(calls.length, 1);
});

test('unrelated Events are ignored and unverified or unsuitable requests cost nothing', async (t) => {
  const { calls, records, server, post, send, result } = await setup(t);
  const started = request();
  started.metadata.annotations['context.chthonios.org/transition'] = 'completed';
  const elsewhere = request();
  elsewhere.metadata.namespace = 'other';
  for (const body of [started, elsewhere]) assert.equal((await post(body)).statusCode, 202);
  await server.idle();
  assert.equal((await server.app.inject({ url: '/health' })).json().counts.unmatched, 2);

  const missing = request(); // never committed to Chthonios
  await post(missing);
  const altered = request();
  records.set(requests + '/Event/' + altered.metadata.name, { ...altered, spec: { ...altered.spec, reason: 'Other' } });
  await post(altered);
  const outside = request('ledger-field', { namespace: 'private', name: 'mapping' });
  await send(outside);
  const absent = request('ledger-field', { namespace, name: 'absent' });
  await send(absent);
  const malformed = request('../escape');
  await send(malformed);
  await server.idle();
  assert.equal(result(missing), undefined);
  assert.equal(result(altered), undefined);
  assert.equal(result(outside)!.spec.context.failure, 'statement namespace');
  assert.equal(result(absent)!.spec.context.failure, 'statement evidence');
  assert.equal(result(malformed)!.spec.context.failure, 'request format');
  assert.equal(calls.length, 0);
});

test('several requests run side by side within the concurrency, waiting and daily limits', async (t) => {
  const { calls, store, server, send, result } = await setup(t, { concurrent: 2, waiting: 1, daily: 2 });
  const gate = Promise.withResolvers<void>();
  const get = store.get;
  let reading = 0;
  store.get = async (ns, kind, name) => {
    if (kind === 'Statement') {
      reading++;
      await gate.promise;
    }
    return get(ns, kind, name);
  };
  const health = async () => (await server.app.inject({ url: '/health' })).json();
  const bodies = [request(), request(), request(), request()];
  for (const body of bodies) await send(body);
  while (reading < 2) await delay(5);
  const busy = await health();
  assert.deepEqual([reading, busy.running, busy.waiting, busy.counts.dropped], [2, 2, 1, 1]);
  gate.resolve();
  await server.idle();
  const outcomes = bodies.map((b) => result(b)?.spec.context.failure ?? result(b)?.spec.reason);
  assert.deepEqual(outcomes, ['TaskCompleted', 'TaskCompleted', 'daily limit', undefined]);
  assert.equal(calls.length, 2);
  assert.equal((await health()).counts.attempts, 2);
});

test('an unusable model answer is tried once more, then recorded as a failure', async (t) => {
  const { calls, server, send, result } = await setup(t, { daily: 3 }, () => 'nonsense');
  const body = request();
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.context.failure, 'model or citation');
  assert.equal(result(body)!.spec.context.detail, 'Expected a valid answer decision');
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(calls[0]!.body).max_tokens, 4096); // leaves room for hidden reasoning
  // One call is left, so the next failure keeps its own reason and isn't retried.
  const last = request();
  await send(last);
  await server.idle();
  assert.equal(result(last)!.spec.context.detail, 'Expected a valid answer decision');
  assert.equal(calls.length, 3);
});

const judged = '---\nname: task-judge\nverdicts: entailed, overstated, unsupported\nruns: 3\n---\n';

test('a task with verdicts runs three times and is unsure only when the runs split on accepting', async (t) => {
  const replies: string[] = [];
  const { calls, records, server, send, result } = await setup(t, { daily: 13 }, (call) =>
    JSON.stringify({ kind: 'answer', answer: replies.shift(), evidence: [submitted(call).ref] })
  );
  add(records, 'task-judge', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', judged);
  const ask = async (...answers: string[]) => {
    replies.splice(0, Infinity, ...answers);
    const body = request('judge');
    await send(body);
    await server.idle();
    return result(body)!.spec;
  };
  const agreed = await ask('Entailed: a', '**entailed**, assuming "it" is x: b', 'entailed: c');
  assert.equal(agreed.reason, 'TaskCompleted');
  assert.equal(agreed.context.verdict, 'entailed');
  assert.deepEqual(agreed.context.votes, { entailed: 3 });
  assert.match(agreed.context.answer, /entailed/i);
  assert.equal(agreed.context.runs.length, 3);
  assert.equal(new Set(agreed.context.runs.map((r: { attemptId: string }) => r.attemptId)).size, 3);

  const split = await ask('entailed: a', 'overstated: b', 'entailed: c');
  assert.equal(split.context.verdict, 'unsure');
  assert.deepEqual(split.context.votes, { entailed: 2, overstated: 1 });
  assert.match(split.context.answer, /^unsure: 2 of 3 runs said entailed, 1 said overstated\. .*overstated: b/s);
  assert.equal(calls.length, 6);

  // Every run rejects the claim, so the verdict is a rejection, with the commonest reason first.
  const rejected = await ask('overstated: a', 'unsupported: b', 'unsupported: c');
  assert.equal(rejected.context.verdict, 'unsupported');
  assert.match(rejected.context.answer, /^unsupported: [bc]$/); // the runs finish in any order
  assert.deepEqual(rejected.context.votes, { unsupported: 2, overstated: 1 });
  // A tie goes to the verdict declared first.
  assert.equal((await ask('unsupported: a', 'overstated: b', 'overstated: c')).context.verdict, 'overstated');
  assert.equal(calls.length, 12);

  // One call is left of thirteen, so a task that needs three starts none.
  assert.equal((await ask('entailed: a')).context.failure, 'daily limit');
  assert.equal(calls.length, 12);
});

test('a run that fails once is replaced, and says so', async (t) => {
  let replies = 0;
  const { calls, records, server, send, result } = await setup(t, {}, (call) =>
    replies++ ? JSON.stringify({ kind: 'answer', answer: 'entailed: yes', evidence: [submitted(call).ref] }) : 'nonsense'
  );
  add(records, 'task-judge', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', judged);
  const body = request('judge');
  await send(body);
  await server.idle();
  const { verdict, votes, runs } = result(body)!.spec.context;
  assert.deepEqual([verdict, votes, calls.length], ['entailed', { entailed: 3 }, 4]);
  assert.deepEqual(
    runs.map((r: { retried?: string }) => r.retried).filter(Boolean),
    ['Expected a valid answer decision']
  );
});

test('an answer outside the declared verdicts is a failure', async (t) => {
  const { records, server, send, result } = await setup(t, {}, (call) =>
    JSON.stringify({ kind: 'answer', answer: 'entailedish: yes', evidence: [submitted(call).ref] })
  );
  add(records, 'task-judge', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', judged);
  add(records, 'task-vague', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', '---\nruns: 3\n---\n');
  const body = request('judge');
  const vague = request('vague');
  await send(body);
  await send(vague);
  await server.idle();
  assert.deepEqual([result(body)!.spec.context.failure, result(body)!.spec.context.detail], ['model or citation', 'Expected one of the declared verdicts']);
  assert.equal(result(vague)!.spec.context.failure, 'task release');
});

test('closing stops work in progress and starts nothing new', async (t) => {
  const { calls, server, send } = await setup(t, { concurrent: 1 }, () => undefined);
  for (const body of [request(), request()]) await send(body);
  while (!calls.length) await delay(5);
  await server.app.close();
  assert.equal(calls.length, 1);
});

test('the task server also offers clients no way in', async (t) => {
  const { server } = await setup(t);
  const routes = server.app.printRoutes({ commonPrefix: false }).match(/\/\S+ \(.*\)/g);
  assert.deepEqual(routes?.sort(), ['/events (POST)', '/health (GET, HEAD)']);
});

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { settingsFromEnv, taskServer, taskSettings } from '../src/live/tasks.ts';
import { DEFAULT_LIMITS, resolveProfile, type Limits } from '../src/live/provider.ts';
import { add, asking, refArgs, fakeKit, fixture, headers, namespace, poetryRoutes, request, requests, route, token } from './live-fixture.ts';
import { ToolError } from '../src/live/kit.ts';
import { endpoint, materials, submitted, type Call } from './live-http.ts';

const config = taskSettings.parse({ requests, namespaces: [namespace], source: 'urn:ledger-demo', profile: 'routine', poll: 3600 });
const answer = (call: Call) =>
  JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] });

async function setup(t: TestContext, options: object = {}, respond: (call: Call) => string | undefined = answer,
  limits: Record<string, Limits> = {}, before: (records: Map<string, unknown>) => void = () => {}, status = 200) {
  const f = fixture();
  add(f.records, 'task-ledger-field', 'Skill', 'SKILL.md', 'PersonaProfile/analyst');
  const { calls, routine } = await endpoint(t, respond, status);
  const frontier = await endpoint(t, respond);
  const kit = fakeKit(f.records);
  const profiles: Record<string, typeof routine> = { routine, frontier: frontier.routine };
  before(f.records);
  const start = () => {
    const server = taskServer({ ...config, ...options }, token, f.store, f.store, (profile, id) => {
      if (!Object.hasOwn(profiles, profile)) throw Error('Missing model profile');
      return resolveProfile(profiles[profile]!, { ROUTINE_KEY: 'test' }, id);
    }, kit, (profile) => limits[profile] ?? DEFAULT_LIMITS);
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
      | { metadata: { labels: Record<string, string> }; spec: { reason: string; context: Record<string, any> } }
      | undefined;
  return { ...f, calls, frontier: frontier.calls, kit, server, start, post, send, result };
}

test('a request runs the tool its route names, with the arguments its paths give, and the skill on what it wrote', async (t) => {
  const { calls, kit, server, send, result } = await setup(t);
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
  assert.deepEqual(kit.calls, [['write_statement', { namespace, name: 'mapping' }]]);
  assert.match(calls[0]!.body, /Hosted task-ledger-field/);
  assert.match(calls[0]!.body, /Hosted analyst/);
  assert.doesNotMatch(calls[0]!.body, /SECRET WORDING/);
});

test("the model sees exactly the text the tool wrote", async (t) => {
  const { calls, kit, server, send, result } = await setup(t);
  kit.answers.write_statement = () => ({ text: '{"claim": "as the kit wrote it"}', revision: '7' });
  const body = request();
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.reason, 'TaskCompleted');
  assert.equal(submitted(calls[0]!).text, '{"claim": "as the kit wrote it"}');
  assert.deepEqual([submitted(calls[0]!).ref.kind, submitted(calls[0]!).ref.name, submitted(calls[0]!).ref.revision], ['Statement', 'mapping', '7']);
});

test('a route and a task released later are used without a restart', async (t) => {
  const { records, server, send, result } = await setup(t);
  const early = request('newcomer');
  await send(early);
  await server.idle();
  assert.equal(result(early)!.spec.reason, 'TaskFailed');
  assert.equal(result(early)!.spec.context.failure, 'route');
  route(records, 'newcomer', { takes: 'refs', tool: 'write_statement', skill: 'task-newcomer', args: refArgs });
  const unreleased = request('newcomer');
  await send(unreleased);
  await server.idle();
  assert.equal(result(unreleased)!.spec.context.failure, 'task release');
  add(records, 'reviewer', 'PersonaProfile', 'PERSONA.md');
  add(records, 'task-newcomer', 'Skill', 'SKILL.md', 'PersonaProfile/reviewer');
  const later = request('newcomer');
  await send(later);
  await server.idle();
  assert.equal(result(later)!.spec.reason, 'TaskCompleted');
  assert.match(result(later)!.spec.context.versions.persona, /^reviewer-/);
});

test('a request no route matches, or two routes match, fails and says which', async (t) => {
  const { calls, records, server, send, result } = await setup(t);
  route(records, 'twice', { tool: 'write_statement', name: 'twice-one' });
  route(records, 'twice', { tool: 'write_statement', name: 'twice-two' });
  const none = request('nowhere');
  const both = request('twice');
  await send(none);
  await send(both);
  await server.idle();
  assert.deepEqual([result(none)!.spec.context.failure, result(none)!.spec.context.detail], ['route', 'no route matches task nowhere']);
  assert.deepEqual([result(both)!.spec.context.failure, result(both)!.spec.context.detail], ['route', 'routes twice-one, twice-two all match task twice']);
  assert.equal(calls.length, 0);
});

test("a tool's unchecked answer fails the request with that reason, and no model is called", async (t) => {
  const { calls, kit, server, send, result } = await setup(t);
  kit.answers.write_statement = () => ({ unchecked: 'the passage moved' });
  const body = request();
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.context.failure, 'the passage moved');
  assert.equal(calls.length, 0);
});

test("a tool that refuses fails the request with prepare and the tool's message", async (t) => {
  const { calls, server, send, result } = await setup(t);
  const body = request('ledger-field', { namespace, name: 'absent' });
  await send(body);
  await server.idle();
  assert.deepEqual([result(body)!.spec.context.failure, result(body)!.spec.context.detail], ['prepare', 'HTTP 404 for Statement absent']);
  assert.equal(calls.length, 0);
});

test("a request whose input the route doesn't take fails with task input", async (t) => {
  const { calls, server, send, result } = await setup(t);
  const body = request();
  Object.assign(body.spec.context, { colour: 'red' });
  await send(body);
  await server.idle();
  assert.deepEqual([result(body)!.spec.context.failure, result(body)!.spec.context.detail], ['task input', "the task doesn't take colour"]);
  assert.equal(calls.length, 0);
});

test("the route's profile chooses the model", async (t) => {
  const { calls, frontier, records, server, send, result } = await setup(t);
  route(records, 'ledger-field', { takes: 'refs', tool: 'write_statement', skill: 'task-ledger-field', profile: 'frontier', args: refArgs });
  const body = request();
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.reason, 'TaskCompleted');
  assert.deepEqual([calls.length, frontier.length], [0, 1]);
  route(records, 'ledger-field', { takes: 'refs', tool: 'write_statement', skill: 'task-ledger-field', profile: 'absent', args: refArgs });
  const unknown = request();
  await send(unknown);
  await server.idle();
  assert.equal(result(unknown)!.spec.context.failure, 'profile');
});

test("a tool-only route gives the tool's output, with its text as the answer, and keeps the request's part-of and step labels", async (t) => {
  const { calls, kit, records, server, send, result } = await setup(t);
  route(records, 'gather', { takes: 'refs', tool: 'gather_marks', args: { namespace: 'context.refs.1.namespace', of: 'context.refs.0.name' } });
  kit.answers.gather_marks = (args) => ({ gathered: args, text: 'All marked.' });
  const at = { apiVersion: 'iac.chthonios.org/v1', kind: 'Event', namespace: requests, name: 'request-1' };
  const body = asking('gather', { refs: [at, { ...at, namespace }] });
  body.metadata.name += '-final';
  (body.metadata as Record<string, unknown>).labels = { 'part-of': 'request-1', step: 'final' };
  await send(body);
  await server.idle();
  const { metadata, spec } = result(body)!;
  assert.equal(spec.reason, 'TaskCompleted', JSON.stringify(spec.context));
  assert.deepEqual(spec.context.output, { gathered: { namespace, of: 'request-1' }, text: 'All marked.' });
  assert.equal(spec.context.answer, 'All marked.');
  assert.deepEqual([metadata.labels['part-of'], metadata.labels.step], ['request-1', 'final']);
  assert.equal(calls.length, 0);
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
  assert.equal(result(outside)!.spec.context.failure, 'namespace');
  assert.equal(result(absent)!.spec.context.failure, 'prepare');
  assert.equal(result(malformed)!.spec.context.failure, 'request format');
  assert.equal(calls.length, 0);
});

test('several requests run side by side within the concurrency, waiting and daily limits', async (t) => {
  const { calls, kit, server, send, result } = await setup(t, { concurrent: 2, waiting: 1, daily: 2 });
  const gate = Promise.withResolvers<void>();
  const call = kit.call;
  let reading = 0;
  kit.call = async (tool, args, signal) => {
    reading++;
    await gate.promise;
    return call(tool, args, signal);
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
  // The fourth found no place when it was published, so it was taken from the Chthonios server once one freed.
  assert.deepEqual(outcomes, ['TaskCompleted', 'TaskCompleted', 'daily limit', 'daily limit']);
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
  assert.equal(JSON.parse(calls[0]!.body).max_tokens, 65536); // the profile's outputBytes, which leaves room for hidden reasoning
  // One call is left, so the next failure keeps its own reason and isn't retried.
  const last = request();
  await send(last);
  await server.idle();
  assert.equal(result(last)!.spec.context.detail, 'Expected a valid answer decision');
  assert.equal(calls.length, 3);
});

const judged = '---\nname: task-judge\nverdicts: entailed, overstated, unsupported\nruns: 3\n---\n';
// A route for a judging task on one Statement, and the task's release.
function judgeRoute(records: Map<string, unknown>, task = 'judge') {
  if (task === 'judge') add(records, 'task-judge', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', judged);
  route(records, task, { takes: 'refs', tool: 'write_statement', skill: 'task-' + task, args: refArgs });
}

test('a task with verdicts runs three times and is unsure only when the runs split on accepting', async (t) => {
  const replies: string[] = [];
  const { calls, records, server, send, result } = await setup(t, { daily: 13 }, (call) =>
    JSON.stringify({ kind: 'answer', answer: replies.shift(), evidence: [submitted(call).ref] })
  );
  judgeRoute(records);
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
  judgeRoute(records);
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
  judgeRoute(records);
  judgeRoute(records, 'vague');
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

// A judging task whose route has a record tool turn the judgement into a Grade, a kind the agent server knows nothing of.
const grade = { apiVersion: 'school.example/v1', kind: 'Grade', metadata: { namespace, name: 'grade-mapping' }, spec: { mark: 'A' } };
function gradeRoute(records: Map<string, unknown>, kit: ReturnType<typeof fakeKit>, record: (args: any) => unknown) {
  add(records, 'task-judge', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', judged);
  route(records, 'grade', { takes: 'refs', tool: 'write_statement', skill: 'task-judge', emit: 'record', record: 'record_grade', args: refArgs });
  kit.answers.record_grade = record;
}
const says = (text: string) => (call: Call) => JSON.stringify({ kind: 'answer', answer: text, evidence: [submitted(call).ref] });
const grades = (records: Map<string, unknown>) => [...records.keys()].filter((k) => k.includes('/Grade/'));

test('a record route stores what its record tool returns, then the result names it', async (t) => {
  const { kit, records, server, send, result } = await setup(t, {}, says('entailed: yes'));
  gradeRoute(records, kit, () => ({ resource: grade }));
  const body = request('grade');
  await send(body);
  await server.idle();
  const { spec } = result(body)!;
  assert.equal(spec.reason, 'TaskCompleted', JSON.stringify(spec.context));
  assert.deepEqual(spec.context.record, { apiVersion: grade.apiVersion, kind: 'Grade', namespace, name: 'grade-mapping' });
  assert.equal(spec.context.verdict, 'entailed');
  assert.deepEqual((records.get(namespace + '/Grade/grade-mapping') as typeof grade).spec, { mark: 'A' });
  // The tool sees each run's answer, then the tallied judgement, with what was prepared and the versions.
  const seen = kit.calls.filter(([tool]) => tool === 'record_grade').map(([, args]) => args as any);
  assert.deepEqual(seen.map((a) => a.judgement.votes.entailed), [1, 1, 1, 3]);
  assert.deepEqual(seen[3].request, body.spec.context);
  assert.equal(seen[3].prepared.revision, '7');
  assert.match(seen[3].versions.skill, /^task-judge-/);
});

test('a record tool that refuses twice, fails or returns no resource fails the request at record, and stores nothing', async (t) => {
  const cases: [(args: any) => unknown, string][] = [
    [() => ({ refused: 'no working shown' }), 'no working shown'],
    [({ judgement }) => (judgement.votes.entailed === 3 ? { refused: 'late' } : {}), 'late'],
    [() => { throw new ToolError('the tool broke'); }, 'the tool broke'],
    [() => ({}), 'the tool returned no resource'],
  ];
  for (const [tool, detail] of cases) {
    const { kit, records, server, send, result } = await setup(t, {}, says('entailed: yes'));
    gradeRoute(records, kit, tool);
    const body = request('grade');
    await send(body);
    await server.idle();
    assert.deepEqual([result(body)!.spec.context.failure, result(body)!.spec.context.detail], ['record', detail]);
    assert.deepEqual(grades(records), []);
  }
});

test('a resource for a namespace the settings do not allow is not stored', async (t) => {
  const { kit, records, server, send, result } = await setup(t, {}, says('entailed: yes'));
  gradeRoute(records, kit, () => ({ resource: { ...grade, metadata: { ...grade.metadata, namespace: 'other' } } }));
  const body = request('grade');
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.context.failure, 'namespace');
  assert.deepEqual(grades(records), []);
});

// A request that splits: the tool lists the parts, and the route writes one request for each entry.
function splitRoute(records: Map<string, unknown>, kit: ReturnType<typeof fakeKit>, entries: object[]) {
  route(records, 'sweep', { takes: 'refs', tool: 'list_parts', emit: 'requests', args: { namespace: 'context.refs.0.namespace' } });
  kit.answers.list_parts = () => ({ namespace, items: entries.map((_, i) => 'c' + i), requests: entries, current: 1 });
  return request('sweep');
}
const part = (id: string) => ({ apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', namespace, name: 'm', part: id });
const entries = [{ task: 'part-one', refs: [part('c1')] }, { task: 'part-two', refs: [part('u1')] }];

test('a split writes one request for each entry, then the record', async (t) => {
  const { calls, kit, records, saved, server, send, result } = await setup(t);
  const body = splitRoute(records, kit, entries);
  await send(body);
  await server.idle();
  const check = body.metadata.name;
  const names = result(body)!.spec.context.items as string[];
  const items = names.map((n) => records.get(requests + '/Event/' + n) as any);
  assert.deepEqual(items.map((e) => e.spec.context), entries);
  for (const n of names) assert.match(n, new RegExp('^' + check + '-[0-9a-f]{10}$'));
  for (const e of items) {
    assert.deepEqual(e.metadata.labels, { 'part-of': check });
    assert.equal(e.spec.reason, 'TaskRequested');
    assert.deepEqual([e.metadata.annotations['context.chthonios.org/process'], e.metadata.annotations['context.chthonios.org/transition']], ['task', 'requested']);
  }
  const { spec } = result(body)!;
  assert.equal(spec.reason, 'TaskCompleted');
  assert.deepEqual(spec.context.output, { namespace, current: 1 });
  const order = (saved as any[]).map((r) => r.metadata.name);
  assert.ok(names.every((n) => order.indexOf('result-' + check) > order.indexOf(n)), order.join(' '));
  assert.equal(calls.length, 0);
});

test('an empty split writes only the record, with no items', async (t) => {
  const { kit, records, saved, server, send, result } = await setup(t);
  const body = splitRoute(records, kit, []);
  await send(body);
  await server.idle();
  assert.deepEqual(result(body)!.spec.context.items, []);
  assert.equal(saved.length, 1);
});

test('a split whose writes fail leaves the request open, and running it again writes the same names', async (t) => {
  const { kit, records, store, server, post, send, result } = await setup(t);
  const body = splitRoute(records, kit, entries);
  const create = store.create;
  let refused = false;
  store.create = async (record) => {
    if (!refused && (record as any).spec?.context?.task === 'part-two') {
      refused = true;
      throw Error('HTTP 503');
    }
    return create(record);
  };
  await send(body);
  await server.idle();
  assert.equal(result(body), undefined);
  await post(body);
  await server.idle();
  const check = body.metadata.name;
  const names = result(body)!.spec.context.items as string[];
  assert.equal(names.length, 2);
  assert.deepEqual([...records.keys()].filter((k) => k.startsWith(requests + '/Event/' + check + '-')).sort(),
    names.map((n) => requests + '/Event/' + n).sort());
});

test('a tool answer without a requests list fails with emit', async (t) => {
  const { kit, records, server, send, result } = await setup(t);
  const body = splitRoute(records, kit, entries);
  kit.answers.list_parts = () => ({ namespace, items: [] });
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.context.failure, 'emit');
});

// Waits for a result to appear, as a pull runs on its own time.
async function until<T>(read: () => T | undefined, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > end) throw Error('Timed out');
    await delay(20);
  }
}

test('an open request is taken from the Chthonios server when no publication came', async (t) => {
  const { records, result } = await setup(t, { poll: 1 });
  const body = request();
  records.set(requests + '/Event/' + body.metadata.name, body);
  assert.equal((await until(() => result(body))).spec.reason, 'TaskCompleted');
});

test('a request that is both pulled and published runs once', async (t) => {
  const { calls, records, post, result, server } = await setup(t, { poll: 1 });
  const body = request();
  records.set(requests + '/Event/' + body.metadata.name, body);
  await post(body);
  await delay(1500); // a pull passes while it runs or after
  await until(() => result(body));
  await server.idle();
  await delay(50);
  assert.equal(calls.length, 1);
});

test('open requests are taken oldest first', async (t) => {
  const { records, result, saved } = await setup(t, { concurrent: 1, poll: 1 });
  const bodies = [request(), request(), request()];
  bodies.forEach((b, i) => {
    b.spec.time = Date.now() - 10_000 + (2 - i); // the last is the oldest
    records.set(requests + '/Event/' + b.metadata.name, b);
  });
  for (const b of bodies) await until(() => result(b));
  const order = (saved as any[]).filter((r) => r.metadata.name.startsWith('result-')).map((r) => r.metadata.name);
  assert.deepEqual(order, [...bodies].reverse().map((b) => 'result-' + b.metadata.name));
});

test('the names of parts and follow-ups are accepted, and nothing else like them', async (t) => {
  const { server, send, result } = await setup(t);
  const [item, final, other] = [request(), request(), request()];
  item.metadata.name += '-0123456789';
  final.metadata.name += '-final';
  other.metadata.name += '-x';
  for (const b of [item, final, other]) await send(b);
  await server.idle();
  assert.equal(result(item)!.spec.reason, 'TaskCompleted');
  assert.equal(result(final)!.spec.reason, 'TaskCompleted');
  assert.equal(result(other), undefined);
  assert.equal((await server.app.inject({ url: '/health' })).json().counts.unmatched, 1);
});

test('a request left open is not taken again until the next poll', async (t) => {
  const { kit, records, store, server, send } = await setup(t);
  const create = store.create;
  store.create = async (record) => {
    if ((record as any).metadata.name.startsWith('result-')) throw Error('HTTP 503');
    return create(record);
  };
  const body = request();
  records.set(requests + '/Event/' + body.metadata.name, body);
  await send(body);
  await delay(500);
  await server.idle();
  assert.equal(kit.calls.length, 1);
});

test('a split retried with a shorter list never gives a written item to another entry', async (t) => {
  const { kit, records, store, server, post, send, result } = await setup(t);
  const body = splitRoute(records, kit, entries);
  let first = true;
  kit.answers.list_parts = () => {
    // Once the first item is judged, the tool lists only the second.
    const listed = first ? entries : [entries[1]];
    first = false;
    return { namespace, items: [], requests: listed, current: 0, unchecked: [] };
  };
  const create = store.create;
  let refused = false;
  store.create = async (record) => {
    const c = (record as any).spec?.context;
    if (!refused && c?.task === 'part-two') {
      refused = true;
      throw Error('HTTP 503');
    }
    return create(record);
  };
  await send(body);
  await server.idle();
  await post(body);
  await server.idle();
  const check = body.metadata.name;
  const items = [...records].filter(([k]) => k.startsWith(requests + '/Event/' + check + '-')).map(([, v]) => (v as any).spec.context);
  assert.deepEqual(items.sort((a, b) => a.task.localeCompare(b.task)), entries);
  assert.equal(result(body)!.spec.context.items.length, 1);
});

test('after the first look, a pull lists only recent Events', async (t) => {
  const { records, store, result } = await setup(t, { poll: 1 });
  const bounds: number[] = [];
  const list = store.list;
  store.list = async (api: string, ns: string, kind: string, query?: { where?: string[]; sort?: string }) => {
    const w = query?.where?.[0];
    if (kind === 'Event' && w) bounds.push(Number(/time > (\d+)/.exec(w)![1]));
    return list(api, ns, kind, query);
  };
  const body = request();
  records.set(requests + '/Event/' + body.metadata.name, body);
  assert.equal((await until(() => result(body))).spec.reason, 'TaskCompleted');
  await until(() => (bounds.length >= 2 ? true : undefined));
  assert.ok(bounds.at(-1)! > Date.now() - 15 * 60_000, String(bounds));
});

test('a failure to read the routes leaves the request open, to be taken again', async (t) => {
  const { records, store, server, send, result } = await setup(t, { poll: 1 });
  const list = store.list;
  let failed = false;
  store.list = async (api: string, ns: string, kind: string, query?: { where?: string[]; sort?: string }) => {
    if (kind === 'AgentRoute' && !failed) {
      failed = true;
      throw Error('HTTP 503');
    }
    return list(api, ns, kind, query);
  };
  const body = request();
  await send(body);
  await server.idle();
  assert.equal(result(body), undefined);
  assert.equal((await until(() => result(body))).spec.reason, 'TaskCompleted');
  void records;
});

test("an item's result has a name the Chthonios server accepts", async (t) => {
  const { kit, records, server, send, result } = await setup(t, { poll: 1 });
  const body = splitRoute(records, kit, [entries[0]!]);
  route(records, 'part-one', { takes: 'refs', tool: 'write_part', args: { part: 'context.refs.0.part' } });
  kit.answers.write_part = () => ({ unchecked: 'no statements' });
  await send(body);
  await server.idle();
  const [item] = result(body)!.spec.context.items as string[];
  const done = await until(() => records.get(requests + '/Event/result-' + item) as any);
  assert.equal(done.spec.context.failure, 'no statements');
});

test('each profile has its own daily limit within the overall one', async (t) => {
  const { send, server, result, records } = await setup(t, { daily: 3 }, answer,
    { routine: { ...DEFAULT_LIMITS, dailyCalls: 1 } });
  route(records, 'other', { takes: 'refs', tool: 'write_statement', skill: 'task-ledger-field', profile: 'frontier', args: refArgs });
  const first = request(), second = request(), third = request('other');
  for (const body of [first, second, third]) { await send(body); await server.idle(); }
  assert.equal(result(first)!.spec.reason, 'TaskCompleted');
  assert.equal(result(first)!.spec.context.profile, 'routine');
  assert.equal(result(first)!.spec.context.calls, 1);
  assert.equal(result(second)!.spec.context.failure, 'daily limit');
  assert.equal(result(second)!.spec.context.detail, 'dailyCalls');
  assert.equal(result(third)!.spec.reason, 'TaskCompleted');
  assert.equal(result(third)!.spec.context.profile, 'frontier');
});

test('the environment sets the overall daily limit', () => {
  assert.equal(settingsFromEnv({ ...config }, { AGENT_DAILY_CALLS: '9' }).daily, 9);
  assert.equal(settingsFromEnv({ ...config }, {}).daily, config.daily);
  assert.equal(settingsFromEnv({ ...config }, { AGENT_DAILY_CALLS: '' }).daily, config.daily);
  for (const bad of ['x', '0', '10001']) assert.throws(() => settingsFromEnv({ ...config }, { AGENT_DAILY_CALLS: bad }), /^Error: Invalid AGENT_DAILY_CALLS$/);
});

test('after a restart, the last day of results still counts against the daily limits', async (t) => {
  const now = Date.now();
  const past = (name: string, time: number, context: object) => ({ apiVersion: 'iac.chthonios.org/v1', kind: 'Event',
    metadata: { namespace: requests, name }, spec: { reason: 'TaskCompleted', time, context } });
  // Two calls on routine a minute ago, one older call with no profile, and five calls more than a day ago.
  const earlier = (records: Map<string, unknown>) => {
    records.set(requests + '/Event/result-a', past('result-a', now - 60_000, { profile: 'routine', calls: 2 }));
    records.set(requests + '/Event/result-b', past('result-b', now - 7_200_000, {}));
    records.set(requests + '/Event/result-c', past('result-c', now - 90_000_000, { profile: 'routine', calls: 5 }));
  };
  const run = async (daily: number, dailyCalls?: number) => {
    const { send, server, result } = await setup(t, { daily }, answer,
      dailyCalls ? { routine: { ...DEFAULT_LIMITS, dailyCalls } } : {}, earlier);
    const first = request(), second = request();
    for (const body of [first, second]) { await send(body); await server.idle(); }
    return [result(first)!.spec.context, result(second)!.spec.context] as const;
  };
  // The call with no profile counts only towards the total.
  const [one, two] = await run(10, 3);
  assert.equal(one.calls, 1);
  assert.equal(two.failure, 'daily limit');
  assert.equal(two.detail, 'dailyCalls');
  const [three, four] = await run(4);
  assert.equal(three.calls, 1);
  assert.equal(four.detail, 'daily');
});

test('an input too big for the profile fails with task input, naming the limit, and makes no call', async (t) => {
  const { calls, send, server, result } = await setup(t, {}, answer, { routine: { ...DEFAULT_LIMITS, contextBytes: 200 } });
  const body = request();
  await send(body);
  await server.idle();
  const { context } = result(body)!.spec;
  assert.equal(context.failure, 'task input');
  assert.equal(context.detail, 'contextBytes');
  assert.equal(context.calls, 0);
  assert.equal(calls.length, 0);
});

// A result already on the Chthonios server, for a ref to point at.
function earlier(records: Map<string, unknown>, name: string, reason: string, context: object) {
  records.set(requests + '/Event/' + name, { apiVersion: 'iac.chthonios.org/v1', kind: 'Event',
    metadata: { namespace: requests, name, annotations: { 'iac.chthonios.org/revision': 3 } },
    spec: { reason, time: Date.now() - 1000, context } });
  return { apiVersion: 'iac.chthonios.org/v1', kind: 'Event', namespace: requests, name };
}
const citing = (i: number) => (call: Call) =>
  JSON.stringify({ kind: 'answer', answer: 'A poem', evidence: [materials(call)[i].ref] });

test('a draft request carries text, which the model reads as a material beside the task and craft skills', async (t) => {
  const { calls, server, send, result, records } = await setup(t, {}, citing(0));
  poetryRoutes(records);
  const body = asking('draft', { text: 'A heron' });
  await send(body);
  await server.idle();
  const r = result(body)!;
  assert.equal(r.spec.reason, 'TaskCompleted');
  assert.equal(r.spec.context.answer, 'A poem');
  assert.equal(r.spec.context.text, 'A heron');
  assert.equal(r.spec.context.profile, 'routine');
  assert.equal(r.spec.context.calls, 1);
  assert.equal(r.metadata.labels.praxis, 'demo');
  const sent = materials(calls[0]!);
  assert.deepEqual(sent.map((m: any) => m.ref.kind), ['Text', 'Skill', 'Skill']);
  assert.equal(sent[0].text, 'A heron');
  assert.deepEqual(sent.map((m: any) => m.ref.name).slice(1), ['task-demo', 'craft']);
  assert.match(calls[0]!.body, /Cite the materials you used/);
});

test('a review request reads a ref to a completed result as its answer', async (t) => {
  const { calls, server, send, result, records } = await setup(t, {}, citing(1));
  poetryRoutes(records);
  const ref = earlier(records, 'result-request-1', 'TaskCompleted', { answer: 'The heron waits' });
  const body = asking('review', { refs: [ref], text: 'Is the ending earned?' });
  await send(body);
  await server.idle();
  const r = result(body)!;
  assert.equal(r.spec.reason, 'TaskCompleted');
  assert.deepEqual(r.spec.context.refs, [ref]);
  const sent = materials(calls[0]!);
  assert.equal(sent[0].text, 'Is the ending earned?');
  assert.equal(sent[1].text, 'The heron waits');
  assert.equal(sent[1].ref.revision, '3');
});

test('a ref to anything else is read as its spec', async (t) => {
  const { calls, server, send, result, records } = await setup(t, {}, citing(0));
  poetryRoutes(records);
  route(records, 'look', { takes: 'refs', skill: 'task-demo' });
  const body = asking('look', { refs: [{ apiVersion: 'context.chthonios.org/v1', kind: 'Statement', namespace, name: 'mapping' }] });
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.reason, 'TaskCompleted');
  assert.match(materials(calls[0]!)[0].text, /kind: Statement[\s\S]*value: mapping/);
});

test('a missing ref, or one to a failed result, fails at refs and costs nothing', async (t) => {
  const { calls, server, send, result, records } = await setup(t, {}, citing(0));
  poetryRoutes(records);
  const missing = asking('review', { refs: [{ apiVersion: 'iac.chthonios.org/v1', kind: 'Event', namespace: requests, name: 'result-gone' }] });
  const failed = asking('review', { refs: [earlier(records, 'result-request-2', 'TaskFailed', { failure: 'route' })] });
  for (const body of [missing, failed]) { await send(body); await server.idle(); }
  assert.deepEqual([result(missing)!.spec.context.failure, result(missing)!.spec.context.detail],
    ['refs', 'Event context-requests/result-gone not found']);
  assert.deepEqual([result(failed)!.spec.context.failure, result(failed)!.spec.context.detail],
    ['refs', 'result-request-2 failed']);
  assert.equal(calls.length, 0);
});

test('inputs a route does not take, or takes wrongly, fail at task input', async (t) => {
  const { calls, server, send, result, records } = await setup(t, {}, citing(0));
  poetryRoutes(records);
  const ok = earlier(records, 'result-request-3', 'TaskCompleted', { answer: 'x' });
  const cases = [
    asking('review', { refs: [{ ...ok, part: 's02' }] }),
    asking('review', { refs: [{ apiVersion: 'context.chthonios.org/v1', kind: 'Statement', namespace, name: 'mapping' }] }),
    asking('review', { text: 'no refs' }),
    asking('review', { refs: Array(11).fill(ok) }),
    asking('draft', { text: '   ' }),
    asking('draft', { text: 'a'.repeat(8001) }),
    asking('draft', {}),
    asking('draft', { text: 'x', refs: [ok] }),
  ];
  for (const body of cases) { await send(body); await server.idle(); }
  assert.deepEqual(cases.map((b) => result(b)!.spec.context.failure), Array(cases.length).fill('task input'));
  assert.equal(calls.length, 0);
});

test('8,000 four-byte characters are within the text limit', async (t) => {
  const { server, send, result, records } = await setup(t, {}, citing(0));
  poetryRoutes(records);
  const body = asking('draft', { text: '\u{1F426}'.repeat(8000) });
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.reason, 'TaskCompleted');
});

test('an answer may cite any material it was given, and nothing else', async (t) => {
  const answers: ((call: Call) => string)[] = [
    citing(1),
    (call) => JSON.stringify({ kind: 'answer', answer: 'x', evidence: [] }),
    (call) => JSON.stringify({ kind: 'answer', answer: 'x', evidence: [{ ...materials(call)[1].ref, name: 'other' }] }),
    (call) => JSON.stringify({ kind: 'answer', answer: 'x', evidence: [materials(call)[3].ref] }),
  ];
  const outcomes = [];
  for (const respond of answers) {
    const { server, send, result, records } = await setup(t, {}, respond);
    poetryRoutes(records);
    const a = earlier(records, 'result-request-4', 'TaskCompleted', { answer: 'one' });
    const b = earlier(records, 'result-request-5', 'TaskCompleted', { answer: 'two' });
    const body = asking('review', { refs: [a, b], text: 'Compare' });
    await send(body);
    await server.idle();
    outcomes.push(result(body)!.spec.context.detail ?? result(body)!.spec.reason);
  }
  // An empty evidence list isn't a valid decision at all.
  assert.deepEqual(outcomes, ['TaskCompleted', 'Expected a valid answer decision', 'Invalid evidence reference', 'Invalid evidence reference']);
});

test('a task skill must require exactly one persona', async (t) => {
  const { calls, server, send, result, records } = await setup(t, {}, citing(0));
  add(records, 'editor', 'PersonaProfile', 'PERSONA.md');
  add(records, 'task-two', 'Skill', 'SKILL.md', ['PersonaProfile/analyst', 'PersonaProfile/editor']);
  add(records, 'task-none', 'Skill', 'SKILL.md', ['Skill/research']);
  route(records, 'two', { takes: 'text', skill: 'task-two' });
  route(records, 'none', { takes: 'text', skill: 'task-none' });
  const two = asking('two', { text: 'x' }), none = asking('none', { text: 'x' });
  for (const body of [two, none]) { await send(body); await server.idle(); }
  assert.equal(result(two)!.spec.context.failure, 'task release');
  assert.equal(result(none)!.spec.context.failure, 'task release');
  assert.equal(calls.length, 0);
});

test('refs may name the requests namespace or a listed one, and nothing else', async (t) => {
  const { calls, server, send, result, records } = await setup(t, { namespaces: [namespace] }, citing(0));
  poetryRoutes(records);
  const ok = earlier(records, 'result-request-6', 'TaskCompleted', { answer: 'fine' });
  const allowed = asking('review', { refs: [ok] });
  const other = asking('review', { refs: [{ ...ok, namespace: 'other' }] });
  for (const body of [allowed, other]) { await send(body); await server.idle(); }
  assert.equal(result(allowed)!.spec.reason, 'TaskCompleted');
  assert.equal(result(other)!.spec.context.failure, 'namespace');
  assert.equal(calls.length, 1);
});

test('after a restart, results that made no call do not count against the daily limit', async (t) => {
  const { send, server, result, records, start, post } = await setup(t, { daily: 1 }, citing(0));
  poetryRoutes(records);
  const bad = asking('draft', { text: '   ' });
  await send(bad);
  await server.idle();
  assert.equal(result(bad)!.spec.context.failure, 'task input');
  assert.equal(result(bad)!.spec.context.calls, 0);
  await server.app.close();
  const again = start();
  const good = asking('draft', { text: 'A heron' });
  records.set(requests + '/Event/' + good.metadata.name, good);
  assert.equal((await post(good, again)).statusCode, 202);
  await again.idle();
  assert.equal(result(good)!.spec.reason, 'TaskCompleted');
});

test('stored results with impossible calls or times neither stop the server nor count forever', async (t) => {
  const now = Date.now();
  const past = (name: string, time: number, context: object) => ({ apiVersion: 'iac.chthonios.org/v1', kind: 'Event',
    metadata: { namespace: requests, name }, spec: { reason: 'TaskCompleted', time, context } });
  const { send, server, result } = await setup(t, { daily: 2 }, answer, {}, (records) => {
    records.set(requests + '/Event/result-x', past('result-x', now - 1000, { profile: 'routine', calls: -1 }));
    records.set(requests + '/Event/result-y', past('result-y', now - 1000, { profile: 'routine', calls: 1e12 }));
    records.set(requests + '/Event/result-z', past('result-z', now + 86_400_000, { profile: 'routine', calls: 1 }));
  });
  const body = request();
  await send(body);
  await server.idle();
  // result-y counts as the whole daily limit at most, so the request fails on the limit rather than hanging.
  assert.equal(result(body)!.spec.context.failure, 'daily limit');
});

test('a ref the Chthonios server refuses fails at refs, and a request with no inputs at task input', async (t) => {
  const { calls, server, send, result, records } = await setup(t, {}, citing(0));
  poetryRoutes(records);
  route(records, 'open', { takes: ['refs?', 'text?'], skill: 'task-demo' });
  const refused = asking('open', { refs: [{ apiVersion: 'x.example/v1', kind: 'Unknown', namespace: requests, name: 'n' }] });
  const empty = asking('open', {});
  for (const body of [refused, empty]) { await send(body); await server.idle(); }
  assert.deepEqual([result(refused)?.spec.context.failure, result(refused)?.spec.context.detail],
    ['refs', 'Unknown context-requests/n refused: HTTP 400']);
  assert.equal(result(empty)?.spec.context.failure, 'task input');
  assert.equal(calls.length, 0);
});

test("a tool route refuses refs and parts its args don't read, before the tool or a model runs", async (t) => {
  const { calls, kit, records, server, send, result } = await setup(t);
  route(records, 'whole', { takes: 'refs', tool: 'write_whole', args: { refs: 'context.refs' } });
  kit.answers.write_whole = () => ({ text: 'all of them' });
  const ref = { apiVersion: 'context.chthonios.org/v1', kind: 'Statement', namespace, name: 'mapping' };
  const run = async (task: string, refs: object[]) => {
    const body = asking(task, { refs });
    await send(body);
    await server.idle();
    const { reason, context } = result(body)!.spec;
    return [reason, context.failure, context.detail];
  };
  assert.deepEqual(await run('ledger-field', [ref, ref]), ['TaskFailed', 'task input', 'the task reads 1 ref, not 2']);
  assert.deepEqual(await run('ledger-field', [{ ...ref, part: 'p1' }]), ['TaskFailed', 'task input', "the task doesn't read part of a ref"]);
  assert.equal(kit.calls.length, 0);
  assert.equal((await run('whole', [ref, { ...ref, part: 'p1' }]))[0], 'TaskCompleted');
  assert.equal(calls.length, 0);
});

test('a record tool that fails once is called again, and no model call is repeated', async (t) => {
  let failed = false;
  const { calls, kit, records, server, send, result } = await setup(t, {}, says('entailed: yes'));
  gradeRoute(records, kit, () => {
    if (!failed) { failed = true; throw new ToolError('the kit stopped'); }
    return { resource: grade };
  });
  const body = request('grade');
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.reason, 'TaskCompleted');
  assert.equal(calls.length, 3);
});

test("a route's timeout reaches its tool call, in milliseconds, and a route without one gives none", async (t) => {
  const { calls, kit, records, server, send, result } = await setup(t);
  route(records, 'long', { takes: 'refs', tool: 'long_work', args: refArgs, timeout: 420 });
  route(records, 'short', { takes: 'refs', tool: 'short_work', args: refArgs });
  kit.answers.long_work = () => ({ text: 'Done.' });
  kit.answers.short_work = () => ({ text: 'Done.' });
  const at = { apiVersion: 'iac.chthonios.org/v1', kind: 'Event', namespace, name: 'mapping' };
  const long = asking('long', { refs: [at] });
  await send(long);
  await server.idle();
  assert.equal(result(long)!.spec.reason, 'TaskCompleted', JSON.stringify(result(long)!.spec.context));
  const short = asking('short', { refs: [at] });
  await send(short);
  await server.idle();
  assert.equal(result(short)!.spec.reason, 'TaskCompleted');
  assert.deepEqual(kit.timeouts, [420_000, undefined]);
  assert.equal(calls.length, 0);
});

test("a tool that runs past its route's timeout fails the request at prepare, with no model call", async (t) => {
  const { calls, kit, records, server, send, result } = await setup(t);
  route(records, 'long', { takes: 'refs', tool: 'long_work', args: refArgs, timeout: 5 });
  kit.answers.long_work = () => { throw new ToolError('long_work: Request timed out'); };
  const body = asking('long', { refs: [{ apiVersion: 'iac.chthonios.org/v1', kind: 'Event', namespace, name: 'mapping' }] });
  await send(body);
  await server.idle();
  const { spec } = result(body)!;
  assert.equal(spec.reason, 'TaskFailed');
  assert.equal(spec.context.failure, 'prepare');
  assert.equal(spec.context.detail, 'long_work: Request timed out');
  assert.equal(spec.context.calls, 0);
  assert.equal(calls.length, 0);
});

test('a route with a timeout out of range matches nothing', async (t) => {
  const { kit, records, server, send, result } = await setup(t);
  route(records, 'long', { takes: 'refs', tool: 'long_work', args: refArgs, timeout: 3601 });
  const body = asking('long', { refs: [{ apiVersion: 'iac.chthonios.org/v1', kind: 'Event', namespace, name: 'mapping' }] });
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.context.failure, 'route');
  assert.deepEqual(kit.calls, []);
});

test('a call over its limit is asked once more, and the result says the limit and its setting', { timeout: 10_000 }, async (t) => {
  const { calls, server, send, result } = await setup(t, {}, () => undefined, { routine: { ...DEFAULT_LIMITS, callSeconds: 1 } });
  const body = request();
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.reason, 'TaskFailed');
  assert.match(result(body)!.spec.context.detail, /^Provider timeout after 1 s: the limit is callSeconds/);
  assert.equal(calls.length, 2);
});

test('shutdown cancels a stalled call at once, and leaves the request open', { timeout: 10_000 }, async (t) => {
  const { calls, server, send, result } = await setup(t, {}, () => undefined);
  const body = request();
  await send(body);
  while (!calls.length) await delay(10);
  const started = performance.now();
  await server.app.close();
  assert.ok(performance.now() - started < 2000);
  assert.equal(result(body), undefined);
});

test('a write that fails is logged in one line, with the Event, the status and the reason, and nothing it held', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'error', (line: string) => { lines.push(line); });
  const { store, server, send } = await setup(t);
  const create = store.create;
  store.create = async () => { throw Error('Chthonios /resources HTTP 503'); };
  const first = request();
  await send(first);
  await server.idle();
  store.create = async () => { throw new SyntaxError('Unexpected token in SECRET BODY'); };
  const second = request();
  await send(second);
  await server.idle();
  store.create = create;
  assert.deepEqual(lines, [
    `Event ${first.metadata.name}: failed while writing the result, status 503: Chthonios /resources HTTP 503`,
    `Event ${second.metadata.name}: failed while writing the result, status none: SyntaxError`,
  ]);
});

test('when one run fails for good, the others are cancelled before the result is written', { timeout: 10_000 }, async (t) => {
  // The first call to arrive gets an unusable reply once all three are in, and so does its retry. The others get none.
  let arrived = 0;
  const unusable = (call: Call) => JSON.stringify({ kind: 'answer', answer: 'perhaps', evidence: [submitted(call).ref] });
  const { calls, records, server, send, result } = await setup(t, {}, (call): any => {
    const n = ++arrived;
    if (n === 4) return unusable(call);
    if (n === 1) return (async () => {
      while (arrived < 3) await delay(10);
      return unusable(call);
    })();
  });
  judgeRoute(records);
  const body = request('judge');
  await send(body);
  await server.idle();
  assert.equal(result(body)!.spec.context.detail, 'Expected one of the declared verdicts');
  assert.equal(result(body)!.spec.context.calls, 4);
  for (let i = 0; i < 100 && calls.filter((c) => c.dropped).length < 2; i++) await delay(10);
  assert.equal(calls.length, 4);
  assert.equal(calls.filter((c) => c.dropped).length, 2);
});

test('a pull that keeps failing is logged once, and again only after one that worked', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'error', (line: string) => { lines.push(line); });
  let down = true;
  let failed = 0;
  const { store, server, send } = await setup(t, {}, answer, {}, () => {});
  const list = store.list;
  store.list = async (api: string, ns: string, kind: string, query?: { where?: string[]; sort?: string }) => {
    if (query?.sort === 'time' && down) {
      failed++;
      throw Error('Chthonios /namespaces/context-requests/Event HTTP 503');
    }
    return list(api, ns, kind, query);
  };
  const ask = async () => {
    await send(request());
    await server.idle();
  };
  await ask();
  await ask();
  assert.ok(failed >= 2);
  assert.equal(lines.length, 1);
  down = false;
  await ask();
  down = true;
  await ask();
  const line = 'Looking for open requests failed, status 503: Chthonios /namespaces/context-requests/Event HTTP 503';
  assert.deepEqual(lines, [line, line]);
});

test('a request the provider refuses outright is not asked again, and one it may take later is', async (t) => {
  for (const [status, asked] of [[400, 1], [401, 1], [403, 1], [404, 1], [413, 1], [422, 1], [408, 2], [429, 2], [500, 2], [529, 2]] as const) {
    const { calls, server, send, result } = await setup(t, {}, () => 'refused', {}, () => {}, status);
    const body = request();
    await send(body);
    await server.idle();
    const { context } = result(body)!.spec;
    assert.deepEqual([calls.length, context.calls], [asked, asked], String(status));
    assert.match(context.detail, new RegExp(`^Provider request failed: HTTP ${status}`));
  }
});

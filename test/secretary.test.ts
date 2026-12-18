import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { config, token, headers, payload, fixture, namespace, name } from './live-fixture.ts';
import { endpoint, submitted } from './live-http.ts';
import { triggered } from '../src/live/triggered.ts';
import { resolveProfile } from '../src/live/provider.ts';

const secret = 'secretary-only';
const assignment = {
  ...config,
  secretary: { persona: 'secretary', skill: 'briefing', speaker: 'demo-user' },
};
const question = 'Check Ledger after ingest.';

test('Secretary delegates explicitly, recovers completed work and history after both processes restart', async (t) => {
  const { store, records } = fixture();
  const { routine, calls } = await endpoint(t, (call) => {
    const source = submitted(call);
    return JSON.stringify({
      kind: 'answer',
      answer:
        source.ref.kind === 'Statement'
          ? 'orderNumber'
          : 'The Ledger analyst in the Secretariat checked this.',
      evidence: [source.ref],
    });
  });
  const start = (speaker = 'demo-user') =>
    triggered(
      { ...assignment, secretary: { ...assignment.secretary, speaker } },
      token,
      store,
      store,
      (id) => resolveProfile(routine, { ROUTINE_KEY: 'unused' }, id),
      { token: secret, store }
    );
  let server = await start();
  t.after(() => server.app.close());
  const chat = (body: object, key = secret) =>
    server.app.inject({
      method: 'POST',
      url: '/secretary',
      headers: { authorization: 'Bearer ' + key },
      payload: body,
    });
  const send = () => server.app.inject({ method: 'POST', url: '/events', headers, payload });
  assert.equal((await chat({ action: 'new' }, token)).statusCode, 401);
  assert.equal((await chat({ action: 'new', speaker: 'other' })).statusCode, 400);
  const { conversation, secretary } = (await chat({ action: 'new' })).json();
  assert.ok(conversation && secretary);
  assert.equal((await send()).statusCode, 202);
  await server.idle();
  assert.equal(calls.length, 0);
  const first = (await chat({ action: 'delegate', conversation, message: question })).json();
  assert.equal(first.work.state, 'pending');
  assert.match(calls[0]!.body, /Hosted secretary/);
  assert.match(calls[0]!.body, /Hosted briefing/);
  assert.equal((await chat({ action: 'delegate', conversation, message: question })).statusCode, 409);
  await server.app.close();
  server = await start();
  await send();
  await server.idle();
  assert.equal(calls.length, 2);
  await server.app.close();
  server = await start();
  const next = (await chat({ action: 'ask', conversation, message: 'Who checked it?' })).json();
  assert.equal(next.secretary, secretary);
  assert.equal(next.work.state, 'completed');
  assert.equal(next.work.answer, 'orderNumber');
  assert.doesNotMatch(JSON.stringify(next), /analyst|secretariat|ledger-demo-briefing/i);
  assert.doesNotMatch(submitted(calls[2]!).text, /analyst|secretariat/i);
  assert.match(next.history[1].answer, /orderNumber/);
  assert.match(next.history[1].answer, /revision 7/);
  assert.equal(next.work.evidence.revision, '7');
  assert.equal(next.history[0].message, question);
  assert.equal(next.history.length, 2);
  assert.match(calls[2]!.body, /orderNumber/);
  assert.match(calls[2]!.body, /Check Ledger after ingest/);
  assert.equal(next.history[1].usage.input, 'unknown');
  const fresh = (await chat({ action: 'new' })).json();
  assert.equal(fresh.secretary, secretary);
  assert.notEqual(fresh.conversation, conversation);
  assert.deepEqual(fresh.history, []);
  const legacy = records.get(namespace + '/Event/chat-' + conversation + '-1') as {
    spec: { context: { answer: string } };
  };
  legacy.spec.context.answer = 'The Secretariat consulted the Ledger analyst.';
  const recovered = (await chat({ action: 'resume', conversation })).json();
  assert.equal(recovered.history[0].answer, '');
  assert.match(legacy.spec.context.answer, /Secretariat/);
  const result = records.get(namespace + '/Event/result-' + name) as {
    spec: { context: { evidence: { revision: string }[]; versions: { persona: string } } };
  };
  const actual = result.spec.context.versions.persona;
  result.spec.context.versions.persona = 'analyst-other-123456789abc';
  assert.equal((await chat({ action: 'resume', conversation })).statusCode, 503);
  result.spec.context.versions.persona = actual;
  result.spec.context.evidence[0]!.revision = 'wrong';
  assert.equal((await chat({ action: 'resume', conversation })).statusCode, 503);
  await server.app.close();
  server = await start('someone-else');
  assert.equal((await chat({ action: 'resume', conversation })).statusCode, 403);
  assert.equal(calls.length, 3);
});

test('a project arrival offers a fresh start after the completion notice has been seen', async (t) => {
  const { store } = fixture();
  const { routine, calls } = await endpoint(t, (call) =>
    JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] })
  );
  const server = await triggered(
    { ...assignment, secretary: { ...assignment.secretary, speaker: 'craig' } },
    token,
    store,
    store,
    (id) => resolveProfile(routine, { ROUTINE_KEY: 'test' }, id),
    { token: secret, store }
  );
  t.after(() => server.app.close());
  const home = await mkdtemp(tmpdir() + '/secretary-');
  t.after(() => rm(home, { recursive: true, force: true }));
  const base = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const chat = (body: object) =>
    server.app.inject({
      method: 'POST',
      url: '/secretary',
      headers: { authorization: 'Bearer ' + secret },
      payload: body,
    });
  const { conversation } = (await chat({ action: 'new' })).json();
  await chat({ action: 'delegate', conversation, message: question });
  await server.app.inject({ method: 'POST', url: '/events', headers, payload });
  await server.idle();
  const hello = async (scope: string) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['src/live/secretary-cli.ts', '--hello', '--scope', scope],
      { env: { HOME: home, SECRETARY_TOKEN: secret, AGENT_URL: base } }
    );
    return stdout.trim();
  };
  assert.match(await hello('project'), /^Hi Craig, I’m the secretary\.\nLedger check · completed/);
  assert.equal(await hello('project'), 'Hi Craig. Unless you have something in mind, I’ll take my leave.');
  assert.equal(await hello('global'), '');
  assert.equal(calls.length, 2);
});

test('CLI works without provider credentials and reports a failed assignment after reconnection', async (t) => {
  const { store, records } = fixture();
  const { routine } = await endpoint(t, (call) =>
    JSON.stringify({ kind: 'answer', answer: 'Waiting', evidence: [submitted(call).ref] })
  );
  const server = await triggered(
    assignment,
    token,
    store,
    store,
    (id) => resolveProfile(routine, { ROUTINE_KEY: 'test' }, id),
    { token: secret, store }
  );
  t.after(() => server.app.close());
  const home = await mkdtemp(tmpdir() + '/secretary-');
  t.after(() => rm(home, { recursive: true, force: true }));
  const base = await server.app.listen({ host: '127.0.0.1', port: 0 });
  async function cli(args: string[], input: string) {
    const proc = spawn(process.execPath, ['src/live/secretary-cli.ts', ...args], {
      env: { HOME: home, SECRETARY_TOKEN: secret, AGENT_URL: base },
    });
    let output = '';
    proc.stdout.on('data', (d) => (output += d));
    proc.stderr.on('data', (d) => (output += d));
    proc.stdin.end(input);
    assert.equal((await once(proc, 'close'))[0], 0, output);
    return output;
  }
  const first = await cli(['--new'], '/delegate ' + question + '\n/quit\n');
  const id = /Conversation ([a-f0-9-]{36})/.exec(first)?.[1];
  assert.ok(id);
  const project = ['--hello', '--scope', 'project'];
  assert.match(await cli(project, ''), /Ledger check · pending/);
  records.delete(namespace + '/Statement/mapping');
  await server.app.inject({ method: 'POST', url: '/events', headers, payload });
  await server.idle();
  assert.match(await cli(project, ''), /Ledger check · failed/);
  assert.match(await cli(project, ''), /Ledger check · failed/);
  assert.equal(await cli(['--hello', '--scope', 'global'], ''), '');
  const second = await cli(['--resume', id], '/status\n/quit\n');
  assert.match(second, /failed|couldn’t finish/i);
  assert.match(second, /Check Ledger after ingest/);
  assert.equal(second.split('You › ').length - 1, 1);
  assert.doesNotMatch(second, /secretary-only/);
});

test('CLI greeting remembers the verified speaker locally, prompts strangers and spends no tokens', async (t) => {
  const home = await mkdtemp(tmpdir() + '/secretary-');
  t.after(() => rm(home, { recursive: true, force: true }));
  const { store, saved } = fixture();
  const server = await triggered(
    assignment,
    token,
    store,
    store,
    () => assert.fail('greeting called a model'),
    {
      token: secret,
      store,
    }
  );
  t.after(() => server.app.close());
  const base = await server.app.listen({ host: '127.0.0.1', port: 0 });
  async function cli(credential: string, args: string[]) {
    const proc = spawn(process.execPath, ['src/live/secretary-cli.ts', ...args], {
      env: { HOME: home, SECRETARY_TOKEN: credential, AGENT_URL: base },
    });
    let output = '';
    proc.stdout.on('data', (d) => (output += d));
    proc.stderr.on('data', (d) => (output += d));
    proc.stdin.end('/quit\n');
    await once(proc, 'close');
    return output;
  }
  for (const credential of ['', 'wrong']) {
    const output = await cli(credential, ['--hello']);
    assert.match(output, /Who are you/);
    assert.doesNotMatch(output, /demo-user|Conversation|ledger-demo/);
  }
  const first = await cli(secret, ['--hello']);
  assert.match(first, /Hi demo-user.*the secretary/);
  assert.doesNotMatch(first, /Secretariat|analyst|the Secretary/);
  assert.match(first, /What would you like/);
  assert.equal((await cli(secret, ['--hello'])).trim(), '');
  const project = ['--hello', '--scope', 'project'];
  const invitation = 'Hi demo-user. Unless you have something in mind, I’ll take my leave.';
  assert.equal((await cli(secret, project)).trim(), invitation);
  assert.equal((await cli(secret, project)).trim(), invitation);
  assert.equal(await cli(secret, ['--hello', '--scope', 'global']), '');
  for (const cue of [
    'secretary',
    'doll',
    'Lee?',
    'dream',
    'ms holloway',
    'Ms. Holloway!',
    'Mr. Holloway',
    'mr holloway',
  ]) {
    assert.equal((await cli(secret, ['--call', cue])).trim(), 'What would you like me to take care of?');
  }
  for (const phrase of [
    'Lee wrote this',
    'a doll',
    'a dream',
    'Mr. Holloway wrote this',
    'secretary --new',
  ]) {
    assert.match(await cli(secret, ['--call', phrase]), /Usage/);
  }
  assert.match(await cli(secret, ['--call', 'lee', '--new']), /Usage/);
  assert.match(await cli('', ['--call', 'lee']), /Who are you/);
  assert.match(await cli(secret, ['--scope', 'project']), /Usage/);
  assert.match(await cli(secret, ['--hello', '--scope', 'unknown']), /Usage/);
  assert.equal(saved.length, 1);
  const open = await cli(secret, []);
  assert.doesNotMatch(open, /Hi demo-user|Secretariat|analyst|Secretary [a-f0-9-]/);
  const id = /Conversation ([a-f0-9-]{36})/.exec(open)?.[1];
  assert.ok(id);
  assert.ok((await cli(secret, [])).includes(id));
  assert.equal((await cli(secret, project)).trim(), invitation);
  assert.ok((await cli(secret, [])).includes(id));
  assert.ok(!(await cli(secret, ['--new'])).includes(id));
});

test('ordinary chat cannot delegate, even if the user asks the model to do so', async (t) => {
  const { store, records } = fixture();
  const { routine, calls } = await endpoint(t, () => 'invalid');
  const model = (id: string) => resolveProfile(routine, { ROUTINE_KEY: 'test' }, id);
  await assert.rejects(
    triggered(assignment, token, store, store, model, { token, store }),
    /Separate Secretary/
  );
  const server = await triggered(assignment, token, store, store, model, { token: secret, store });
  t.after(() => server.app.close());
  const chat = async (body: object) =>
    (
      await server.app.inject({
        method: 'POST',
        url: '/secretary',
        headers: { authorization: 'Bearer ' + secret },
        payload: body,
      })
    ).json();
  const { conversation } = await chat({ action: 'new' });
  const reply = await chat({ action: 'ask', conversation, message: 'Please assign this job' });
  assert.equal(reply.work.state, 'unassigned');
  assert.equal(reply.history[0].status, 'failed');
  assert.equal(records.has(namespace + '/Event/duty-' + name), false);
  await server.app.inject({ method: 'POST', url: '/events', headers, payload });
  await server.idle();
  assert.equal(calls.length, 1);
  assert.equal((await chat({ action: 'resume', conversation })).history[0].status, 'failed');
});

test('arrival finds an older open request only for its verified speaker and appointment', async (t) => {
  const { store, records } = fixture();
  const prior = { ...assignment, event: 'earlier' };
  const { routine } = await endpoint(t, (call) =>
    JSON.stringify({ kind: 'answer', answer: 'Waiting', evidence: [submitted(call).ref] })
  );
  const start = (config: typeof assignment) =>
    triggered(config, token, store, store, (id) => resolveProfile(routine, { ROUTINE_KEY: 'test' }, id), {
      token: secret,
      store,
    });
  let server = await start(prior);
  t.after(() => server.app.close());
  const chat = async (body: object) =>
    (
      await server.app.inject({
        method: 'POST',
        url: '/secretary',
        headers: { authorization: 'Bearer ' + secret },
        payload: body,
      })
    ).json();
  const { conversation } = await chat({ action: 'new' });
  await chat({ action: 'delegate', conversation, message: question });
  await server.app.close();
  const record = records.get(namespace + '/Event/duty-earlier') as { spec: { context: { speaker: string } } };
  assert.ok(record);
  Object.assign(store, { requests: async () => [record] });
  server = await start(assignment);
  const hello = await chat({ action: 'hello' });
  assert.deepEqual(hello.earlier, { conversation, state: 'pending' });
  assert.ok(!JSON.stringify(hello).includes(question));
  record.spec.context.speaker = 'other';
  assert.equal((await chat({ action: 'hello' })).earlier, undefined);
  record.spec.context.speaker = 'demo-user';
  const original = records.get(namespace + '/Event/chat-' + conversation) as {
    spec: { context: { speaker: string } };
  };
  original.spec.context.speaker = 'other';
  assert.equal((await chat({ action: 'hello' })).earlier, undefined);
});

test('Codex startup shows an earlier intent, ignores compaction and fails quietly offline', async (t) => {
  const { createServer } = await import('node:http');
  const home = await mkdtemp(tmpdir() + '/secretary-');
  t.after(() => rm(home, { recursive: true, force: true }));
  const conversation = 'a676bdf5-9b19-40ba-b651-96b04977ddcc';
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    assert.equal(req.headers.authorization, 'Bearer ' + secret);
    res.end(
      JSON.stringify({
        speaker: 'craig',
        secretary: 'demo',
        event: 'now',
        state: 'unassigned',
        earlier: { state: 'pending', conversation },
      })
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
  });
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  async function run(source: string, scope = 'project') {
    const proc = spawn(process.execPath, ['src/live/session-start.ts', scope], {
      env: { HOME: home, SECRETARY_TOKEN: secret, AGENT_URL: base },
    });
    let output = '';
    proc.stdout.on('data', (d) => (output += d));
    proc.stdin.end(JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: 'demo' }));
    assert.equal((await once(proc, 'close'))[0], 0);
    return JSON.parse(output);
  }
  assert.deepEqual(await run('compact'), {});
  assert.equal(requests, 0);
  const start = await run('startup');
  assert.match(start.systemMessage, /Hi Craig/);
  assert.match(start.systemMessage, /pending/);
  assert.match(start.systemMessage, new RegExp('--resume ' + conversation));
  assert.doesNotMatch(start.systemMessage, /leave|secretary-only/);
  assert.deepEqual(await run('resume', 'global'), {});
  server.close();
  assert.deepEqual(await run('resume'), {});
});

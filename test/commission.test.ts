import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { config, token, headers, payload, fixture, namespace, name } from './live-fixture.ts';
import { endpoint, submitted } from './live-http.ts';
import { triggered } from '../src/live/triggered.ts';
import { resolveProfile } from '../src/live/provider.ts';

const secretary = { speaker: 'demo-user', persona: 'secretary', skill: 'briefing' };
const direct = 'After the next Orders ingest, check which field Ledger reads.';
const vague = 'Keep an eye on Ledger.';
const key = 'speaker-only';
const dutyKey = namespace + '/Event/duty-' + name;

async function setup(t: TestContext) {
  const { store, records, saved } = fixture();
  let response = 'LEDGER_CHECK';
  const { calls, routine } = await endpoint(t, (call) => {
    const source = submitted(call);
    return JSON.stringify({
      kind: 'answer',
      answer: source.ref.kind === 'Statement' ? 'orderNumber' : response,
      evidence: [source.ref],
    });
  });
  const start = (event = name, speaker = secretary.speaker) =>
    triggered(
      { ...config, event, secretary: { ...secretary, speaker } },
      token,
      store,
      store,
      (id) => resolveProfile(routine, { ROUTINE_KEY: 'unused' }, id),
      { store, token: key }
    );
  let server = await start();
  t.after(() => server.app.close());
  const post = (body: object) =>
    server.app.inject({
      method: 'POST',
      url: '/secretary',
      headers: { authorization: 'Bearer ' + key },
      payload: body,
    });
  const begin = async () => (await post({ action: 'new' })).json().conversation;
  const conversation = await begin();
  const ask = (message: string, id = conversation) => post({ action: 'ask', conversation: id, message });
  return {
    store,
    records,
    calls,
    saved,
    begin,
    ask,
    conversation,
    post,
    listen: () => server.app.listen({ host: '127.0.0.1', port: 0 }),
    model(value: string) {
      response = value;
    },
    async restart(event = name, speaker = secretary.speaker) {
      await server.app.close();
      server = await start(event, speaker);
    },
    async send() {
      await server.app.inject({ method: 'POST', url: '/events', headers, payload });
      await server.idle();
    },
  };
}

test('clear instruction arms once, repeats report pending and a native event delivers the finding', async (t) => {
  const s = await setup(t);
  const first = (await s.ask(direct)).json();
  assert.equal(first.work.state, 'pending');
  assert.equal(first.work.request, direct);
  assert.match(first.history[0].answer, /arranged|ingest/);
  const again = (await s.ask(direct)).json();
  assert.equal(again.work.state, 'pending');
  assert.doesNotMatch(JSON.stringify(again), /LEDGER_CHECK|analyst|delegate/);
  assert.equal(
    s.saved.filter((x) => (x as { spec: { reason: string } }).spec.reason === 'LedgerRequested').length,
    1
  );
  await s.restart();
  const before = s.calls.length;
  await s.send();
  await s.send();
  assert.equal(s.calls.length, before + 1);
  const found = (await s.post({ action: 'resume', conversation: s.conversation })).json();
  assert.equal(found.work.answer, 'orderNumber');
  assert.equal(found.work.state, 'completed');
});

test('clarification lasts one reply in one conversation across restart and preserves original request', async (t) => {
  const s = await setup(t);
  s.model('LEDGER_CLARIFY');
  const first = (await s.ask(vague)).json();
  assert.equal(first.work.state, 'unassigned');
  assert.match(first.history[0].answer, /Shall I check.*Ledger.*Orders ingest\?/);
  await s.restart();
  s.model('LEDGER_CHECK');
  assert.equal((await s.ask('Yes', await s.begin())).json().work.state, 'unassigned');
  const accepted = (await s.ask('Yes, please.')).json();
  assert.equal(accepted.work.state, 'pending');
  assert.equal(accepted.work.request, vague);
});

test('model instructions, examples, negations and a later yes cannot create a commission', async (t) => {
  const s = await setup(t);
  s.model('LEDGER_CLARIFY');
  await s.ask(vague);
  s.model('LEDGER_CHECK');
  for (const text of [
    'No thanks.',
    'Yes',
    'What is the status of the Ledger check after the next Orders ingest?',
    'For example: ' + direct,
    '“' + direct + '”',
    'Do not check which field Ledger reads after the next Orders ingest.',
    'Check which field Ledger reads after the next Orders ingest only if I approve.',
    'Cancel the Ledger check.',
    'What did Ledger read last time?',
  ]) {
    const reply = (await s.ask(text)).json();
    assert.equal(reply.work.state, 'unassigned');
    assert.doesNotMatch(reply.history.at(-1).answer, /LEDGER_CHECK|arranged|Shall I/);
  }
  s.model('LEDGER_CLARIFY');
  await s.ask(vague);
  s.model('READ_ONLY');
  await s.ask('What was the last result?');
  s.model('LEDGER_CHECK');
  await s.ask('yes');
  s.model('LEDGER_CHECK extra');
  const malformed = (await s.ask(direct)).json();
  assert.doesNotMatch(malformed.history.at(-1).answer, /LEDGER_CHECK|arranged/);
  assert.equal(s.records.has(dutyKey), false);
  const before = s.calls.length;
  await s.send();
  assert.equal(s.calls.length, before);
});

test('a stale assignment or changed speaker cannot take up a proposal', async (t) => {
  const s = await setup(t);
  s.model('LEDGER_CLARIFY');
  await s.ask(vague);
  s.model('LEDGER_CHECK');
  await s.restart('new-ingest');
  assert.equal((await s.ask('yes')).statusCode, 409);
  await s.restart(name, 'another');
  assert.equal((await s.ask(direct)).statusCode, 403);
  assert.equal(s.records.has(dutyKey), false);
});

test('failed duty write never acknowledges or arms the request', async (t) => {
  const s = await setup(t);
  const write = s.store.create;
  s.store.create = async (row) => {
    if ((row as { spec: { reason: string } }).spec.reason === 'LedgerRequested') throw Error('write failed');
    await write(row);
  };
  assert.equal((await s.ask(direct)).statusCode, 503);
  const before = s.calls.length;
  await s.send();
  assert.equal(s.calls.length, before);
  assert.equal(s.records.has(dutyKey), false);
});

async function terminal(t: TestContext) {
  const s = await setup(t);
  const home = await mkdtemp(join(tmpdir(), 'commission-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const base = await s.listen();
  const cli = async (text: string, args = ['--message'], thread = 'codex-a') => {
    const child = spawn(process.execPath, ['src/live/secretary-cli.ts', ...args], {
      env: { HOME: home, SECRETARY_TOKEN: key, AGENT_URL: base, CODEX_THREAD_ID: thread },
    });
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    child.stdin.end(text);
    const [status] = await once(child, 'close');
    return { output, status };
  };
  return { s, cli };
}

test('one-shot messages accept one line, return just this answer and keep the same proposal', async (t) => {
  const { cli, s } = await terminal(t);
  for (const unsafe of ['', '/delegate ' + direct, 'first\n' + direct, 'x'.repeat(1025)]) {
    assert.equal((await cli(unsafe)).status, 1);
  }
  assert.equal(s.calls.length, 0);
  s.model('LEDGER_CLARIFY');
  const question = await cli(vague + '\n');
  assert.equal(question.status, 0, question.output);
  assert.match(question.output, /Shall I check/);
  assert.doesNotMatch(question.output, /Conversation|You ›|Hi demo-user|LEDGER_/);
  s.model('LEDGER_CHECK');
  const reply = await cli('Yes please');
  assert.equal(reply.status, 0, reply.output);
  assert.match(reply.output, /arranged|ingest/);
  assert.doesNotMatch(reply.output, /Shall I|Conversation|You ›|Pending|Keep an eye|LEDGER_/);
  assert.equal(s.calls.length, 2);
  assert.ok(s.records.has(dutyKey));
});

test('ordinary CLI conversation arms the configured check without a slash command', async (t) => {
  const { cli, s } = await terminal(t);
  const reply = await cli(
    'Tell me when the next Orders ingest finishes and check which field Ledger reads.\n/quit\n',
    []
  );
  assert.equal(reply.status, 0);
  assert.match(reply.output, /arranged|ingest/);
  assert.ok(s.records.has(dutyKey));
});

test('a full conversation cannot leave an unanswerable question on its final turn', async (t) => {
  const s = await setup(t);
  s.model('READ_ONLY');
  await s.ask('What is pending?');
  const first = namespace + '/Event/chat-' + s.conversation + '-';
  for (let i = 2; i <= 31; i++) {
    const row = structuredClone(s.records.get(first + '1')) as { metadata: { name: string } };
    row.metadata.name = 'chat-' + s.conversation + '-' + i;
    s.records.set(first + i, row);
  }
  s.model('LEDGER_CLARIFY');
  const reply = (await s.ask(vague)).json();
  assert.match(reply.history.at(-1).answer, /new conversation/);
  assert.doesNotMatch(reply.history.at(-1).answer, /Shall I/);
  assert.equal(s.records.has(dutyKey), false);
});

test('one-shot replies leave unseen intent notifications for the next arrival', async (t) => {
  const { cli, s } = await terminal(t);
  const id = 'review';
  Object.assign(s.store, {
    events: async (ns: string, reason: string) =>
      reason !== 'IntentOpened'
        ? []
        : [
            {
              apiVersion: 'iac.chthonios.org/v1',
              kind: 'Event',
              metadata: {
                name: 'open-' + id,
                namespace: ns,
                annotations: {
                  'context.chthonios.org/protocol': '1',
                  'context.chthonios.org/process': 'intent',
                  'context.chthonios.org/participants': [secretary.speaker],
                  'context.chthonios.org/intent': id,
                  'context.chthonios.org/transition': 'opened',
                },
              },
              spec: { reason: 'IntentOpened', note: 'Unseen release review' },
            },
          ],
  });
  s.model('READ_ONLY');
  const reply = await cli('What is pending?');
  assert.doesNotMatch(reply.output, /Unseen release review/);
  assert.match((await cli('', ['--hello'])).output, /Unseen release review/);
  assert.equal((await cli('', ['--hello'])).output, '');
});

test('one-shot yes follows the originating Codex thread when another terminal asks its own question', async (t) => {
  const { cli, s } = await terminal(t);
  s.model('LEDGER_CLARIFY');
  assert.match((await cli(vague)).output, /Shall I/);
  assert.match((await cli('Monitor Ledger.', ['--message'], 'codex-b')).output, /Shall I/);
  s.model('LEDGER_CHECK');
  await cli('Yes', ['--message'], 'codex-c');
  assert.equal(s.records.has(dutyKey), false);
  await cli('Yes');
  const duty = s.records.get(dutyKey) as { spec: { context: { request: string } } };
  assert.equal(duty.spec.context.request, vague);
});

test('one-shot reset and calls without a session cannot inherit a clarification', async (t) => {
  const { cli, s } = await terminal(t);
  for (const thread of ['codex-a', '']) {
    s.model('LEDGER_CLARIFY');
    assert.match((await cli(vague, ['--message'], thread)).output, /Shall I/);
    s.model('LEDGER_CHECK');
    const args = thread ? ['--message', '--new'] : ['--message'];
    assert.equal((await cli('yes', args, thread)).status, 0);
    assert.equal(s.records.has(dutyKey), false);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config, token, fixture, namespace } from './live-fixture.ts';
import { triggered, settings } from '../src/live/triggered.ts';
import { core, connect } from '../src/live/chthonios.ts';

const secretary = { persona: 'secretary', skill: 'briefing', speaker: 'craig' };
const noModel = () => assert.fail('arrival must not call a model');

test('directory login verifies the person on every request and never falls back to a demo key', async (t) => {
  let profile = { subject: 'craig', kind: 'person', stale: false };
  let status = 200;
  const seen: string[] = [];
  const directory = createServer((req, res) => {
    assert.equal(req.url, '/user/me');
    seen.push(req.headers.authorization!);
    res.writeHead(status, { location: '/redirect' });
    res.end(JSON.stringify(profile));
  });
  directory.listen(0, '127.0.0.1');
  await once(directory, 'listening');
  t.after(() => {
    directory.close();
  });
  const origin = 'http://127.0.0.1:' + (directory.address() as { port: number }).port;
  const options = settings.parse({ ...config, secretary: { ...secretary, directory: origin } });
  const { store, saved } = fixture();
  const server = await triggered(options, token, store, store, noModel, { store, token: '' });
  t.after(() => server.app.close());
  const chat = (key = 'personal') =>
    server.app.inject({
      method: 'POST',
      url: '/secretary',
      headers: { authorization: 'Bearer ' + key },
      payload: { action: 'hello' },
    });
  assert.equal((await chat(token)).statusCode, 401);
  assert.deepEqual(seen, []);
  assert.equal((await chat()).json().speaker, 'craig');
  profile.subject = 'other';
  assert.equal((await chat()).statusCode, 401);
  profile = { subject: 'craig', kind: 'service', stale: false };
  assert.equal((await chat()).statusCode, 401);
  profile = { subject: 'craig', kind: 'person', stale: true };
  assert.equal((await chat()).statusCode, 503);
  status = 403;
  assert.equal((await chat()).statusCode, 401);
  status = 302;
  assert.equal((await chat()).statusCode, 503);
  assert.deepEqual(seen, Array(6).fill('Bearer personal'));
  assert.doesNotMatch(JSON.stringify(saved), /personal/);
  for (const directory of [
    'bad',
    'ftp://remote.example',
    'https://example.com/?query',
    'https://user@remote.example',
  ]) {
    assert.equal(settings.safeParse({ ...config, secretary: { ...secretary, directory } }).success, false);
  }
  const internal = { ...secretary, directory: 'http://chthonios:8080' };
  assert.equal(settings.safeParse({ ...config, secretary: internal }).success, true);
});

test('the service URL may use plain HTTP on a protected network', () => {
  for (const url of ['http://chthonios:8080/iac', 'https://example.com/iac']) assert.doesNotThrow(() => connect(url));
  for (const url of ['ftp://chthonios/iac', 'http://user@chthonios/iac', 'http://chthonios/iac?query'])
    assert.throws(() => connect(url), /Invalid service URL/);
});

function intent(name: string, participants: string[], note: string, closed = false) {
  return {
    apiVersion: core,
    kind: 'Event',
    metadata: {
      namespace,
      name: (closed ? 'closed-' : 'open-') + name,
      annotations: {
        'context.chthonios.org/protocol': '1',
        'context.chthonios.org/process': 'intent',
        'context.chthonios.org/transition': closed ? 'closed' : 'opened',
        'context.chthonios.org/intent': name,
        'context.chthonios.org/participants': participants,
      },
    },
    spec: { reason: closed ? 'IntentClosed' : 'IntentOpened', note, time: 100 },
  };
}

test('arrival and status select only open work for the participant, with no transcript or model call', async (t) => {
  const { store, records } = fixture();
  const opened = [
    intent('unrelated', ['other'], 'Private other request'),
    intent('done', ['craig'], 'Done'),
    intent('release', ['other', 'craig'], 'Review the release notes'),
  ];
  const key = (id: string) => namespace + '/Event/closed-' + id;
  records.set(key('done'), intent('done', ['craig'], 'Done', true));
  let incomplete = false;
  Object.assign(store, {
    events: async (ns: string, reason: string) => {
      assert.equal(ns, namespace);
      if (reason === 'LedgerRequested') return [];
      assert.equal(reason, 'IntentOpened');
      if (incomplete) throw Error('timeout');
      return opened;
    },
  });
  const server = await triggered({ ...config, secretary }, token, store, store, noModel, {
    store,
    token: 'local',
  });
  t.after(() => server.app.close());
  const base = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const home = await mkdtemp(join(tmpdir(), 'arrival-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const cli = async (...args: string[]) =>
    (
      await promisify(execFile)(process.execPath, ['src/live/secretary-cli.ts', ...args], {
        env: { HOME: home, AGENT_URL: base, SECRETARY_TOKEN: 'local' },
      })
    ).stdout;
  const unrelated = intent('adjacent', ['craig'], 'Unrelated application');
  unrelated.metadata.annotations['context.chthonios.org/process'] = 'other';
  opened.unshift(unrelated);
  const out = await cli('--call', 'secretary');
  assert.match(out, /Review the release notes/);
  assert.doesNotMatch(out, /Private|Done|other|take care|leave|Unrelated/);
  assert.equal(await cli('--hello'), '');
  assert.match(await cli('--hello', '--scope', 'project'), /Review the release notes/);
  const dir = join(home, '.chthonios/agents/secretary');
  assert.doesNotMatch(
    await readFile(join(dir, (await readdir(dir))[0]!), 'utf8'),
    /Review the release notes|other/
  );
  records.set(key('release'), intent('different', ['craig'], 'Invalid closure', true));
  assert.match(await cli('--call', 'secretary'), /couldn’t check/);
  records.set(key('release'), intent('release', ['other', 'craig'], 'Closed', true));
  assert.equal(await cli('--hello'), '');
  assert.match(await cli('--call', 'the secretary'), /take care/);
  assert.match(await cli('--hello', '--scope', 'project'), /take my leave/);
  incomplete = true;
  assert.match(await cli('--call', 'secretary'), /couldn’t check/);
  assert.equal([...records.keys()].filter((k) => k.includes('/chat-')).length, 0);
});

test('indexed Event reads page past unrelated records and reject partial, duplicated or off-scope results', async (t) => {
  let mode = 'normal';
  const offsets: number[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://example.test');
    assert.equal(url.pathname, '/iac/namespaces/' + namespace + '/Event');
    assert.equal(url.searchParams.get('apiVersion'), core);
    assert.equal(url.searchParams.get('where'), 'reason=IntentOpened');
    assert.equal(req.headers.authorization, 'Bearer reader');
    const offset = Number(url.searchParams.get('offset'));
    offsets.push(offset);
    const row = intent(offset && mode !== 'duplicate' ? 'second' : 'first', ['craig'], 'Check release');
    if (mode === 'wrong') row.metadata.namespace = 'wrong';
    res.end(
      JSON.stringify({
        metadata: { count: mode === 'overflow' ? 129 : 2 },
        spec: { items: mode === 'short' ? [] : [row] },
      })
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
  });
  const client = connect(
    'http://127.0.0.1:' + (server.address() as { port: number }).port + '/iac',
    'Bearer reader'
  );
  const read = () => client.events!(namespace, 'IntentOpened');
  assert.equal((await read()).length, 2);
  assert.deepEqual(offsets, [0, 1]);
  for (mode of ['short', 'duplicate', 'wrong', 'overflow']) await assert.rejects(read());
});

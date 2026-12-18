// Live orientation rehearsal. Public records remain in a new local namespace.
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { connect, core } from '../../src/live/chthonios.ts';
import { settings, triggered } from '../../src/live/triggered.ts';

const base = 'http://127.0.0.1:8080/iac';
const namespace = 'context-arrival-' + randomUUID();
const directory = process.env.ARRIVAL_DIRECTORY || 'http://127.0.0.1:8080';
const credential = process.env.SECRETARY_TOKEN;
if (!credential || !/^http:\/\/127\.0\.0\.1:\d+$/.test(directory)) {
  throw Error('Supply a local user:self token and a loopback directory origin');
}
const config = settings.parse({
  base,
  namespace,
  event: 'arrival-example',
  statement: 'mapping',
  revision: '1',
  profile: 'unused',
  source: 'urn:ledger-demo',
  persona: 'ledger-demo-analyst',
  skill: 'ledger-demo-research',
  secretary: {
    directory,
    speaker: 'chthonios',
    persona: 'ledger-demo-secretary',
    skill: 'ledger-demo-briefing',
  },
});
const store = connect(base);
await store.create({ apiVersion: core, kind: 'Namespace', metadata: { name: namespace }, spec: {} });
console.log('Demo namespace', namespace);

async function record(id, participants, note, closed = false) {
  await store.create({
    apiVersion: core,
    kind: 'Event',
    metadata: {
      namespace,
      name: (closed ? 'closed-' : 'open-') + id,
      annotations: {
        'context.chthonios.org/protocol': '1',
        'context.chthonios.org/process': 'intent',
        'context.chthonios.org/transition': closed ? 'closed' : 'opened',
        'context.chthonios.org/intent': id,
        'context.chthonios.org/participants': participants,
      },
    },
    spec: {
      time: Date.now(),
      type: 'Normal',
      reason: closed ? 'IntentClosed' : 'IntentOpened',
      note,
      context: {},
    },
  });
}
const members = ['other', 'chthonios'];
await record('private', ['other'], 'Other example');
await record('release', members, 'Review the release notes');
const server = await triggered(
  config,
  randomUUID(),
  store,
  store,
  () => assert.fail('Unexpected model call'),
  { store, token: '' }
);
const home = await mkdtemp(join(tmpdir(), 'context-arrival-'));
try {
  const origin = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const cli = fileURLToPath(new URL('../../src/live/secretary-cli.ts', import.meta.url));
  const run = async (...args) => {
    const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args], {
      env: { HOME: home, SECRETARY_TOKEN: credential, AGENT_URL: origin },
    });
    if (stdout) console.log(stdout.trim());
    return stdout;
  };
  const opening = await run('--call', 'secretary');
  assert.match(opening, /Review the release notes/);
  assert.doesNotMatch(opening, /Other example|take care|leave/);
  assert.equal(await run('--hello'), '');
  await record('release', members, 'Review completed', true);
  assert.match(await run('--hello', '--scope', 'project'), /take my leave/);
  assert.equal(await run('--hello'), '');
  assert.match(await run('--call', 'the secretary'), /take care/);
  assert.equal(server.app.server.listening, true);
} finally {
  await server.app.close();
  await rm(home, { recursive: true, force: true });
}

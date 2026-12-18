import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { endpoint, submitted } from './live-http.ts';
import { triggered, settings } from '../src/live/triggered.ts';
import { loadItem, type Store } from '../src/live/chthonios.ts';
import { resolveProfile } from '../src/live/provider.ts';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const kit = 'kit.chthonios.org/v1';
const apiVersion = 'iac.chthonios.org/v1';
const namespace = 'ledger-demo';
const name = 'ingest-one';
const config = settings.parse({
  namespace,
  event: name,
  statement: 'mapping',
  revision: '7',
  persona: 'analyst',
  skill: 'research',
  source: 'urn:ledger-demo',
  profile: 'routine',
});
const token = 'sender-credential';
const headers = {
  authorization: 'Bearer ' + token,
  'ce-specversion': '1.0',
  'ce-id': 'one',
  'ce-source': config.source,
  'ce-type': 'org.chthonios.iac.v1.Event',
  'ce-verb': 'create',
  'content-type': 'application/json',
};
const annotations = {
  'context.chthonios.org/protocol': '1',
  'context.chthonios.org/process': 'ingest',
  'context.chthonios.org/transition': 'completed',
  'iac.chthonios.org/revision': 1,
};
const payload = {
  apiVersion,
  kind: 'Event',
  metadata: { namespace, name, annotations },
  spec: { reason: 'IngestCompleted', context: { statement: 'mapping', revision: '7' } },
};

function fixture() {
  const records = new Map<string, unknown>();
  const saved: unknown[] = [];
  const store: Store = {
    async get(ns, kind, key) {
      return records.get([ns, kind, key].join('/'));
    },
    async document(key) {
      return String(records.get(key));
    },
    async create(record) {
      saved.push(record);
      records.set(namespace + '/Event/result-' + name, record);
    },
  };
  function add(item: string, kind: string, main: string) {
    const text = 'Hosted ' + item;
    const files = [{ path: main, sha256: sha(text) }];
    const contentHash = sha(JSON.stringify({ description: item, files, main }));
    const version = item + '-' + contentHash.slice(0, 12);
    const document = version + '--' + main;
    const ref = (kind: string, name: string) => ({ apiVersion: kit, namespace: 'context-kit', kind, name });
    const put = (kind: string, name: string, spec: object) =>
      records.set('context-kit/' + kind + '/' + name, {
        apiVersion: kit,
        kind,
        metadata: { name, namespace: 'context-kit' },
        spec,
      });
    put(kind, item, {});
    put('Release', item, { kit: { releases: ref('Version', version) } });
    put('Version', version, {
      dcterms: { description: { value: item }, isVersionOf: ref(kind, item) },
      kit: { main, contentHash, manifest: JSON.stringify({ files: [{ ...files[0], document }] }) },
    });
    records.set(document, text);
    return document;
  }
  const doc = add('analyst', 'PersonaProfile', 'PERSONA.md');
  add('research', 'Skill', 'SKILL.md');
  records.set(namespace + '/Event/' + name, payload);
  records.set(namespace + '/Statement/mapping', {
    apiVersion: 'context.chthonios.org/v1',
    kind: 'Statement',
    metadata: {
      namespace,
      name: 'mapping',
      annotations: {
        'iac.chthonios.org/revision': 7,
        'context.chthonios.org/evidence': 'const ledgerId = order.orderNumber',
      },
    },
    spec: { object: { value: 'mapping' } },
  });
  return { records, store, saved, doc };
}

test('missing release and tampered kit doc fail before listening', async () => {
  const { records, store, doc } = fixture();
  records.set(doc, 'changed');
  await assert.rejects(loadItem(store, 'PersonaProfile', 'analyst'));
  records.delete('context-kit/Release/analyst');
  await assert.rejects(loadItem(store, 'PersonaProfile', 'analyst'));
});

test('authenticated 202, unrelated event ignored, resume once with hosted kit and pinned evidence', async (t) => {
  const { store, saved } = fixture();
  const { calls, routine } = await endpoint(t, (call) =>
    JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [submitted(call).ref] })
  );
  const server = await triggered(config, token, store, store, (id) =>
    resolveProfile(routine, { ROUTINE_KEY: 'test' }, id)
  );
  t.after(() => server.app.close());
  const post = (body: object, auth = headers.authorization) =>
    server.app.inject({
      method: 'POST',
      url: '/events',
      headers: { ...headers, authorization: auth },
      payload: body,
    });
  assert.equal((await post(payload, 'wrong')).statusCode, 401);
  assert.equal((await post({ ...payload, metadata: { ...payload.metadata, annotations: {} } })).statusCode, 202);
  assert.equal(calls.length, 0);
  const accepted = await post(payload);
  assert.equal(accepted.statusCode, 202);
  assert.equal(accepted.body, '');
  await post(payload);
  await server.idle();
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.body, /Hosted analyst/);
  assert.match(calls[0]!.body, /Hosted research/);
  assert.match(calls[0]!.body, /orderNumber/);
  assert.equal(submitted(calls[0]!).ref.revision, '7');
  assert.equal(saved.length, 1);
  assert.match(JSON.stringify(saved[0]), /AnalystCompleted/);
});

test('revision drift stores a failure without calling the model', async (t) => {
  const { store, saved } = fixture();
  const old = (await store.get(namespace, 'Statement', 'mapping')) as {
    metadata: { annotations: Record<string, number> };
  };
  old.metadata.annotations['iac.chthonios.org/revision'] = 8;
  const server = await triggered(config, token, store, store, () => assert.fail('model called'));
  t.after(() => server.app.close());
  await server.app.inject({ method: 'POST', url: '/events', headers, payload });
  await server.idle();
  assert.match(JSON.stringify(saved), /AnalystFailed/);
  assert.match(JSON.stringify(saved), /revision/i);
});

test('only the assigned mapping and revision can resume, including when the stored event disagrees', async (t) => {
  const { store, saved, records } = fixture();
  const server = await triggered(config, token, store, store, () => assert.fail('model called'));
  t.after(() => server.app.close());
  const wrong = { ...payload, spec: { ...payload.spec, context: { statement: 'other', revision: '7' } } };
  await server.app.inject({ method: 'POST', url: '/events', headers, payload: wrong });
  await server.idle();
  assert.equal(saved.length, 0);
  records.set(namespace + '/Event/' + name, wrong);
  await server.app.inject({ method: 'POST', url: '/events', headers, payload });
  await server.idle();
  assert.equal(saved.length, 1);
  assert.match(JSON.stringify(saved), /event verification/);
});

test('a stored result prevents a second charge on startup', async (t) => {
  const { store, saved, records } = fixture();
  records.set(namespace + '/Event/result-' + name, { spec: { reason: 'AnalystCompleted' } });
  const server = await triggered(config, token, store, store, () => assert.fail('model called'));
  t.after(() => server.app.close());
  await server.app.inject({ method: 'POST', url: '/events', headers, payload });
  await server.idle();
  assert.equal(saved.length, 0);
  const health = (await server.app.inject({ method: 'GET', url: '/health' })).json();
  assert.equal(health.counts.attempts, 0);
  assert.equal(health.state, 'recorded');
});

test('a missing write-back is visible in health', async (t) => {
  const { store, records } = fixture();
  records.delete(namespace + '/Statement/mapping');
  store.create = async () => {};
  const server = await triggered(config, token, store, store, () => assert.fail('model called'));
  t.after(() => server.app.close());
  await server.app.inject({ method: 'POST', url: '/events', headers, payload });
  await server.idle();
  assert.equal((await server.app.inject({ method: 'GET', url: '/health' })).json().state, 'write-failed');
});

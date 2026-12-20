import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endpoint, submitted } from './live-http.ts';
import { settings, triggered } from '../src/live/triggered.ts';
import { connect, loadItem } from '../src/live/chthonios.ts';
import { resolveProfile } from '../src/live/provider.ts';

import { config, token, headers, payload, fixture, namespace, name } from './live-fixture.ts';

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

test('the server takes Events from Chthonios and offers clients no other way in', async (t) => {
  const { store } = fixture();
  const server = await triggered(config, token, store, store, () => assert.fail('model called'));
  t.after(() => server.app.close());
  const routes = server.app.printRoutes({ commonPrefix: false }).match(/\/\S+ \(.*\)/g);
  assert.deepEqual(routes?.sort(), ['/events (POST)', '/health (GET, HEAD)']);
  const secretary = { speaker: 'craig', persona: 'secretary', skill: 'briefing' };
  assert.equal(settings.safeParse({ ...config, secretary }).success, false);
});

test('the service URL may use plain HTTP on a protected network', () => {
  for (const url of ['http://chthonios:8080/iac', 'https://example.com/iac']) assert.doesNotThrow(() => connect(url));
  for (const url of ['ftp://chthonios/iac', 'http://user@chthonios/iac', 'http://chthonios/iac?query'])
    assert.throws(() => connect(url), /Invalid service URL/);
});

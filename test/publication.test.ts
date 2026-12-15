import assert from 'node:assert/strict';
import test from 'node:test';
import { InputError, nativeType, readPublication } from '../src/dispatch/publication.ts';
import { publication, sample, source } from './dispatch-fixture.ts';

const { rawHeaders, body, verify } = sample();
const required = rawHeaders.slice(0, rawHeaders.indexOf('ce-cid'));
const review = 'org.chthonios.context.evidence.review';
const resource = JSON.parse(body.toString());
const json = (value: unknown) => Buffer.from(JSON.stringify(value));

function change(headers: string[], name: string, value?: string) {
  const index = headers.indexOf(name);
  assert.ok(index >= 0);
  return headers.toSpliced(index, 2, ...value === undefined ? [] : [name, value]);
}

function reject(status: number, headers = required, bytes: Uint8Array = body, check = verify) {
  assert.throws(() => readPublication(headers, bytes, check), error =>
    error instanceof InputError && error.status === status && !error.message.includes('private'));
}

test('raw Event and broker delivery agree', () => {
  const event = publication();
  assert.equal(event.type, 'org.chthonios.iac.v1.Event');
  assert.deepEqual(event.resource, resource);
  const broker = readPublication([...required, 'x-private', 'private'], body, verify);
  assert.deepEqual(broker, {
    context: 'orders', source: 'urn:chthonios:orders', id: '7f45dd62-6854-4c4a-9247-79df9894bc91',
    type: 'org.chthonios.iac.v1.Event', verb: 'create', resource,
  });
  assert.deepEqual(event, {
    ...broker, correlation: '43df9687-aca3-4c1a-b699-4a49ba74dc34', timestamp: 1797379200000,
  });
  assert.equal(nativeType('context.chthonios.org/v1', 'Statement'), 'org.chthonios.context.v1.Statement');
});

test('explicit reviews have their own identity and may carry only one correlation alias', () => {
  const headers = change(change(change(required, 'ce-type', review), 'ce-id', 'new'), 'ce-verb', 'review');
  const event = readPublication([...headers, 'x-chth-causation-id', 'original',
    'x-chth-correlation-id', 'shared', 'x-chth-iac-event-resource-id', 'opaque'], body, verify);
  assert.deepEqual([event.type, event.id, event.verb, event.cause, event.correlation, event.resourceId],
    [review, 'new', 'review', 'original', 'shared', 'opaque']);
  reject(400, [...headers, 'x-chth-causation-id', 'new']);
});

test('only one authenticated source and its permitted, disjoint publication types apply', () => {
  reject(401, change(required, 'Authorization'));
  reject(401, change(required, 'Authorization', 'private'));
  reject(401, required, body, () => { throw Error('private'); });
  reject(403, change(required, 'ce-source', 'urn:other'));
  reject(403, required, body, () => [source(), source()]);
  for (const type of ['unknown', 'constructor', 'org.chthonios.context.v1.Statement']) {
    reject(403, change(required, 'ce-type', type));
  }
  reject(403, required, body, () => [{ ...source(), native: [] }]);
  const pair = { apiVersion: resource.apiVersion, kind: 'Event' };
  reject(403, required, body, () => [{ ...source(), workflows: { 'org.chthonios.iac.v1.Event': [pair] } }]);
  reject(403, change(required, 'ce-type', review), body, () => [{
    ...source(), workflows: { [review]: [{ ...pair, kind: 'Namespace' }] },
  }]);
});

test('reject missing, repeated and conflicting contract headers before merging', () => {
  for (const name of ['ce-specversion', 'ce-source', 'ce-type', 'ce-id', 'ce-verb']) {
    reject(400, change(required, name));
    reject(400, change(required, name, ' '));
  }
  for (let i = 0; i < rawHeaders.length; i += 2) {
    reject(400, [...rawHeaders, rawHeaders[i]!.toUpperCase(), rawHeaders[i + 1]!]);
  }
  for (const name of ['ce-specversion', 'ce-cid', 'x-chth-correlation-id',
    ...['id', 'kind', 'api-version', 'namespace', 'name', 'verb', 'timestamp'].map(k => 'x-chth-iac-event-' + k)]) {
    reject(400, change(rawHeaders, name, 'private'));
  }
  reject(400, [...required, 'x-chth-iac-event-resource-id', 'other'], json({ ...resource, id: 'opaque' }));
});

test('scope follows the exact body kind in the source catalogue', () => {
  const headers = change(required, 'ce-type', 'org.chthonios.iac.v1.Namespace');
  const global = { ...resource, kind: 'Namespace', metadata: { name: 'orders' } };
  assert.deepEqual(readPublication(headers, json(global), verify).resource, global);
  reject(400, headers, json({ ...global, metadata: resource.metadata }));
  reject(400, required, json({ ...resource, metadata: global.metadata }));
  for (const invalid of [{ apiVersion: '' }, { kind: null }, { metadata: [] },
    { metadata: { name: ' ', namespace: 'orders' } }, { metadata: { name: 'a', namespace: '' } }]) {
    reject(400, required, json({ ...resource, ...invalid }));
  }
});

test('require one unwrapped UTF-8 JSON object with unique decoded keys at every depth', () => {
  const utf = change(required, 'Content-Type', 'Application/JSON; charset=UTF-8');
  assert.deepEqual(readPublication(utf, body, verify).resource, resource);
  for (const type of [undefined, 'text/plain', 'application/json;charset=ascii']) {
    reject(415, change(required, 'Content-Type', type));
  }
  const badBytes = Buffer.from(body);
  badBytes[body.indexOf('Completed ingestion')] = 255;
  for (const bad of [badBytes, json([resource]), json({ data: resource }), json(body.toString()),
    Buffer.from('private'), Buffer.from(body.toString().replace('"note":', '"n\\u006fte":"private","note":'))]) {
    reject(400, required, bad);
  }
});

test('a broker preserves an opaque JSON resource ID and malformed IDs reject the publication', () => {
  for (const headers of [required, [...required, 'x-chth-iac-event-resource-id', '001']]) {
    assert.equal(readPublication(headers, json({ ...resource, id: '001' }), verify).resourceId, '001');
    for (const id of [null, false, 1, {}, ['001'], '', ' ', '\ud800']) {
      reject(400, headers, json({ ...resource, id }));
    }
  }
});

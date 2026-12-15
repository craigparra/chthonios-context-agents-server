import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';
import { eventApp } from '../src/dispatch/http.ts';
import { sample } from './dispatch-fixture.ts';

function post(url: string, raw: string[], data: Buffer, chunked = false) {
  const framing = chunked ? ['Transfer-Encoding', 'chunked'] : ['Content-Length', String(data.length)];
  return new Promise<{ statusCode: number | undefined; body: string }>((resolve, reject) => {
    const headers = ['Host', '127.0.0.1', ...raw, ...framing];
    const req = request(url + '/events', { method: 'POST', headers }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', part => { body += part; });
      res.on('error', reject);
      res.on('end', () => resolve({ statusCode: res.statusCode, body }));
    });
    req.on('error', reject);
    if (chunked) req.write(data.subarray(0, -1));
    req.end(chunked ? data.subarray(-1) : data);
  });
}

test('POST acknowledges while routing is blocked and when capacity drops the next publication', async t => {
  const { rawHeaders, body, verify } = sample();
  const barrier = Promise.withResolvers<void>();
  let work: Promise<void> | undefined;
  let workCompleted = false;
  let dropped = 0;
  const app = eventApp(verify, {
    accept(event) {
      if (work) { dropped++; return; }
      work = barrier.promise.then(() => {
        assert.deepEqual(event.resource, JSON.parse(body.toString()));
        workCompleted = true;
      });
    },
    invalid: assert.fail,
  }, body.length);
  t.after(async () => { barrier.resolve(); await app.close(); });
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  const response = await post(url, rawHeaders, body);
  assert.deepEqual([response.statusCode, response.body, workCompleted], [202, '', false]);
  assert.ok(work);
  const droppedResponse = await post(url, rawHeaders.with(3, 'application/json; charset=UTF-8'), body, true);
  assert.equal(droppedResponse.statusCode, 202);
  assert.equal(dropped, 1);
  barrier.resolve();
  await work;
  assert.ok(workCompleted);
});

test('invalid requests are counted once, never dispatched and return no private diagnostics', async t => {
  const { rawHeaders: raw, body, verify } = sample();
  let invalidDispatches = 0;
  let invalid = 0;
  const app = eventApp(verify, {
    accept() { invalidDispatches++; },
    invalid() { invalid++; },
  }, body.length);
  t.after(() => app.close());
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  const oversized = Buffer.concat([body, Buffer.from(' ')]);
  const duplicate = Buffer.from(body.toString().replace('Completed ingestion of the Orders corpus.', 'private note')
    .replace('"kind"', '"k\\u0069nd":"Event","kind"'));
  const cases: [string[], Buffer?, boolean?][] = [
    [[...raw, 'Ce-Id', 'selector-secret']],
    [raw.slice(2)],
    [raw.with(raw.indexOf('ce-source') + 1, 'urn:selector-secret')],
    [raw, oversized],
    [raw, oversized, true],
    [raw.with(3, 'application/cloudevents+json')],
    [raw.with(3, 'application/json; charset=latin1')],
    [raw.toSpliced(2, 2)],
    [[...raw, 'CONTENT-TYPE', 'application/json']],
    [[...raw, 'authorization', 'Bearer synthetic']],
    [raw.with(raw.indexOf('x-chth-iac-event-timestamp') + 1, '9007199254740992')],
    [raw, duplicate],
    [[...raw, ...Array<string>(2000).fill('x').flatMap(x => [x, x]), 'CE-ID', 'selector-secret']],
  ];
  const responses = [];
  for (const [headers, data = body, chunked] of cases) {
    responses.push(await post(url, headers, data, chunked));
    assert.equal(invalid, responses.length);
  }
  const statuses = responses.map(r => r.statusCode);
  assert.deepEqual(statuses.slice(0, 6), [400, 401, 403, 413, 413, 415]);
  assert.deepEqual(statuses.slice(6), [415, 415, 400, 400, 400, 400, 400]);
  assert.equal(invalidDispatches, 0);
  assert.doesNotMatch(JSON.stringify(responses), /Bearer |private note|selector-secret/);
  assert.ok(responses.every(r => r.body === ''));
});

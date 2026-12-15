import assert from 'node:assert/strict';
import test from 'node:test';
import { contextOps } from '../src/execution/context.ts';
import { runLoop } from '../src/execution/loop.ts';
import {
  childChannel, parentChannel, parseDecision, parseFrame, type Initial, type Response,
} from '../src/execution/protocol.ts';
import { started } from './execution-fixture.ts';

async function setup() {
  const { service, handle, mapping7, skill } = await started();
  const { projection } = await contextOps(service, new AbortController().signal).assemble(handle);
  const initial: Initial = { projection, messageBytes: 65536 };
  return { initial, skill, mapping7 };
}
const ok = (text: string): Response => ({ kind: 'ok', text });
const generation = (decision: object) => ok(JSON.stringify(decision));
const end = { kind: 'end' } as const;
const turn = { kind: 'turn' } as const;
const change = { kind: 'switch', model: 'local', reason: 'restricted mapping' } as const;
const frame = (seq: number, body: object, channel = 'private') => JSON.stringify({ channel, seq, body });

test('skill, read and forced reselection run serially before answering', async () => {
  const { initial, skill, mapping7 } = await setup();
  const answer = { kind: 'answer', answer: 'Yes', evidence: [mapping7] };
  const replies: Response[] = [
    generation({ kind: 'loadSkill', ref: skill }), ok('cite exact revisions'),
    generation({ kind: 'read', tool: 'readMapping', ref: mapping7 }), ok('Ledger reads order number'),
    { kind: 'reselect' }, { kind: 'ok', model: 'local' }, generation(answer), end,
  ];
  const parent = parentChannel('private', initial);
  const child = childChannel(parent.init());
  const requests: string[] = [];
  let outstanding = 0, maxOutstanding = 0;
  await runLoop(child.initial, async request => {
    maxOutstanding = Math.max(maxOutstanding, ++outstanding);
    await Promise.resolve();
    const received = parent.receive(child.request(request));
    requests.push(received.kind);
    if (received.kind === 'switch') assert.deepEqual(received, { kind: 'switch', automatic: true });
    if (received.kind === 'answer') assert.deepEqual(received, answer);
    outstanding--;
    return child.receive(parent.reply(replies.shift()!));
  });
  assert.deepEqual(requests, ['turn','loadSkill','turn','read','turn','switch','turn','answer']);
  assert.equal(maxOutstanding, 1);
});

test('explicit change selects the requested model but never violates fixed trial settings', async () => {
  const { initial } = await setup();
  let current = 'standard';
  const explicitSwitchModels: string[] = [];
  await runLoop(initial, async request => {
    if (request.kind === 'turn') {
      explicitSwitchModels.push(current);
      return current === 'standard' ? generation(change) : generation({ kind: 'stop', reason: 'done' });
    }
    if (request.kind === 'stop') return end;
    assert(request.kind === 'switch' && 'model' in request);
    current = request.model;
    return { kind: 'ok', model: current };
  });
  assert.deepEqual(explicitSwitchModels, ['standard', 'local']);
  for (const response of [generation(change), { kind: 'reselect' } as const]) {
    let forbiddenSwitchCalls = 0;
    const fixed = { ...initial, fixedModel: 'standard' };
    await assert.rejects(runLoop(fixed, async request => {
      if (request.kind === 'turn') return response;
      forbiddenSwitchCalls++;
      return end;
    }));
    assert.equal(forbiddenSwitchCalls, 0);
    const parent = parentChannel('private', fixed);
    parent.init();
    parent.receive(frame(1, turn));
    assert.throws(() => parent.reply(response));
  }
});

test('reject ambiguous decisions, missing pins, extra fields and long reasons', async () => {
  const { mapping7 } = await setup();
  const read = { kind: 'read', tool: 'readMapping', ref: mapping7 };
  const mixedAnswer = JSON.stringify({ ...read, answer: 'no', evidence: [mapping7] });
  assert.throws(() => parseDecision(mixedAnswer));
  for (const text of [
    '{', '{"kind":"turn","kind":"stop","reason":"done"}', JSON.stringify([read, read]),
    JSON.stringify({ ...read, principal: 'other' }), JSON.stringify({ ...read, ref: { ...mapping7, context: '' } }),
    JSON.stringify({ kind: 'answer', answer: 'yes', evidence: [] }),
    JSON.stringify({ kind: 'switch', automatic: true }), JSON.stringify({ ...change, reason: 'x'.repeat(257) }),
    JSON.stringify({ ...change, model: '' }), JSON.stringify({ kind: 'shell' }),
  ]) assert.throws(() => parseDecision(text));
});

test('frames enforce exact shapes and UTF-8 byte caps', () => {
  const unicode = frame(1, ok('→'));
  const limit = Buffer.byteLength(unicode) - 1;
  assert.deepEqual(parseFrame(unicode, limit + 1).body, ok('→'));
  const invalidFrames = [unicode, null, '{', frame(1, { ...turn, x: 1 }), frame(-1, turn),
    frame(1, { kind: 'x' }), frame(1, turn, ''), frame(1.1, turn), frame(1, { kind: 'ok' })];
  for (const raw of invalidFrames) assert.throws(() => parseFrame(raw, limit));
});

test('reject wrong channel, skips, concurrent requests, duplicates and unsolicited replies', async () => {
  const { initial } = await setup();
  const parent = parentChannel('private', initial);
  const child = childChannel(parent.init());
  assert.throws(() => child.receive(frame(1, end)));
  assert.throws(() => parent.receive(frame(1, turn, 'other')));
  assert.throws(() => parent.receive(frame(2, turn)));
  parent.receive(child.request(turn));
  assert.throws(() => child.request(turn));
  assert.throws(() => child.receive(frame(2, end)));
  assert.throws(() => child.receive(frame(1, end, 'other')));
  assert.throws(() => parent.receive(frame(2, change)));
  assert.throws(() => parent.receive(frame(1, turn)));
  child.receive(parent.reply(generation(change)));
  assert.throws(() => child.receive(frame(1, end)));
  assert.throws(() => parent.receive(frame(2, { ...change, model: 'other' })));
  assert.throws(() => parent.receive(frame(2, turn)));
  const action = child.request(change);
  parent.receive(action);
  child.receive(parent.reply({ kind: 'ok', model: 'local' }));
  let repeatedActions = 0;
  assert.throws(() => { parent.receive(action); repeatedActions++; });
  assert.equal(repeatedActions, 0);
});

test('cancel closes both sides while awaiting a reply or between requests', async () => {
  const { initial } = await setup();
  for (const stage of ['init', 'pending', 'answered']) {
    const parent = parentChannel('private', initial);
    const child = childChannel(parent.init());
    if (stage !== 'init') parent.receive(child.request(turn));
    if (stage === 'answered') child.receive(parent.reply(generation(change)));
    assert.deepEqual(child.receive(parent.cancel()), { kind: 'cancel' });
    assert.throws(() => child.request(turn));
    assert.throws(() => parent.reply(end));
    assert.throws(() => parent.receive(frame(2, change)));
  }
});

test('terminal and invalid responses never provoke a retry', async () => {
  const { initial } = await setup();
  for (const response of [end, { kind: 'cancel' }, ok('{'), { kind: 'ok', model: 'local' }] as const) {
    let calls = 0;
    const run = runLoop(initial, async () => { calls++; return response; });
    if (response.kind === 'ok') await assert.rejects(run);
    else await run;
    assert.equal(calls, 1);
  }
});

test('initial projection and subsequent messages stay within the same channel cap', async () => {
  const { initial, skill } = await setup();
  assert.throws(() => parentChannel('private', { ...initial, messageBytes: 10 }).init());
  assert.throws(() => childChannel(frame(1, { kind: 'init', initial })));
  assert.throws(() => childChannel(frame(0, { kind: 'init', initial: { ...initial, credentials: 'private' } })));
  const parent = parentChannel('private', initial);
  const child = childChannel(parent.init());
  parent.receive(child.request(turn));
  const decision = { kind: 'describeSkill', ref: skill } as const;
  child.receive(parent.reply(generation(decision)));
  assert.throws(() => parent.receive(frame(2, { ...decision, ref: { ...skill, revision: '2' } })));
  parent.receive(child.request(decision));
  assert.throws(() => parent.reply(ok('→'.repeat(initial.messageBytes))));
  assert.throws(() => parent.reply({ kind: 'reselect' }));
  assert.deepEqual(child.receive(parent.reply(end)), end);
  assert.throws(() => child.request(turn));
});

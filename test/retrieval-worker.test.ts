import assert from 'node:assert/strict';
import test from 'node:test';
import { executor, type Dependencies } from '../src/execution/execute.ts';
import { modelAdapter } from '../src/execution/model.ts';
import { childChannel, parentChannel, parseDecision, parseFrame } from '../src/execution/protocol.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import type { ResourceRef } from '../src/execution/terms.ts';
import type { Packet } from '../src/retrieval/session.ts';
import { scenario } from './execution-fixture.ts';
import { recollection } from './retrieval-memory.ts';
import { orders } from './retrieval-fixture.ts';
import { reviewOrders } from './retrieval-orders.ts';
import { ScopeStore } from './retrieval-scopes.ts';
import { RetrievalService } from './retrieval-service.ts';
import { configure } from './retrieval-session.ts';
import { byTurn } from './scripted-model.ts';

const uniquePassage = 'Earlier migration → retained the alias';
const recall = (command: object) => ({ kind: 'recall', command });
const packet = (prompt: string): Packet => JSON.parse(prompt).context.recall;
const open = (prompt: string, level = 'source') => recall({ kind: 'open', offer: packet(prompt).offers[0]!.id, level });
const answer = (ref: ResourceRef) => ({ kind: 'answer', answer: 'See the historical finding.', evidence: [ref] });

async function fixture(text = uniquePassage) {
  const { service, run, plan, toSecretariat } = await reviewOrders();
  const request = run('first');
  const reader = { ...toSecretariat, purpose: 'review' };
  const target = orders().pins.mapping7;
  const { entry, receipt, dependencies } = await recollection(service, target, text, 'Harmless.', 'Earlier migration');
  service.authoriseRead(reader, receipt);
  const basis = new ScopeStore().snapshot('visible');
  const seed = service.seedRecall.bind(service);
  service.seedRecall = (handle, row) => seed(handle, { ...row, synopsis: { basis, dependencies } });
  configure(service, request, plan, [{ entry, target, reason: 'Earlier migration' }], { basis });
  service.seedRequirement({ id: 'alias', revision: '1', duty: orders().pins.duty, responsible: request.appointment,
    basis, material: target, level: 'source', operation: 'recommend', purpose: 'review', assurance: 'inspection' });
  const prompts: string[] = [];
  async function start(steps: readonly object[], options: Partial<Dependencies> = {}) {
    const provider = byTurn(steps, prompt => prompts.push(prompt));
    const result = await executor({ service, retrieval: service, model: modelAdapter(() => provider),
      now: () => service.policy.now(), ...options }).run(request);
    assert.equal(result.kind, 'finished');
    return result.snapshot;
  }
  return { start, service, request, prompts, revoke: () => service.allowPin(reader, target, 'read', false) };
}

test('Releasing history keeps the next worker turn in sequence', async () => {
  const { start, prompts, service, request } = await fixture();
  const seenTurns: number[] = [];
  let ref: ResourceRef;
  const snapshot = await start([
    (prompt: string) => { seenTurns.push(1); return open(prompt); },
    (prompt: string) => {
      seenTurns.push(2);
      ref = packet(prompt).active[0]!.ref;
      const proof = { requirement: 'alias', revision: '1', reference: ref, citations: [ref], level: 'source',
        observation: 'Alias retained', significance: 'Compatible', passage: uniquePassage };
      return recall({ kind: 'proof', items: [proof, { ...proof, requirement: 'unknown' }] });
    },
    () => { seenTurns.push(3); return recall({ kind: 'release', ref }); },
    () => { seenTurns.push(4); return answer(ref); },
  ]);
  assert.equal(snapshot.status, 'succeeded');
  const lastPrompt = prompts.at(-1)!;
  assert.deepEqual(seenTurns, [1,2,3,4])
  assert.ok(!lastPrompt.includes(uniquePassage))
  assert.ok(JSON.parse(prompts[2]!).history.some((d: string) => d.includes(uniquePassage)));
  assert.deepEqual(packet(prompts[2]!).assessments, [{ satisfied: true }, { satisfied: false }]);
  assert.deepEqual(JSON.parse(lastPrompt).history, []);
  assert.equal(service.assessments(request).length, 1);
  assert.equal(snapshot.finish?.charged, 8);
  assert.ok(!JSON.stringify(snapshot).includes(uniquePassage));
});

test('The complete provider prompt including a multibyte source fits exactly or is withheld', async () => {
  async function measure(text: string) {
    const { service, start, request, prompts } = await fixture(text);
    const snapshot = await start([open, (p: string) => answer(packet(p).active[0]!.ref)]);
    const row = snapshot.actions.find(a => a.reason === 'open')!;
    if (prompts.length === 1) {
      assert.equal(row.acquired, undefined);
      assert.equal(row.delivered, undefined);
    } else {
      assert.deepEqual(row.delivered, [packet(prompts[1]!).active[0]!.ref]);
      assert.equal(snapshot.status, 'succeeded');
    }
    return { delivered: prompts.length === 2, shortage: service.retrievalShortfalls(request)[0] };
  }
  const overflow = await measure(uniquePassage + 'a'.repeat(32768));
  assert.equal(overflow.shortage?.missing, 'bytes');
  const exact = uniquePassage + 'a'.repeat(32768 - overflow.shortage!.increase);
  const atLimit = (await measure(exact)).delivered;
  const extra = await measure(exact + 'a');
  const oneOver = extra.delivered;
  assert.deepEqual([atLimit, oneOver], [true,false])
  assert.equal(extra.shortage?.increase, 1);
  // At the limit there is no space to retain even the release decision.
  const { start, prompts } = await fixture(exact);
  let ref: ResourceRef;
  const snapshot = await start([open, (p: string) => {
    ref = packet(p).active[0]!.ref;
    return recall({ kind: 'release', ref });
  }, () => answer(ref)]);
  assert.equal(snapshot.status, 'succeeded');
  assert.ok(!prompts[2]!.includes(uniquePassage));
});

test('No acknowledgement on loss of the initial packet or a disclosure reply', async t => {
  for (const kind of ['init', 'recall']) {
    const { start, prompts } = await fixture();
    const snapshot = await start([open], { launcher() {
      const child = launchWorker();
      const send = child.send.bind(child);
      t.mock.method(child, 'send', (...args: Parameters<typeof send>) => {
        if (JSON.parse(String(args[0])).body.kind !== kind) return send(...args);
        child.disconnect();
        return false;
      });
      return child;
    } });
    assert.equal(snapshot.status, 'failed');
    const row = snapshot.actions.find(a => a.reason === (kind === 'init' ? 'account' : 'open'));
    assert.equal(row?.acquired?.length, 1);
    assert.equal(row?.delivered, undefined);
    assert.equal(prompts.length, kind === 'init' ? 0 : 1);
  }
});

test('Unavailable operations and forged offers grant no access', async () => {
  let unauthorisedCalls = 0;
  const service = new RetrievalService();
  const { request, mapping7 } = await scenario({ service, terms: { retrieval: true } });
  service.retrieval = () => { unauthorisedCalls++; throw Error('disabled'); };
  const prompts: string[] = [];
  const provider = byTurn([{ kind: 'read', tool: 'readMapping', ref: mapping7 }, answer(mapping7)], p => prompts.push(p));
  const result = await executor({ service, retrieval: service, now: () => 1, model: modelAdapter(() => provider) }).run(request);
  assert.equal(result.kind, 'finished');
  assert.equal(result.snapshot.status, 'succeeded');
  assert.ok(prompts.every(p => !packet(p)));
  const f = await fixture();
  f.service.open = () => { unauthorisedCalls++; throw Error('forged'); };
  await f.start([recall({ kind: 'open', offer: 'forged', level: 'source' })]);
  assert.equal(unauthorisedCalls, 0)
});

test('A synopsis cannot establish source inspection or deliver its underlying resource', async () => {
  const { start, prompts } = await fixture();
  const snapshot = await start([
    (p: string) => open(p, 'synopsis'),
    (p: string) => {
      const reference = packet(p).active[0]!.ref;
      return recall({ kind: 'proof', items: [{ requirement: 'alias', revision: '1', reference, level: 'source',
        citations: [reference], passage: 'Harmless.', observation: 'alias', significance: 'compatibility' }] });
    },
    answer({ context: 'orders', namespace: 'orders', apiVersion: 'context.chthonios.org/v1',
      kind: 'Mapping', name: 'ledger', revision: '7' }),
  ]);
  const synopsisAsSource = packet(prompts[2]!).assessments[0]!.satisfied;
  assert.equal(synopsisAsSource, false)
  assert.equal(snapshot.status, 'failed');
  assert.ok(!prompts.join('').includes(uniquePassage));
});

test('Recheck location and access before generation, disclosure and finish', async () => {
  for (const when of ['location', 'model', 'release', 'answer']) {
    const { start, prompts, service, revoke } = await fixture();
    const validate = service.validateInputs.bind(service);
    if (when === 'location') service.validateInputs = handle =>
      ({ ...validate(handle), locations: prompts.length ? ['elsewhere'] : ['AU'] });
    const begin = service.begin.bind(service);
    service.begin = (handle, action) => {
      const ticket = begin(handle, action);
      if (when === 'model' && action.kind === 'model' && prompts.length) revoke();
      if (when === 'release' && action.reason === 'open') queueMicrotask(revoke);
      return ticket;
    };
    const snapshot = await start([open, (p: string) => {
      if (when === 'answer') revoke();
      return answer(packet(p).active[0]!.ref);
    }]);
    assert.equal(snapshot.status, 'failed');
    assert.equal(prompts.length, when === 'answer' ? 2 : 1);
    if (when === 'release') assert.equal(snapshot.actions.find(a => a.reason === 'open')?.delivered, undefined);
  }
});

test('Malformed recall decisions and replies are rejected', () => {
  const { identity, ...reference } = orders().pins.plan;
  const proof = { requirement: 'alias', revision: '1', reference, citations: [], level: 'source' };
  const items = Array.from({ length: 8 }, (_, i) => ({ ...proof, requirement: String(i) }));
  const full = recall({ kind: 'proof', items });
  assert.deepEqual(parseDecision(JSON.stringify(full)), full);
  for (const command of [{ kind: 'search', query: ' ' }, { kind: 'open', offer: 'offer', level: 'other' },
    { kind: 'note', op: { kind: 'discard', id: 'x', investigation: 'y', expected: -1 } },
    { kind: 'research', question: { principal: 'other' } }, { kind: 'handover', receipt: 'r', extra: 1 },
    { kind: 'proof', items: [] }, { kind: 'proof', items: [...items, proof] }, { kind: 'proof', items: [proof, proof] }]) {
    assert.throws(() => parseDecision(JSON.stringify(recall(command))));
  }
  assert.throws(() => parseFrame(JSON.stringify({ channel: 'x', seq: 1,
    body: { kind: 'recall', packet: { operations: ['open'], credentials: 'hidden' } } }), 65536));
});

test('Both peers require a matching recall reply and enforce its new operation list', async () => {
  const { start, prompts } = await fixture();
  await start([{ kind: 'stop', reason: 'done' }]);
  const projection = JSON.parse(prompts[0]!).context;
  const parent = parentChannel('test', { projection, messageBytes: 65536 });
  const child = childChannel(parent.init());
  const command = { kind: 'recall', command: { kind: 'search', query: 'Ledger' } } as const;
  const decision = { kind: 'ok', text: JSON.stringify(command) } as const;
  const response = { kind: 'recall', packet: { ...packet(prompts[0]!), operations: ['release'] } } as const;
  const forged = (seq: number, body: object) => JSON.stringify({ channel: 'test', seq, body });
  parent.receive(child.request({ kind: 'turn' }));
  assert.throws(() => parent.reply(response));
  assert.throws(() => child.receive(forged(1, response)));
  child.receive(parent.reply(decision));
  parent.receive(child.request(command));
  assert.throws(() => parent.reply(decision));
  assert.throws(() => child.receive(forged(2, decision)));
  child.receive(parent.reply(response));
  parent.receive(child.request({ kind: 'turn' }));
  assert.throws(() => parent.reply(decision));
  assert.throws(() => child.receive(forged(3, decision)));
});

test('A lost finish cannot retry a finding after withdrawal of the cited disclosure', async () => {
  const { service, start, revoke } = await fixture();
  const finish = service.finish.bind(service);
  let writes = 0;
  service.finish = (handle, result) => {
    if (result.status === 'succeeded' && !writes++) {
      revoke();
      throw Error('Unavailable');
    }
    return finish(handle, result);
  };
  const snapshot = await start([open, (p: string) => answer(packet(p).active[0]!.ref)]);
  assert.equal(snapshot.status, 'failed');
  assert.equal(writes, 1);
});

for (const kind of ['answer', 'switch'] as const) {
  test(`A forged ${kind} identifier cannot copy a disclosure into the journal`, async () => {
    const { start, prompts } = await fixture();
    const snapshot = await start([open, (p: string) => {
      const { ref, content } = packet(p).active[0]!;
      return kind === 'answer' ? answer({ ...ref, name: content }) : { kind, model: content, reason: 'review' };
    }]);
    assert.equal(packet(prompts[1]!).active[0]!.content, uniquePassage);
    assert.equal(snapshot.status, 'failed');
    assert.equal(snapshot.finish?.measured, 4);
    assert.ok(!JSON.stringify(snapshot).includes(uniquePassage));
  });
}

import assert from 'node:assert/strict';
import test from 'node:test';
import type { Handle } from '../src/execution/admission.ts';
import { executor } from '../src/execution/execute.ts';
import { modelAdapter } from '../src/execution/model.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import type { ResponsePolicy } from '../src/retrieval/attention.ts';
import type { Packet } from '../src/retrieval/session.ts';
import { decisions } from './retrieval-decisions.ts';
import { orders } from './retrieval-fixture.ts';
import { reviewOrders } from './retrieval-orders.ts';
import { ScopeStore } from './retrieval-scopes.ts';
import { configure } from './retrieval-session.ts';
import { byTurn } from './scripted-model.ts';

const recall = <T extends object>(command: T) => ({ kind: 'recall', command });
const search = recall({ kind: 'search', query: 'Ledger' });
const address = { investigation: 'orders', id: 'alias' };
const save = recall({ kind: 'note', op: { ...address, kind: 'save', text: 'Check the alias.', expected: 0 } });
const recover = recall({ kind: 'note', op: { ...address, kind: 'recover', expected: 1 } });

async function fixture() {
  const { service, run, plan, toSecretariat, question } = await reviewOrders();
  const scopes = new ScopeStore();
  const store = decisions(service, scopes);
  const basis = scopes.snapshot('visible');
  const { commission } = run('first');
  const req = { id: 'inspect', revision: '1', duty: orders().pins.duty, responsible: toSecretariat.recipient,
    material: plan, level: 'source', operation: 'recommend', purpose: 'initial', assurance: 'inspection', basis } as const;
  service.seedRequirement(req);
  const { identity, ...reference } = plan;
  const answer = { kind: 'answer', answer: 'Approve.', evidence: [reference] };
  const proof = recall({ kind: 'proof', items: [{ requirement: req.id, revision: req.revision, reference,
    level: req.level, passage: 'Ledger alias', observation: 'Alias retained', significance: 'Compatible',
    citations: [reference] }] });
  const access = { ...toSecretariat, purpose: 'resolution' };
  const resolution = { ...plan, kind: 'Resolution', name: commission, identity: 'resolution-original' };
  function lift() { service.liftHold(access, commission, resolution); }
  const prompts: Packet[] = [];
  let handle: Handle;
  const signal = service.signal.bind(service);
  service.signal = owner => {
    handle = owner;
    return signal(owner);
  };
  function change(response: ResponsePolicy, reply: object = answer, revision = '1', id: string = req.id) {
    return () => {
      service.seedRequirement({ ...req, id, revision });
      service.change(handle, [{ response, basis, requirement: id, revision }]);
      return reply;
    };
  }
  async function start(attempt: string, steps: readonly object[]) {
    const request = run(attempt);
    configure(service, request, plan, [], { basis });
    const provider = byTurn(steps, prompt => prompts.push(JSON.parse(prompt).context.recall));
    let child: ReturnType<typeof launchWorker> | undefined;
    const result = await executor({ service, retrieval: service, model: modelAdapter(() => provider),
      launcher: () => child = launchWorker(), now: () => service.policy.now() }).run(request);
    if (child) assert.ok(child.exitCode !== null || child.signalCode !== null);
    assert.equal(result.kind, 'finished');
    return { ...result.snapshot, approvals: store.audit().decisions.length };
  }
  return { service, run, prompts, change, answer, proof, question, start, lift, access, resolution, commission };
}

test('The last model reply is still subject to policy', async () => {
  for (const response of ['inform', 'notify'] as const) {
    const f = await fixture();
    const finding = await f.start('first', [f.change(response)]);
    assert.equal(finding.status, 'succeeded', response);
    assert.equal(finding.approvals, 0);
    assert.equal(f.prompts.length, 1);
  }
  const f = await fixture();
  const reconsidered = await f.start('first', [f.change('reconsider')]);
  assert.equal(reconsidered.approvals, 0)
  assert.equal(reconsidered.status, 'failed');
  assert.equal(reconsidered.finish?.status === 'failed' && reconsidered.finish.failure, 'reconsider');
  assert.equal(f.prompts.length, 1);
  const fresh = await f.start('second', [f.proof, f.answer]);
  assert.equal(f.prompts[1]!.response, 'reconsider');
  assert.equal(fresh.status, 'succeeded');
  assert.equal(fresh.approvals, 0);
});

test('Inform is discoverable by explicit search without notifying the next worker', async () => {
  const f = await fixture();
  assert.equal((await f.start('first', [f.change('inform')])).status, 'succeeded');
  assert.equal((await f.start('second', [search, f.answer])).status, 'succeeded');
  assert.equal(f.prompts[1]!.changes, undefined);
  assert.deepEqual(f.prompts[1]!.notifications, []);
  assert.deepEqual(f.prompts[2]!.changes, [{ requirement: 'inspect', revision: '1' }]);
});

test('A final notification waits for the next supervised turn across attempts', async () => {
  const f = await fixture();
  assert.equal((await f.start('first', [f.change('notify')])).status, 'succeeded');
  assert.equal((await f.start('second', [search, f.answer])).status, 'succeeded');
  assert.equal((await f.start('third', [f.answer])).status, 'succeeded');
  assert.deepEqual(f.prompts.map(p => p.notifications), [[], ['inspect'], [], []]);
});

test('A targeted search can recall a change beyond the first fanout', async () => {
  const f = await fixture();
  const fanout = orders().bindings[0]!.limits.fanout;
  const issue = Array.from({ length: fanout + 1 }, (_, i) => f.change('inform', search, '1', 'issue-' + i));
  const requirement = 'issue-' + fanout;
  const first = () => { for (const apply of issue) apply(); return search; };
  const result = await f.start('first', [first, recall({ kind: 'search', query: requirement }), f.answer]);
  assert.equal(result.status, 'succeeded');
  assert.equal(f.prompts[1]!.changes!.length, fanout);
  assert.ok(!f.prompts[1]!.changes!.some(c => c.requirement === requirement));
  assert.deepEqual(f.prompts[2]!.changes, [{ requirement, revision: '1' }]);
});

test('A notice reaches the next turn and examination can unblock the same worker', async () => {
  const f = await fixture();
  const finding = await f.start('first', [f.change('notify', search), f.change('reconsider', search), f.proof, f.answer]);
  assert.equal(finding.status, 'succeeded');
  assert.deepEqual(f.prompts[0]!.notifications, []);
  assert.deepEqual(f.prompts[1]!.notifications, ['inspect']);
  assert.deepEqual(f.prompts[2]!.notifications, []);
  assert.equal(f.prompts[2]!.response, 'reconsider');
  assert.ok(!f.prompts[2]!.operations.includes('research'));
  assert.deepEqual(f.prompts[3]!.outstanding, []);
  assert.deepEqual(f.prompts[3]!.assessments, [{ satisfied: true }]);
});

test('A revised requirement can be examined after a change during generation', async () => {
  const f = await fixture();
  const proof = { ...f.proof, command: { kind: 'proof', items: [{ ...f.proof.command.items[0], revision: '2' }] } };
  const finding = await f.start('first', [f.change('reconsider', search, '2'), proof, f.answer]);
  assert.equal(finding.status, 'succeeded');
  assert.notDeepEqual(f.prompts[0]!.account, f.prompts[1]!.account);
  assert.deepEqual(f.prompts[2]!.assessments, [{ satisfied: true }]);
});

test('A superseded inform result does not prevent remedial search or proof', async () => {
  const f = await fixture();
  const proof = recall({ kind: 'proof', items: [{ ...f.proof.command.items[0], revision: '2' }] });
  const finding = await f.start('first', [f.change('inform', search), f.change('reconsider', search, '2'), proof, f.answer]);
  assert.deepEqual(f.prompts[1]!.changes, [{ requirement: 'inspect', revision: '1' }]);
  assert.equal(finding.status, 'succeeded');
  assert.equal(f.prompts[2]!.response, 'reconsider');
  assert.equal(f.prompts[2]!.changes, undefined);
  assert.deepEqual(f.prompts[3]!.assessments, [{ satisfied: true }]);
});

test('Reconsideration stops a substantive request from the interrupted generation', async () => {
  for (const action of ['research', 'note'] as const) {
    const f = await fixture();
    const request = action === 'note' ? save : recall({ kind: 'research', question: f.question });
    const stopped = await f.start('first', [f.change('reconsider', request), f.proof, f.answer]);
    assert.equal(stopped.status, 'failed');
    assert.ok(!stopped.actions.some(a => a.reason === action && !a.failure));
    assert.deepEqual(f.service.researchReceipts(), []);
  }
});

test('A suspended commission requires an authorised resolution and a fresh attempt', async () => {
  const f = await fixture();
  const { service, run, access, resolution, lift } = f;
  const before = await service.prepare(run('second'));
  const suspended = await f.start('first', [save, f.change('suspend')]);
  assert.equal(suspended.finish?.status, 'failed');
  assert.equal(suspended.finish?.failure, 'suspended')
  assert.equal(service.policy.balance('orders', 'root')?.held, 0);
  const whileHeld = await executor({ service, retrieval: service, now: () => service.policy.now(),
    model: modelAdapter(() => byTurn([], () => {})) }).run(run('second'));
  assert.equal(whileHeld.kind, 'denied')
  assert.equal(service.claim(before).kind, 'denied');
  const during = await service.prepare(run('second'));
  assert.throws(lift);
  service.allowPin(access, resolution, 'resolve', true);
  assert.throws(() => service.liftHold(access, f.commission, { ...resolution, identity: 'recreated' }));
  service.policy.setWithdrawn(f.commission, true);
  assert.throws(lift);
  service.policy.setWithdrawn(f.commission, false);
  lift();
  assert.equal(service.claim(during).kind, 'denied');
  assert.equal(service.claim(await service.prepare(run('first'))).kind, 'existing');
  const resumed = await f.start('second', [recover, f.answer]);
  assert.notEqual(resumed.start.attempt, suspended.start.attempt)
  assert.equal(resumed.status, 'succeeded');
  assert.deepEqual(f.prompts[2]!.outstanding, ['inspect']);
  assert.equal(f.prompts[3]!.notes[0]!.text, 'Check the alias.');
  assert.ok(!JSON.stringify(suspended).includes('Check the alias.'));
});

test('Loss during interrupted settlement preserves the uncertain reservation', async () => {
  const f = await fixture();
  const { service, run, access, resolution } = f;
  service.finish = handle => { service.confirmLoss(handle); throw Error('Unresolved'); };
  const provider = byTurn([f.change('suspend')], () => {});
  const deps = { service, retrieval: service, model: modelAdapter(() => provider), now: () => service.policy.now() };
  const request = run('first');
  configure(service, request, orders().pins.plan);
  const loss = await executor(deps).run(request);
  assert.equal(loss.kind, 'existing');
  assert.equal(loss.snapshot.status, 'unresolved');
  assert.equal(loss.snapshot.invalidationReason, 'suspend');
  service.allowPin(access, resolution, 'resolve', true);
  f.lift();
  const unresolvedRetry = await executor(deps).run(run('second'));
  assert.equal(unresolvedRetry.kind, 'denied')
  assert.equal(service.policy.balance('orders', 'root')?.held, loss.snapshot.start.reserved);
});

test('Invalidation disqualifies the basis before any replacement effects', async () => {
  const f = await fixture();
  const stopped = await f.start('first', [f.change('invalidate')]);
  assert.equal(stopped.status, 'failed');
  assert.equal(stopped.invalidationReason, 'invalidate');
  const retry = await f.start('second', [f.answer]);
  const invalidated = { authorisedEffects: retry.actions.length };
  assert.equal(invalidated.authorisedEffects, 0)
  assert.equal(retry.status, 'failed');
  assert.equal(f.prompts.length, 1);
});

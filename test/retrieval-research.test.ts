import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { admit, type Run } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import { commission, handover } from '../src/retrieval/research.ts';
import { reviewOrders, type ReviewFixture } from './retrieval-orders.ts';

const failed = { status: 'failed', reporter: 'agent-server', failure: 'launch' } as const;

async function start({ service }: ReviewFixture, run: Run) {
  const result = await admit(service, run);
  assert.equal(result.kind, 'created');
  const { handle } = result;
  await contextOps(service, new AbortController().signal).assemble(handle);
  service.acknowledgeDelivery(handle);
  return handle;
}

test('Lost acknowledgement does not duplicate research', async () => {
  const fixture = await reviewOrders();
  const { service, run, question, childRun } = fixture;
  const first = await start(fixture, run('first'));
  service.dropResearchReply = true;
  assert.equal(commission(service, first, question).kind, 'gap');
  const [recorded] = service.researchReceipts();
  assert.equal(service.policy.balance('orders', 'root')?.available, 8);
  const retry = commission(service, first, question);
  assert.equal(retry.kind, 'receipt');
  const conflicting = commission(service, first, { ...question, question: 'Changed' });
  assert.equal(commission(service, first, { ...question, maximum: 11 }).kind, 'gap');
  assert.equal(commission(service, first, { ...question, requestId: 'other' }).kind, 'gap');
  const issued = service.researchReceipts();
  assert.throws(() => childRun(retry));
  service.finish(first, failed);
  const child = childRun(retry);
  const started = await admit(service, child);
  assert.equal(started.kind, 'created');
  const duplicate = await admit(service, childRun(retry));
  service.finish(started.handle, failed);
  assert.equal((await admit(service, { ...child, attempt: 'retry' })).kind, 'denied');
  const replacement = await start(fixture, run('second'));
  assert.deepEqual(commission(service, replacement, question), recorded);
  assert.equal(handover(service, replacement, question.requestId).kind, 'gap');
  assert.deepEqual(retry, recorded)
  assert.equal(issued.length, 1)
  assert.equal(conflicting.kind, 'gap')
  assert.equal(duplicate.kind, 'existing')
  assert.equal(service.attemptsUsed(child), 1)
});

test('Expired or unbound mandate and overbroad research cannot issue', async () => {
  const fixture = await reviewOrders();
  const { service, question, run, librarian } = fixture;
  const first = await start(fixture, run('first'));
  for (const change of [{ scope: 'Billing' }, { maximum: 13 }, { deadline: 0 }, { deliverable: 'approval' }]) {
    assert.equal(commission(service, first, { ...question, ...change }).kind, 'gap');
  }
  service.policy.unbind('orders', librarian.id, librarian.principal);
  assert.equal(commission(service, first, question).kind, 'gap');
  service.policy.bind('orders', librarian.id, librarian.principal);
  service.policy.setTime(20000);
  assert.equal(commission(service, first, question).kind, 'gap');
  assert.deepEqual(service.researchReceipts(), []);
});

test('Authoring dependencies constrain the question, retry and child launch', async () => {
  const fixture = await reviewOrders();
  const { service, question, run, plan, toLibrarian, childRun } = fixture;
  const first = await start(fixture, run('first'));
  service.allowPin(toLibrarian, plan, 'read', false);
  const restrictedQuestion = commission(service, first, question);
  assert.equal(restrictedQuestion.kind, 'gap')
  assert.deepEqual(service.researchReceipts(), []);
  service.allowPin(toLibrarian, plan, 'read', true);
  const receipt = commission(service, first, question);
  assert.equal(receipt.kind, 'receipt');
  service.allowPin(toLibrarian, plan, 'read', false);
  assert.equal(commission(service, first, question).kind, 'gap');
  service.finish(first, failed);
  assert.throws(() => childRun(receipt));
});

test('Only the designated start can use the question, subject to current permission', async () => {
  const fixture = await reviewOrders();
  const { service, question, run, plan, toLibrarian, childRun } = fixture;
  const first = await start(fixture, run('first'));
  const receipt = commission(service, first, question);
  assert.equal(receipt.kind, 'receipt');
  service.finish(first, failed);
  const child = childRun(receipt);
  assert.equal((await admit(service, { ...child, attempt: 'other' })).kind, 'denied');
  const proposal = await service.prepare(child);
  const held = service.policy.balance(child.context, 'root');
  service.allowPin(toLibrarian, plan, 'read', false);
  assert.equal(service.claim(proposal).kind, 'denied');
  assert.equal(service.attemptsUsed(child), 0);
  assert.deepEqual(service.policy.balance(child.context, 'root'), held);
  assert.equal((await admit(service, child)).kind, 'denied');
  service.allowPin(toLibrarian, plan, 'read', true);
  const handle = await start(fixture, child);
  assert.ok(service.settings(handle).terms.task.includes(question.question));
  service.allowPin(toLibrarian, plan, 'read', false);
  assert.throws(() => service.settings(handle));
  assert.equal(service.attemptsUsed(child), 1);
});

test('Withdrawal after settlement fences launch even with an accepted receipt', async () => {
  const fixture = await reviewOrders();
  const { service, question, run, childRun } = fixture;
  const parent = run('first');
  const first = await start(fixture, parent);
  const receipt = commission(service, first, question);
  assert.equal(receipt.kind, 'receipt');
  service.finish(first, failed);
  service.policy.setWithdrawn(parent.commission, true);
  assert.throws(() => childRun(receipt));
});

test('Only a delivered, digest-bound finding is recoverable without a notification', async () => {
  for (const variant of ['corrupt', 'incomplete', 'persona', 'unread', 'valid']) {
    const fixture = await reviewOrders();
    const { service, question, childRun, run, history, toSecretariat } = fixture;
    const first = await start(fixture, run('first'));
    const receipt = commission(service, first, question);
    assert.equal(receipt.kind, 'receipt');
    service.finish(first, failed);
    const child = childRun(receipt);
    const handle = await start(fixture, child);
    const actions = service.inspect(child.actor, child).actions;
    const evidence = (variant === 'persona' ? actions[0] : actions.at(-1))!.delivered!;
    const result = { answer: 'Earlier migration preserved orderNumber.',
      evidence: variant === 'incomplete' ? [] : variant === 'unread' ? [fixture.plan] : evidence };
    const reference = JSON.stringify([child.context, 'Orders', child.attempt, 'finding']);
    const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex');
    service.finish(handle, { status: 'succeeded', reporter: 'agent-server', result,
      outputs: [{ reference, digest: variant === 'corrupt' ? 'bad' : digest }] });
    const replacement = await start(fixture, run('second'));
    const answer = () => handover(service, replacement, question.requestId);
    const projected = answer();
    if (variant !== 'valid') {
      assert.equal(projected.kind, 'gap');
      service.allowPin(toSecretariat, history, 'read', false);
      assert.equal(service.note(replacement, { kind: 'save', investigation: 'Ledger', id: 'n',
        expected: 0, text: 'Still awaiting research.' }).kind, 'note');
      continue;
    }
    assert.equal(projected.kind, 'handover');
    assert.equal(projected.performer, child.appointment);
    assert.equal(projected.finding.revision, digest);
    assert.deepEqual(projected.citations, evidence);
    assert.equal(projected.answer, result.answer);
    assert.equal(projected.status, 'complete');
    service.allowPin(toSecretariat, history, 'read', false);
    const restrictedAnswer = answer();
    assert.equal(restrictedAnswer.kind, 'gap')
    assert.equal(service.note(replacement, { kind: 'save', investigation: 'Ledger', id: 'n',
      expected: 0, text: 'Derived from the comparison.' }).kind, 'gap');
  }
});

test('Research failures cannot mutate subsequent gaps', () => {
  const unavailable = () => { throw Error('Unavailable'); };
  const store = { issueResearch: unavailable, readResearch: unavailable };
  const handle = {} as Parameters<typeof handover>[1];
  const failure = handover(store, handle, 'missing');
  Reflect.set(failure, 'kind', 'handover');
  assert.deepEqual(handover(store, handle, 'missing'), { kind: 'gap' });
});

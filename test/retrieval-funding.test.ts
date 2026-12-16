import assert from 'node:assert/strict';
import test from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { registry } from '../src/identity.ts';
import { allocate, discretionary, fits, type Allocation } from '../src/retrieval/funding.ts';
import { ExecutionFixture } from './execution-service.ts';
import { request, analyst } from './service.ts';

const context = 'orders';
const failure = { status: 'failed', reporter: 'agent-server', failure: 'timeout' } as const;

async function setup() {
  const service = new ExecutionFixture();
  const { identity, policy } = service;
  const platform = registry(identity, context, 'platform', policy);
  const parent = await platform.appoint(request);
  const librarian = await platform.appoint(analyst);
  const limits = {
    programme: 'Orders', issuer: 'Orders', goalRevision: 'goal-1', mandate: 'root',
    inputs: [], tools: [], term: 20000, budget: 80, delegation: true, recipient: 'Orders',
  };
  const chain = ['panel', 'root'];
  policy.seedProgrammeGrant(context, { ...limits, ref: 'root' });
  policy.seedProgrammeGrant(context, { ...limits, ref: 'panel', parent: 'root' });
  const common = { ...limits, grant: 'panel', delegation: false };
  policy.seedCommission(context, { ...common, ref: 'review', recipient: parent.id, budget: 60 });
  const child = { ...common, ref: 'history', recipient: librarian.id, budget: 12 };
  const run = { context, actor: parent.principal, appointment: parent.id, commission: 'review', attempt: 'first' };
  const research = {
    context, actor: librarian.principal, appointment: librarian.id, commission: child.ref, attempt: 'research',
  };
  const execution = {
    revision: 'exec', models: ['standard'], providers: ['scripted'], skills: [], locations: ['AU'],
    sensitivity: 'public' as const,
  };
  for (const { currentRevision } of [parent, librarian]) service.seedPolicy(context, 'class', currentRevision, execution);
  for (const grant of chain) service.seedPolicy(context, 'grant', grant, execution);
  for (const work of [run, research]) {
    service.seedTerms(work, {
      readerRevision: service.revision, revision: 'terms', task: 'Review Ledger', result: 'finding-with-evidence',
      inputs: [], initial: [], skills: [], models: ['standard'], deadline: 10000, turns: 8, actions: 16,
      messageBytes: 65536, contextBytes: 32768, outputBytes: 4096,
      attempts: work === run ? 3 : 1, cap: work === run ? 20 : 12,
    });
    service.allowRead(work.actor, 'Orders', work, true);
  }
  const start = await admit(service, run);
  assert.equal(start.kind, 'created');
  const base = { context, chain, expiry: 9000 };
  const plans: Allocation[] = [
    ...['second', 'third'].map(requestKey =>
      ({ ...base, requestKey, beneficiary: 'review', ceiling: 20, purpose: 'start' as const })),
    { ...base, requestKey: 'research', beneficiary: child.ref, ceiling: 12, purpose: 'research' },
  ];
  const accept = () => allocate(policy.withCommission(context, child), plans);
  async function assign() {
    const change = { action: 'assign', decision: 'assign', commission: child.ref, actor: 'Orders' } as const;
    identity.approveChange(context, librarian.id, change);
    await registry(identity, context, 'Orders', policy).change(librarian.id, change);
  }
  const balance = (ref = 'root') => policy.balance(context, ref)!;
  return { service, policy, child, run, research, plans, accept, assign, balance, handle: start.handle };
}

test('The 80-unit grant cannot promise the same units twice', async () => {
  const { service, policy, child, run, research, plans, accept, assign, balance, handle } = await setup();
  assert.equal(policy.commission(context, child.ref), undefined);
  const rival = { ...child, ref: 'competing' };
  const [accepted, secondAccepted] = await Promise.all([
    Promise.resolve().then(accept),
    Promise.resolve().then(() => allocate(policy.withCommission(context, rival),
      [{ ...plans[2]!, requestKey: 'other', beneficiary: rival.ref }])),
  ]);
  assert.equal(accepted, true);
  assert.equal(secondAccepted, false);
  assert.equal(policy.commission(context, rival.ref), undefined);
  const first = balance();
  assert.equal(accept(), true);
  assert.deepEqual(balance(), first);
  assert.equal(balance('review').held, 60);
  assert.equal(balance(child.ref).available, 0);
  assert.ok(!policy.holds(context, [child.ref], 'research', 12));
  assert.equal(policy.reserve(context, ['panel', 'root'], 'research', 12, 'formation'), false);
  assert.equal(policy.reserve(context, ['history', 'panel', 'root'], 'forged', 12, 'attempt', 'review'), false);
  assert.equal(policy.reserve(context, ['history', 'panel', 'root'], 'free', 0, 'attempt', 'history'), false);
  assert.equal(policy.reserve(context, ['panel', 'root'], 'research', 2, 'formation'), true);
  assert.equal(policy.formationHolds(), 1);
  assert.equal(balance().available, 6);
  policy.settle(context, ['panel', 'root'], 'research', 2, 0, 'formation');
  assert.equal((await admit(service, { ...research, appointment: run.appointment, actor: run.actor })).kind, 'denied');
  await assign();
  const stale = await service.prepare(research);
  service.complete(service.begin(handle, { kind: 'model', maximum: 20 }), { cost: 14 });
  service.finish(handle, failure);
  const settled = balance();
  assert.equal(service.claim(stale).kind, 'denied');
  assert.deepEqual(balance(), settled);
  assert.equal(allocate(policy, [{ ...plans[2]!, requestKey: 'double' }]), false);
  assert.equal(policy.reserve(context, [child.ref, 'panel', 'root'], 'research', 12, 'formation'), false);
  const claim = await admit(service, research);
  assert.equal(claim.kind, 'created');
  const started = balance();
  const heldAfterConversion = started.held;
  assert.deepEqual([first.available, settled.available, started.available], [8, 14, 14]);
  assert.equal(heldAfterConversion, 52);
  assert.deepEqual(balance('panel'), started);
  assert.ok(policy.holds(context, [child.ref, 'panel', 'root'], 'research', 12));
  assert.ok(policy.holds(context, ['review', 'panel', 'root'], 'third', 20, 'earmark'));
  const ticket = service.begin(claim.handle, { kind: 'model', maximum: 12 });
  service.finish(claim.handle, failure);
  const beforeLateMeasurement = balance();
  service.appendMeasurement(ticket, { id: 'late', cost: 1 });
  service.appendMeasurement(ticket, { id: 'late', cost: 1 });
  const uncertain = balance();
  assert.equal(uncertain.available, beforeLateMeasurement.available);
  assert.equal(uncertain.spent, 26);
  assert.equal(service.inspect(research.actor, research).actions[0]!.measurements.length, 1);
  policy.spend(context, 'root', uncertain.available);
  for (const attempt of ['replacement', 'reconsideration']) {
    const next = await admit(service, { ...run, attempt });
    assert.equal(next.kind, 'created');
    assert.equal(balance().available, 0);
    service.complete(service.begin(next.handle, { kind: 'model', maximum: 20 }), { cost: 20 });
    service.finish(next.handle, failure);
  }
  assert.equal(balance().spent, 80);
  assert.equal(balance('review').spent, 54);
});

test('A later shortfall or a changed request cannot partially fund the batch', async () => {
  const { policy, child, plans, accept, balance } = await setup();
  assert.ok(policy.reserve(context, ['root'], 'research', 9, 'formation'));
  assert.equal(accept(), false);
  assert.equal(balance('root').held, 29);
  for (const ref of ['review', 'panel']) assert.equal(balance(ref).held, 20);
  assert.equal(policy.commission(context, child.ref), undefined);
  policy.settle(context, ['root'], 'research', 9, 0, 'formation');
  assert.ok(allocate(policy, plans.slice(0, 2)));
  assert.equal(allocate(policy, [{ ...plans[0]!, ceiling: 1 }]), false);
  assert.equal(accept(), false);
  assert.equal(policy.commission(context, child.ref), undefined);
  assert.ok(allocate(policy.withCommission(context, child), plans.slice(2)));
  assert.equal(balance().held, 72);
});

test('No partial allocation on invalid beneficiary, amount, chain or authority', async () => {
  const { policy, child, plans, balance, accept } = await setup();
  for (const change of [
    { beneficiary: 'missing' }, { chain: ['root'] }, { expiry: 0 }, { ceiling: 13 }, { requestKey: 'second' },
  ]) {
    assert.equal(allocate(policy.withCommission(context, child), [...plans.slice(0, 2), { ...plans[2]!, ...change }]), false);
  }
  policy.setWithdrawn('root', true);
  assert.equal(accept(), false);
  assert.equal(policy.commission(context, child.ref), undefined);
  for (const ref of ['root', 'panel', 'review']) assert.equal(balance(ref).held, 20);
});

test('A fresh request cannot earmark funds for a cancelled commission', async () => {
  const { service, policy, run, plans, balance, handle, child } = await setup();
  service.finish(handle, failure);
  const plan = plans[0]!;
  assert.ok(allocate(policy, [plan]));
  const outcome = { ref: 'cancel', actor: 'Orders', target: run.appointment, programme: 'Orders',
    commission: run.commission, mandate: 'root', status: 'cancelled' as const };
  policy.approve({ context, actor: 'Orders', action: 'outcome', target: run.appointment, outcome },
    'programme-outcome', 'Review cancelled');
  assert.ok(policy.releaseEarmarks(context, run.commission, outcome.ref));
  assert.equal(balance().available, 80);
  assert.equal((await admit(service, { ...run, attempt: 'next' })).kind, 'denied');
  const fresh = { ...plan, requestKey: 'fresh' };
  assert.equal(allocate(policy, [fresh]), false);
  assert.equal(allocate(policy.withCommission(context, child), [plans[2]!, fresh]), false);
  assert.equal(policy.commission(context, child.ref), undefined);
  for (const ref of ['review', 'panel', 'root']) assert.equal(balance(ref).held, 0);
  policy.setWithdrawn(outcome.ref, true);
  assert.ok(allocate(policy, [fresh]));
  assert.equal(balance().available, 60);
});

test('Expiry or withdrawal after preparation cannot convert or release a hold', async () => {
  for (const expire of [true, false]) {
    const { service, policy, accept, assign, research, balance } = await setup();
    assert.ok(accept());
    await assign();
    const proposal = await service.prepare(research);
    if (expire) policy.setTime(9000);
    else policy.setWithdrawn('panel', true);
    assert.equal(service.claim(proposal).kind, 'denied');
    assert.equal((await admit(service, research)).kind, 'denied');
    assert.equal(service.attemptsUsed(research), 0);
    assert.equal(balance('history').available, 0);
    assert.ok(!policy.holds(context, ['history'], 'research', 12));
    assert.equal(balance().held, 72);
    assert.equal(policy.releaseEarmarks(context, 'history', 'missing'), false);
    const outcome = { ref: 'cancel', actor: 'Orders', target: research.appointment, programme: 'Orders',
      commission: 'history', mandate: 'root', status: 'cancelled' as const };
    policy.approve({ context, actor: 'Orders', action: 'outcome', target: research.appointment, outcome },
      'programme-outcome', 'No investigation needed');
    assert.equal(policy.releaseEarmarks(context, 'review', 'cancel'), false);
    assert.equal(policy.releaseEarmarks(context, 'history', 'cancel'), expire);
    if (!expire) {
      assert.equal(balance().held, 72);
      policy.setWithdrawn('panel', false);
      assert.ok(policy.releaseEarmarks(context, 'history', 'cancel'));
    }
    assert.equal(balance().held, 60);
    assert.equal(balance('panel').held, 60);
  }
});

test('A free read must leave a model call and protected work affordable', () => {
  const left = { money: 3, actions: 1, turns: 1, bytes: 16, milliseconds: 10 };
  const freeRead = { money: 0, actions: 1, turns: 0, bytes: 8, milliseconds: 1 };
  const protectedLastAction = { money: 2, actions: 1, turns: 1, bytes: 8, milliseconds: 9 };
  assert.equal(fits(left, freeRead, protectedLastAction), false);
  const room = { ...left, actions: 3, turns: 2, money: 5 };
  const call = { money: 3, actions: 1, turns: 1, bytes: 0, milliseconds: 0 };
  const limits = { messageBytes: 64, outputBytes: 32 };
  const check = (overrides = {}, message = 64, output = 32) =>
    discretionary({ ...room, ...overrides }, freeRead, protectedLastAction, call, limits,
      { messageBytes: message, outputBytes: output });
  assert.equal(check(), true);
  for (const field of Object.keys(room) as (keyof typeof room)[]) {
    assert.equal(check({ [field]: room[field] - 1 }), false);
    for (const value of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(fits(room, { ...freeRead, [field]: value }, protectedLastAction), false);
    }
  }
  assert.equal(check({}, 65), false);
  assert.equal(check({}, 64, 33), false);
});

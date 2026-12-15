import assert from 'node:assert/strict';
import test from 'node:test';
import { admit, type Run } from '../src/execution/admission.ts';
import { scenario, type Fixture } from './execution-fixture.ts';

async function race({ service }: Fixture, ...requests: Run[]) {
  const proposals = await Promise.all(requests.map(request => service.prepare(request)));
  return proposals.map(proposal => service.claim(proposal));
}

test('duplicate claims share one launch, start and reservation', async () => {
  const f = await scenario();
  const { service, request } = f;
  const same = await race(f, request, request);
  assert.deepEqual(same.map(x => x.kind).sort(), ['created', 'existing']);
  const retry = await admit(service, request);
  assert.equal(retry.kind, 'existing');
  assert.equal('handle' in retry, false);
  assert.equal(retry.snapshot.start.principal, 'ledger-analyst');
  assert.equal(retry.snapshot.start.reserved, 7);
  assert.equal(service.attemptsUsed(request), 1);
  for (const ref of ['C1', 'delegate', 'root']) assert.equal(service.policy.balance('orders', ref)?.available, 3);
  assert.throws(() => service.policy.spend('orders', 'root', 4));
  assert.equal((await admit(service, { ...request, commission: 'C2' })).kind, 'denied');
  assert.equal((await admit(service, { ...request, actor: 'other' })).kind, 'denied');
});

test('different IDs cannot take the last attempt twice', async () => {
  const f = await scenario({ terms: { attempts: 1, cap: 1 } });
  const results = await race(f, f.request, { ...f.request, attempt: 'second' });
  assert.deepEqual(results.map(x => x.kind).sort(), ['created', 'denied']);
  assert.equal(f.service.attemptsUsed(f.request), 1);
});

test('siblings share the last units and spending respects prior holds', async () => {
  const f = await scenario();
  const [first, sibling] = await race(f, f.request, f.sibling);
  assert.equal(first?.kind, 'created');
  assert.equal(sibling?.kind, 'denied');
  assert.equal(f.service.attemptsUsed(f.sibling), 0);
  f.service.policy.spend('orders', 'root', 3);
  assert.equal(f.service.policy.balance('orders', 'root')?.available, 0);
  assert.equal(f.service.policy.balance('orders', 'C2')?.available, 10);
});

test('admission uses remaining headroom without changing the commission ceiling', async () => {
  const { service, request } = await scenario();
  service.policy.spend('orders', 'root', 3);
  assert.equal((await admit(service, request)).kind, 'created');
  assert.equal(service.policy.commission('orders', 'C1')?.budget, 10);
  assert.equal(service.policy.balance('orders', 'root')?.available, 0);
});

test('same attempt ID is isolated by context, and reading requires a separate exact permission', async () => {
  const { service, request } = await scenario();
  const other = await scenario({ service, context: 'other' });
  assert.equal((await admit(service, request)).kind, 'created');
  assert.equal((await admit(service, other.request)).kind, 'created');
  service.identity.withdraw('root');
  assert.equal((await admit(service, request)).kind, 'existing');
  service.allowRead(request.actor, 'Orders', request, false);
  service.allowRead(request.actor, 'Procurement', request, true);
  assert.equal((await admit(service, request)).kind, 'denied');
  const retry = await admit(service, other.request);
  assert.equal(retry.kind, 'existing');
  assert.equal(retry.snapshot.start.context, 'other');
});

for (const change of ['assignment', 'suspend', 'withdraw', 'external spend', 'deadline']) {
  test('stale preparation changes nothing after ' + change, async () => {
    const { service, request, suspend } = await scenario();
    const proposal = await service.prepare(request);
    switch (change) {
      case 'assignment': service.identity.agents.get(request.appointment)!.commission = 'C2'; break;
      case 'suspend': await suspend(); break;
      case 'withdraw': service.identity.withdraw('root'); break;
      case 'external spend': service.policy.spend('orders', 'root', 1); break;
      case 'deadline': service.policy.setTime(10000); break;
    }
    const balances = () => ['C1', 'delegate', 'root'].map(ref => service.policy.balance('orders', ref));
    const before = balances();
    assert.equal(service.claim(proposal).kind, 'denied');
    assert.deepEqual(balances(), before);
    assert.equal(service.attemptsUsed(request), 0);
  });
}

test('a forged proposal or substituted actor conveys no authority', async () => {
  const { service, request } = await scenario();
  const proposal = await service.prepare(request);
  assert.equal(service.claim({ ...proposal }).kind, 'denied');
  assert.equal((await admit(service, { ...request, actor: 'other' })).kind, 'denied');
  assert.equal(service.attemptsUsed(request), 0);
});

test('missing terms or policies and unsafe limits deny admission', async () => {
  for (const options of [
    { omit: 'terms' }, { omit: 'class' }, { omit: 'grant' },
    { terms: { cap: -1 } }, { terms: { turns: 1.5 } }, { terms: { attempts: 0 } },
    { terms: { deadline: 0 } }, { terms: { messageBytes: Number.MAX_SAFE_INTEGER + 1 } },
  ] as const) {
    const { service, request } = await scenario(options);
    assert.equal((await admit(service, request)).kind, 'denied', JSON.stringify(options));
  }
});

test('a changed shared balance requires a fresh proposal even when both reservations fit', async () => {
  const f = await scenario({ terms: { cap: 3 } });
  const [first, stale] = await race(f, f.request, f.sibling);
  assert.equal(first?.kind, 'created');
  assert.equal(stale?.kind, 'denied');
  assert.equal(f.service.policy.balance('orders', 'root')?.available, 7);
  assert.equal((await admit(f.service, f.sibling)).kind, 'created');
  assert.equal(f.service.policy.balance('orders', 'root')?.available, 4);
});

test('returned snapshots are detached, and neither replay nor another ID can relaunch open work', async () => {
  const { service, request } = await scenario({ terms: { cap: 1 } });
  const proposal = await service.prepare(request);
  const first = service.claim(proposal);
  assert.equal(first.kind, 'created');
  first.snapshot.start.reserved = 999;
  const retry = service.claim(proposal);
  assert.equal(retry.kind, 'existing');
  assert.equal(retry.snapshot.start.reserved, 1);
  assert.equal('handle' in retry, false);
  assert.equal((await admit(service, { ...request, attempt: 'again' })).kind, 'denied');
});

test('a tick before claim records the commit time while preserving the policy version', async () => {
  const { service, request } = await scenario();
  let now = 0;
  service.policy.now = () => now;
  const proposal = await service.prepare(request);
  now++;
  const result = service.claim(proposal);
  assert.equal(result.kind, 'created');
  assert.equal(result.snapshot.start.startedAt, 1);
});

test('the exclusive deadline is checked at commit even without a policy change', async () => {
  const { service, request } = await scenario({ terms: { deadline: 1 } });
  let now = 0;
  service.policy.now = () => now;
  const proposal = await service.prepare(request);
  now++;
  assert.equal(service.claim(proposal).kind, 'denied');
  assert.equal(service.attemptsUsed(request), 0);
});

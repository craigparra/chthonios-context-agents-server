import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { admit, type Run } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import { assess, interrupt, type Proof, type Requirement } from '../src/retrieval/attention.ts';
import { handover, commission } from '../src/retrieval/research.ts';
import { orders } from './retrieval-fixture.ts';
import { reviewOrders, type ReviewFixture } from './retrieval-orders.ts';

const { pins, bindings } = orders();
const basis = {
  context: 'orders', proposal: pins.plan, temporal: 'current' as const, policies: bindings.map(b => b.pin),
  stamps: [{ scope: { ...pins.duty, kind: 'Scope' }, collection: 1 }],
};

function requirement({ plan, secretariat }: ReviewFixture): Requirement {
  return { id: 'inspect', revision: '1', duty: pins.duty, responsible: secretariat.id, basis,
    material: plan, level: 'source', purpose: 'initial', assurance: 'inspection', operation: 'recommend' };
}

async function start({ service }: ReviewFixture, run: Run) {
  const entry = await admit(service, run);
  assert.equal(entry.kind, 'created');
  const { handle, snapshot } = entry;
  const { projection } = await contextOps(service, new AbortController().signal).assemble(handle);
  const item = projection.materials[0]!;
  const proof: Proof = { requirement: 'inspect', revision: '1', reference: item.ref, level: 'source',
    passage: 'Ledger alias', observation: 'The plan preserves the alias.', significance: 'Consumers still depend on it.',
    citations: [item.ref] };
  return { handle, proof, item, start: snapshot.start };
}

function finding(proof: Proof, attempt: string) {
  const result = { answer: 'Ledger retained orderNumber.', evidence: proof.citations };
  const reference = JSON.stringify(['orders', 'Orders', attempt, 'finding']);
  const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  return { status: 'succeeded', reporter: 'agent-server', result, outputs: [{ reference, digest }] } as const;
}

test('A citation proves neither inspection nor consideration', async () => {
  const fixture = await reviewOrders();
  const { service, run, childRun, question, history, toSecretariat } = fixture;
  const req = requirement(fixture);
  const delegated = { ...req, id: 'compare', assurance: 'comparison', requestId: question.requestId,
    material: history } as const;
  for (const r of [req, delegated, { ...req, id: 'exception', assurance: 'consideration' } as const]) {
    service.seedRequirement(r);
  }
  const { handle, proof, item, start: first } = await start(fixture, run('first'));
  const unconfirmed = service.recordProof(handle, proof);
  service.acknowledgeDelivery(handle);
  const mapping = pins.mapping7;
  const delivered = { actor: first.actor, attempt: first.attempt, purpose: item.purpose, content: 'Ledger alias',
    ref: { ...mapping, namespace: 'orders' }, pin: mapping, level: 'source' as const };
  const record = { ...first, deliveries: [delivered], findings: [],
    proof: { ...proof, reference: delivered.ref, citations: [delivered.ref] } };
  const personal = { ...req, material: mapping };
  assert.equal(assess(personal, record).satisfied, true);
  const synopsis = assess(personal, { ...record, deliveries: [{ ...delivered, level: 'synopsis' }] });
  const oldAttempt = assess(personal, { ...record, attempt: 'next' });
  const wrongField = service.recordProof(handle, { ...proof, passage: 'clientNumber' });
  const noReasons = service.recordProof(handle, { ...proof, requirement: 'exception' });
  assert.equal(service.recordProof(handle, proof).satisfied, true);
  assert.equal(service.recordProof(handle, { ...proof, requirement: 'exception',
    disposition: { effect: 'amend', reason: 'The uncovered consumer must migrate.' } }).satisfied, true);
  const receipt = commission(service, handle, question);
  assert.equal(receipt.kind, 'receipt');
  service.finish(handle, finding(proof, first.attempt));
  const child = await start(fixture, childRun(receipt));
  service.acknowledgeDelivery(child.handle);
  const examined = { ...child.proof, requirement: delegated.id, passage: 'orderNumber' };
  assert.equal(service.recordProof(child.handle, examined).satisfied, true);
  service.finish(child.handle, finding(examined, child.start.attempt));
  const second = await start(fixture, run('second'));
  const report = handover(service, second.handle, question.requestId);
  assert.equal(report.kind, 'handover');
  const evidence = { ...proof, requirement: delegated.id, reference: report.finding, citations: [report.finding] };
  const ticket = service.begin(second.handle, { kind: 'read', maximum: 0, reason: 'handover' });
  service.complete(ticket, { cost: 0, acquired: [report.finding] });
  assert.equal(service.recordProof(second.handle, evidence).satisfied, false);
  service.acknowledgeDelivery(second.handle);
  const comparison = service.recordProof(second.handle, evidence);
  const comparisonAsPersonal = service.recordProof(second.handle, { ...evidence, requirement: req.id });
  const notice = { response: 'notify', basis, requirement: req.id, revision: req.revision } as const;
  const stop = { ...notice, response: 'suspend' } as const;
  assert.deepEqual([unconfirmed, synopsis, wrongField, oldAttempt].map(x => x.satisfied), [false,false,false,false])
  assert.equal(comparison.satisfied, true)
  assert.equal(comparisonAsPersonal.satisfied, false)
  assert.equal(noReasons.satisfied, false)
  assert.equal(interrupt([notice, stop]), 'suspend')
  assert.deepEqual(service.attention(second.handle).outstanding, ['inspect', 'exception']);
  service.allowPin(toSecretariat, history, 'read', false);
  assert.ok(service.attention(second.handle).outstanding.includes(delegated.id));
});

test('Only the exact attributable revision and material disposition count', async () => {
  const fixture = await reviewOrders();
  const { service, run } = fixture;
  const req = requirement(fixture);
  service.seedRequirement(req);
  const { handle, proof, start: first } = await start(fixture, run('first'));
  service.acknowledgeDelivery(handle);
  for (const change of [{ observation: ' ' }, { significance: '' }, { citations: [] },
    { citations: [proof.reference, fixture.history] }, { revision: '2' }, { level: 'inspection' as const }]) {
    assert.equal(service.recordProof(handle, { ...proof, ...change }).satisfied, false);
  }
  const checked = service.recordProof(handle, proof);
  assert.equal(checked.satisfied, true);
  assert.deepEqual(service.recordProof(handle, proof), checked);
  assert.throws(() => service.seedRequirement({ ...req, material: fixture.history }));
  service.finish(handle, finding(proof, first.attempt));
  assert.equal(service.assessments(first).length, 1);
  assert.equal(service.assessments({ ...first, actor: 'librarian' }).length, 0);
  assert.equal(service.recordProof(handle, proof).satisfied, false);
  service.seedRequirement({ ...req, revision: '2' });
  assert.deepEqual(service.assessments(first), []);
});

test('Late interruptions govern the operation even with no subsequent model turn', async () => {
  for (const response of ['inform', 'notify', 'reconsider', 'suspend', 'invalidate'] as const) {
    const fixture = await reviewOrders();
    const { service, run } = fixture;
    const req = requirement(fixture);
    service.seedRequirement(req);
    const { handle, proof, start: first } = await start(fixture, run('first'));
    service.acknowledgeDelivery(handle);
    const change = { response, basis, requirement: req.id, revision: req.revision };
    service.change(handle, [change]);
    if (response === 'inform' || response === 'notify') {
      assert.deepEqual(service.attention(handle).notifications, response === 'notify' ? ['inspect'] : []);
    }
    if (response === 'reconsider') {
      assert.equal(service.attention(handle).response, response);
      assert.equal(commission(service, handle, fixture.question).kind, 'gap');
    }
    const snapshot = service.finish(handle, finding(proof, first.attempt));
    assert.equal(snapshot.status, ['inform', 'notify'].includes(response) ? 'succeeded' : 'failed');
    if (response === 'suspend') {
      assert.equal((await admit(service, run('second'))).kind, 'denied');
      const access = { ...fixture.toSecretariat, purpose: 'resolution' };
      const resolution = { ...fixture.plan, kind: 'Resolution', name: first.commission, identity: 'resolution-original' };
      service.allowPin(access, resolution, 'resolve', true);
      service.liftHold(access, first.commission, resolution);
      assert.equal((await admit(service, run('second'))).kind, 'created');
    }
  }
});

test('The protected account refreshes with obligations and cannot supply independent assurance', async () => {
  const fixture = await reviewOrders();
  const { service, run } = fixture;
  const req = requirement(fixture);
  service.seedRequirement({ ...req, id: 'brief', level: 'awareness', material: pins.duty,
    purpose: 'account', assurance: 'awareness' });
  service.seedRequirement({ ...req, id: 'review', assurance: 'independent' });
  const { handle, proof } = await start(fixture, run('first'));
  const account = service.attention(handle).account;
  const evidence = { level: 'awareness', requirement: 'brief', revision: '1',
    reference: account, citations: [] } as const;
  const ticket = service.begin(handle, { kind: 'context', reason: 'account', maximum: 0 });
  service.complete(ticket, { cost: 0, acquired: [account] });
  assert.equal(service.recordProof(handle, evidence).satisfied, false);
  service.acknowledgeDelivery(handle);
  assert.equal(service.recordProof(handle, evidence).satisfied, true);
  assert.equal(service.recordProof(handle, { ...proof, requirement: 'review' }).satisfied, false);
  service.seedRequirement(req);
  assert.deepEqual(service.attention(handle).outstanding, ['brief', 'review', 'inspect']);
});

test('Reconsideration displaces earlier inspection until a new examination', async () => {
  const fixture = await reviewOrders();
  const { service, run } = fixture;
  const req = requirement(fixture);
  service.seedRequirement(req);
  const { handle, proof } = await start(fixture, run('first'));
  service.acknowledgeDelivery(handle);
  assert.equal(service.recordProof(handle, proof).satisfied, true);
  service.change(handle, [{ response: 'reconsider', basis, requirement: req.id, revision: req.revision }]);
  assert.deepEqual(service.attention(handle).outstanding, [req.id]);
  assert.equal(service.recordProof(handle, { ...proof, observation: 'Checked the alias again.' }).satisfied, true);
  assert.deepEqual(service.attention(handle).outstanding, []);
  assert.equal(service.finish(handle, finding(proof, 'first')).status, 'succeeded');
});

test('A requirement governs only its named operation', async () => {
  for (const operation of ['research', 'finding'] as const) {
    const fixture = await reviewOrders();
    const { service, run } = fixture;
    const req = { ...requirement(fixture), operation };
    service.seedRequirement(req);
    const { handle, proof } = await start(fixture, run('first'));
    service.acknowledgeDelivery(handle);
    if (operation === 'research') {
      assert.equal(commission(service, handle, fixture.question).kind, 'gap');
      assert.equal(service.recordProof(handle, proof).satisfied, true);
      assert.equal(commission(service, handle, fixture.question).kind, 'receipt');
    } else {
      assert.equal(service.finish(handle, finding(proof, 'first')).status, 'failed');
    }
  }
});

test('A replacement must examine an unresolved change before research or a finding', async () => {
  const fixture = await reviewOrders();
  const { service, run, question } = fixture;
  const req = requirement(fixture);
  service.seedRequirement(req);
  const first = await start(fixture, run('first'));
  service.change(first.handle, [{ response: 'reconsider', basis, requirement: req.id, revision: req.revision }]);
  assert.equal(service.finish(first.handle, finding(first.proof, 'first')).status, 'failed');
  const second = await start(fixture, run('second'));
  service.acknowledgeDelivery(second.handle);
  assert.equal(commission(service, second.handle, question).kind, 'gap');
  assert.equal(service.attention(second.handle).response, 'reconsider');
  assert.equal(service.finish(second.handle, finding(second.proof, 'second')).status, 'failed');
  const third = await start(fixture, run('third'));
  service.acknowledgeDelivery(third.handle);
  assert.equal(service.recordProof(third.handle, third.proof).satisfied, true);
  assert.equal(service.finish(third.handle, finding(third.proof, 'third')).status, 'succeeded');
});

test('An invalidated basis cannot be revived by a replacement or a new requirement revision', async () => {
  const fixture = await reviewOrders();
  const { service, run } = fixture;
  const req = requirement(fixture);
  service.seedRequirement(req);
  const first = await start(fixture, run('first'));
  service.change(first.handle, [{ response: 'invalidate', basis, requirement: req.id, revision: req.revision }]);
  assert.equal(service.finish(first.handle, finding(first.proof, 'first')).status, 'failed');
  const second = await start(fixture, run('second'));
  service.acknowledgeDelivery(second.handle);
  assert.equal(service.recordProof(second.handle, second.proof).satisfied, false);
  service.seedRequirement({ ...req, revision: '2' });
  assert.equal(service.recordProof(second.handle, { ...second.proof, revision: '2' }).satisfied, false);
  service.seedRequirement({ ...req, revision: '3', basis: { ...basis, stamps: [{ ...basis.stamps[0]!, collection: 2 }] } });
  assert.equal(service.recordProof(second.handle, { ...second.proof, revision: '3' }).satisfied, true);
  assert.equal(service.finish(second.handle, finding(second.proof, 'second')).status, 'succeeded');
});

test('Inform permits deliberate recall without notification or private scope stamps', async () => {
  const fixture = await reviewOrders();
  const { service, run } = fixture;
  const req = requirement(fixture);
  service.seedRequirement(req);
  const { handle } = await start(fixture, run('first'));
  assert.deepEqual(service.informationalChanges(handle), []);
  const notice = { response: 'inform', basis, requirement: req.id, revision: req.revision } as const;
  service.change(handle, [notice, { ...notice, requirement: 'unrelated' }]);
  assert.deepEqual(service.attention(handle).notifications, []);
  assert.deepEqual(service.informationalChanges(handle), [{ requirement: req.id, revision: req.revision }]);
  service.policy.setWithdrawn(run('first').commission, true);
  assert.throws(() => service.informationalChanges(handle));
});

test('A prior informational change cannot prevent an ordinary pinned commission from finishing', async () => {
  const fixture = await reviewOrders();
  const { service, run } = fixture;
  const req = requirement(fixture);
  service.seedRequirement(req);
  const first = await start(fixture, run('first'));
  const { terms } = service.settings(first.handle);
  service.acknowledgeDelivery(first.handle);
  service.change(first.handle, [{ response: 'inform', basis, requirement: req.id, revision: req.revision }]);
  assert.equal(service.finish(first.handle, finding(first.proof, 'first')).status, 'succeeded');
  const ordinary = { ...run('ordinary'), commission: 'Orders-pinned' };
  const parent = service.policy.commission(first.start.context, first.start.commission)!;
  service.policy.seedCommission(ordinary.context, { ...parent, ref: ordinary.commission });
  service.seedTerms(ordinary, { ...terms, revision: 'ordinary-r1', retrieval: undefined });
  const second = await start(fixture, ordinary);
  service.acknowledgeDelivery(second.handle);
  assert.throws(() => service.attention(second.handle), /Unavailable/);
  assert.equal(service.finish(second.handle, finding(second.proof, ordinary.attempt)).status, 'succeeded');
});

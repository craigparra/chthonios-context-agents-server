import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { registry, type Appointment, type DutyDisposition, type GraphItem, type TerminalOutcome } from '../src/identity.ts';
import { analyst, request, setup, type TestService } from './service.ts';

const context = 'orders';
const programme = 'Orders';

function retire(decision: string) {
  return { action: 'retire', actor: 'platform', decision } as const;
}

async function apply(
  { service, worker }: ReturnType<typeof setup>, target: string,
  change: Parameters<TestService['approveChange']>[2],
) {
  service.approveChange(context, target, change);
  return worker(change.actor).change(target, change);
}

function recordFor(agent: Appointment, mandate: string, kind: GraphItem['kind'], reference: string): GraphItem {
  return {
    owner: agent.id, programme, mandate, kind, reference,
    attribution: {
      ...agent.appointmentEvidence, id: 'original-' + reference, actor: agent.principal, action: 'start',
    },
    content: 'Private Orders evidence for ' + reference,
  };
}

async function assign(fixture: ReturnType<typeof setup>, instance: Appointment, commission: string, term?: number) {
  fixture.service.approveStart(context, instance.id, instance.principal, commission, term);
  const bound = await apply(fixture, instance.id, {
    action: 'assign', actor: programme, decision: 'assign-' + commission, commission,
  });
  const issued = fixture.service.policy.commission(context, commission);
  assert.ok(issued);
  return { bound, issued };
}

function outcomeFor(agent: Appointment, status: TerminalOutcome['status'], mandate?: string): TerminalOutcome {
  return {
    ref: 'outcome-' + status, actor: programme, target: agent.id, programme, status,
    ...(agent.commission ? { commission: agent.commission, mandate } : {}),
  };
}

test('a replacement worker recovers the Secretariat, both analysts and original attribution', async () => {
  const fixture = setup();
  const { service, worker } = fixture;
  const secretariat = await worker().appoint(request);
  service.approveStart(context, secretariat.id, secretariat.principal, 'C1');
  const orders = service.policy.commission(context, 'C1');
  assert.ok(orders);
  const ledger = await worker().appoint(analyst);
  const billingRequest = {
    ...analyst, requestId: 'appoint-billing', principal: 'billing-analyst', decision: 'billing-approval',
  };
  const billingId = service.approveAppointment(context, billingRequest, 'panel-grant');
  service.policy.bind(context, billingId, billingRequest.principal);
  service.approveRead(context, billingId, 'platform');
  const billing = await worker().appoint(billingRequest);
  const ledgerWork = await assign(fixture, ledger, 'Ledger');
  const billingWork = await assign(fixture, billing, 'Billing');
  const planDuty = recordFor(secretariat, orders.mandate, 'duty', 'plan');
  service.seedItem(secretariat.graph, planDuty);
  service.approveReview(context, secretariat.id, 'board', planDuty);
  const findings = [
    [ledger, recordFor(ledger, ledgerWork.issued.mandate, 'finding', 'ledger')],
    [billing, recordFor(billing, billingWork.issued.mandate, 'finding', 'billing')],
  ] as const;
  for (const [agent, finding] of findings) {
    service.seedItem(agent.graph, finding);
    service.approveReview(context, agent.id, 'board', finding);
  }
  const suspended = await apply(fixture, ledger.id, { action: 'suspend', actor: programme, decision: 'pause-ledger' });
  assert.equal(suspended.state, 'suspended');
  const reinstated = await apply(fixture, ledger.id, { action: 'reinstate', actor: programme, decision: 'resume-ledger' });
  assert.equal(reinstated.state, 'active');
  service.policy.bind(context, billing.id, 'billing-replacement');
  const rotated = await apply(fixture, billing.id, {
    action: 'bind', actor: programme, decision: 'rotate-billing', principal: 'billing-replacement',
  });
  for (const [agent, mandate, status] of [
    [reinstated, ledgerWork.issued.mandate, 'completed'],
    [rotated, billingWork.issued.mandate, 'failed'],
  ] as const) {
    assert.equal(await worker(agent.principal).eligible(agent.id, agent.principal, agent.commission!), true);
    const outcome = outcomeFor(agent, status, mandate);
    service.recordOutcome(context, outcome);
    const archived = await apply(fixture, agent.id, retire('retire-' + status));
    assert.equal(archived.history.at(-1)?.closure?.outcome, outcome.ref);
    assert.equal(archived.principal, agent.principal);
    assert.equal(archived.request.principal, agent.request.principal);
    assert.equal(await worker(agent.principal).eligible(agent.id, agent.principal, agent.commission!), false);
  }

  const restarted = worker();
  const overseer = worker('board');
  const issuer = worker(programme);
  assert.equal(service.graphs.size, 5);
  assert.deepEqual(await restarted.read(secretariat.id), secretariat);
  assert.deepEqual(await overseer.review(secretariat.id, 'Orders', 'plan'), planDuty);
  for (const [agent, finding] of findings) {
    assert.equal((await restarted.read(agent.id))?.state, 'archived');
    assert.deepEqual(await overseer.review(agent.id, 'Orders', finding.reference), finding);
    const replacement = {
      action: 'assign', actor: programme, decision: 'replace-' + finding.reference,
      commission: 'replacement-' + finding.reference,
    } as const;
    service.approveStart(context, agent.id, (await restarted.read(agent.id))!.principal, replacement.commission);
    service.approveChange(context, agent.id, replacement);
    await assert.rejects(issuer.change(agent.id, replacement), /inactive/i);
  }
  assert.equal(await worker(secretariat.principal).eligible(secretariat.id, secretariat.principal, 'C1'), true);
  service.withdraw(orders.grant);
  assert.equal(await worker(secretariat.principal).eligible(secretariat.id, secretariat.principal, 'C1'), false);
});

test('withdrawal leaves independently scoped review and disposition rights', async () => {
  const { service, worker } = setup();
  const secretariat = await worker().appoint(request);
  const office = worker(secretariat.principal);
  service.approveStart(context, secretariat.id, secretariat.principal, 'C1');
  const issued = service.policy.commission(context, 'C1');
  assert.ok(issued);
  const planDuty = recordFor(secretariat, issued.mandate, 'duty', 'plan');
  const procurement = { ...planDuty, programme: 'Procurement', mandate: 'Procurement-mandate' };
  const finding = { ...planDuty, reference: 'receipt', kind: 'finding' } as const;
  for (const record of [planDuty, procurement, finding]) service.seedItem(secretariat.graph, record);
  service.approveReview(context, secretariat.id, 'reviewer', planDuty);
  service.approveDisposition(context, secretariat.id, 'disposer', planDuty);
  service.approveDisposition(context, secretariat.id, 'disposer', finding);
  service.approveRead(context, secretariat.id, 'outsider');
  const outsider = worker('outsider');
  const reviewer = worker('reviewer');
  const disposer = worker('disposer');
  assert.equal(await office.eligible(secretariat.id, secretariat.principal, 'C1'), true);
  service.withdraw(issued.grant);
  assert.deepEqual(await outsider.read(secretariat.id), secretariat);
  assert.deepEqual(await reviewer.review(secretariat.id, 'Orders', 'plan'), planDuty);
  assert.equal(await outsider.canDispose(secretariat.id, 'Orders', 'plan'), false);
  await assert.rejects(outsider.review(secretariat.id, 'Orders', 'plan'), /authority/i);
  assert.equal(await reviewer.canDispose(secretariat.id, 'Orders', 'plan'), false);
  assert.equal(await disposer.canDispose(secretariat.id, 'Orders', 'plan'), true);
  assert.equal(await disposer.canDispose(secretariat.id, 'Procurement', 'plan'), false);
  assert.equal(await disposer.canDispose(secretariat.id, 'Orders', 'receipt'), false);
  await assert.rejects(disposer.review(secretariat.id, 'Orders', 'plan'), /authority/i);
  assert.equal(await office.eligible(secretariat.id, secretariat.principal, 'C1'), false);
});

test('standing retirement requires an accepted transfer and preserves only the duty references', async () => {
  const { service, worker } = setup();
  const admin = worker();
  const secretariat = await admin.appoint(request);
  const planDuty = recordFor(secretariat, 'orders-mandate', 'duty', 'plan');
  service.seedItem(secretariat.graph, planDuty);
  const retirement = retire('retire-office');
  service.approveChange(context, secretariat.id, retirement);
  await assert.rejects(admin.change(secretariat.id, retirement), /duty/i);
  const incomplete: DutyDisposition = {
    ref: 'transfer-incomplete', actor: 'disposer', action: 'transfer',
    originalDecision: planDuty.attribution.id,
  };
  service.approveDisposition(context, secretariat.id, 'disposer', planDuty);
  service.recordDisposition(context, planDuty, {
    ...incomplete, action: 'close', ref: 'wrong-original', originalDecision: 'unrelated-decision',
  });
  await assert.rejects(admin.change(secretariat.id, retirement), /duty/i);
  service.recordDisposition(context, planDuty, incomplete);
  await assert.rejects(admin.change(secretariat.id, retirement), /duty/i);
  const disposition: DutyDisposition = {
    ...incomplete, ref: 'transfer-accepted', acceptance: { participant: 'receiving-office', decision: 'accept-plan' },
  };
  service.recordDisposition(context, planDuty, disposition);
  await assert.rejects(admin.change(secretariat.id, retirement), /duty/i);
  service.acceptTransfer(context, planDuty, disposition);
  const verifiedClosure = {
    version: service.policy.version(context),
    duties: [{
      programme, mandate: planDuty.mandate, duty: 'plan', originalDecision: planDuty.attribution.id, disposition,
    }],
  };
  const archived = await admin.change(secretariat.id, retirement);
  assert.equal(archived.state, 'archived');
  assert.deepEqual(archived.history.at(-1)?.closure, verifiedClosure);
  assert.deepEqual(await worker().change(secretariat.id, retirement), archived);
  assert.equal(JSON.stringify(await worker().read(secretariat.id)).includes(planDuty.content), false);
  await assert.rejects(admin.review(secretariat.id, 'Orders', 'plan'), /authority/i);
  const newStandingRequest = { ...request, requestId: 'another', decision: 'another-approval' };
  const slot = service.approveAppointment(context, newStandingRequest, 'constitution');
  assert.equal(slot, secretariat.id);
  await assert.rejects(admin.appoint(newStandingRequest), /conflict/i);
});

for (const status of ['completed', 'failed', 'cancelled', 'expired'] as const) {
  test('an assigned analyst requires an approved ' + status + ' outcome', async () => {
    const fixture = setup();
    const { service, worker } = fixture;
    const agent = await worker().appoint(analyst);
    const { bound, issued } = await assign(fixture, agent, 'Ledger', 10);
    const retirement = retire('retire-' + status);
    service.approveChange(context, agent.id, retirement);
    await assert.rejects(worker().change(agent.id, retirement), /outcome/i);
    const outcome = outcomeFor(bound, status, issued.mandate);
    for (const [ref, fields] of [
      ['wrong-programme', { programme: 'Procurement' }],
      ['wrong-commission', { commission: 'Billing' }],
      ['wrong-mandate', { mandate: 'Procurement-mandate' }],
    ] as const) {
      service.recordOutcome(context, { ...outcome, ...fields, ref });
      await assert.rejects(worker().change(agent.id, retirement), /outcome/i);
    }
    service.recordOutcome(context, outcome);
    if (status === 'expired') {
      await assert.rejects(worker().change(agent.id, retirement), /outcome/i);
      service.policy.setTime(10);
    }
    service.withdraw(outcome.ref);
    await assert.rejects(worker().change(agent.id, retirement), /outcome/i);
    service.restore(outcome.ref);
    const archived = await worker().change(agent.id, retirement);
    assert.equal(archived.state, 'archived');
    assert.equal(archived.history.at(-1)?.closure?.outcome, outcome.ref);
  });
}

test('retirement of an unassigned analyst requires explicit cancellation', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(analyst);
  const retirement = retire('retire-unused');
  service.approveChange(context, agent.id, retirement);
  await assert.rejects(worker().change(agent.id, retirement), /outcome/i);
  service.recordOutcome(context, outcomeFor(agent, 'completed'));
  await assert.rejects(worker().change(agent.id, retirement), /outcome/i);
  const outcome = outcomeFor(agent, 'cancelled');
  service.recordOutcome(context, outcome);
  const archived = await worker().change(agent.id, retirement);
  assert.equal(archived.history.at(-1)?.closure?.outcome, outcome.ref);
});

for (const action of ['close', 'escalate'] as const) {
  test('a standing retirement with an authorised ' + action + ' disposition uses a current facts version', async () => {
    const { service, worker } = setup();
    const agent = await worker().appoint(request);
    const planDuty = recordFor(agent, 'orders-mandate', 'duty', 'plan');
    service.seedItem(agent.graph, planDuty);
    const retirement = retire('retire-office');
    service.approveChange(context, agent.id, retirement);
    const disposition = {
      ref: 'disposition-' + action, actor: 'disposer', action, originalDecision: planDuty.attribution.id,
    };
    service.recordDisposition(context, planDuty, disposition);
    await assert.rejects(worker().change(agent.id, retirement), /duty/i);
    service.approveDisposition(context, agent.id, 'disposer', planDuty);
    service.beforeWrite = () => service.withdraw(disposition.ref);
    await assert.rejects(worker().change(agent.id, retirement), /stale/i);
    assert.deepEqual(await worker().read(agent.id), agent);
    await assert.rejects(worker().change(agent.id, retirement), /duty/i);
    service.restore(disposition.ref);
    const archived = await worker().change(agent.id, retirement);
    assert.deepEqual(archived.history.at(-1)?.closure?.duties[0]?.disposition, disposition);
  });
}

test('a newly indexed duty defeats retirement even when another programme uses the same duty ID', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(request);
  const ordersDuty = recordFor(agent, 'orders-mandate', 'duty', 'plan');
  const procurementDuty = { ...ordersDuty, programme: 'Procurement', mandate: 'procurement-mandate' };
  service.seedItem(agent.graph, ordersDuty);
  service.approveDisposition(context, agent.id, 'disposer', ordersDuty);
  const ordersDisposition = {
    ref: 'close-orders-plan', actor: 'disposer', action: 'close', originalDecision: ordersDuty.attribution.id,
  } as const;
  service.recordDisposition(context, ordersDuty, ordersDisposition);
  const retirement = retire('retire-office');
  service.approveChange(context, agent.id, retirement);

  service.beforeWrite = () => service.seedItem(agent.graph, procurementDuty);
  await assert.rejects(worker().change(agent.id, retirement), /stale/i);
  await assert.rejects(worker().change(agent.id, retirement), /duty/i);
  assert.deepEqual(await worker().read(agent.id), agent);

  const procurementDisposition = { ...ordersDisposition, ref: 'close-procurement-plan' };
  service.approveDisposition(context, agent.id, 'disposer', procurementDuty);
  service.recordDisposition(context, procurementDuty, procurementDisposition);
  const archived = await worker().change(agent.id, retirement);
  assert.deepEqual(archived.history.at(-1)?.closure?.duties.map(({ programme, duty, disposition }) =>
    [programme, duty, disposition?.ref]), [
    ['Orders', 'plan', 'close-orders-plan'],
    ['Procurement', 'plan', 'close-procurement-plan'],
  ]);
});

test('a permit naming a different duty cannot authorise retirement', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(request);
  const duty = recordFor(agent, 'orders-mandate', 'duty', 'plan');
  service.seedItem(agent.graph, duty);
  service.approveDisposition(context, agent.id, 'disposer', duty);
  service.recordDisposition(context, duty, {
    ref: 'close-plan', action: 'close', actor: 'disposer', originalDecision: duty.attribution.id,
  });
  const retirement = retire('retire-office');
  service.approveChange(context, agent.id, retirement);
  const inconsistent = registry(service, context, 'platform', {
    commission: (context, ref) => service.policy.commission(context, ref),
    check: (query) => {
      const permit = service.policy.check(query);
      if (permit && query.action === 'disposition') {
        return {
          ...permit,
          evidence: { ...permit.evidence, disposition: { programme, mandate: duty.mandate, item: 'receipt' } },
        };
      }
      return permit;
    },
  });
  await assert.rejects(inconsistent.change(agent.id, retirement), /duty/i);
  assert.equal((await worker().change(agent.id, retirement)).state, 'archived');
});

test('an outcome permit must still describe the assigned commission', async () => {
  const fixture = setup();
  const { service, worker } = fixture;
  const agent = await worker().appoint(analyst);
  const { bound, issued } = await assign(fixture, agent, 'Ledger');
  const outcome = outcomeFor(bound, 'completed', issued.mandate);
  service.recordOutcome(context, outcome);
  const retirement = retire('retire-ledger');
  service.approveChange(context, agent.id, retirement);
  const inconsistent = registry(service, context, 'platform', {
    commission: (context, ref) => service.policy.commission(context, ref),
    check: (query) => {
      const permit = service.policy.check(query);
      return permit && query.action === 'outcome'
        ? { ...permit, evidence: { ...permit.evidence, outcome: { ...outcome, commission: 'Billing' } } }
        : permit;
    },
  });
  await assert.rejects(inconsistent.change(agent.id, retirement), /outcome/i);
  assert.equal((await worker().change(agent.id, retirement)).state, 'archived');
});

test('mutating a returned outcome permit leaves the next check and retirement intact', async () => {
  const fixture = setup();
  const { service, worker } = fixture;
  const agent = await worker().appoint(analyst);
  const { bound, issued } = await assign(fixture, agent, 'Ledger', 10);
  const outcome = outcomeFor(bound, 'completed', issued.mandate);
  service.recordOutcome(context, outcome);
  const retirement = retire('retire-ledger');
  service.approveChange(context, agent.id, retirement);
  const query = {
    action: 'outcome', actor: retirement.actor, context, target: agent.id, current: bound, ref: outcome.ref,
  } as const;
  const returned = service.policy.check(query);
  assert.ok(returned?.evidence.outcome);
  Object.assign(returned.evidence.outcome, { status: 'expired' });
  assert.equal(returned.evidence.outcome.status, 'expired');
  assert.equal(service.policy.check(query)?.evidence.outcome?.status, 'completed');

  const archived = await worker().change(agent.id, retirement);
  assert.equal(archived.state, 'archived');
  assert.equal(archived.history.at(-1)?.closure?.outcome, outcome.ref);
});

test('cancellation of an unused analyst prevents assignment', async () => {
  const { service, worker } = setup();
  const agent = await worker().appoint(analyst);
  service.approveStart(context, agent.id, agent.principal, 'Ledger');
  const change = { action: 'assign', actor: programme, decision: 'assign-ledger', commission: 'Ledger' } as const;
  service.approveChange(context, agent.id, change);
  service.recordOutcome(context, outcomeFor(agent, 'cancelled'));
  await assert.rejects(worker(programme).change(agent.id, change), /authority/i);
  assert.deepEqual(await worker().read(agent.id), agent);
});

test('cancellation blocks starts while an open duty prevents retirement', async () => {
  const fixture = setup();
  const { service, worker } = fixture;
  const agent = await worker().appoint(analyst);
  const { bound, issued } = await assign(fixture, agent, 'Ledger');
  const duty = recordFor(agent, issued.mandate, 'duty', 'plan');
  service.seedItem(agent.graph, duty);
  const outcome = outcomeFor(bound, 'cancelled', issued.mandate);
  service.recordOutcome(context, outcome);
  const retirement = retire('retire-ledger');
  service.approveChange(context, agent.id, retirement);
  await assert.rejects(worker().change(agent.id, retirement), /duty/i);
  const client = worker(agent.principal);
  assert.equal(await client.eligible(agent.id, agent.principal, issued.ref), false);
  service.withdraw(outcome.ref);
  assert.equal(await client.eligible(agent.id, agent.principal, issued.ref), true);
  service.restore(outcome.ref);
  service.approveDisposition(context, agent.id, 'board', duty);
  service.recordDisposition(context, duty, {
    ref: 'close-plan', action: 'close', actor: 'board', originalDecision: duty.attribution.id,
  });
  const archived = await worker().change(agent.id, retirement);
  assert.equal(archived.history.at(-1)?.closure?.outcome, outcome.ref);
});

test('archive seals the instance graph while preserving historical review and class memory', async () => {
  const fixture = setup();
  const { service, worker } = fixture;
  const agent = await worker().appoint(request);
  const finding = recordFor(agent, 'orders-mandate', 'finding', 'receipt');
  service.seedItem(agent.graph, finding);
  service.approveReview(context, agent.id, 'board', finding);
  const archived = await apply(fixture, agent.id, retire('retire-office'));
  for (const kind of ['duty', 'finding'] as const) {
    assert.throws(() => service.seedItem(agent.graph, recordFor(agent, 'orders-mandate', kind, 'late')), /archived/i);
  }
  assert.deepEqual(await worker().read(agent.id), archived);
  assert.deepEqual(await worker('board').review(agent.id, programme, 'receipt'), finding);
  const lesson = { ...finding, owner: service.graphs.get(agent.classGraph)!, content: 'Shared lesson' };
  service.seedItem(agent.classGraph, lesson);
  assert.deepEqual(await service.item(agent.classGraph, programme, lesson.reference), lesson);
});

test('an unrelated outcome cannot mask a cancellation or replace it at retirement', async () => {
  const fixture = setup();
  const { service, worker } = fixture;
  const agent = await worker().appoint(analyst);
  const { bound, issued } = await assign(fixture, agent, 'Ledger');
  const outcome = outcomeFor(bound, 'cancelled', issued.mandate);
  service.recordOutcome(context, outcome);
  service.recordOutcome(context, { ...outcome, ref: 'other-outcome', commission: 'Billing' });
  assert.equal(await worker(agent.principal).eligible(agent.id, agent.principal, issued.ref), false);
  const archived = await apply(fixture, agent.id, retire('close-ledger'));
  assert.equal(archived.history.at(-1)?.closure?.outcome, outcome.ref);
});

test('conflicting outcomes block starts and retirement until resolved', async () => {
  const fixture = setup();
  const { service, worker } = fixture;
  const agent = await worker().appoint(analyst);
  const { bound, issued } = await assign(fixture, agent, 'Ledger');
  const cancelled = outcomeFor(bound, 'cancelled', issued.mandate);
  const completed = outcomeFor(bound, 'completed', issued.mandate);
  service.recordOutcome(context, cancelled);
  service.recordOutcome(context, completed);
  assert.equal(await worker(agent.principal).eligible(agent.id, agent.principal, issued.ref), false);
  const retirement = retire('close-ledger');
  service.approveChange(context, agent.id, retirement);
  await assert.rejects(worker().change(agent.id, retirement), /conflicting terminal outcomes/i);
  service.withdraw(completed.ref);
  const archived = await worker().change(agent.id, retirement);
  assert.equal(archived.history.at(-1)?.closure?.outcome, cancelled.ref);
});

test('restoring an appointment cancellation blocks work assigned during withdrawal', async () => {
  const fixture = setup();
  const { service, worker } = fixture;
  const agent = await worker().appoint(analyst);
  const cancellation = outcomeFor(agent, 'cancelled');
  service.recordOutcome(context, cancellation);
  service.withdraw(cancellation.ref);
  const { issued } = await assign(fixture, agent, 'Ledger');
  service.restore(cancellation.ref);
  assert.equal(await worker(agent.principal).eligible(agent.id, agent.principal, issued.ref), false);
});

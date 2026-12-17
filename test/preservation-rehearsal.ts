import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registry, type Appointment, type GraphItem } from '../src/identity.ts';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import { inspect, retrieve } from '../src/memory/read.ts';
import { settleFormation } from '../src/memory/verification.ts';
import { dispositionHistory, sources } from '../src/preservation/archive.ts';
import { determine, requirementFor } from '../src/preservation/commitment.ts';
import { dispose } from '../src/preservation/disposition.ts';
import { readReconsideration, sweep } from '../src/preservation/maintenance.ts';
import { select, type Manifest } from '../src/preservation/manifest.ts';
import { eligible, prune } from '../src/preservation/pruning.ts';
import { discover } from '../src/retrieval/discovery.ts';
import { ledgerText, monday, ordersPin } from './preservation-fixture.ts';
import { ordersCase, type OrdersCase } from './preservation-service.ts';

type Account = Readonly<{
  actor: string; authority: string; at: number; collection: number; examined: readonly string[];
}>;
type Summary = Readonly<{
  appointment: Appointment['state']; beforeClearance: Appointment['state'];
  custodian: string; transfer: string;
  routine: readonly string[]; citations: readonly string[]; gaps: readonly string[];
  archiveEffects: number; outstanding: readonly string[]; remediation: boolean;
  reviewerHistory: readonly string[]; inspectorHistory: readonly string[];
  monday: Readonly<{ available: boolean; considered: boolean }>;
  tuesday: Account; wednesday: Account & { judgement: string };
}>;

function recover({ service, store, grant, op, custodian }: OrdersCase) {
  // Drop the reply at the client boundary. Neither receipt nor work hint
  // reaches the new clients. An exact retry must find the original effect.
  determine(store, grant, op);
  assert.equal(store.effects(), 1);
  const retry = determine(store, structuredClone(grant), structuredClone(op));
  assert.equal(retry.kind, 'committed');
  assert.deepEqual(retry.receipt.effect, op.target);
  assert.equal(store.effects(), 1);
  const page = sweep(store, structuredClone(custodian), 1);
  assert.equal(page.partial, false);
  assert.equal(page.results[0]?.kind, 'committed');
  const { decisions, attachments, reservations, checks, coverage } = service.custody();
  assert.deepEqual([decisions.length, attachments.length, reservations.length], [1, 1, 1]);
  assert.equal(checks[0]?.result, 'verified');
  return { decision: decisions[0]!, duty: attachments[0]!, coverage };
}

function finish({ service, request, handle, mapping7, receipt, executor }: OrdersCase) {
  const { start, finish, invalidated } = service.finish(handle, {
    status: 'succeeded', reporter: 'agent-server',
    result: { answer: 'The dependency holds for this export.', evidence: [mapping7] },
  });
  assert.ok(!invalidated && finish?.status === 'succeeded');
  assert.equal(finish.performer, request.appointment);
  assert.deepEqual(finish.result.evidence, [mapping7]);
  assert.ok(settleFormation(service, executor, receipt));
  const { settlement } = service.verification(executor, receipt);
  assert.ok(settlement);
  for (const ref of start.chain) {
    const balance = service.policy.balance(start.context, ref)!;
    assert.equal(balance.held, 0);
    assert.equal(balance.spent, finish.charged + settlement.charged);
    assert.equal(balance.available, balance.ceiling - balance.spent);
  }
}

async function retire(f: OrdersCase, attachment: Pin) {
  const { request: { context, appointment, commission }, service, store, op, custodian } = f;
  const { policy, identity } = service;
  const analyst = identity.agents.get(appointment)!;
  const { programme, mandate } = policy.commission(context, commission)!;
  const duty: GraphItem = {
    owner: appointment, programme, mandate, kind: 'duty', reference: 'review-next-export',
    attribution: analyst.history.at(-1)!.evidence, content: 'Review the next export against the finding.',
  };
  identity.seedItem(analyst.graph, duty);
  const transfer = {
    action: 'transfer', actor: programme, ref: 'transfer-review', originalDecision: duty.attribution.id,
    acceptance: { participant: 'Secretariat', decision: 'accept-review' },
  } as const;
  identity.approveDisposition(context, appointment, programme, duty);
  identity.recordDisposition(context, duty, transfer);
  identity.acceptTransfer(context, duty, transfer);
  identity.recordOutcome(context, { ref: 'outcome-' + commission, actor: programme, target: appointment,
    status: 'completed', programme, mandate, commission });
  const change = { action: 'retire', actor: programme, decision: 'archive-' + commission } as const;
  identity.approveChange(context, appointment, change);
  const office = registry(identity, context, programme, policy);
  const oversight = { ...f.reviewer, actor: programme, purpose: 'close appointment' };
  service.allowPin(oversight, op.target, 'read', true);

  // The separate transfer is complete. The programme still has to trace
  // this analyst's determination to standing coverage before calling change.
  function close() {
    const accepted = store.atomic(tx => {
      if (!service.permitted(oversight, op.target, 'read')) return;
      const record = tx.read('records', op.target);
      if (record?.tag !== 'decision' || record.formation.appointment !== appointment ||
          !service.permitted(oversight, record.attachment, 'read')) return;
      const attachment = tx.read('records', record.attachment);
      if (attachment?.tag !== 'attachment' || pinKey(attachment.decision) !== pinKey(record.pin) ||
          !requirementFor(tx, attachment) || !tx.pruning?.maintains(custodian, attachment)) return;
      const reservation = tx.read('reservations', attachment.reservation);
      return reservation?.undertaking && pinKey(reservation.undertaking) === pinKey(attachment.undertaking.pin) &&
        pinKey(reservation.decision) === pinKey(record.pin);
    });
    if (accepted) return office.change(appointment, change);
  }
  assert.equal(close(), undefined);
  const beforeClearance = identity.agents.get(appointment)!.state;
  service.allowPin(oversight, attachment, 'read', true);
  const archived = await close();
  assert.ok(archived);
  const last = archived.history.at(-1)!;
  assert.equal(last.action, 'retire');
  assert.equal(last.closure.duties.length, 1);
  const acceptance = last.closure.duties[0]?.disposition?.acceptance;
  assert.ok(acceptance);
  return { appointment: archived.state, beforeClearance, transfer: acceptance.participant };
}

const counter = ordersPin('Statement', 'counterexample');
const qualification = ordersPin('Contract', 'qualification');

function later(f: OrdersCase, perspective: 'subsequent' | 'reassessed', actor: string,
    authority: Pin, examined: readonly Pin[]) {
  const { service, source, store } = f;
  const frame = monday(source);
  const effectiveAt = service.policy.now();
  const access = { ...f.reviewer, actor, purpose: frame.purpose };
  const view = { ...access, revision: actor + '-1' };
  const basis = { ...frame.basis, stamps: frame.basis.stamps.map(s => ({ ...s, collection: 15 })) };
  service.allowPin(access, authority, 'assess', true);
  for (const { pin } of frame.members) service.allowPin(access, pin, 'read', true);
  const result = select({ ...frame, basis, actor, authority, perspective, view, effectiveAt,
    recordedAt: service.policy.now(), examined,
    pages: frame.pages.map(p => ({ ...p, basis, view, effectiveAt,
      granted: p.members.every(pin => service.permitted(access, pin, 'read')) })),
  });
  assert.ok(result.ready && service.permitted(access, authority, 'assess'));
  const { manifest } = result;
  for (const { pin, digest } of manifest.evidence) {
    const item = store.atomic(tx => tx.custody?.material(access, pin, access.recipient));
    assert.ok(item?.source.granted);
    assert.equal(createHash('sha256').update(item.source.text).digest('hex'), digest);
  }
  return manifest;
}

function reconsider(f: OrdersCase) {
  const { service, op } = f;
  const terms = service.custodyTerms(op.target);
  const { assessment } = terms;
  service.policy.setTime(20);
  const subsequent = later(f, 'subsequent', 'Investigator', ordersPin('Mandate', 'investigate'), [counter]);
  service.reassessSince.set(pinKey(op.target), subsequent.recordedAt);
  service.policy.setTime(30);
  const reassessed = later(f, 'reassessed', assessment.issuer, assessment.authority, [counter, qualification]);
  const renewal = { ...assessment, pin: ordersPin('Assessment', 'reconsidered'), at: reassessed.recordedAt,
    reconsideration: { subsequent, reassessed },
    reasons: ['The finding stands for the named export only.', 'The retained mapping still verifies that dependency.'] };
  service.setTerms(op.target, { ...terms, assessment: renewal });
  return renewal;
}

function account(manifest: Manifest): Account {
  return { actor: manifest.actor, authority: manifest.authority.name, at: manifest.recordedAt,
    collection: manifest.coverage.stamps[0]!.collection, examined: manifest.examined.map(pin => pin.name) };
}

function history({ store, source }: OrdersCase, access: Access) {
  return dispositionHistory(store, access, source).map(pin => {
    const record = store.atomic(tx => tx.read('records', pin));
    assert.equal(record?.tag, 'disposition');
    assert.deepEqual(record.source, source);
    return record.action;
  });
}

export async function rehearse(branch: 'archive' | 'gap' | 'destroy' | 'late'): Promise<Summary> {
  const f = await ordersCase({ late: branch === 'late' });
  const { service, store, source, reviewer, entry, custodian, op, receipt } = f;
  const { decision, duty, coverage } = recover(f);
  finish(f);
  const retirement = await retire(f, decision.attachment);
  const renewal = reconsider(f);
  const { routine } = service.indexLedger(f);
  const request = service.schedulePruning(source, op.basis);
  const [payload] = eligible(store, custodian, 1).items;
  assert.ok(payload);
  assert.equal(prune(store, custodian, { ...request, payload }).kind, 'committed');
  assert.equal(service.archiveState().archived, true);

  const { work, retained } = service.custody();
  const copy = retained[0]!;
  service.permitRetained(reviewer, copy);
  assert.deepEqual(retrieve(service, reviewer, entry)?.sources[0]?.location, copy.pin);
  if (branch === 'gap') service.missing.add(pinKey(copy.pin));
  service.policy.setTime(work[0]!.due);
  assert.equal(sweep(store, custodian, 1).results[0]?.kind, 'committed');
  const inspector = { ...reviewer, actor: 'Inspector', purpose: 'audit disposition' };
  service.allowPin(inspector, source, 'disposition', true);
  if (branch === 'destroy') {
    service.policy.setTime(duty.requirement.period.until);
    const order = service.scheduleDisposition(source, op.basis, 'destroy');
    assert.equal(dispose(store, custodian, order).kind, 'committed');
    assert.equal(store.retained(source).length, 0);
    assert.ok(!JSON.stringify(service.inventory()).includes(ledgerText));
    assert.deepEqual(history(f, inspector), []);
    service.allowPin(inspector, order.target, 'disposition', true);
  }

  const found = discover(routine, sources(store, reviewer));
  const view = retrieve(service, reviewer, entry);
  assert.ok(view);
  assert.equal(inspect(service, reviewer, receipt)?.state, 'verified');
  const final = service.custody();
  const { checks, decisions, work: outstanding } = final;
  const latest = checks.at(-1)!;
  const read = () => readReconsideration(store, structuredClone(reviewer), structuredClone(latest.pin));
  assert.equal(read(), undefined);
  for (const pin of [latest.pin, duty.pin, decision.pin, renewal.pin]) service.allowPin(reviewer, pin, 'read', true);
  for (const manifest of Object.values(renewal.reconsideration)) {
    const { proposal, policy, criterion, authority, coverage } = manifest;
    for (const pin of [proposal, policy, criterion, authority, ...coverage.stamps.map(s => s.scope),
      ...coverage.members.map(m => m.pin)]) service.allowPin(reviewer, pin, 'read', true);
  }
  const saved = read();
  assert.ok(saved?.reconsideration);
  assert.deepEqual(saved.reconsideration, renewal.reconsideration);
  assert.deepEqual(saved.pin, renewal.pin);
  const tuesday = account(saved.reconsideration.subsequent);
  const current = account(saved.reconsideration.reassessed);
  assert.equal(saved.issuer, current.actor);
  assert.equal(saved.at, current.at);
  service.allowPin(reviewer, counter, 'read', false);
  assert.equal(read(), undefined);
  assert.deepEqual(latest.work.attachment, duty.pin);
  assert.equal(latest.result, branch === 'gap' ? 'failed' : 'verified');
  assert.deepEqual(decisions, [decision]);
  assert.deepEqual(final.coverage, coverage);
  assert.deepEqual(final.attachments, [duty]);
  const considered = decision.manifests.find(m => m.perspective === 'considered')!;
  assert.equal(considered.actor, f.request.actor);
  assert.deepEqual(decision.formation.source, source);
  assert.deepEqual(decision.formation.entry, entry);
  const scope = coverage.find(c => pinKey(c.pin) === pinKey(duty.coverage))!.coverage;
  assert.equal(scope.status, 'complete');
  return structuredClone({
    ...retirement, custodian: duty.undertaking.custodian,
    routine: found.selected.map(hit => hit.entry.revision),
    citations: view.sources.map(s => s.pin.revision), gaps: view.gaps.map(p => p.revision),
    archiveEffects: checks.filter(c => c.work.action === 'archive').length,
    outstanding: outstanding.map(w => w.action), remediation: latest.remediation.open,
    reviewerHistory: history(f, reviewer), inspectorHistory: history(f, inspector),
    monday: { available: scope.members.some(m => pinKey(m.pin) === pinKey(counter)),
      considered: considered.examined.some(pin => pinKey(pin) === pinKey(counter)) },
    tuesday, wednesday: { ...current, judgement: saved.reasons[0]! },
  });
}

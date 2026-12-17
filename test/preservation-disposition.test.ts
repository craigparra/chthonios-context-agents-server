import assert from 'node:assert/strict';
import test from 'node:test';
import { pinKey } from '../src/memory/policy.ts';
import { retrieve } from '../src/memory/read.ts';
import { dispositionHistory } from '../src/preservation/archive.ts';
import { determine } from '../src/preservation/commitment.ts';
import { dispose } from '../src/preservation/disposition.ts';
import { maintain } from '../src/preservation/maintenance.ts';
import { apply } from '../src/preservation/operations.ts';
import { eligible, prune } from '../src/preservation/pruning.ts';
import { dependencies } from './preservation-dependencies.ts';
import { ledgerText } from './preservation-fixture.ts';
import { ordersCase } from './preservation-service.ts';

const expiry = 12 + 7 * 365;
async function shared(pruned = false) {
  const f = await ordersCase({ years: 3 });
  const { service, store, source, grant, op, issue, custodian, reviewer } = f;
  assert.equal(determine(store, grant, op).kind, 'committed');
  const long = issue('dependency');
  assert.equal(determine(store, long.grant, long.op).kind, 'committed');
  service.indexLedger(f);
  const { retained, work } = service.custody();
  service.permitRetained(reviewer, retained[0]!);
  if (pruned) {
    const request = service.schedulePruning(source, op.basis);
    const payload = eligible(store, custodian, 1).items[0]!;
    assert.equal(prune(store, custodian, { ...request, payload }).kind, 'committed');
  }
  const inventory = () => service.inventory();
  const schedule = (action: 'destroy' | 'retain' = 'destroy') => service.scheduleDisposition(source, op.basis, action);
  return { ...f, schedule, inventory, hint: work[1]! };
}

test('expiry gives no destruction authority', async () => {
  const { service, store, custodian, schedule, source, inventory } = await shared();
  service.policy.setTime(12 + 3 * 365);
  const request = schedule('retain');
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  service.policy.setTime(expiry);
  const expiredOnly = dispose(store, custodian, { ...request, payload: { ...request.payload, action: 'destroy' } });
  assert.notEqual(expiredOnly.kind, 'committed');
  const before = inventory().copies;
  const permanent = dispose(store, custodian, request);
  assert.equal(permanent.kind, 'committed');
  assert.deepEqual(inventory().copies, before);
  assert.equal(store.retained(source)[0]?.copy.text, ledgerText);
  assert.equal(dispose(store, custodian, schedule()).kind, 'pending');
});

test('hold wins during disposition', async () => {
  const { service, store, custodian, schedule, source, inventory } = await shared();
  service.policy.setTime(expiry);
  const request = schedule();
  const beforeDestroyWithHold = inventory();
  store.beforePublish(() => service.holds.add(pinKey(source)));
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  const afterHold = inventory();
  assert.deepEqual(afterHold, beforeDestroyWithHold);
  service.holds.clear();
  store.failNextPublish();
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  assert.deepEqual(inventory(), beforeDestroyWithHold);
  assert.equal(dispose(store, custodian, request).kind, 'committed');
});

for (const pruned of [false, true]) {
  test('late archive cannot resurrect revision 7' + (pruned ? ' after pruning' : ''), async () => {
    const { service, store, custodian, source, reviewer, entry, inventory, schedule, hint } = await shared(pruned);
    service.policy.setTime(expiry);
    const request = schedule();
    const { report, summary, soleClaim, broadLesson, narrowerLesson } = dependencies(source);
    const before = inventory();
    assert.equal(before.materials.some(row => row.content.text === ledgerText), !pruned);
    assert.equal(before.affectedExtracts[0]?.text, 'order number →');
    assert.equal(before.staging[0]?.text, ledgerText);
    assert.ok(before.derived.find(r => pinKey(r.pin) === pinKey(report))?.text?.includes(ledgerText));
    const destroyed = dispose(store, custodian, request);
    assert.equal(destroyed.kind, 'committed');
    const afterDestroy = inventory();
    const retry = dispose(store, custodian, request);
    assert.deepEqual(retry, destroyed);
    assert.equal(JSON.stringify(inventory()).includes('Ledger reads order number → orderNumber.'), false);
    assert.equal(inventory().affectedExtracts.length, 0);
    assert.equal(JSON.stringify(inventory()).includes('order number →'), false);
    assert.equal(afterDestroy.staging.length, 0);
    assert.equal(afterDestroy.copies.length, 0);
    assert.equal(afterDestroy.work.length, 0);
    assert.equal(afterDestroy.materials.find(r => r.content.ref.revision === '8')?.content.text, 'replacement');
    assert.equal(service.custody().decisions.length, 2);
    const derived = (p: typeof source) => inventory().derived.find(r => pinKey(r.pin) === pinKey(p));
    for (const pin of [report, summary, broadLesson]) assert.equal(derived(pin), undefined);
    assert.equal(derived(soleClaim)?.status, 'unsupported');
    assert.equal(derived(narrowerLesson)?.status, 'supported');
    assert.equal(retrieve(service, reviewer, entry)?.gaps.some(p => pinKey(p) === pinKey(source)), true);
    const delayedArchive = maintain(store, custodian, hint);
    assert.notEqual(delayedArchive.kind, 'committed');
    assert.deepEqual(inventory(), afterDestroy);
    assert.deepEqual(dispositionHistory(store, reviewer, source), []);
    service.allowPin(reviewer, source, 'disposition', true);
    assert.deepEqual(dispositionHistory(store, reviewer, source), []);
    service.allowPin(reviewer, request.target, 'disposition', true);
    assert.deepEqual(dispositionHistory(store, reviewer, source), [request.target]);
  });
}

test('a new use at publication keeps both the source and the new protection', async () => {
  const { service, store, custodian, schedule, source, inventory, issue } = await shared();
  const next = issue('later', { years: 8, boundary: 'Additional Secretariat' });
  service.policy.setTime(expiry);
  const request = schedule();
  store.beforePublish(() => assert.equal(determine(store, next.grant, next.op).kind, 'committed'));
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  assert.equal(store.retained(source).length, 2);
  assert.equal(inventory().work.length, 3);
  service.policy.setTime(expiry + 365);
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  const fresh = schedule();
  assert.equal(dispose(store, custodian, fresh).kind, 'committed');
  assert.deepEqual(store.retained(source), []);
  assert.equal(inventory().work.length, 0);
});

test('the order, decisions, extensions and the actual impact inventory must agree', async () => {
  const { service, store, custodian, schedule, source, op, inventory } = await shared();
  service.policy.setTime(expiry);
  const request = schedule();
  const run = () => dispose(store, custodian, request);
  const facts = service.dispositionFacts();
  const { approvals, reviews, pages, order } = facts;
  const first = pages[0]!;
  const truncated = first.rows.filter(r => r.tag !== 'extract');
  const terms = service.custodyTerms(op.target);
  const { requirement } = terms;
  service.setTerms(op.target, { ...terms, requirement: { ...requirement, period: { from: 12, until: expiry + 30 } } });
  assert.equal(run().kind, 'pending');
  service.setTerms(op.target, terms);
  for (const changes of [
    { pages: [{ ...first, rows: truncated }, pages[1]!] },
    { order: { ...order, permittedHistory: ['gap' as const] } },
    { approvals: [] },
    { approvals: [...approvals, { ...approvals[0]!, action: 'retain' as const }] },
    { approvals: [{ ...approvals[0]!, at: expiry + 1 }] },
    { reviews: reviews.map(r => ({ ...r, time: expiry + 1 })) },
  ]) {
    service.setDispositionFacts({ ...facts, ...changes });
    assert.equal(run().kind, 'pending');
  }
  service.setDispositionFacts(facts);
  assert.equal(store.retained(source).length, 1);
  const snapshot = inventory();
  snapshot.materials.length = 0;
  snapshot.derived.length = 0;
  assert.ok(inventory().materials.length);
  assert.ok(inventory().derived.length);
  assert.equal(run().kind, 'committed');
});

test('current grants cover the decision, the review, each effect and receipt recovery', async () => {
  const { service, store, custodian, schedule, source, inventory } = await shared();
  service.policy.setTime(expiry);
  const request = schedule();
  const { approvals, reviews } = service.dispositionFacts();
  const approval = approvals[0]!;
  const review = reviews[0]!;
  const governor = { ...custodian, actor: approval.issuer };
  const specialist = { ...custodian, actor: review.issuer };
  const run = () => dispose(store, custodian, request);
  for (const [actor, item, action] of [
    [governor, approval.authority, 'destroy'], [specialist, review.item, review.issue],
    [custodian, review.item, 'remove'], [custodian, source, 'destroy'],
  ] as const) {
    store.beforePublish(() => service.allowPin(actor, item, action, false));
    assert.equal(run().kind, 'pending');
    assert.notEqual(run().kind, 'committed');
    service.allowPin(actor, item, action, true);
  }
  const destroyed = run();
  assert.equal(destroyed.kind, 'committed');
  const before = inventory();
  service.allowPin(custodian, source, 'disposition', false);
  assert.deepEqual(run(), { kind: 'denied' });
  assert.deepEqual(inventory(), before);
});

test('a never committed write carrying the full passage cannot repopulate a destroyed location', async () => {
  const { service, store, custodian, source, inventory, schedule, op, hint } = await shared();
  const archived = maintain(store, custodian, hint);
  assert.equal(archived.kind, 'committed');
  const copy = store.retained(source)[0]!.copy;
  const effect = { ...copy.pin, kind: 'Archive' };
  const owner = custodian.actor;
  const delayed = { id: 'delayed', target: effect, owner, basis: op.basis, payload: copy };
  store.grant(custodian, owner, effect);
  store.grantEffect(custodian, owner, effect);
  store.setBasis(effect, op.basis);
  service.policy.setTime(expiry);
  const request = schedule();
  const destroyed = dispose(store, custodian, { ...request, id: ledgerText });
  assert.equal(destroyed.kind, 'committed');
  const after = inventory();
  assert.deepEqual(maintain(store, custodian, hint), archived);
  assert.equal(apply(store, custodian, delayed, () => ({
    effect, records: [{ tag: 'effect', pin: effect }], inventory: [copy],
  })).kind, 'pending');
  assert.deepEqual(inventory(), after);
  assert.equal(JSON.stringify(after.operations).includes(ledgerText), false);
});

test('a corrupted location cannot direct deletion at an unrelated record', async () => {
  const { service, store, custodian, source, inventory, schedule, op } = await shared();
  service.policy.setTime(expiry);
  const request = schedule();
  const copy = store.retained(source)[0]!.copy;
  store.replaceRetained({ ...copy, provenance: { ...copy.provenance, pin: op.target } });
  const before = inventory();
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  assert.deepEqual(inventory(), before);
});

test('a corrupted copy is insufficient for permanent retention', async () => {
  const { service, store, custodian, source, inventory, schedule } = await shared(true);
  service.policy.setTime(expiry);
  const request = schedule('retain');
  const copy = store.retained(source)[0]!.copy;
  store.replaceRetained({ ...copy, text: 'unverified' });
  const before = inventory();
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  assert.deepEqual(inventory(), before);
});

test('holds on a specific use and changes to the extract block publication', async () => {
  const { service, store, custodian, source, schedule, inventory } = await shared();
  service.policy.setTime(expiry);
  const request = schedule();
  const run = () => dispose(store, custodian, request);
  const { pin } = service.custody().attachments[1]!;
  store.beforePublish(() => service.holds.add(pinKey(pin)));
  assert.equal(run().kind, 'pending');
  service.holds.clear();
  const extract = inventory().affectedExtracts[0]!;
  store.beforePublish(() => service.seedCopy(source, { ...extract, text: 'changed' }));
  assert.equal(run().kind, 'pending');
  service.seedCopy(source, extract);
  assert.equal(run().kind, 'committed');
});

test('a second material slot appearing at publication invalidates destruction and is cleared on retry', async () => {
  const { service, store, custodian, source, schedule, inventory } = await shared();
  service.policy.setTime(expiry);
  const request = schedule();
  const run = () => dispose(store, custodian, request);
  const slots = () => inventory().materials.filter(r => r.identity === source.identity && r.content.ref.revision === '7');
  const original = slots()[0]!;
  store.beforePublish(() => service.seedMaterial(original.content, true, original.identity));
  assert.equal(run().kind, 'pending');
  assert.deepEqual(slots(), [original, original]);
  assert.equal(run().kind, 'committed');
  assert.deepEqual(slots(), []);
  assert.equal(JSON.stringify(inventory()).includes(ledgerText), false);
});

test('a description slot for another identity survives the order', async () => {
  const { service, store, custodian, source, schedule, inventory } = await shared();
  const original = inventory().materials.find(r => r.identity === source.identity && r.content.ref.revision === '7')!;
  const other = { ...original.content, text: 'Other incarnation' };
  service.seedMaterial(other, true, 'another');
  service.policy.setTime(expiry);
  assert.equal(dispose(store, custodian, schedule()).kind, 'committed');
  assert.ok(inventory().materials.some(r => r.identity === 'another' && r.content.text === other.text));
});

for (const quote of [ledgerText, 'order number →']) {
  test('a disposition reason quoting ' + (quote === ledgerText ? 'the passage' : 'a fragment') + ' is rejected', async () => {
    const { service, store, custodian, schedule, inventory } = await shared();
    service.policy.setTime(expiry);
    const request = schedule();
    const facts = service.dispositionFacts();
    service.setDispositionFacts({ ...facts, approvals: [{ ...facts.approvals[0]!, reason: quote }] });
    const before = inventory();
    assert.equal(dispose(store, custodian, request).kind, 'pending');
    assert.deepEqual(inventory(), before);
    service.setDispositionFacts(facts);
    assert.equal(dispose(store, custodian, request).kind, 'committed');
    assert.equal(JSON.stringify(inventory()).includes(quote), false);
  });
}

test('the exact provenance of each copy and extract needs clearance for removal', async () => {
  const { service, store, custodian, schedule, inventory } = await shared();
  service.policy.setTime(expiry);
  const request = schedule();
  const run = () => dispose(store, custodian, request);
  const before = inventory();
  const extract = before.affectedExtracts[0]!;
  for (const pin of [service.custody().retained[0]!.provenance.pin, extract.provenance.pin]) {
    store.beforePublish(() => service.holds.add(pinKey(pin)));
    assert.equal(run().kind, 'pending');
    assert.equal(run().kind, 'pending');
    service.holds.clear();
    store.beforePublish(() => service.allowPin(custodian, pin, 'remove', false));
    assert.equal(run().kind, 'pending');
    assert.equal(run().kind, 'denied');
    service.allowPin(custodian, pin, 'remove', true);
    assert.deepEqual(inventory(), before);
  }
  assert.equal(run().kind, 'committed');
});

for (const [when, quote] of [['original', ledgerText], ['renewal', 'order number →']] as const) {
  test('destruction blocks a quotation retained in the ' + when + ' assessment', async () => {
    const { service, store, grant, op, source, custodian } = await ordersCase();
    const terms = service.custodyTerms(op.target);
    const assessment = { ...terms.assessment, reasons: ['I relied on “' + quote + '”'] };
    if (when === 'original') service.setTerms(op.target, { ...terms, assessment });
    assert.equal(determine(store, grant, op).kind, 'committed');
    if (when === 'renewal') {
      service.policy.setTime(25);
      service.setTerms(op.target, { ...terms, assessment: {
        ...assessment, at: 25, pin: { ...assessment.pin, revision: '2' },
      } });
      assert.equal(maintain(store, custodian, service.custody().work[0]!).kind, 'committed');
    }
    // Restoring clean terms must not hide an earlier recorded quotation.
    service.setTerms(op.target, terms);
    service.policy.setTime(expiry);
    const request = service.scheduleDisposition(source, op.basis, 'destroy');
    const before = service.inventory();
    assert.ok(JSON.stringify(before.records).includes(quote));
    assert.equal(dispose(store, custodian, request).kind, 'pending');
    assert.deepEqual(service.inventory(), before);
  });
}

test('a new quotation in live terms blocks destruction at publication and on retry', async () => {
  const { service, store, custodian, op, schedule } = await shared();
  service.policy.setTime(expiry);
  const request = schedule();
  const terms = service.custodyTerms(op.target);
  store.beforePublish(() => service.setTerms(op.target, { ...terms, assessment: {
    ...terms.assessment, reasons: ['The extract says “reads”'],
  } }));
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  assert.equal(dispose(store, custodian, request).kind, 'pending');
  service.setTerms(op.target, terms);
  assert.equal(dispose(store, custodian, request).kind, 'committed');
});

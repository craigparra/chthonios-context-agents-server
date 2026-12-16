import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit, type Run } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import type { ExecutionPolicy, ResourceRef } from '../src/execution/terms.ts';
import { registry } from '../src/identity.ts';
import { accept } from '../src/memory/acceptance.ts';
import { advance } from '../src/memory/formation.ts';
import { roles } from '../src/memory/reconcile.ts';
import { verify } from '../src/memory/verification.ts';
import type { Delivery, Gap } from '../src/retrieval/disclosure.ts';
import { edit, fit, type Note, type WindowState } from '../src/retrieval/window.ts';
import { started } from './execution-fixture.ts';
import { configureMemory, monday, pin, registerMemory } from './memory-fixture.ts';
import { orders } from './retrieval-fixture.ts';
import { RetrievalService } from './retrieval-service.ts';
import { request as standing } from './service.ts';

const save = { kind: 'save', id: 'alias', investigation: 'Ledger', expected: 0, text: 'Check the alias.' } as const;
const recover = { kind: 'recover', id: save.id, investigation: save.investigation, expected: 1 } as const;
const state: WindowState = {
  brief: { required: [orders().pins.duty], obligations: [], complete: true, gaps: [] },
  active: [], notes: [], history: [], dependencies: [], sensitivity: 'public', locations: ['AU', 'NZ'],
};
const measure = (s: WindowState) => Buffer.byteLength(JSON.stringify(s));

class Store extends RetrievalService {
  override seedPolicy(context: string, kind: 'class' | 'grant', ref: string, policy: ExecutionPolicy) {
    super.seedPolicy(context, kind, ref, { ...policy, retrieval: true });
  }

  pin(ref: ResourceRef) {
    return { ...ref, identity: this.submissionMaterial(ref)!.identity };
  }

  async start(request: Run) {
    const result = await admit(this, request);
    assert.equal(result.kind, 'created');
    return result.handle;
  }
}

function note(result: Note | Gap) {
  assert.equal(result.kind, 'note');
  return result;
}

async function setup() {
  const store = new Store();
  const fixture = await started({ service: store, restricted: true, terms: { retrieval: true, cap: 2 } });
  const { request, handle, mapping7 } = fixture;
  const ops = contextOps(store, new AbortController().signal);
  await ops.assemble(handle);
  const { text, sensitivity, locations, digest } = await ops.readInput(handle, 'readMapping', mapping7);
  store.acknowledgeDelivery(handle);
  const reader = { context: request.context, actor: request.actor, recipient: request.appointment,
    programme: 'Orders', purpose: 'note' };
  const pin = store.pin(mapping7);
  store.allowPin(reader, pin, 'read', true);
  const delivery: Delivery = {
    kind: 'delivery', level: 'source', pin, ref: mapping7, sensitivity, locations, digest, content: text, qualified: false,
  };
  return { ...fixture, store, delivery, reader };
}

test('Release frees bytes without clearing restrictions', async () => {
  const { store, delivery, request, handle, reader, sibling } = await setup();
  const uniquePassage = delivery.content;
  const original = edit({ ...state, history: [uniquePassage] }, { kind: 'add', delivery });
  const released = edit(original, { kind: 'release', ref: delivery.ref });
  const rendered = JSON.stringify(released);
  assert.ok(measure(released) < measure(original));
  assert.ok(JSON.stringify(original).includes(uniquePassage));
  assert.deepEqual(released.dependencies, [delivery.pin]);
  assert.deepEqual(released.locations, ['AU']);
  const saved = note(store.note(handle, save));
  assert.equal(saved.sensitivity, 'restricted');
  assert.deepEqual(store.note(handle, save), saved);
  assert.equal(store.note(handle, { ...save, text: 'Conflict' }).kind, 'gap');
  const selected = edit(released, { kind: 'select', note: saved });
  const without = edit(selected, { kind: 'release', note: saved });
  assert.equal(without.notes.length, 0);
  saved.dependencies.find(p => p.identity === delivery.pin.identity)!.identity = 'mutated';
  const snapshot = store.finish(handle, { status: 'failed', reporter: request.actor, failure: 'interrupted' });
  assert.ok(!JSON.stringify(snapshot).includes(save.text));
  const replacement = await store.start({ ...request, attempt: 'second' });
  const recovered = note(store.note(replacement, recover));
  assert.deepEqual(recovered.author, { actor: request.actor, attempt: request.attempt });
  assert.equal(recovered.owner, request.appointment);
  assert.ok(recovered.dependencies.some(p => p.identity === delivery.pin.identity));
  const stale = store.note(replacement, save);
  assert.equal(store.note(handle, recover).kind, 'gap');
  assert.equal(store.note(await store.start(sibling), { ...recover, commission: request.commission }).kind, 'gap');
  const derived = note(store.note(replacement, { ...save, id: 'derived' }));
  assert.equal(derived.sensitivity, 'restricted');
  store.allowPin(reader, delivery.pin, 'read', false);
  assert.equal(store.note(replacement, recover).kind, 'gap');
  assert.equal(store.note(replacement, { ...recover, id: 'derived' }).kind, 'gap');
  assert.equal(store.note(replacement, { ...save, id: 'new' }).kind, 'gap');

  assert.ok(!rendered.includes(uniquePassage))
  assert.equal(released.sensitivity, 'restricted')
  assert.deepEqual(released.brief, original.brief)
  assert.equal(recovered.version, 1)
  assert.equal(stale.kind, 'gap')
  assert.equal(fit(state, measure, measure(state) - 1), undefined)
});

test('Only automatic deliveries can be trimmed, lowest ranked first, at the UTF-8 boundary', async () => {
  const { delivery, store, handle } = await setup();
  const automatic = (name: string) => ({ ...delivery, ref: { ...delivery.ref, name }, content: '📚' });
  const selected = edit(edit(state, { kind: 'select', note: note(store.note(handle, save)) }), { kind: 'add', delivery });
  const first = edit(selected, { kind: 'add', delivery: automatic('first'), rank: 1 });
  const all = edit(edit(selected, { kind: 'add', delivery: automatic('last'), rank: 2 }),
    { kind: 'add', delivery: automatic('first'), rank: 1 });
  assert.deepEqual(fit(all, measure, measure(all)), all);
  assert.deepEqual(fit(all, measure, measure(all) - 1), first);
  assert.deepEqual(fit(all, measure, measure(first) - 1), selected);
  assert.equal(fit(all, measure, measure(selected) - 1), undefined);
  assert.equal(all.active.length, 3);
});

test('Discard is conditional and investigation closure does not settle an appointment', async () => {
  const { store, request, handle } = await setup();
  note(store.note(handle, save));
  const discard = { ...recover, kind: 'discard' } as const;
  const removed = note(store.note(handle, discard));
  assert.equal(removed.version, 2);
  assert.ok(!JSON.stringify(removed).includes(save.text));
  assert.equal(store.note(handle, recover).kind, 'gap');
  assert.equal(store.note(handle, save).kind, 'gap');
  const retained = note(store.note(handle, { ...save, id: 'other' }));
  assert.equal(store.housekeeping(retained), false);
  store.closeInvestigation(retained);
  assert.equal(store.housekeeping(retained), true);
  assert.equal(store.note(handle, { ...save, id: 'late' }).kind, 'gap');
  const { context, appointment, commission } = request;
  const retire = { action: 'retire', decision: 'retire-reviewer', actor: 'platform' } as const;
  store.identity.approveChange(context, appointment, retire);
  const admin = registry(store.identity, context, 'platform', store.policy);
  await assert.rejects(admin.change(appointment, retire), /outcome/i);
  store.identity.recordOutcome(context, {
    ref: 'done', target: appointment, actor: 'Orders', programme: 'Orders', commission, mandate: 'root', status: 'completed',
  });
  const archived = await admin.change(appointment, retire);
  assert.equal(archived.history.at(-1)?.closure?.outcome, 'done');
  assert.ok(!JSON.stringify(archived).includes(save.text));
  assert.equal(store.note(handle, { ...recover, id: 'other' }).kind, 'gap');
});

test('Reuse by the same standing instance requires explicit current permission for the related commission', async () => {
  const { store, handle, request, terms } = await setup();
  const { context } = request;
  const { id: appointment, principal: actor, currentRevision } =
    await registry(store.identity, context, 'platform', store.policy).appoint(standing);
  const { policies, catalogue } = store.settings(handle);
  store.seedPolicy(context, 'class', currentRevision, policies[0]!);
  store.seedCatalogue(context, currentRevision, catalogue);
  async function commission(ref: string) {
    const run = { context, actor, appointment, commission: ref, attempt: ref };
    store.policy.seedCommission(context, { ...store.policy.commission(context, 'C1')!, recipient: appointment,
      ref, inputs: [], tools: [] });
    store.seedTerms(run, { ...terms, inputs: [] });
    return store.start(run);
  }
  const first = await commission('review');
  const second = await commission('related');
  const original = note(store.note(first, save));
  const reuse = { ...recover, commission: 'review' };
  assert.equal(store.note(second, reuse).kind, 'gap');
  store.allowNoteReuse(original, 'related', true);
  assert.deepEqual(store.note(second, reuse), original);
  note(store.note(second, { ...save, id: 'derived' }));
  store.allowNoteReuse(original, 'related', false);
  assert.equal(store.note(second, { ...recover, id: 'derived' }).kind, 'gap');
  assert.equal(store.note(second, reuse).kind, 'gap');
});

test('A repeated automatic suggestion cannot demote a selected delivery', async () => {
  const { delivery } = await setup();
  const chosen = edit(state, { kind: 'add', delivery });
  const repeated = edit(chosen, { kind: 'add', delivery, rank: 9 });
  assert.equal(fit(repeated, measure, measure(chosen) - 1), undefined);
});

test('A new writer preserves attribution, checks versions and cannot replay a save after closure', async () => {
  const { store, request, handle } = await setup();
  const original = note(store.note(handle, save));
  store.finish(handle, { status: 'failed', reporter: request.actor, failure: 'interrupted' });
  const replacement = await store.start({ ...request, attempt: 'next' });
  const update = { ...save, expected: 1, text: 'Still unresolved.' };
  const revised = note(store.note(replacement, update));
  assert.deepEqual(revised.author, original.author);
  assert.equal(revised.writer.attempt, 'next');
  assert.equal(revised.version, 2);
  assert.equal(store.note(replacement, recover).kind, 'gap');
  store.closeInvestigation(revised);
  assert.equal(store.note(replacement, update).kind, 'gap');
});

test('An opened recollection is rechecked even after release and worker replacement', async () => {
  const store = new Store();
  const { handle, request } = await started({ service: store, terms: { retrieval: true, cap: 2 } });
  store.policy.setTime(30);
  configureMemory(store, []);
  const intent = registerMemory(store, [], monday())[0]!;
  const { executor, verifier, issuer } = roles(intent);
  const receipt = accept(store, issuer, intent);
  assert.equal(advance(store, executor, receipt), 'progress');
  assert.equal(verify(store, verifier, receipt)?.result, 'verified');
  const entry = store.outputs(executor, receipt).find(o => o.role === 'entry')!.pin;
  const { start } = store.inspect(request.actor, request);
  const { context, programme, actor, appointment: recipient } = start;
  const reader = { context, programme, actor, recipient, purpose: 'review' };
  store.authoriseRead(reader, receipt);
  const bindings = orders().bindings.map(b => ({
    ...b, owner: { class: start.classRevision, mandate: start.evidence.authority, commission: start.commission }[b.level],
    ownerRevision: b.level === 'commission' ? start.termsRevision : start.policyRevisions[0]!,
  }));
  const record = {
    entry, target: intent.subject, bindings, purpose: reader.purpose, sensitivity: 'restricted', locations: ['AU'],
    levels: ['awareness'], hit: { entry, origins: [intent.subject], routes: ['graph'], reason: 'Unfinished work',
      perspective: 'office', signals: { proximity: 1, significance: 1, recency: 0, similarity: 0 } },
    basis: { context, proposal: orders().pins.plan, temporal: 'current', policies: bindings.map(b => b.pin),
      stamps: [{ scope: pin('ResourceScope', 'ledger'), collection: 1 }] },
  } as const;
  store.seedRecall(handle, record);
  const delivery = store.open(handle, store.offer(handle, record.hit).id, 'awareness');
  assert.equal(delivery.kind, 'delivery');
  const active = edit(state, { kind: 'add', delivery });
  assert.equal(edit(active, { kind: 'release', ref: delivery.ref }).active.length, 0);
  assert.equal(note(store.note(handle, save)).sensitivity, 'restricted');
  store.finish(handle, { status: 'failed', reporter: actor, failure: 'interrupted' });
  const replacement = await store.start({ ...request, attempt: 'next' });
  assert.equal(store.note(replacement, recover).kind, 'gap');
  store.seedRecall(replacement, record);
  assert.equal(note(store.note(replacement, recover)).text, save.text);
  store.allowPin(reader, entry, 'read', false);
  assert.equal(store.note(replacement, recover).kind, 'gap');
  assert.equal(store.note(replacement, { ...save, id: 'derived' }).kind, 'gap');
});

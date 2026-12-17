import assert from 'node:assert/strict';
import test from 'node:test';
import { pinKey } from '../src/memory/policy.ts';
import { retrieve } from '../src/memory/read.ts';
import { dispositionHistory, restore, sources } from '../src/preservation/archive.ts';
import { determine } from '../src/preservation/commitment.ts';
import { discover } from '../src/retrieval/discovery.ts';
import { ledgerText, ordersPin } from './preservation-fixture.ts';
import { ordersCase } from './preservation-service.ts';

async function archivedCase() {
  const facts = await ordersCase();
  const { service, store, grant, op, source, reviewer, entry } = facts;
  assert.equal(determine(store, grant, op).kind, 'committed');
  const copy = service.custody().retained[0]!;
  const index = service.indexLedger(facts);
  service.missing.add(pinKey(source));
  const search = () => discover(index.routine, sources(store, reviewer));
  const read = () => retrieve(service, reviewer, entry);
  return { ...facts, ...index, copy, search, read };
}

test('hidden archive and absent archive have the same observable results', async () => {
  const { service, store, source, reviewer, entry, copy, search, read, research, commission } = await archivedCase();
  const observe = () => ({
    search: search(), view: read(), commissioned: discover(research, sources(store, research.access, commission)),
  });
  const hidden = observe();
  assert.deepEqual(hidden.view?.gaps, [source]);
  assert.deepEqual(hidden.commissioned.selected.map(h => h.entry.revision), ['8']);
  assert.equal(hidden.search.examined, 2);
  assert.ok(hidden.search.routes.every(page => page.state === 'exhausted' && !page.continuation));
  service.permitRetained(reviewer, copy);
  service.missing.add(pinKey(copy.pin));
  const absent = observe();
  assert.deepEqual(hidden.search, absent.search);
  assert.deepEqual(hidden.view, absent.view);
  assert.deepEqual(hidden, absent);
  service.missing.delete(pinKey(copy.pin));
  for (const pin of [copy.pin, copy.provenance.pin]) {
    service.allowPin(reviewer, pin, 'read', false);
    assert.deepEqual(observe(), absent);
    service.allowPin(reviewer, pin, 'read', true);
  }
  store.replaceRetained({ ...copy, text: 'corrupt' });
  assert.deepEqual(observe(), absent);
  store.replaceRetained(copy);
  service.missing.delete(pinKey(source));
  service.recreated.add(pinKey(source));
  service.allowPin(reviewer, copy.pin, 'read', false);
  assert.deepEqual(observe(), absent);
  service.allowPin(reviewer, copy.pin, 'read', true);
  assert.equal(read()?.sources[0]?.text, ledgerText);
  service.allowPin(reviewer, entry, 'read', false);
  const deniedCitation = read();
  assert.equal(deniedCitation, undefined);
  assert.deepEqual(observe().commissioned, absent.commissioned);
});

test('only explicit restoration changes routine discovery', async () => {
  const { service, store, source, reviewer, copy, read, search, curator, restoration } = await archivedCase();
  service.permitRetained(reviewer, copy);
  const routine = search();
  assert.deepEqual(routine.selected.map(h => h.entry.revision), ['8']);
  const permitted = read()!;
  assert.equal(permitted.sources[0]?.pin.revision, '7');
  assert.deepEqual(permitted.sources[0]?.location, copy.pin);
  const afterRead = service.archiveState();
  assert.equal(afterRead.archived, true);
  const { mandate } = restoration.payload;
  assert.equal(restore(store, curator, restoration).kind, 'denied');
  assert.deepEqual(search(), routine);
  service.allowPin(curator, mandate, 'restore', true);
  for (const payload of [{ item: source, mandate: ordersPin('Mandate', 'curation') },
    { item: { ...source, revision: '8' }, mandate }]) {
    assert.equal(restore(store, curator, { ...restoration, payload }).kind, 'denied');
  }
  store.beforePublish(() => service.allowPin(curator, mandate, 'restore', false));
  assert.notEqual(restore(store, curator, restoration).kind, 'committed');
  assert.deepEqual(search(), routine);
  service.allowPin(curator, mandate, 'restore', true);
  const restored = restore(store, curator, restoration);
  assert.equal(restored.kind, 'committed');
  const afterAuthorisedRestore = service.archiveState();
  assert.equal(afterAuthorisedRestore.archived, false);
  assert.deepEqual(search().selected.map(h => h.entry.revision), ['8', '7']);
  assert.deepEqual(read(), permitted);
  assert.deepEqual(restore(store, curator, restoration), restored);
  service.allowPin(curator, mandate, 'restore', false);
  assert.deepEqual(restore(store, curator, restoration), { kind: 'denied' });
  service.allowPin(reviewer, copy.provenance.pin, 'read', false);
  assert.deepEqual(search(), routine);
});

test('restoration requires a verified archive at publication', async () => {
  const { store, service, curator, restoration, copy } = await archivedCase();
  service.allowPin(curator, restoration.payload.mandate, 'restore', true);
  store.beforePublish(() => service.allowPin(curator, copy.pin, 'read', false));
  assert.notEqual(restore(store, curator, restoration).kind, 'committed');
  service.allowPin(curator, copy.pin, 'read', true);
  store.replaceRetained({ ...copy, text: 'corrupt' });
  assert.notEqual(restore(store, curator, restoration).kind, 'committed');
  assert.equal(service.archiveState().archived, true);
});

test('Librarian research is limited to the commissioned task, recipient and period', async () => {
  const { service, store, research, commission, reviewer, copy, search, until, entry } = await archivedCase();
  service.permitRetained(reviewer, copy);
  const librarian = research.access;
  const routes = sources(store, librarian, commission);
  const result = discover(research, routes);
  assert.deepEqual(result.selected.map(h => h.entry.revision), ['8', '7']);
  assert.deepEqual(search().selected.map(h => h.entry.revision), ['8']);
  assert.deepEqual(discover(research, sources(store, librarian)).hits, []);
  assert.deepEqual(discover(research, sources(store, librarian, { ...commission, revision: '2' })).hits, []);
  for (const q of [
    { ...research, seed: 'another task' }, { ...research, purpose: 'another purpose' },
    { ...research, access: { ...librarian, recipient: 'another' } },
    { ...research, profile: { ...research.profile, routes: ['graph'] as const } },
    { ...research, basis: { ...research.basis, stamps: [] } },
  ]) assert.deepEqual(discover(q, sources(store, q.access, commission)).hits, []);
  for (const route of routes) {
    const first = route.page(research);
    assert.ok(first.continuation);
    assert.deepEqual(first.hits.map(h => h.entry.revision), ['8']);
    assert.deepEqual(route.page(research, first.continuation).hits.map(h => h.entry.revision), ['7']);
    for (const caller of [librarian, reviewer]) {
      service.allowPin(caller, copy.provenance.pin, 'read', false);
      assert.equal(route.page(research, first.continuation).state, 'unavailable');
      assert.equal(route.authorised(research), false);
      service.allowPin(caller, copy.provenance.pin, 'read', true);
    }
    service.allowPin(librarian, commission, route.route, false);
    assert.equal(route.page(research, first.continuation).state, 'unavailable');
    service.allowPin(librarian, commission, route.route, true);
    assert.deepEqual(route.page({ ...research, remaining: { ...research.remaining, bytes: 1 } }).hits, []);
  }
  assert.equal(retrieve(service, librarian, entry)?.sources[0]?.text, ledgerText);
  service.policy.setTime(until);
  assert.deepEqual(discover(research, routes).hits, []);
  assert.equal(retrieve(service, librarian, entry), undefined);
});

test('a one-page search reusing sources checks only the current traversal for visibility changes', async () => {
  const { service, store, research, commission, reviewer, copy } = await archivedCase();
  service.permitRetained(reviewer, copy);
  const routes = sources(store, research.access, commission);
  assert.deepEqual(discover(research, routes).selected.map(h => h.entry.revision), ['8', '7']);
  service.allowPin(reviewer, copy.pin, 'read', false);
  const limited = { ...research, remaining: { ...research.remaining, pages: 1 } };
  const reused = discover(limited, routes);
  assert.deepEqual(reused.selected.map(h => h.entry.revision), ['8']);
  assert.deepEqual(reused, discover(limited, sources(store, research.access, commission)));

  // A route skipped for budget still takes part in final authority checks.
  service.allowPin(research.access, commission, 'temporal', false);
  assert.deepEqual(discover(limited, routes).selected, []);
});

test('disposition references require separate grants on the source and each record', async () => {
  const { store, service, reviewer, source, copy } = await archivedCase();
  service.permitRetained(reviewer, copy);
  const record = ordersPin('Disposition', 'original');
  service.recordHistory(source, record);
  const read = () => dispositionHistory(store, reviewer, source);
  assert.deepEqual(read(), []);
  service.allowPin(reviewer, source, 'disposition', true);
  assert.deepEqual(read(), []);
  service.allowPin(reviewer, record, 'disposition', true);
  assert.deepEqual(read(), [record]);
  read()[0]!.name = 'tampered';
  assert.deepEqual(read(), [record]);
  service.allowPin(reviewer, source, 'disposition', false);
  assert.deepEqual(read(), []);
});

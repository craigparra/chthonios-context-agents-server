import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcile, sameBasis, type Basis, type ScopePage } from '../src/retrieval/basis.ts';
import { ScopeStore } from './retrieval-scopes.ts';

function pages(store: ScopeStore, view: 'visible' | 'full' = 'visible', cursor?: string) {
  const result: ScopePage[] = [];
  do {
    const page = store.page(view, cursor);
    result.push(page);
    cursor = page.next;
  } while (cursor !== undefined);
  return result;
}

test('Private writes leave visible pages stable', () => {
  const store = new ScopeStore();
  const before = store.snapshot('visible');
  const publicControl = pages(store);
  const first = store.page('visible');
  assert.equal(first.members.length, 1);
  assert.ok(first.next);
  const fullBefore = store.snapshot('full');
  store.mutate('private');
  const fullAfter = store.snapshot('full');
  const publicAfter = [first, ...pages(store, 'visible', first.next)];
  assert.deepEqual(publicAfter, publicControl)
  assert.equal(sameBasis(fullBefore, fullAfter), false)
  assert.equal(reconcile(publicAfter, before).kind, 'complete');
  assert.equal(sameBasis(before, store.snapshot('visible')), true);
  assert.equal(pages(store, 'full').length, publicControl.length + 1);
  assert.equal(reconcile(pages(store, 'full'), before).kind, 'restart');

  store.mutate('billing');
  const billing = store.snapshot('visible');
  assert.equal(sameBasis(before, billing), true)
  assert.deepEqual(pages(store), publicControl);
  assert.deepEqual(store.snapshot('full'), fullAfter);

  store.mutate('recreate');
  const recreated = store.snapshot('visible');
  assert.equal(sameBasis(before, recreated), false)
  const old = before.stamps[0]!;
  const fresh = recreated.stamps[0]!;
  assert.notEqual(old.scope.identity, fresh.scope.identity);
  assert.deepEqual({ ...fresh, scope: { ...fresh.scope, identity: old.scope.identity } }, old);

  store.mutate('rebuild');
  const rebuilding = reconcile(pages(store), store.snapshot('visible'));
  assert.equal(rebuilding.kind, 'pending')
  store.mutate('ready');
  assert.equal(reconcile(pages(store), store.snapshot('visible')).kind, 'complete');
});

test('Public deltas invalidate mixed pages and advance only affected indexes in both views', () => {
  for (const [change, affected, count] of [
    ['refutation', [1], 1], ['definition', [0], 0], ['recreate', [0], 0],
    ['label', [0], -1], ['status', [2], 0], ['move', [0, 2], -2], ['linked', [0, 1], 2],
  ] as const) {
    const store = new ScopeStore();
    const original = pages(store);
    const first = original[0]!;
    const full = store.snapshot('full');
    store.mutate(change);
    const after = store.snapshot('visible');
    const mixed = reconcile([first, ...pages(store, 'visible', first.next)], after);
    assert.equal(mixed.kind, 'restart')
    for (const [before, current] of [[first.basis, after], [full, store.snapshot('full')]] as const) {
      const changed = current.stamps.flatMap((stamp, i) =>
        sameBasis(before, { ...before, stamps: before.stamps.with(i, stamp) }) ? [] : [i]);
      assert.deepEqual(changed, affected, change);
    }
    const check = reconcile(pages(store), after);
    assert.ok(check.kind === 'complete');
    assert.equal(check.members.length, original.length + count, change);
    if (change === 'refutation') assert.ok(check.members.some(m => m.identity === store.refutation.identity));
    if (change === 'status') assert.notDeepEqual(check.members.at(-1), original.at(-1)!.members[0]);
  }
});

test('Every binding and consecutive page must match the expected basis', () => {
  const store = new ScopeStore();
  const basis = store.snapshot('visible');
  const all = pages(store);
  const first = all[0]!;
  const second = all[1]!;
  for (const change of [
    { context: 'unknown' }, { proposal: { ...basis.proposal, revision: '2' } },
    { policies: basis.policies.toReversed() }, { temporal: 'historical' },
    { stamps: basis.stamps.toReversed() }, { stamps: basis.stamps.slice(1) },
  ] satisfies Partial<Basis>[]) {
    const changed = { ...basis, ...change };
    assert.equal(sameBasis(basis, changed), false);
    assert.equal(reconcile(all.with(0, { ...first, basis: changed }), basis).kind, 'restart');
  }
  const sparse = [...all];
  delete sparse[1];
  for (const invalid of [
    [], sparse, all.slice(1), all.slice(0, -1), [first, ...all.slice(2)], [first, ...all],
    [...all, first], all.with(1, { ...second, next: first.next }),
    all.with(1, { ...second, members: first.members }),
    all.with(1, { ...second, members: [{ ...second.members[0]!, context: 'unknown' }] }),
  ]) assert.notEqual(reconcile(invalid, basis).kind, 'complete');
  for (const missing of [{ ...basis, stamps: [] }, { ...basis, context: 'unknown' }]) {
    assert.notEqual(reconcile(all.map(page => ({ ...page, basis: missing })), missing).kind, 'complete');
  }

  const check = reconcile(all, basis);
  assert.ok(check.kind === 'complete');
  check.members[0]!.name = 'changed';
  check.basis.proposal.name = 'changed';
  assert.deepEqual(all, pages(store));
  assert.deepEqual(basis, store.snapshot('visible'));
  first.members[0]!.name = 'changed';
  basis.stamps[0]!.scope.name = 'changed';
  assert.deepEqual(store.page('visible'), new ScopeStore().page('visible'));
});

test('A page from before rebuild cannot complete a recovered collection', () => {
  for (const view of ['visible', 'full'] as const) {
    const store = new ScopeStore();
    const first = store.page(view);
    assert.ok(first.next);
    store.mutate('rebuild');
    store.mutate('ready');
    const after = store.snapshot(view);
    assert.equal(reconcile([first, ...pages(store, view, first.next)], after).kind, 'restart');
    assert.equal(reconcile(pages(store, view), after).kind, 'complete');
  }
});

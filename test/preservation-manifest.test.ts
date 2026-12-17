import assert from 'node:assert/strict';
import test from 'node:test';
import { pinKey } from '../src/memory/policy.ts';
import { select, type Frame } from '../src/preservation/manifest.ts';
import { monday, ordersPin } from './preservation-fixture.ts';

const counter = ordersPin('Statement', 'counterexample');
const counterKey = pinKey(counter);

function terminal(f: Frame, patch: Partial<Frame['pages'][number]>): Frame {
  return { ...f, pages: [f.pages[0]!, { ...f.pages[1]!, ...patch }] };
}

test('Monday availability survives Tuesday discovery', () => {
  const visible = monday();
  const designated = { ...visible, members: visible.members.map(m => pinKey(m.pin) === counterKey
    ? { ...m, materialTo: visible.basis.proposal } : m) };
  assert.equal(select(visible).ready, true);
  assert.equal(select(visible).manifest.coverage.members.some(m => pinKey(m.pin) === counterKey), true);
  assert.equal(select(visible).manifest.required.some(p => pinKey(p) === counterKey), false);
  assert.equal(select(designated).manifest.required.some(p => pinKey(p) === counterKey), true);
  assert.equal(select(designated).ready, true);
  const considered = select({ ...designated, perspective: 'considered' }).manifest;
  assert.equal(considered.examined.some(p => pinKey(p) === counterKey), false);

  const last = visible.pages[1]!;
  const earlier = terminal({ ...visible, members: visible.members.filter(m => pinKey(m.pin) !== counterKey) }, {
    members: last.members.filter(p => pinKey(p) !== counterKey),
    digests: last.digests.filter((_, i) => pinKey(last.members[i]!) !== counterKey),
  });
  const late = select(earlier);
  assert.equal(late.ready, true);
  assert.equal(late.manifest.coverage.members.some(m => pinKey(m.pin) === counterKey), false);
  for (const [perspective, effectiveAt, actor] of [
    ['subsequent', 20, 'Investigator'], ['reassessed', 30, 'Curator'],
  ] as const) {
    const view = { ...visible.view, actor };
    const later = select({ ...visible, perspective, actor, view, effectiveAt, recordedAt: effectiveAt + 1,
      examined: [counter], pages: visible.pages.map(p => ({ ...p, view, effectiveAt })) });
    assert.equal(later.ready, true);
    assert.deepEqual(later.manifest.examined, [counter]);
    assert.equal(later.manifest.perspective, perspective);
    assert.equal(later.manifest.actor, actor);
    assert.equal(later.manifest.effectiveAt, effectiveAt);
    assert.equal(later.manifest.recordedAt, effectiveAt + 1);
  }
  assert.deepEqual(considered.examined, visible.examined);
  const identified = select({ ...visible, examined: [...visible.examined, counter] });
  assert.equal(identified.manifest.required.some(p => pinKey(p) === counterKey), true);
});

test('scope access changes between pages', () => {
  const f = monday();
  const changedView = terminal(f, { view: { ...f.view, revision: 'v2' } });
  const missingBranch = { ...f, members: f.members.map(m => m.pin.kind === 'Mapping' ? { ...m, edges: [] } : m) };
  const exhausted = { ...f, limits: { ...f.limits, edges: 2 } };
  const partialConstitutional = terminal({ ...f, significance: 'constitutional',
    assurance: ordersPin('Assurance', 'scope') }, { status: 'incomplete' });
  const noCoverageGrant = terminal(f, { coverageGrant: false });
  for (const f of [changedView, missingBranch, exhausted, partialConstitutional])
    assert.equal(select(f).ready, false);
  assert.equal(select(noCoverageGrant).manifest.coverage.status, 'unknown');
  for (const invalid of [noCoverageGrant, changedView, terminal(f, { granted: false }),
    terminal(f, { generation: 4 }), terminal(f, { effectiveAt: 11 }), terminal(f, { cursor: 'wrong' }),
    terminal(f, { digests: f.pages[1]!.digests.map(() => '0'.repeat(64)) }),
    { ...f, limits: { ...f.limits, pages: 1 } }, { ...f, limits: { ...f.limits, members: 5 } }]) {
    const result = select(invalid);
    assert.equal(result.ready, false);
    assert.equal(result.manifest.coverage.status, 'unknown');
    assert.deepEqual(result.manifest.coverage.members, []);
  }
  assert.equal(select(partialConstitutional).manifest.coverage.status, 'incomplete');
  assert.equal(select({ ...f, significance: 'constitutional' }).ready, false);
  assert.equal(select({ ...f, significance: 'constitutional', assurance: ordersPin('Assurance', 'scope') }).ready, true);
});

test('a cycle selects each exact revision once and preserves contributions separately', () => {
  const f = monday();
  const contract = ordersPin('Contract', 'qualification');
  const cyclic: Frame = { ...f, additional: [contract], members: f.members.map(m => m.pin.kind === 'Namespace'
    ? { ...m, edges: [{ label: 'statement', pin: f.seeds[0]! }] } : m) };
  const result = select(cyclic);
  assert.equal(result.ready, true);
  assert.deepEqual(result.manifest.required.map(p => p.name).sort(), ['ledger', 'orderNumber', 'orders', 'reads']);
  assert.deepEqual(result.manifest.additional, [contract]);
  assert.deepEqual(select({ ...cyclic, members: [...cyclic.members].reverse() }), result);
  const absent = select({ ...f, members: f.members.map(m => m.pin.kind === 'Statement' && m.edges.length
    ? { ...m, edges: [{ label: 'mapping', pin: ordersPin('Mapping', 'ledger', '8') }] } : m) });
  assert.equal(absent.ready, false);
  assert.ok(absent.gaps.length);
  f.seeds[0]!.name = 'changed';
  assert.equal(result.manifest.required.some(p => p.name === 'reads'), true);
});

test('scope references and criteria survive at the prescribed significance', () => {
  const f = monday();
  const routine = select({ ...f, significance: 'routine', pages: [] });
  assert.equal(routine.ready, true);
  assert.deepEqual(routine.manifest.coverage.stamps[0]?.scope, f.basis.stamps[0]!.scope);
  assert.deepEqual(routine.manifest.coverage.members, []);
  const operational = select({ ...f, significance: 'operational' });
  assert.deepEqual(operational.manifest.coverage.limits, f.limits);
  assert.deepEqual(operational.manifest.coverage.criterion, f.criterion);
  assert.deepEqual(operational.manifest.coverage.members, []);
  assert.equal(operational.manifest.coverage.status, 'complete');
  const consequential = select(f).manifest.coverage;
  assert.deepEqual(consequential.view, f.view);
  assert.equal(consequential.stamps[0]?.generation, f.generation);
  assert.equal(consequential.effectiveAt, f.effectiveAt);
  assert.deepEqual(select({ ...f, version: 2 }).manifest.coverage, consequential);
});

test('bounded selection reports the same shortfall regardless of relationship order', () => {
  const f = monday();
  const edges = [...f.members[0]!.edges, { label: 'contrary', pin: counter } as const];
  function run(order: typeof edges) {
    return select({ ...f, limits: { ...f.limits, edges: 2 },
      members: [{ ...f.members[0]!, edges: order }, ...f.members.slice(1)] });
  }
  const result = run(edges);
  assert.equal(result.ready, false);
  assert.deepEqual(run([...edges].reverse()), result);
});

test('historical access is bound to the account, policy, time and exact representation', () => {
  const f = monday();
  for (const patch of [
    { actor: 'another analyst' }, { purpose: 'another purpose' }, { recordedAt: 9 },
    { policy: ordersPin('Policy', 'preserve', '2') }, { criterion: ordersPin('Criterion', 'dependency', '2') },
    { members: [...f.members.slice(1), f.members[1]!] },
    { members: [{ ...f.members[0]!, digest: '0'.repeat(64) }, ...f.members.slice(1)] },
    { pages: [f.pages[0]!] },
  ]) assert.equal(select({ ...f, ...patch }).ready, false);
  const selected = select(f).manifest;
  assert.deepEqual(selected.evidence.find(e => e.pin.kind === 'Mapping'), {
    pin: ordersPin('Mapping', 'ledger', '7'), digest: f.pages[0]!.digests[1], reason: 'mapping',
  });
});

test('a consistent current enumeration cannot certify historical coverage', () => {
  const f = monday();
  const basis = { ...f.basis, temporal: 'current' } as const;
  const result = select({ ...f, basis, pages: f.pages.map(page => ({ ...page, basis })) });
  assert.equal(result.ready, false);
  assert.equal(result.manifest.coverage.status, 'unknown');
  assert.deepEqual(result.manifest.coverage.members, []);
});

test('oversized scope and policy lists are refused before copying or reconciling', () => {
  const frame = monday();
  for (const field of ['stamps', 'policies'] as const) {
    const values = Array(1024).fill(frame.basis[field][0]);
    let reads = 0;
    Object.defineProperty(values, 0, { get() { reads++; return frame.basis[field][0]; } });
    const basis = { ...frame.basis, [field]: values };
    for (const input of [{ ...frame, basis }, { ...frame, pages: frame.pages.map(p => ({ ...p, basis })) }]) {
      const selection = select(input);
      assert.equal(selection.ready, false);
      assert.equal(reads, 0);
      assert.deepEqual(selection.manifest.coverage.stamps, []);
    }
  }
});

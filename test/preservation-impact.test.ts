import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pinKey, type Pin } from '../src/memory/policy.ts';
import { assessImpact, type ImpactPage, type Judgement } from '../src/preservation/impact.ts';
import { dependencies } from './preservation-dependencies.ts';
import { ordersCase } from './preservation-service.ts';

test('the report adds no origin', async () => {
  const { source, op } = await ordersCase();
  const { order, pages, reviews, authorised, copy, extract, summary, report, soleClaim, secondMapping,
    determination, revision, narrowerLesson, broadLesson } = dependencies(source);
  const complete = assessImpact(order, pages, reviews, authorised);
  const actionFor = (pin: Pin) => complete.actions.find(a => pinKey(a.item) === pinKey(pin))?.action;
  assert.equal(complete.ready, true);
  assert.deepEqual(complete.order, order.pin);
  assert.equal(complete.revision, revision);
  assert.equal(complete.independent.length, 1);
  assert.deepEqual(complete.independent[0]?.sources, [secondMapping]);
  assert.equal(actionFor(report), 'remove');
  assert.equal(actionFor(soleClaim), 'unsupported');
  assert.equal(actionFor(narrowerLesson), 'retain');
  assert.equal(actionFor(broadLesson), 'remove');
  for (const item of [source, copy, extract, summary]) assert.equal(actionFor(item), 'remove');
  assert.deepEqual(determination, op.target);
  assert.equal(actionFor(determination), 'retain');
  assert.equal(actionFor(secondMapping), undefined);
  assert.equal(actionFor({ ...source, revision: '8' }), undefined);
  assert.deepEqual(complete.affected, complete.actions.map(a => a.item));
  assert.deepEqual(complete.unresolved, []);
  complete.order.revision = 'changed';
  assert.equal(assessImpact(order, pages, reviews, authorised).ready, true);
  assert.notEqual(order.pin.revision, 'changed');
});

test('one source supports only a narrower lesson', async () => {
  const { source } = await ordersCase();
  const { order, pages, reviews, authorised, narrowerLesson, soleClaim } = dependencies(source);
  const assess = (rs: readonly Judgement[]) => assessImpact(order, pages, rs, authorised);
  const disclosure = reviews.find(r => pinKey(r.item) === pinKey(narrowerLesson) && r.issue === 'disclosure')!;
  const incomplete = assessImpact(order, pages.slice(0, 1), reviews, authorised);
  const wrongReviewer = assess(reviews.map(r => r === disclosure ? { ...r, issuer: 'Curator' } : r));
  const staleIndex = assessImpact(order, pages.map(p => ({ ...p, revision: 'later' })), reviews, authorised);
  const noDisclosureReview = assess(reviews.filter(r => r !== disclosure));
  for (const impact of [incomplete, wrongReviewer, staleIndex, noDisclosureReview]) {
    assert.equal(impact.ready, false);
    assert.equal(impact.actions.some(a => a.action === 'retain' && pinKey(a.item) === pinKey(narrowerLesson)), false);
  }
  assert.equal(noDisclosureReview.independent.length, 1);
  const denied = assess(reviews.map(r => r === disclosure ? { ...r, action: 'remove' } : r));
  assert.equal(denied.ready, true);
  assert.equal(denied.actions.find(a => pinKey(a.item) === pinKey(narrowerLesson))?.action, 'remove');
  assert.equal(assessImpact(order, pages, reviews, r => r.issue !== 'support').ready, false);
  assert.equal(assess([...reviews, { ...disclosure, action: 'remove' }]).ready, false);
  for (const change of [{ item: { ...narrowerLesson, revision: 'L3' } }, { order: { ...order.pin, revision: '2' } },
    { reasons: [] }, { authority: order.authority }, { issue: 'support' as const }]) {
    assert.equal(assess(reviews.map(r => r === disclosure ? { ...r, ...change } : r)).ready, false);
  }
  // A positive judgement cannot borrow the other lesson's independent evidence.
  assert.equal(assess(reviews.map(r => pinKey(r.item) === pinKey(soleClaim) ? { ...r, action: 'retain' } : r)).ready, false);
});

test('a second origin on an observation scheduled for removal cannot support retention', async () => {
  const { source } = await ordersCase();
  const { order, pages: [initial, derived], reviews, authorised, narrowerLesson } = dependencies(source);
  const [first, , second] = derived.rows.filter(row => row.tag === 'contribution');
  assert.ok(first && second);
  const { assertion } = first.contribution;
  const origins = [...assertion.origins, ...second.contribution.assertion.origins];
  const rows = derived.rows.filter(row => row !== second).map(row => {
    if (row === first) return { ...first, contribution: { ...first.contribution, assertion: { ...assertion, origins } } };
    if (row.tag === 'lesson' || row.tag === 'claim') {
      return { ...row, inputs: row.inputs.filter(pin => pinKey(pin) !== pinKey(second.pin)) };
    }
    return row;
  });
  const impact = assessImpact(order, [initial, { ...derived, rows }], reviews, authorised);
  assert.equal(impact.ready, false);
  assert.deepEqual(impact.independent, []);
  assert.equal(impact.actions.find(a => pinKey(a.item) === pinKey(first.pin))?.action, 'remove');
  assert.ok(impact.unresolved.some(pin => pin.kind === 'Claim'));
  assert.ok(impact.unresolved.some(pin => pinKey(pin) === pinKey(narrowerLesson)));
});

test('only a complete, compatible, bounded dependency index can establish scope', async () => {
  const { source } = await ordersCase();
  const { order, pages, reviews, authorised } = dependencies(source);
  const [first, last] = pages;
  const assess = (ps: readonly ImpactPage[]) => assessImpact(order, ps, reviews, authorised);
  for (const amended of [
    { revision: 'new' }, { cursor: 'skipped' }, { next: last.cursor }, { coverage: 'incomplete' as const },
    { source: { ...source, identity: 'recreated' } }, { order: { ...order.pin, revision: 'other' } },
  ]) assert.equal(assess([first, { ...last, ...amended }]).ready, false);
  assert.equal(assess([first, { ...last, next: last.cursor, coverage: undefined }, last]).ready, false);
  assert.equal(assess([first, { ...last, rows: [...last.rows, ...first.rows] }]).ready, false);
  assert.equal(assessImpact({ ...order, scope: 'disputed' }, pages, reviews, authorised).ready, false);
  assert.equal(assess([first, { ...last, rows: Array(10000).fill(first.rows[0]) }]).ready, false);
});

test('a cycle, missing support or an unknown origin prevents retention', async () => {
  const { source } = await ordersCase();
  const { order, pages, reviews, authorised, secondMapping, summary } = dependencies(source);
  type Row = ImpactPage['rows'][number];
  for (const edit of [
    (row: Row) => row.tag === 'report' ? { ...row, inputs: [summary] } : row,
    (row: Row) => pinKey(row.pin) === pinKey(secondMapping) ? undefined : row,
    (row: Row) => row.tag === 'contribution' ? { ...row, contribution: { ...row.contribution,
      assertion: { ...row.contribution.assertion, origins: [] } } } : row,
  ]) {
    const amended = pages.map(p => ({ ...p, rows: p.rows.map(edit).filter(r => r !== undefined) }));
    const impact = assessImpact(order, amended, reviews, authorised);
    assert.equal(impact.ready, false);
    assert.ok(impact.unresolved.length);
    assert.equal(impact.revision, pages[0].revision);
    assert.notDeepEqual(impact.unresolved, [source]);
    assert.equal(impact.actions.some(a => a.action === 'retain'), false);
  }
});

test('a report tracing a second source still cannot replace direct support', async () => {
  const { source } = await ordersCase();
  const { order, pages, reviews, authorised, secondMapping } = dependencies(source);
  const intermediary = { ...secondMapping, name: 'intermediary', identity: 'intermediary' };
  const amended = pages.map(p => ({ ...p, rows: p.rows.map(row => {
    if (row.tag !== 'contribution') return row;
    const { contribution } = row;
    const { assertion } = contribution;
    const traced = assertion.origins.map(o => pinKey(o.sources[0]!) === pinKey(secondMapping)
      ? { ...o, via: [intermediary] } : o);
    return { ...row, contribution: { ...contribution, assertion: { ...assertion, origins: traced } } };
  }) }));
  amended[0]!.rows.push({ tag: 'source', pin: intermediary });
  const impact = assessImpact(order, amended, reviews, authorised);
  assert.equal(impact.ready, false);
  assert.equal(impact.independent.length, 0);
});

test('editing a judgement cannot silently change the mandate or the reviewed subject', async () => {
  const { source } = await ordersCase();
  const { order, pages, reviews, authorised } = dependencies(source);
  const review = reviews[0]!;
  review.authority.revision = 'different';
  assert.equal(assessImpact(order, pages, reviews, authorised).ready, false);
  review.authority.revision = '1';
  review.item.revision = 'different';
  assert.equal(assessImpact(order, pages, reviews, authorised).ready, false);
});

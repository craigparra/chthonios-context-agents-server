import assert from 'node:assert/strict';
import test from 'node:test';
import type { Use } from '../src/lessons/records.ts';
import { rehearse } from './lesson-rehearsal.ts';

test('Ledger learning survives retirement and a lost notification', async () => {
  const main = await rehearse('namespace');
  const control = await rehearse('unrelated');
  const unavailable = await rehearse('unavailable');
  const insufficient = await rehearse('insufficient');
  const openReview = await rehearse('review-open');
  assert.equal(main.origins.length, 2)
  assert.equal(new Set(main.performers).size, 4)
  assert.deepEqual(main.adoptions, ['L1','L2'])
  assert.deepEqual(main.certifications, ['stale','committed'])
  assert.deepEqual(main.dutyStates, ['open','open','closed'])
  assert.deepEqual(control.certifications, ['committed'])
  assert.ok([unavailable, insufficient].every(t => t.dutyStates.at(-1) === 'open'))
  assert.deepEqual(openReview.adoptions, main.adoptions)
  assert.equal(main.outstandingHolds, 0)
  assert.equal(new Set(main.graphs).size, 4);
  assert.equal(main.attempts[0]?.effects.length, 1);
  assert.equal(main.earlierState, 'closed');
  assert.equal(main.reaffirmation?.tag, 'review-reaffirmation');
  assert.equal(openReview.earlierState, 'open');
  assert.equal(openReview.reaffirmation, undefined);
  assert.deepEqual(openReview.certifications, main.certifications);
  assert.deepEqual(openReview.dutyStates, main.dutyStates);
  assert.deepEqual(control.adoptions, ['L1']);
  assert.deepEqual(control.dutyStates, main.dutyStates);
  for (const trace of [main, openReview, unavailable, insufficient]) {
    assert.deepEqual(trace.uses.map(u => (u.payload as Use).relationship), ['relied-upon', 'rejected']);
    assert.deepEqual(trace.uses.map(u => (u.payload as Use).work), trace.findings.map(f => f.pin));
    assert.deepEqual(trace.reviewTargets.map(r => r.disposition), ['reassess', 'reassess', 'stands']);
    assert.equal(trace.reviewTargets[1]?.successor, 'Billing successor');
    assert.deepEqual(trace.adoptions, ['L1', 'L2']);
    assert.equal(trace.decisions.length, 2);
    assert.equal(trace.outstandingHolds, 0);
  }
  for (const trace of [unavailable, insufficient]) {
    assert.deepEqual(trace.certifications, ['stale', 'pending']);
    assert.deepEqual(trace.dutyStates, ['open', 'open', 'open']);
    assert.equal(trace.earlierState, 'closed');
  }
});

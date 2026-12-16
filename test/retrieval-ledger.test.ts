import assert from 'node:assert/strict';
import test from 'node:test';
import { rehearse } from './retrieval-orders.ts';

test('The Librarian returns evidence and the Secretariat changes its mind', async () => {
  const race = await rehearse('refutation');
  const control = await rehearse('billing');
  assert.deepEqual(race.performers, ['Secretariat','Librarian','Secretariat','Secretariat'])
  assert.deepEqual(race.outcomes, ['stale','amendment'])
  assert.equal(race.approvals, 0)
  assert.equal(race.dutyOpen, true)
  assert.equal(race.refutationConsidered, true)
  assert.deepEqual([control.approvals, control.performers.length], [1,3])
  assert.equal(control.outstandingResearchHolds, 0)
  assert.equal(control.dutyOpen, true);
  assert.deepEqual(control.outcomes, ['approved']);
  assert.deepEqual(race.determinations.map(d => d.recommendation), ['approve', 'amendment']);
  assert.deepEqual(race.dispositions.map(a => [a.attempt, a.proof.disposition?.effect]),
    [['second', 'covered'], ['third', 'covered'], ['third', 'amend']]);
  assert.deepEqual(race.requestIds, ['alias-history', 'alias-history']);
  assert.deepEqual(race.attempts.map(a => a.start.reserved), [20, 12, 20, 20]);
  assert.deepEqual(race.attempts.map(a => [a.usage.turns, a.usage.actions, a.usage.charged]),
    [[7, 19, 14], [2, 8, 4], [6, 17, 12], [6, 17, 12]]);
  assert.deepEqual(race.balance, { ceiling: 80, held: 0, spent: 42, available: 38 });
  assert.deepEqual(control.balance, { ceiling: 80, held: 0, spent: 30, available: 50 });
});

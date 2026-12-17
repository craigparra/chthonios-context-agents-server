import assert from 'node:assert/strict';
import test from 'node:test';
import { ledgerText } from './preservation-fixture.ts';
import { rehearse } from './preservation-rehearsal.ts';

test('the Secretariat follows a retired analyst’s citation after a lost notification', async () => {
  const run = await rehearse('archive');
  assert.deepEqual(run.monday, { available: true, considered: false });
  const late = await rehearse('late');
  assert.deepEqual(late.monday, { available: false, considered: false });
  for (const history of [run, late]) {
    assert.equal(history.appointment, 'archived');
    assert.equal(history.archiveEffects, 1);
    assert.deepEqual(history.gaps, []);
    assert.deepEqual(history.citations, ['7']);
    assert.deepEqual(history.routine, ['8']);
    assert.equal(history.beforeClearance, 'active');
    assert.equal(history.transfer, 'Secretariat');
    assert.equal(history.custodian, 'Orders custodian');
    assert.deepEqual(history.outstanding, ['check']);
    assert.equal(history.remediation, false);
    assert.equal(history.tuesday.actor, 'Investigator');
    assert.equal(history.tuesday.at, 20);
    assert.equal(history.tuesday.collection, 15);
    assert.equal(history.tuesday.authority, 'investigate');
    assert.deepEqual(history.tuesday.examined, ['counterexample']);
    assert.equal(history.wednesday.actor, 'Curator');
    assert.equal(history.wednesday.at, 30);
    assert.equal(history.wednesday.collection, 15);
    assert.equal(history.wednesday.authority, 'curation');
    assert.deepEqual(history.wednesday.examined, ['counterexample', 'qualification']);
    assert.equal(history.wednesday.judgement, 'The finding stands for the named export only.');
    assert.equal(JSON.stringify(history).includes(ledgerText), false);
  }
});

test('the same citation gap can require remediation or follow authorised destruction', async () => {
  const gap = await rehearse('gap');
  const destroyed = await rehearse('destroy');
  for (const branch of [gap, destroyed]) {
    assert.equal(branch.appointment, 'archived');
    assert.equal(branch.archiveEffects, 1);
    assert.deepEqual(branch.gaps, ['7']);
    assert.deepEqual(branch.citations, []);
    assert.deepEqual(branch.routine, ['8']);
    assert.deepEqual(branch.reviewerHistory, []);
    assert.equal(JSON.stringify(branch).includes(ledgerText), false);
  }
  assert.deepEqual(gap.inspectorHistory, []);
  assert.deepEqual(gap.outstanding, ['check']);
  assert.equal(gap.remediation, true);
  assert.deepEqual(destroyed.inspectorHistory, ['destroy']);
  assert.deepEqual(destroyed.outstanding, []);
  assert.equal(destroyed.remediation, false);
});

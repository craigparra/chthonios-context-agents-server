import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pendingView } from './lesson-rehearsal.ts';

test('a hidden suspension resembles routine clearance', async () => {
  const routine = await pendingView(false);
  const hidden = await pendingView(true);
  assert.deepEqual(hidden, routine);
  assert.equal(hidden.decision, 'pending');
  assert.equal(hidden.alternativeAvailable, true);
  assert.doesNotMatch(JSON.stringify(hidden), /private-note|protected-review-id|mapping-7/);
});

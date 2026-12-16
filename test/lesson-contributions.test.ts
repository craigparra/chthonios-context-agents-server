import assert from 'node:assert/strict';
import test from 'node:test';
import { contribute, origins, propose, recoverContributions } from '../src/lessons/contributions.ts';
import type { Store, Transaction } from '../src/lessons/operations.ts';
import { contributionScenario } from './lesson-fixture.ts';

test('three reports, two origins', () => {
  const { first, copy, second, untraced, submissions, store } = contributionScenario();
  for (const { access, op } of submissions) assert.equal(contribute(store, access, op).kind, 'committed');
  assert.equal(origins([first, copy, second]).independent.length, 2);
  assert.deepEqual(origins([untraced]).unknown, [untraced.pin]);
});

test('missed policy trigger', () => {
  const { store, policy, notification } = contributionScenario();
  store.enqueueContribution(notification);
  assert.deepEqual([recoverContributions(store, policy, 1), recoverContributions(store, policy, 1)], [1, 0]);
});

test('candidate has no authority', () => {
  const { submissions, store, curator } = contributionScenario();
  for (const { access, op } of submissions) contribute(store, access, op);
  const candidate = propose(store, curator.access, curator.op);
  assert.equal(candidate.kind, 'committed');
  assert.equal(store.activeAdoptions().length, 0);
});

test('a retired appointment cannot submit or recover an earlier acknowledgement', () => {
  const { submissions: [submission], store } = contributionScenario();
  assert.ok(submission);
  const { access, op } = submission;
  const accepted = contribute(store, access, op);
  assert.equal(accepted.kind, 'committed');
  assert.deepEqual(contribute(store, access, op), accepted);
  store.retire(access, op.target);
  assert.equal(contribute(store, access, op).kind, 'denied');
  assert.equal(contribute(store, access, { ...op, id: 'retired-request' }).kind, 'denied');
  assert.equal(store.effectCount(), 1);
});

test('delivery, graph, mandate and custody are checked before storing the observation', () => {
  const { submissions: [submission], store, second, first } = contributionScenario();
  assert.ok(submission);
  const { access, admission, op } = submission;
  assert.notEqual(admission.kind, 'curator');
  if (admission.kind === 'curator') assert.fail();
  for (const assertion of [{ ...first.assertion, pin: second.assertion.pin }, {
    ...first.assertion, graph: second.assertion.graph,
  }]) {
    assert.equal(contribute(store, access, { ...op, payload: { ...first, assertion } }).kind, 'denied');
  }
  assert.equal(contribute(store, access, { ...op, payload: { ...first, authority: second.pin } }).kind, 'denied');
  store.admit(access, op.target, { ...admission, custodyEligible: false });
  assert.equal(contribute(store, access, op).kind, 'denied');
  assert.equal(store.effectCount(), 0);
});

test('reported origins cannot overwrite service provenance', () => {
  const { store, submissions, first, copy, second, untraced } = contributionScenario();
  const [primary, derivative, corroborating, unknown] = submissions;
  assert.ok(primary && derivative && corroborating && unknown);
  const forged = { ...copy, assertion: { ...copy.assertion, origins: second.assertion.origins } };
  const forgedUnknown = { ...untraced, assertion: { ...untraced.assertion, origins: first.assertion.origins } };
  for (const { access, op } of [primary, { ...derivative, op: { ...derivative.op, payload: forged } }, corroborating,
    { ...unknown, op: { ...unknown.op, payload: forgedUnknown } }]) {
    assert.equal(contribute(store, access, op).kind, 'committed');
  }
  assert.deepEqual(store.read(copy.pin)?.payload, copy);
  assert.deepEqual(store.read(untraced.pin)?.payload, untraced);
});

test('duplicate policy notifications and a failed append create one effect', () => {
  const { store, policy, notification } = contributionScenario();
  store.enqueueContribution(notification);
  store.enqueueContribution({ ...notification, op: { ...notification.op, id: 'same-event-again' } });
  assert.equal(contribute(store, notification.access, notification.op).kind, 'denied');
  store.failNextAppend();
  assert.equal(recoverContributions(store, policy, 1), 0);
  assert.equal(store.effectCount(), 0);
  assert.equal(recoverContributions(store, { ...policy, revision: 'new-policy' }, 1), 0);
  assert.equal(recoverContributions(store, policy, 1), 1);
  store.enqueueContribution(notification);
  assert.equal(recoverContributions(store, policy, 1), 0);
  assert.equal(store.effectCount(), 1);
});

test('additional evidence links leave the guidance revision intact', () => {
  const { store, curator, curate, l2, copy } = contributionScenario();
  const { access, op } = curator;
  assert.equal(propose(store, access, op).kind, 'committed');
  const updated = { ...op.payload, supports: [copy.assertion.pin] };
  const omittedDelivery = { ...updated, supports: [{ ...copy.assertion.pin, identity: 'recreated' }] };
  assert.equal(propose(store, access, { ...op, id: 'invisible', payload: omittedDelivery }).kind, 'pending');
  assert.equal(propose(store, access, { ...op, id: 'edit-in-place', payload: {
    ...updated, guidance: l2.guidance,
  } }).kind, 'pending');
  const added = propose(store, access, { ...op, id: 'more-support', payload: updated });
  assert.ok(added.kind === 'committed');
  assert.deepEqual(store.read(added.receipt.effect)?.payload, { lesson: op.target, evidence: copy.assertion.pin });
  assert.deepEqual(store.read(op.target)?.payload, op.payload);

  const successor = curate(l2);
  assert.equal(propose(store, successor.access, successor.op).kind, 'committed');
  assert.equal(store.activeAdoptions().length, 0);
});

test('recovery advances past denied rows and retains the deferred work', () => {
  const { store, policy, notification, otherPolicyWork } = contributionScenario();
  const { access, op, admission } = otherPolicyWork;
  store.retire(access, op.target);
  store.enqueueContribution(otherPolicyWork.notification);
  store.enqueueContribution(notification);
  assert.equal(recoverContributions(store, policy, 1), 0);
  assert.equal(recoverContributions(store, policy, 1), 1);
  assert.equal(store.read(op.target), undefined);
  store.admit(access, op.target, admission);
  assert.equal(recoverContributions(store, policy, 1), 1);
  assert.equal(store.effectCount(), 2);
});

test('the policy contribution retains the full admitted occurrence after recovery', () => {
  const { store, policy, notification } = contributionScenario();
  store.enqueueContribution(notification);
  assert.equal(recoverContributions(store, policy, 1), 1);
  assert.deepEqual(store.read(notification.op.target)?.payload, {
    ...notification.op.payload, occurrence: notification.occurrence,
  });
});

test('a different admitted target cannot expose a retired contribution by conflict', () => {
  const { submissions: [first, , , other], store } = contributionScenario();
  assert.ok(first && other);
  assert.deepEqual(first.access, other.access);
  assert.equal(contribute(store, first.access, first.op).kind, 'committed');
  const reused = { ...other.op, id: first.op.id };
  assert.equal(contribute(store, other.access, reused).kind, 'conflict');
  store.retire(first.access, first.op.target);
  assert.equal(contribute(store, other.access, reused).kind, 'denied');
});

test('re-admitting a changed occurrence does not expose the old policy effect', () => {
  const { store, policy, notification, policySubmission } = contributionScenario();
  const { access, op, admission } = policySubmission;
  assert.ok(admission.kind === 'policy');
  store.enqueueContribution(notification);
  assert.equal(recoverContributions(store, policy, 1), 1);

  const occurrence = {
    ...notification.occurrence, trigger: 'failed' as const,
    effectiveAt: notification.occurrence.effectiveAt + 1, recordedAt: notification.occurrence.recordedAt + 1,
  };
  store.admit(access, op.target, { ...admission, occurrence });

  // A delayed delivery can retain a copy after the original queue entry is
  // removed. Capture the conditional result without exposing it to the caller.
  const decisions: unknown[] = [];
  const delayedDelivery: Store = {
    atomic<T>(run: (transaction: Transaction) => T): T {
      return store.atomic(tx => {
        const result = run({ ...tx, rotatePendingContributions: () => [{ ...notification, occurrence }] });
        if (!Array.isArray(result)) decisions.push(result);
        return result;
      });
    },
  };
  assert.equal(recoverContributions(delayedDelivery, policy, 1), 0);
  assert.deepEqual(decisions, [{ kind: 'denied' }]);
  assert.equal(store.effectCount(), 1);
});

test('invalid assertion links leave both proposal and support batches untouched', () => {
  for (const later of [false, true]) {
    for (const malformed of ['missing-list', 'invalid-pin', 'foreign-pin'] as const) {
      const { store, curator, copy } = contributionScenario();
      const { access, op, admission } = curator;
      if (later) assert.equal(propose(store, access, op).kind, 'committed');
      const claim = { ...op.target, kind: 'Claim', name: 'proposed-support', identity: 'proposed-support' };
      const assertion = copy.assertion.pin;
      const pin = malformed === 'invalid-pin' ? { ...assertion, identity: '' } : { ...assertion, context: 'other' };
      const record = { tag: 'claim', pin: claim, graph: admission.graph, authority: admission.authority,
        issuer: access.actor, effectiveAt: admission.effectiveAt, recordedAt: admission.recordedAt };
      store.seed({ ...record, payload: malformed === 'missing-list' ? { pin: claim } : { pin: claim, assertions: [pin] } });
      store.admit(access, op.target, { ...admission, delivered: [...admission.delivered, claim] });
      const proposal = { ...op, id: 'claim-supported', payload: { ...op.payload, supports: [assertion, claim] } };
      const count = store.effectCount();
      const before = store.read(op.target);
      assert.equal(propose(store, access, proposal).kind, 'pending', malformed);
      assert.equal(store.effectCount(), count);
      assert.deepEqual(store.read(op.target), before);
      assert.deepEqual(store.atomic(tx => tx.currentLesson?.(op.target)), before);
      store.seed({ ...record, payload: { pin: claim, assertions: [assertion] } });
      assert.equal(propose(store, access, proposal).kind, 'committed');
      assert.equal(store.effectCount(), count + 1);
    }
  }
});

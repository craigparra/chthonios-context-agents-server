import assert from 'node:assert/strict';
import test from 'node:test';
import { adopt, continuity, requirement, type Level } from '../src/lessons/adoption.ts';
import { adoptionScenario } from './lesson-fixture.ts';

const levels: Level[] = ['informative', 'recommended', 'consider', 'presumptive', 'mandatory'];

test('same lesson, different uses', () => {
  const { store, decide, analyst, architect, pin } = adoptionScenario();
  const largerBudget = { ...analyst.conditions, budget: 200 };
  const changedMatchingSkill = {
    ...analyst.conditions,
    skills: [pin('Skill', 'match-alias', '2')],
  };
  const extraPurpose = { ...analyst.conditions, purpose: 'certify unreviewed mappings' };
  assert.deepEqual(levels.map(requirement), ['recall','prefer','consider','justify','comply']);
  assert.equal(continuity(analyst, largerBudget), 'eligible');
  assert.equal(continuity(analyst, changedMatchingSkill), 'review');
  assert.equal(continuity(analyst, extraPurpose), 'outside');
  assert.equal(decide(analyst).kind, 'committed');
  assert.equal(decide(architect).kind, 'committed');
  assert.deepEqual(store.activeAdoptions(), [analyst.pin, architect.pin]);
  assert.deepEqual(store.read(analyst.pin)?.payload, analyst);
  assert.deepEqual(store.read(architect.pin)?.payload, architect);
});

test('only one successor', async () => {
  const { store, decide, analyst, successor, prepare } = adoptionScenario();
  assert.equal(decide(analyst).kind, 'committed');
  const autoMandatory = decide(successor('expanded', { change: 'new-procedure' }));
  assert.equal(autoMandatory.kind, 'denied');

  const options = [successor('candidate-a'), successor('candidate-b')];
  const ready = Promise.withResolvers<void>();
  const barrier = Promise.withResolvers<void>();
  let arrived = 0;
  const writes = options.map(async proposal => {
    const { access, op } = prepare(proposal);
    if (++arrived === options.length) ready.resolve();
    await barrier.promise;
    return adopt(store, access, op);
  });
  await ready.promise;
  assert.deepEqual(store.activeAdoptions(), [analyst.pin]);
  barrier.resolve();
  const race = await Promise.all(writes);
  assert.deepEqual(race.map(r => r.kind).sort(), ['committed','stale']);
  assert.deepEqual(store.activeAdoptions(), [options[0]!.payload.pin]);
  assert.deepEqual(store.read(analyst.pin)?.payload, analyst);
});

test('independent current authority and specialist evidence are required', () => {
  const { store, prepare, analyst } = adoptionScenario();
  for (const [options, expected] of [
    [{ expires: true }, 'denied'],
    [{ selfEndorsed: true }, 'denied'],
    [{ staleAssessment: true }, 'stale'],
    [{ wrongSubject: true }, 'denied'],
    [{ noRelease: true }, 'pending'],
  ] as const) {
    const { access, op } = prepare({ payload: analyst, ...options });
    assert.equal(adopt(store, access, op).kind, expected);
    assert.deepEqual(store.activeAdoptions(), []);
  }
});

test('unresolved changes create a review obligation and suspension blocks automatic revival', () => {
  const { store, decide, analyst, successor, pin } = adoptionScenario();
  assert.equal(decide(analyst).kind, 'committed');
  const obligation = decide(successor('material-change', {
    skills: [pin('Skill', 'match-alias', '2')], conclusion: 'insufficient',
  }));
  assert.equal(obligation.kind, 'committed');
  assert.ok(obligation.kind === 'committed');
  assert.equal(store.read(obligation.receipt.effect)?.tag, 'review-obligation');
  assert.deepEqual(store.activeAdoptions(), [analyst.pin]);

  store.suspendAdoption(analyst.pin);
  assert.equal(decide(successor('cannot-revive')).kind, 'denied');
  assert.equal(decide(successor('approved-procedure', {
    mode: 'explicit', change: 'new-procedure',
  })).kind, 'committed');
  assert.ok(store.read(analyst.pin));
});

test('automatic succession cannot extend the approved period', () => {
  const { store, decide, analyst, successor } = adoptionScenario();
  assert.equal(decide(analyst).kind, 'committed');
  const candidate = successor('longer-period');
  assert.equal(decide({ ...candidate, payload: {
    ...candidate.payload, period: { ...candidate.payload.period, until: analyst.period.until + 1 },
  } }).kind, 'denied');
  assert.deepEqual(store.activeAdoptions(), [analyst.pin]);
});

test('adoption and review obligations identify the deciding actor', () => {
  const { store, prepare, analyst, successor, pin } = adoptionScenario();
  function issuedByActor(input: Parameters<typeof prepare>[0]) {
    const { access, op } = prepare(input);
    const delegated: typeof access = { ...access, recipient: 'receiving-appointment' };
    store.grant(delegated, op.owner, op.target);
    const result = adopt(store, delegated, op);
    assert.ok(result.kind === 'committed');
    return store.read(result.receipt.effect);
  }

  assert.equal(issuedByActor({ payload: analyst })?.issuer, 'Class authority');
  assert.equal(issuedByActor(successor('unresolved', {
    skills: [pin('Skill', 'match-alias', '2')], conclusion: 'insufficient',
  }))?.issuer, 'Curator');
});

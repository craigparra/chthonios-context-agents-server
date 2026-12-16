import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useEvidence, validateLesson } from '../src/lessons/records.ts';
import { pinKey } from '../src/memory/policy.ts';
import { example } from './lesson-fixture.ts';

test('one proposition retains two sources', () => {
  const { claim, l1, first, second, derivative, mapping7, secondMapping, derivativeReport } = example();
  const originals = [first.pin, second.pin];

  assert.equal(new Set(claim.assertions.map(pinKey)).size, 2);
  assert.deepEqual(claim.assertions, originals);
  assert.notEqual(first.author, second.author);
  assert.deepEqual(first.origins[0]?.sources, [mapping7]);
  assert.deepEqual(second.origins[0]?.sources, [secondMapping]);
  assert.equal(derivative.origins[0]?.occurrence, first.origins[0]?.occurrence);
  assert.deepEqual(derivative.origins[0]?.sources, [mapping7]);
  assert.deepEqual(derivative.origins[0]?.via, [derivativeReport]);
  assert.equal(validateLesson(l1, undefined, originals), true);
});

test('revision pins survive recreation', () => {
  const { l1, l2, first, second } = example();
  const originals = [first.pin, second.pin];
  const recreated = [{ ...first.pin, identity: 'recreated-assertion' }, second.pin];
  const wrongRevision = { ...l1.pin, revision: 'different-revision' };

  assert.equal(validateLesson(l2, l1, originals), true);
  assert.equal(validateLesson(l1, undefined, recreated), false);
  assert.equal(validateLesson({ ...l2, prior: wrongRevision }, l1, originals), false);
  assert.equal(validateLesson({ ...l2, pin: l1.pin }, l1, originals), false);
  assert.equal(validateLesson({ ...l2, pin: { ...l2.pin, identity: 'recreated-lesson' } }, l1, originals), false);
  assert.equal(validateLesson({ ...l1, guidance: '\ud800' }, undefined, originals), false);
  const unrelatedStatement = { ...first.pin, apiVersion: 'other.chthonios.org/v1' };
  assert.equal(validateLesson({ ...l1, supports: [unrelatedStatement] }, undefined, [unrelatedStatement]), false);
});

test('legacy claim expansion is bounded before reading assertions', () => {
  const { claim, first } = example();
  const common = { issuer: first.author, graph: first.graph, authority: first.graph, effectiveAt: 1, recordedAt: 1 };
  const oversized = { ...claim, assertions: Array(150000).fill(first.pin) };
  let reads = 0;
  const evidence = useEvidence([claim.pin], pin => {
    if (pin === claim.pin) return { ...common, tag: 'claim', pin, payload: oversized };
    reads++;
    return { ...common, tag: 'assertion', pin, payload: first };
  });
  assert.equal(evidence, undefined);
  assert.equal(reads, 0);
});

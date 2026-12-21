import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verdictFor } from '../src/live/verdict.ts';

const source = { namespace: 'h', apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', name: 'supplier-handbook' };
const prepared = { text: 'Passage: five days.\nClaim: two days.', statements: [{ name: 's1', revision: '1' }], sourceDigest: 'abc', source };
const versions = { skill: 'task-evidence-check-1', persona: 'checker-1' };
const now = new Date('2026-12-21T10:00:00Z');

test("a claim's verdict has the shape the pack's example gives", () => {
  const judgement = { verdict: 'overstated', votes: { overstated: 3 }, answer: 'overstated: the passage gives five days',
    correction: 'Suppliers notify within five days.', model: 'deepseek-v4.1-flash', provider: 'opencode' };
  assert.deepEqual(verdictFor({ claim: { namespace: 'h', member: 'supplier-handbook', id: 's02-c01' } }, prepared, judgement, versions, now), {
    apiVersion: 'eval.chthonios.org/v1',
    kind: 'Verdict',
    metadata: { namespace: 'h', name: 'faithful-supplier-handbook-s02-c01' },
    spec: {
      rdfs: { comment: { value: 'overstated: the passage gives five days', language: 'en' } },
      eval: {
        question: 'faithful', claim: 's02-c01', inSource: source, sourceDigest: 'abc', revisions: '[{"name":"s1","revision":"1"}]',
        judgedText: prepared.text, answer: 'overstated', votes: '{"overstated":3}', correction: 'Suppliers notify within five days.',
        judgedBy: 'agents-server', judgeModel: 'deepseek-v4.1-flash', judgeProvider: 'opencode',
        skillVersion: 'task-evidence-check-1', personaVersion: 'checker-1',
      },
      prov: { generatedAtTime: '2026-12-21T10:00:00.000Z' },
    },
  });
});

test("a unit's verdict asks whether it is complete, and keeps its omissions as JSON", () => {
  const omissions = [{ kind: 'exception', words: 'except emergency orders', add: 'Emergency orders are confirmed at once.' }];
  const v = verdictFor({ unit: { namespace: 'h', member: 'supplier-handbook', id: 'u2-cfa2' } }, prepared,
    { verdict: 'incomplete', votes: { incomplete: 2, complete: 1 }, answer: 'incomplete: x', omissions, model: 'm', provider: 'p' }, versions, now) as any;
  assert.equal(v.metadata.name, 'complete-supplier-handbook-u2-cfa2');
  assert.deepEqual([v.spec.eval.question, v.spec.eval.unit, v.spec.eval.claim], ['complete', 'u2-cfa2', undefined]);
  assert.equal(v.spec.eval.omissions, JSON.stringify(omissions));
  assert.equal(v.spec.eval.correction, undefined);
});

test('an input that is neither a claim nor a unit, or a judgement without a verdict, has no Verdict', () => {
  assert.throws(() => verdictFor({}, prepared, { verdict: 'entailed', votes: {}, answer: 'a', model: 'm', provider: 'p' }, versions, now), /claim or a unit/);
  assert.throws(() => verdictFor({ claim: { namespace: 'h', member: 'm', id: 'c' } }, prepared, { answer: 'a', model: 'm', provider: 'p' }, versions, now), /verdict/);
});

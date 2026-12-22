import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { loadTask, writtenMaterial } from '../src/live/chthonios.ts';
import { writeStatement } from '@chthonios/context-agents/src/checks/statement.js';
import { resolveProfile } from '../src/live/provider.ts';
import { judge } from '../src/live/tasks.ts';
import { add, fixture, namespace } from './live-fixture.ts';
import { endpoint, submitted } from './live-http.ts';

const faithful = '---\nverdicts: entailed, overstated, unsupported\nruns: 3\nreports: correction\n---\n';
const complete = '---\nverdicts: complete, incomplete\nruns: 3\nreports: omissions\n---\n';
const unit = 'Except in emergencies, suppliers must: notify the Trust within 2 days';

async function setup(t: TestContext, front: string, replies: string[]) {
  const f = fixture();
  add(f.records, 'task-judge', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', front);
  const { calls, routine } = await endpoint(t, (call) =>
    JSON.stringify({ kind: 'answer', answer: replies.shift(), evidence: [submitted(call).ref] })
  );
  const task = await loadTask(f.store, 'task-judge');
  const source = writtenMaterial(namespace, 'Statement', 'mapping', '7', writeStatement(f.records.get(namespace + '/Statement/mapping')).text);
  let spent = 0;
  const budget = { affordable: () => true, spend: (n: number) => void (spent += n) };
  const run = (context?: string) =>
    judge((id) => resolveProfile(routine, { ROUTINE_KEY: 'test' }, id), task, [source], context, new AbortController().signal, budget);
  return { run, calls, spent: () => spent };
}

test('a faulty claim comes back with its correction', async (t) => {
  const fix = 'Suppliers must notify the Trust within 2 days, except in emergencies.';
  const { run } = await setup(t, faithful, [
    'overstated: drops the exception.\nCorrection: ' + fix,
    'overstated: no exception.\n**Correction:** ' + fix,
    'overstated: same.\nCorrection: ' + fix,
  ]);
  const out = await run();
  assert.equal(out.verdict, 'overstated');
  assert.equal(out.correction, fix);
});

test('an omission is kept only if its words are in the unit or its context', async (t) => {
  const kept = await setup(t, complete, ['incomplete: x.\n- exception | "except  in EMERGENCIES" | add it', 'incomplete: x.\n- exception | "except  in EMERGENCIES" | add it', 'incomplete: x.\n- exception | "except  in EMERGENCIES" | add it']);
  assert.equal((await kept.run(unit)).omissions?.[0]?.words, 'except  in EMERGENCIES', 'case and spacing are ignored');
  const { run } = await setup(t, complete, [
    'incomplete: misses the exception.\n- exception | "Except in emergencies" | add the exception\n- date | "within 9 weeks" | invented',
    'incomplete: same.\n- exception | "Except in emergencies" | add the exception\n- date | "within 9 weeks" | invented',
    'incomplete: same.\n- exception | "Except in emergencies" | add the exception',
  ]);
  // The runs finish in any order, so every reply keeps the same omission.
  const out = await run(unit);
  assert.equal(out.verdict, 'incomplete');
  assert.deepEqual(out.omissions, [{ kind: 'exception', words: 'Except in emergencies', add: 'add the exception' }]);
});

test('an incomplete answer with no omission left is tried once more', async (t) => {
  const { run, calls } = await setup(t, complete, [
    'incomplete: x.\n- date | "within 9 weeks" | invented',
    'incomplete: y.\n- exception | "Except in emergencies" | add it',
    'incomplete: z.\n- exception | "Except in emergencies" | add it',
    'incomplete: w.\n- exception | "Except in emergencies" | add it',
  ]);
  const out = await run(unit);
  assert.equal(calls.length, 4);
  assert.deepEqual(out.runs!.map((r) => r.retried).filter(Boolean), ['No omission found in the unit']);
  assert.equal(out.omissions?.length, 1);
});

test('an unsure verdict carries neither a correction nor omissions', async (t) => {
  const { run } = await setup(t, faithful, [
    'entailed: yes.',
    'overstated: no.\nCorrection: something',
    'entailed: yes.',
  ]);
  const out = await run();
  assert.equal(out.verdict, 'unsure');
  assert.equal(out.correction, undefined);
  assert.equal(out.omissions, undefined);
});

test('an accepted claim carries no correction, even if a run wrote one', async (t) => {
  const { run } = await setup(t, faithful, ['entailed: yes.\nCorrection: x', 'entailed: yes.', 'entailed: yes.']);
  const out = await run();
  assert.equal(out.verdict, 'entailed');
  assert.equal(out.correction, undefined);
});

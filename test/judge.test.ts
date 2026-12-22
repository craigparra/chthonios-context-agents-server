import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { loadTask, writtenMaterial } from '../src/live/chthonios.ts';
import { writeStatement } from '@chthonios/context-agents/src/checks/statement.js';
import { resolveProfile } from '../src/live/provider.ts';
import { Failure } from '../src/live/routes.ts';
import { judge } from '../src/live/tasks.ts';
import { add, fixture, namespace } from './live-fixture.ts';
import { endpoint, submitted } from './live-http.ts';

const front = '---\nverdicts: entailed, overstated, unsupported\nruns: 3\n---\n';

async function setup(t: TestContext, replies: string[]) {
  const f = fixture();
  add(f.records, 'task-judge', 'Skill', 'SKILL.md', 'PersonaProfile/analyst', front);
  const { calls, routine } = await endpoint(t, (call) =>
    JSON.stringify({ kind: 'answer', answer: replies.shift(), evidence: [submitted(call).ref] })
  );
  const task = await loadTask(f.store, 'task-judge');
  const source = writtenMaterial({ apiVersion: 'context.chthonios.org/v1', kind: 'Statement', namespace, name: 'mapping' }, '7', writeStatement(f.records.get(namespace + '/Statement/mapping')).text);
  let spent = 0;
  const budget = { affordable: () => true, spend: (n: number) => void (spent += n) };
  const run = (accept?: Parameters<typeof judge>[7]) =>
    judge((id) => resolveProfile(routine, { ROUTINE_KEY: 'test' }, id), task, [source], new AbortController().signal, budget, undefined, undefined, accept);
  return { run, calls, spent: () => spent };
}

test('a reply that is refused is tried once more, and the run says why', async (t) => {
  const { run, calls } = await setup(t, ['overstated: bad', 'overstated: a', 'overstated: b', 'overstated: c']);
  const seen: (string | undefined)[] = [];
  const out = await run(async ({ verdict, answer }) => {
    seen.push(verdict);
    return answer.endsWith('bad') ? 'quotes nothing' : undefined;
  });
  assert.equal(calls.length, 4);
  assert.deepEqual(seen, Array(4).fill('overstated'));
  assert.deepEqual(out.runs!.map((r) => r.retried).filter(Boolean), ['quotes nothing']);
  assert.deepEqual(out.votes, { overstated: 3 });
});

test('a reply refused twice fails at record, with the reason', async (t) => {
  const { run } = await setup(t, Array(6).fill('overstated: bad'));
  await assert.rejects(run(async () => 'quotes nothing'),
    (e: unknown) => e instanceof Failure && e.message === 'record' && (e.cause as Error).message === 'quotes nothing');
});

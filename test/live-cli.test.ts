import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { endpoint, submitted } from './live-http.ts';

const sentinel = 'do-not-print-this-key';
const question = 'Which field does Ledger read?';
const code = 'const ledgerId = order.orderNumber\n';
const args = ['--live', '--profile', 'routine', '--question', question];

async function command(t: TestContext, profiles: object) {
  const dir = await mkdtemp(join(tmpdir(), 'agent-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'profiles.json');
  await writeFile(file, JSON.stringify(profiles));
  return (options = args, input = code, key = sentinel) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/live/cli.ts', ...options], {
      env: { CHTHONIOS_AGENT_PROFILES: file, ROUTINE_KEY: key, REASONING_KEY: 'another-key' },
    });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', text => { stdout += text; });
    child.stderr.setEncoding('utf8').on('data', text => { stderr += text; });
    // A rejected configuration may close the pipe before the write completes.
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error;
    });
    child.stdin.end(input);
    return new Promise<{ exitCode: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', exitCode => resolve({ exitCode, stdout, stderr }));
    });
  };
}

test('explicit live only, selected credential and bounded UTF-8 input required before dispatch', async t => {
  const { routine, calls } = await endpoint(t, () => 'unexpected');
  const run = await command(t, { routine });
  for (const result of [
    await run(args.slice(1)), await run(args.with(2, 'unknown')), await run(args, code, ''),
    await run(args, ' \n'), await run(args, 'é'.repeat(4096) + 'x'),
    await run(args.with(4, 'é'.repeat(512) + 'x')), await run(args.with(4, ' ')),
  ]) {
    assert.equal(result.exitCode, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.trim());
    assert.ok(!result.stderr.includes(sentinel));
  }
  assert.equal(calls.length, 0);
});

test('provider failure is sanitised', async t => {
  const { routine, calls } = await endpoint(t, () => 'private-body ' + sentinel, 401);
  const run = await command(t, { routine });
  const result = await run();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.headers.authorization, 'Bearer ' + sentinel);
  assert.equal(result.exitCode, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /provider/i);
  assert.match(result.stderr, /[a-f0-9-]{36}/);
  assert.doesNotMatch(result.stderr, /private-body|authorization|do-not-print-this-key/i);
});

test('same CLI switches driver and cites each changed input', async t => {
  const { routine, reasoning, calls } = await endpoint(t, call => {
    const source = submitted(call);
    const answer = source.text.includes('invoiceReference') ? 'invoiceReference' : 'orderNumber';
    return JSON.stringify({ kind: 'answer', answer, evidence: [source.ref] });
  });
  const run = await command(t, { routine, reasoning });
  const first = await run();
  const second = await run(args.with(2, 'reasoning').with(4, 'Which property is assigned to ledgerId?'),
    code.replace('orderNumber', 'invoiceReference'));
  for (const result of [first, second]) {
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /do-not-print-this-key|another-key/);
  }
  assert.equal(calls.length, 2);
  const a = JSON.parse(first.stdout), b = JSON.parse(second.stdout);
  assert.equal(a.answer, 'orderNumber');
  assert.equal(b.answer, 'invoiceReference');
  assert.notEqual(a.provider, b.provider);
  assert.equal(a.model, b.model);
  assert.notEqual(a.attemptId, b.attemptId);
  assert.equal(a.attemptId, calls[0]!.headers['x-opencode-session']);
  assert.deepEqual(b.usage, { input: 20, output: 12 });
  assert.notEqual(a.evidence[0].revision, b.evidence[0].revision);
  assert.deepEqual(b.evidence, [submitted(calls[1]!).ref]);
});

test('the profile\'s callSeconds limits the command\'s call', { timeout: 20_000 }, async t => {
  const { routine, calls } = await endpoint(t, () => undefined);
  const run = await command(t, { routine: { ...routine, callSeconds: 1 } });
  const result = await run();
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /Provider timeout after 1 s/);
  assert.equal(calls.length, 1);
});

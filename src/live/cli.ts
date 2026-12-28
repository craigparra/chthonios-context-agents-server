import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { parseUnique } from '../json.ts';
import { DEFAULT_LIMITS, limitsFor, resolveProfile, type Profile } from './provider.ts';
import { AttemptError, runOnce } from './run.ts';

async function readInput(signal: AbortSignal) {
  const chunks: Buffer[] = [];
  let size = 0;
  const cancel = () => { process.stdin.destroy(); };
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 8192) throw Error();
      chunks.push(chunk);
    }
    const text = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
    if (!text.trim()) throw Error();
    return text;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export async function main(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const attemptId = randomUUID();
  const cancel = new AbortController();
  const interrupt = () => cancel.abort();
  // For reading the profiles and stdin. The model call has its own limit, the profile's callSeconds.
  const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(60_000)]);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  let code = 2;
  let failure = 'Usage: agent --live --profile NAME --question TEXT (1–1024 UTF-8 bytes)';
  try {
    const { values: { live, profile, question } } = parseArgs({
      args, options: { live: { type: 'boolean' }, profile: { type: 'string' }, question: { type: 'string' } },
    });
    if (!live || !profile?.trim() || !question?.trim() || Buffer.byteLength(question) > 1024) throw Error();
    failure = 'Check CHTHONIOS_AGENT_PROFILES and the selected profile name';
    const path = env.CHTHONIOS_AGENT_PROFILES;
    if (!path) throw Error();
    const profiles = parseUnique(await readFile(path, { encoding: 'utf8', signal }));
    if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles) || !Object.hasOwn(profiles, profile)) {
      throw Error();
    }
    failure = 'Check the provider profile and its API key environment variable';
    const chosen = (profiles as Record<string, Profile>)[profile]!;
    const model = resolveProfile(chosen, env, attemptId);
    const { callSeconds } = limitsFor(profile, chosen, env);
    failure = 'Supply nonblank UTF-8 on stdin (up to 8192 bytes)';
    const text = await readInput(signal);
    signal.throwIfAborted();
    code = 1;
    failure = 'Agent attempt failed';
    const finding = await runOnce(model, { attemptId, text, question }, cancel.signal,
      { ...DEFAULT_LIMITS, callSeconds });
    process.stdout.write(JSON.stringify(finding) + '\n');
    return 0;
  } catch (error) {
    if (error instanceof AttemptError && !cancel.signal.aborted) failure = error.message;
    else if (signal.aborted) {
      code = 1;
      failure = signal.reason?.name === 'TimeoutError' ? 'Attempt timed out' : 'Cancelled';
    }
    process.stderr.write(attemptId + ' ' + failure + '\n');
    return code;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

if (import.meta.main ?? (process.argv[1] === import.meta.filename)) process.exitCode = await main(process.argv.slice(2), process.env);

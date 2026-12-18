import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// Only display text to the person. Never add service output to model instructions.
async function arrival() {
  const scope = process.argv[2];
  if (scope !== 'project' && scope !== 'global') return {};
  let raw = '';
  for await (const part of process.stdin.setEncoding('utf8')) {
    raw += part;
    if (raw.length > 65536) return {};
  }
  const input = JSON.parse(raw);
  if (input.hook_event_name !== 'SessionStart' || !['startup', 'resume'].includes(input.source)) return {};
  const cli = fileURLToPath(new URL('./secretary-cli.ts', import.meta.url));
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [cli, '--hello', '--scope', scope], {
      timeout: 2500,
      maxBuffer: 4096,
    });
    return stdout.trim() ? { systemMessage: stdout.trim() } : {};
  } catch (error) {
    const message = (error as { stderr?: string }).stderr?.trim();
    return message?.startsWith('Hi, I’m the secretary. Who are you?') ? { systemMessage: message } : {};
  }
}
console.log(JSON.stringify(await arrival().catch(() => ({}))));

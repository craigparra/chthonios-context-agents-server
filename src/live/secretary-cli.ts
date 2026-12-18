import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const usage =
  'Usage: npm run --silent secretary -- [--message [--new] | --call CUE | --hello [--scope project|global] | --new | --resume CONVERSATION]';
const cue = /^(?:the )?secretary[.!?]?$/i;
const identify = 'Hi, I’m the secretary. Who are you? Sign in by setting SECRETARY_TOKEN for your account.';
const clean = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
const intentSchema = z
  .union([
    z.object({ state: z.literal('open'), id: z.string(), title: z.string().optional() }),
    z.object({ state: z.literal('unavailable') }),
  ])
  .optional();
function showIntent(intent: z.infer<typeof intentSchema>) {
  if (!intent) return;
  if (intent.state === 'unavailable') console.log('I couldn’t check your open requests.');
  else if (intent.title) console.log('Still open · ' + clean(intent.title));
  else console.log('You have an open request.');
}
async function singleMessage() {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 1026) throw Error(usage);
    chunks.push(chunk);
  }
  const line = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).replace(/\r?\n$/, '');
  if (
    !line.trim() ||
    line.trimStart().startsWith('/') ||
    /[\r\n]/.test(line) ||
    Buffer.byteLength(line) > 1024
  )
    throw Error(usage);
  return line.trim();
}

async function main() {
  const { values } = parseArgs({
    options: {
      message: { type: 'boolean' },
      call: { type: 'string' },
      hello: { type: 'boolean' },
      scope: { type: 'string' },
      new: { type: 'boolean' },
      resume: { type: 'string' },
    },
  });
  if (
    [values.message ?? values.new, values.call, values.hello, values.resume].filter((v) => v !== undefined)
      .length > 1 ||
    (values.call !== undefined && !cue.test(values.call.trim())) ||
    (values.resume !== undefined && !z.uuid().safeParse(values.resume).success) ||
    (values.scope !== undefined && (!values.hello || !['project', 'global'].includes(values.scope)))
  )
    throw Error(usage);
  const line = values.message ? await singleMessage() : undefined;
  const token = process.env.SECRETARY_TOKEN;
  if (!token) throw Error(identify);
  const base = new URL(process.env.AGENT_URL ?? 'http://127.0.0.1:19101');
  if (
    base.username ||
    base.password ||
    base.pathname !== '/' ||
    base.search ||
    base.hash ||
    !(
      base.protocol === 'https:' ||
      (base.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname))
    )
  )
    throw Error('Set AGENT_URL to the trusted agent server origin');
  let conversation = values.resume;
  async function request(action: string, message?: string) {
    const res = await fetch(new URL('/secretary', base), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({
        action,
        conversation: action === 'new' || action === 'hello' ? undefined : conversation,
        message,
      }),
    });
    if (res.status === 401) throw Error(identify);
    if (!res.ok)
      throw Error(
        'Request failed with HTTP ' +
          res.status +
          ' — ' +
          ({
            400: 'Check the message (1–1024 bytes)',
            401: 'Check SECRETARY_TOKEN',
            403: 'Conversation unavailable',
            409: 'Assignment unavailable, conversation full or another request is in progress',
            503: 'Cannot verify records. Use /status before retrying.',
          }[res.status] ?? 'Request failed')
      );
    return res.json();
  }
  // Resolve identity before consulting local memory. No keys or messages on disk.
  const hello = await request('hello');
  // A short answer belongs to the invoking thread. Never borrow the last
  // conversation or consume arrival notices from another terminal.
  const scope =
    process.env.CODEX_THREAD_ID ||
    process.env.CODEX_SESSION_ID ||
    process.env.SECRETARY_SESSION ||
    process.env.TERM_SESSION_ID;
  const identity = [base.origin, hello.secretary, hello.speaker];
  if (line) identity.push('message', scope);
  const id = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  const dir = join(homedir(), '.chthonios', 'agents', 'secretary');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, id + '.json');
  const memory = z.object({
    conversation: z.uuid().optional(),
    notice: z.string(),
    earlier: z.string().optional(),
    intent: z.string().optional(),
  });
  let previous: z.infer<typeof memory> | undefined;
  try {
    previous = memory.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  let notice = hello.event + '/' + hello.state;
  const speaker = clean(hello.speaker).replace(/^[a-z](?=[a-z]*$)/, (initial) => initial.toUpperCase());
  const project = values.scope === 'project';
  const requested = values.call !== undefined;
  const changed = previous?.notice !== notice;
  const earlier = z
    .union([
      z.object({ state: z.enum(['pending', 'failed']), conversation: z.uuid() }),
      z.object({ state: z.literal('unavailable') }),
    ])
    .optional()
    .parse(hello.earlier);
  const marker = earlier && createHash('sha256').update(JSON.stringify(earlier)).digest('hex');
  const newEarlier = previous?.earlier !== marker;
  const intent = intentSchema.parse(hello.intent);
  const fingerprint = (item: typeof intent) =>
    item && createHash('sha256').update(JSON.stringify(item)).digest('hex');
  let intentMarker = fingerprint(intent);
  const newIntent = previous?.intent !== intentMarker;
  if (!line) {
    if (!previous) console.log('Hi ' + speaker + ', I’m the secretary.');
    if (
      hello.state !== 'unassigned' &&
      (changed || ((project || requested) && hello.state !== 'completed'))
    ) {
      console.log('Ledger check · ' + clean(hello.state) + ' · Open the conversation for details.');
    } else if ((!previous || requested) && !earlier && !intent) {
      console.log('What would you like me to take care of?');
    } else if (project && !earlier && !intent) {
      console.log('Hi ' + speaker + '. Unless you have something in mind, I’ll take my leave.');
    }
    if (earlier && (requested || project || newEarlier)) {
      console.log(
        earlier.state === 'unavailable'
          ? 'I couldn’t check earlier requests.'
          : (earlier.state === 'pending'
              ? 'An earlier Ledger check is pending'
              : 'An earlier Ledger check failed') +
              '. Reopen it with --resume ' +
              earlier.conversation
      );
    }
    if (requested || project || newIntent || !values.hello) showIntent(intent);
  }
  const remember = (conversation?: string) =>
    writeFile(path, JSON.stringify({ conversation, notice, earlier: marker, intent: intentMarker }), {
      mode: 0o600,
    });
  if (values.hello || requested) {
    if (changed || newEarlier || newIntent) await remember(previous?.conversation);
    return;
  }
  if (!values.new && !conversation && (!line || scope)) conversation = previous?.conversation;
  const interactive = !!process.stdin.isTTY;
  let shownState: string | undefined;
  async function post(action: string, message?: string, onlyStatus = false) {
    const view = await request(action, message);
    if (view.secretary !== hello.secretary || view.speaker !== hello.speaker) throw Error('Identity changed');
    conversation = z.uuid().parse(view.conversation);
    if (view.work.event === hello.event) notice = hello.event + '/' + view.work.state;
    if (!line || scope) await remember(conversation);
    if (line) {
      if (message) {
        const reply = view.history.at(-1);
        if (!reply?.answer) throw Error('Missing reply');
        console.log(clean(reply.answer));
        if (reply.status === 'failed') process.exitCode = 1;
      }
      return;
    }
    if (!interactive && !onlyStatus && !message) console.log('Conversation ' + conversation);
    for (const turn of onlyStatus ? [] : message ? view.history.slice(-1) : view.history) {
      if (!turn.answer) continue;
      if (!message) console.log('You › ' + clean(turn.message));
      console.log('the secretary › ' + clean(turn.answer));
      if (message && turn.status === 'failed') process.exitCode = 1;
    }
    const w = view.work;
    if (message && shownState === w.state && w.state !== 'failed') return;
    shownState = w.state;
    if (w.state === 'pending') console.log('Pending · ' + clean(w.request));
    if (w.state === 'completed')
      console.log(
        'the secretary › Ledger reads ' +
          clean(w.answer) +
          '. See ' +
          clean(w.evidence.name) +
          ', revision ' +
          clean(w.evidence.revision) +
          '.'
      );
    if (w.state === 'failed') console.log('the secretary › ' + clean(w.failure));
  }
  if (line) {
    if (!conversation) await post('new');
    await post('ask', line);
    return;
  }
  await post(conversation ? 'resume' : 'new');
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: interactive,
    prompt: 'You › ',
  });
  try {
    if (interactive) console.log('Ask in your own words.  /status  /id  /new  /quit');
    if (interactive) input.prompt();
    for await (const line of input) {
      const text = line.trim();
      if (text === '/quit') break;
      if (text === '/id') console.log('Conversation ' + conversation);
      else if (text === '/status') {
        const now = await request('hello');
        if (now.secretary !== hello.secretary || now.speaker !== hello.speaker)
          throw Error('Identity changed');
        const current = intentSchema.parse(now.intent);
        showIntent(current);
        intentMarker = fingerprint(current);
        await post('resume', undefined, true);
      } else if (text === '/new') await post('new');
      else if (text.startsWith('/delegate ')) await post('delegate', text.slice(10));
      else if (text.startsWith('/')) console.log('Use /status, /id, /new or /quit');
      else if (text) await post('ask', text);
      if (interactive) input.prompt();
    }
  } finally {
    input.close();
  }
}
try {
  await main();
} catch (e) {
  const safe =
    e instanceof Error &&
    /^(Hi, I’m the secretary|Usage:|Set SECRETARY_TOKEN|Set AGENT_URL|Request failed with HTTP )/.test(
      e.message
    );
  console.error(safe ? e.message : 'Check the server connection. ' + usage);
  process.exitCode = 1;
}

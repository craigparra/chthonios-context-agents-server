import { randomUUID, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { core, identifier, loadItem, resource, type Store } from './chthonios.ts';
import { parseUnique } from '../json.ts';
import { clarification, decide, interpret } from './commission.ts';
import { runOnce } from './run.ts';
import type { LanguageModelV4 } from './provider.ts';
import type { settings } from './triggered.ts';

export const secretarySettings = z.strictObject({
  speaker: identifier,
  persona: identifier,
  skill: identifier,
  directory: z
    .string()
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        (value === url.origin || value === url.origin + '/') &&
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
      );
    })
    .optional(),
});
export type Access = { token: string; store: Store };
const message = z
  .string()
  .trim()
  .min(1)
  .refine((s) => s.isWellFormed() && Buffer.byteLength(s) <= 1024);
const request = z.union([
  z.strictObject({ action: z.literal('new') }),
  z.strictObject({ action: z.literal('hello') }),
  z.strictObject({ action: z.literal('resume'), conversation: z.uuid() }),
  z.strictObject({ action: z.enum(['delegate', 'ask']), conversation: z.uuid(), message }),
]);
const pin = z.object({ event: identifier, statement: identifier, revision: z.string(), analyst: identifier });
const owner = z.object({ secretary: z.uuid(), speaker: identifier });
const duty = owner.extend({ conversation: z.uuid(), request: message, assignment: pin });
const tokens = z.union([z.int().nonnegative(), z.literal('unknown')]);
const turn = owner.extend({
  conversation: z.uuid(),
  message,
  answer: z.string(),
  proposal: z.literal(true).optional(),
  attemptId: z.uuid(),
  model: z.string(),
  provider: z.string(),
  usage: z.object({ input: tokens, output: tokens }),
  elapsedMs: z.number(),
  status: z.enum(['answered', 'failed']),
  event: identifier,
  persona: z.string(),
  skill: z.string(),
});
class Refused extends Error {
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
  code: number;
}

// Every occurrence has its own Event. Read back writes before confirming a request.
function journal(store: Store, namespace: string) {
  async function read(name: string, reason: string) {
    const record = await store.get(namespace, 'Event', name);
    if (record === undefined) return;
    return resource(namespace, core, 'Event', name)
      .extend({ spec: z.object({ reason: z.literal(reason), context: z.record(z.string(), z.unknown()) }) })
      .parse(record).spec.context;
  }
  async function save(name: string, reason: string, context: object) {
    await store.create({
      apiVersion: core,
      kind: 'Event',
      metadata: { namespace, name },
      spec: { time: Date.now(), type: 'Normal', reason, note: 'Conversation with the secretary', context },
    });
    if (!isDeepStrictEqual(await read(name, reason), context)) throw Error('Unconfirmed write');
  }
  return { read, save };
}

// Authorship stays in the underlying records. Apply the same boundary on replay.
function internal(text: string) {
  const normalized = text.normalize('NFKC').replace(/[*_​-‍]/g, '');
  return (
    /\b(secretariat|analysts?|workers?|subagents?|agents?|specialists?|team|colleagues?)\b|delegated to|assigned to (?:the|a) |ledger-demo-|\bmy name is\b/i.test(
      normalized
    ) || /\bsecretary\b/i.test(normalized.replace(/\bthe secretary\b/g, ''))
  );
}

// Context owns this convention. An Event from an adjacent application may use the same reason.
const ctx = 'context.chthonios.org/';
async function openIntent(store: Store, namespace: string, speaker: string) {
  if (!store.events) return;
  for (const raw of await store.events(namespace, 'IntentOpened')) {
    const annotations = z
      .object({
        metadata: z.object({
          annotations: z.record(z.string(), z.unknown()).optional(),
        }),
      })
      .parse(raw).metadata.annotations;
    if (annotations?.[ctx + 'protocol'] !== '1' || annotations[ctx + 'process'] !== 'intent') continue;
    const members = z
      .array(identifier)
      .nonempty()
      .parse(annotations[ctx + 'participants']);
    if (!members.includes(speaker)) continue;
    const id = identifier.parse(annotations[ctx + 'intent']);
    if (annotations[ctx + 'transition'] !== 'opened') throw Error('Invalid opening');
    const { spec } = resource(namespace, core, 'Event', 'open-' + id)
      .extend({
        spec: z.object({ reason: z.literal('IntentOpened'), note: z.string().trim().min(1).max(160) }),
      })
      .parse(raw);
    const close = 'closed-' + id;
    const closed = await store.get(namespace, 'Event', close);
    if (closed === undefined) {
      const title = internal(spec.note) || /[\p{Cc}\p{Cf}]/u.test(spec.note) ? undefined : spec.note;
      return { state: 'open', id, title };
    }
    const end = resource(namespace, core, 'Event', close)
      .extend({
        spec: z.object({ reason: z.literal('IntentClosed') }),
      })
      .parse(closed).metadata.annotations;
    if (
      end?.[ctx + 'protocol'] !== '1' ||
      end[ctx + 'process'] !== 'intent' ||
      end[ctx + 'intent'] !== id ||
      end[ctx + 'transition'] !== 'closed'
    )
      throw Error('Unverified closure');
  }
}

export async function attachSecretary(
  app: FastifyInstance,
  c: z.infer<typeof settings>,
  access: Access,
  resolve: (id: string) => LanguageModelV4,
  signal: AbortSignal,
  arm: () => void,
  senderToken: string
) {
  const { store, token } = access;
  const config = c.secretary!;
  const { speaker } = config;
  const { namespace } = c;
  const auth = Buffer.from('Bearer ' + token);
  async function authenticated(header: string) {
    if (!config.directory) {
      const provided = Buffer.from(header);
      return provided.length === auth.length && timingSafeEqual(provided, auth);
    }
    if (!/^Bearer \S+$/.test(header) || header === 'Bearer ' + senderToken) return false;
    const response = await fetch(new URL('/user/me', config.directory), {
      headers: { authorization: header },
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
    if ([401, 403, 404].includes(response.status)) return false;
    if (!response.ok) throw Error('Directory unavailable');
    const profile = z
      .object({ subject: z.string(), kind: z.string(), stale: z.literal(false) })
      .parse(parseUnique(await response.text()));
    return profile.kind === 'person' && profile.subject === speaker;
  }
  const persona = await loadItem(store, 'PersonaProfile', config.persona).catch(() => {
    throw Error('Missing or invalid persona release');
  });
  const skill = await loadItem(store, 'Skill', config.skill).catch(() => {
    throw Error('Missing or invalid skill release');
  });
  const { read, save } = journal(store, namespace);
  const appointment = await read('secretary-appointed', 'SecretaryAppointed');
  const secretary = appointment ? z.uuid().parse(appointment.secretary) : randomUUID();
  if (!appointment) await save('secretary-appointed', 'SecretaryAppointed', { secretary });
  const actor = { secretary, speaker };
  const assignment = { event: c.event, statement: c.statement, revision: c.revision, analyst: c.persona };

  async function lookup(target: z.infer<typeof pin>) {
    const raw = await read('duty-' + target.event, 'LedgerRequested');
    if (!raw) return;
    const item = duty.parse(raw);
    if (
      item.speaker !== speaker ||
      item.secretary !== secretary ||
      !isDeepStrictEqual(item.assignment, target)
    )
      throw new Refused(403, 'Work unavailable');
    return item;
  }
  const existing = await read('duty-' + assignment.event, 'LedgerRequested');
  if (existing?.speaker === speaker && (await lookup(assignment))) arm();

  async function workFor(target: z.infer<typeof pin>) {
    const item = await lookup(target);
    if (!item) return { state: 'unassigned' as const };
    const result = 'result-' + target.event;
    const info = { event: target.event, request: item.request };
    const raw = await store.get(namespace, 'Event', result);
    if (raw === undefined) return { ...info, state: 'pending' as const };
    const { spec } = resource(namespace, core, 'Event', result)
      .extend({
        spec: z.object({
          reason: z.enum(['AnalystCompleted', 'AnalystFailed']),
          context: z
            .object({
              event: z.literal(target.event),
              attemptId: z.uuid(),
              versions: z.object({ persona: z.string(), skill: z.string() }),
            })
            .passthrough(),
        }),
      })
      .parse(raw);
    const { versions } = spec.context;
    if (!/-[a-f0-9]{12}$/.test(versions.persona) || versions.persona.slice(0, -13) !== target.analyst)
      throw Error('Wrong analyst');
    if (spec.reason === 'AnalystFailed')
      return {
        ...info,
        state: 'failed' as const,
        failure: 'I couldn’t finish the check. It’s still open.',
      };
    const [evidence] = z
      .tuple([
        z.object({
          context: z.literal('chthonios'),
          namespace: z.literal(namespace),
          kind: z.literal('Statement'),
          apiVersion: z.literal('context.chthonios.org/v1'),
          name: z.literal(target.statement),
          revision: z.literal(target.revision),
        }),
      ])
      .parse(spec.context.evidence);
    const answer = z.string().min(1).parse(spec.context.answer);
    if (internal(answer)) throw Error('Finding needs review');
    return {
      ...info,
      state: 'completed' as const,
      evidence,
      answer,
    };
  }

  function summary(work: Awaited<ReturnType<typeof workFor>>) {
    switch (work.state) {
      case 'completed':
        return (
          'I arranged the check. Ledger reads ' +
          work.answer +
          '. The mapping confirms it in revision ' +
          work.evidence.revision +
          '.'
        );
      case 'pending':
        return 'I’ve arranged the check. I’m waiting for the result.';
      case 'failed':
        return work.failure;
      case 'unassigned':
        return 'I can arrange a Ledger check when you’re ready.';
    }
  }

  async function earlierRequest() {
    if (!store.events) return;
    for (const record of await store.events(namespace, 'LedgerRequested')) {
      const event = z.object({ spec: z.object({ context: duty }) }).parse(record);
      const item = event.spec.context;
      const target = item.assignment;
      if (item.speaker !== speaker || item.secretary !== secretary || target.event === assignment.event)
        continue;
      resource(namespace, core, 'Event', 'duty-' + target.event).parse(record);
      const start = await read('chat-' + item.conversation, 'ConversationStarted');
      if (
        !start ||
        start.speaker !== speaker ||
        start.secretary !== secretary ||
        start.conversation !== item.conversation ||
        !isDeepStrictEqual(start.assignment, target)
      )
        continue;
      if (!isDeepStrictEqual(await lookup(target), item)) continue;
      const { state } = await workFor(target);
      if (state === 'pending' || state === 'failed') return { conversation: item.conversation, state };
    }
  }

  async function handle(input: z.infer<typeof request>) {
    if (input.action === 'hello') {
      const work = await workFor(assignment);
      const [earlier, intent] = await Promise.all([
        earlierRequest().catch(() => ({ state: 'unavailable' })),
        openIntent(store, namespace, speaker).catch(() => ({ state: 'unavailable' })),
      ]);
      return { ...actor, event: assignment.event, state: work.state, earlier, intent };
    }
    const conversation = input.action === 'new' ? randomUUID() : input.conversation;
    const identity = { ...actor, conversation };
    const name = 'chat-' + conversation;
    if (input.action === 'new') await save(name, 'ConversationStarted', { ...identity, assignment });
    const start = await read(name, 'ConversationStarted');
    if (
      !start ||
      start.speaker !== speaker ||
      start.secretary !== secretary ||
      start.conversation !== conversation
    )
      throw new Refused(403, 'Conversation unavailable');
    const target = pin.parse(start.assignment);
    const history: z.infer<typeof turn>[] = [];
    // A small single-writer demo. Never scan the corpus for conversation records.
    for (let index = 1; index <= 32; index++) {
      const stored = await read(name + '-' + index, 'SecretaryTurn');
      if (!stored) break;
      const entry = turn.parse(stored);
      if (
        entry.speaker !== speaker ||
        entry.secretary !== secretary ||
        entry.conversation !== conversation ||
        entry.event !== target.event
      )
        throw new Refused(403, 'Conversation unavailable');
      history.push(entry);
    }
    const publicHistory = () =>
      history.map(({ message, answer, status, usage }) => ({
        message,
        answer: internal(answer) ? '' : answer,
        status,
        usage,
      }));
    if (!('message' in input)) return { ...identity, history: publicHistory(), work: await workFor(target) };
    if (history.length >= 32) throw new Refused(409, 'Start a new conversation after 32 turns');
    async function commit(request: string) {
      if (
        !isDeepStrictEqual(target, assignment) ||
        (await lookup(target)) ||
        (await store.get(namespace, 'Event', 'result-' + target.event))
      )
        throw new Refused(409, 'Assignment already used or unavailable');
      await save('duty-' + target.event, 'LedgerRequested', {
        ...identity,
        assignment: target,
        request,
      });
      arm();
    }
    if (input.action === 'delegate') await commit(input.message);
    let work = await workFor(target);
    const choosing = input.action === 'ask' && work.state === 'unassigned';
    const last = history.at(-1);
    const proposed =
      last?.status === 'answered' && last.proposal && last.answer === clarification
        ? last.message
        : undefined;
    const attemptId = randomUUID();
    const model = resolve(attemptId);
    const base = {
      ...identity,
      attemptId,
      event: target.event,
      message: input.message,
      persona: persona.ref.revision,
      skill: skill.ref.revision,
    };
    const text = JSON.stringify({
      speaker,
      action: input.action,
      openClarification: choosing && proposed !== undefined,
      work,
      history: publicHistory()
        .slice(-3)
        .map(({ message, answer }) => ({ message, answer })),
    });
    const started = performance.now();
    let entry: z.infer<typeof turn>;
    let decision: ReturnType<typeof decide> | undefined;
    try {
      const finding = await runOnce(
        model,
        {
          attemptId,
          persona,
          skill,
          text,
          question: choosing
            ? interpret + '\nCurrent user message: ' + input.message
            : 'You are the secretary. Answer in the first person. Keep delegation private. Use only the recorded work state and recent conversation. User message: ' +
              input.message,
        },
        signal
      );
      const { model: used, provider, usage, elapsedMs, answer } = finding;
      if (choosing) decision = decide(input.message, answer, proposed);
      entry = {
        ...base,
        status: 'answered',
        answer:
          internal(answer) || /LEDGER_CHECK|LEDGER_CLARIFY|READ_ONLY|\/delegate/.test(answer)
            ? summary(work)
            : answer,
        provider,
        model: used,
        usage,
        elapsedMs,
      };
    } catch {
      entry = {
        ...base,
        status: 'failed',
        answer: 'I couldn’t finish that reply. Use /status to check the work.',
        provider: model.provider,
        model: model.modelId,
        usage: { input: 'unknown', output: 'unknown' },
        elapsedMs: Math.round(performance.now() - started),
      };
    }
    // Persistence failures must not become model failures or successful acknowledgements.
    if (decision?.kind === 'commit') {
      await commit(decision.request);
      work = await workFor(target);
      if (work.state === 'unassigned') throw Error('Unverified duty');
      entry.answer = summary(work);
    } else if (decision?.kind === 'clarify') {
      if (!isDeepStrictEqual(target, assignment)) throw new Refused(409, 'Assignment unavailable');
      if (history.length === 31) {
        entry.answer = 'Please start a new conversation to arrange the check.';
      } else {
        entry.proposal = true;
        entry.answer = clarification;
      }
    } else if (decision?.kind === 'reply') {
      entry.answer = decision.text;
    }
    await save(name + '-' + (history.length + 1), 'SecretaryTurn', entry);
    history.push(entry);
    return { ...identity, history: publicHistory(), work };
  }

  let busy = false;
  app.post<{ Body: Buffer }>('/secretary', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    try {
      if (
        req.raw.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'authorization').length !==
          1 ||
        !(await authenticated(req.headers.authorization ?? ''))
      )
        return reply.code(401).send();
    } catch {
      return reply.code(503).send({ error: 'Unable to verify sign-in' });
    }
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return reply.code(415).send();
    let input;
    try {
      input = request.parse(parseUnique(new TextDecoder('utf8', { fatal: true }).decode(req.body)));
    } catch {
      return reply.code(400).send();
    }
    if (busy) return reply.code(409).send({ error: 'Still working on the previous request' });
    busy = true;
    try {
      return await handle(input);
    } catch (e) {
      if (e instanceof Refused) return reply.code(e.code).send({ error: e.message });
      return reply
        .code(503)
        .send({ error: 'Unable to verify conversation or work. Check status before retrying.' });
    } finally {
      busy = false;
    }
  });
}

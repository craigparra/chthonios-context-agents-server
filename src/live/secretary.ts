import { randomUUID, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { core, identifier, loadItem, resource, type Store } from './chthonios.ts';
import { parseUnique } from '../json.ts';
import { runOnce } from './run.ts';
import type { LanguageModelV4 } from './provider.ts';
import type { settings } from './triggered.ts';

export const secretarySettings = z.strictObject({ speaker: identifier, persona: identifier, skill: identifier });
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
      spec: { time: Date.now(), type: 'Normal', reason, note: 'Secretary conversation', context },
    });
    if (!isDeepStrictEqual(await read(name, reason), context)) throw Error('Unconfirmed write');
  }
  return { read, save };
}

export async function attachSecretary(
  app: FastifyInstance,
  c: z.infer<typeof settings>,
  access: Access,
  resolve: (id: string) => LanguageModelV4,
  signal: AbortSignal,
  arm: () => void
) {
  const { store, token } = access;
  const config = c.secretary!;
  const { speaker } = config;
  const { namespace } = c;
  const auth = Buffer.from('Bearer ' + token);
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
    if (item.speaker !== speaker || item.secretary !== secretary || !isDeepStrictEqual(item.assignment, target))
      throw new Refused(403, 'Work unavailable');
    return item;
  }
  const existing = await read('duty-' + assignment.event, 'LedgerRequested');
  if (existing?.speaker === speaker && (await lookup(assignment))) arm();

  async function workFor(target: z.infer<typeof pin>) {
    const item = await lookup(target);
    if (!item) return { state: 'unassigned' as const };
    const result = 'result-' + target.event;
    const info = { ...target, request: item.request, conversation: item.conversation, result };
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
    const { attemptId, versions } = spec.context;
    if (!/-[a-f0-9]{12}$/.test(versions.persona) || versions.persona.slice(0, -13) !== target.analyst)
      throw Error('Wrong analyst');
    if (spec.reason === 'AnalystFailed')
      return {
        ...info,
        state: 'failed' as const,
        attemptId,
        versions,
        failure: z.string().parse(spec.context.failure),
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
    return {
      ...info,
      state: 'completed' as const,
      attemptId,
      versions,
      evidence,
      answer: z.string().min(1).parse(spec.context.answer),
    };
  }

  async function handle(input: z.infer<typeof request>) {
    if (input.action === 'hello') {
      const work = await workFor(assignment);
      return { ...actor, event: assignment.event, state: work.state };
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
    if (!('message' in input)) return { ...identity, history, work: await workFor(target) };
    if (history.length >= 32) throw new Refused(409, 'Start a new conversation after 32 turns');
    if (input.action === 'delegate') {
      if (
        !isDeepStrictEqual(target, assignment) ||
        (await lookup(target)) ||
        (await store.get(namespace, 'Event', 'result-' + target.event))
      )
        throw new Refused(409, 'Assignment already used or unavailable');
      await save('duty-' + target.event, 'LedgerRequested', {
        ...identity,
        assignment: target,
        request: input.message,
      });
      arm();
    }
    const work = await workFor(target);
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
      work,
      history: history.slice(-3).map(({ message, answer }) => ({ message, answer })),
    });
    const started = performance.now();
    let entry: z.infer<typeof turn>;
    try {
      const finding = await runOnce(
        model,
        {
          attemptId,
          persona,
          skill,
          text,
          question:
            'Respond as the Secretary. Use the recorded work state and recent conversation. User message: ' +
            input.message,
        },
        signal
      );
      const { model: used, provider, usage, elapsedMs, answer } = finding;
      entry = { ...base, status: 'answered', answer, provider, model: used, usage, elapsedMs };
    } catch {
      entry = {
        ...base,
        status: 'failed',
        answer: 'Secretary reply unavailable. Check /status for the recorded work.',
        provider: model.provider,
        model: model.modelId,
        usage: { input: 'unknown', output: 'unknown' },
        elapsedMs: Math.round(performance.now() - started),
      };
    }
    await save(name + '-' + (history.length + 1), 'SecretaryTurn', entry);
    return { ...identity, history: [...history, entry], work };
  }

  let busy = false;
  app.post<{ Body: Buffer }>('/secretary', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const provided = Buffer.from(req.headers.authorization ?? '');
    if (
      req.raw.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'authorization').length !== 1 ||
      provided.length !== auth.length ||
      !timingSafeEqual(provided, auth)
    )
      return reply.code(401).send();
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return reply.code(415).send();
    let input;
    try {
      input = request.parse(parseUnique(new TextDecoder('utf8', { fatal: true }).decode(req.body)));
    } catch {
      return reply.code(400).send();
    }
    if (busy) return reply.code(409).send({ error: 'Secretary busy' });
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

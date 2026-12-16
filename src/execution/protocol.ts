import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { parseUnique } from '../json.ts';
import type { Projection } from './context.ts';
import { command, packet, ref, text } from './recall-protocol.ts';

const material = z.strictObject({
  purpose: z.enum(['persona', 'initial', 'read', 'describeSkill', 'loadSkill']),
  ref, text, sensitivity: z.enum(['public', 'restricted']), locations: z.array(text),
  bytes: z.int().positive(), digest: text,
});
const receipt = z.strictObject({ request: text });
const projection = z.strictObject({
  recall: packet.optional(),
  remember: z.literal(true).optional(), receipts: z.array(receipt).optional(),
  task: text, result: z.literal('finding-with-evidence'), tools: z.array(text),
  offered: z.array(ref), skills: z.array(ref), trigger: ref.optional(),
  persona: material, materials: z.array(material),
}).refine(value => !value.receipts || value.remember === true);
export type Initial = { projection: Projection; messageBytes: number; fixedModel?: string };
const init = z.strictObject({
  kind: z.literal('init'),
  initial: z.strictObject({ projection, messageBytes: z.int().positive(), fixedModel: text.optional() }),
});

const reason = text.max(256);
const decision = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('recall'), command }),
  z.strictObject({ kind: z.literal('describeSkill'), ref }),
  z.strictObject({ kind: z.literal('loadSkill'), ref }),
  z.strictObject({ kind: z.literal('read'), ref, tool: text }),
  z.strictObject({ kind: z.literal('remember'), requestId: text.refine(id => Buffer.byteLength(id) <= 128),
    ref, interpretation: text }),
  z.strictObject({ kind: z.literal('switch'), model: text, reason }),
  z.strictObject({ kind: z.literal('answer'), answer: text, evidence: z.array(ref).min(1) }),
  z.strictObject({ kind: z.literal('stop'), reason }),
]);
const request = z.union([
  z.strictObject({ kind: z.literal('turn') }),
  z.strictObject({ kind: z.literal('switch'), automatic: z.literal(true) }),
  decision,
]);
const response = z.union([
  z.strictObject({ kind: z.literal('recall'), packet }),
  z.strictObject({ kind: z.literal('accepted'), receipt }),
  z.strictObject({ kind: z.literal('ok'), text }),
  z.strictObject({ kind: z.literal('ok'), model: text }),
  z.strictObject({ kind: z.enum(['reselect', 'end', 'cancel']) }),
]);
const frame = z.strictObject({
  channel: text, seq: z.int().nonnegative(), body: z.union([init, request, response]),
});
export type Frame = z.infer<typeof frame>;
export type Decision = z.infer<typeof decision>;
export type Request = z.infer<typeof request>;
export type Response = z.infer<typeof response>;

function invalid(): never { throw Error('Invalid execution message'); }

function decode<T>(raw: string, schema: z.ZodType<T>): T {
  try {
    return schema.parse(parseUnique(raw));
  } catch { return invalid(); }
}

export function parseDecision(raw: string): Decision {
  return decode(raw, decision);
}

export function parseFrame(raw: unknown, limit: number): Frame {
  if (!Number.isSafeInteger(limit) || typeof raw !== 'string' || Buffer.byteLength(raw) > limit) invalid();
  return decode(raw, frame);
}

// Derive the only request the child may issue next from the parent's own reply.
export function nextRequest(initial: Initial, sent: Request, reply: Response): Request | undefined {
  if (reply.kind === 'end' || reply.kind === 'cancel') return;
  if (sent.kind === 'recall') {
    if (!initial.projection.recall?.operations.includes(sent.command.kind) || reply.kind !== 'recall') invalid();
    initial.projection.recall = structuredClone(reply.packet);
    return { kind: 'turn' };
  }
  if (sent.kind === 'remember') {
    if (!initial.projection.remember || reply.kind !== 'accepted') invalid();
    return { kind: 'turn' };
  }
  if (reply.kind === 'reselect') {
    if (sent.kind !== 'turn' || initial.fixedModel) invalid();
    return { kind: 'switch', automatic: true };
  }
  if (reply.kind !== 'ok') invalid();
  if (sent.kind === 'switch') {
    if (!('model' in reply) || ('model' in sent && sent.model !== reply.model)) invalid();
  } else {
    if (!('text' in reply) || sent.kind === 'answer' || sent.kind === 'stop') invalid();
    if (sent.kind === 'turn') {
      const next = parseDecision(reply.text);
      if (next.kind === 'recall' && !initial.projection.recall?.operations.includes(next.command.kind)) invalid();
      if (next.kind === 'remember' && !initial.projection.remember) invalid();
      if (next.kind === 'switch' && initial.fixedModel && next.model !== initial.fixedModel) invalid();
      return next;
    }
  }
  return { kind: 'turn' };
}

// Both peers advance independent state machines, including on local sends.
function session(channel: string, initial: Initial) {
  const local = structuredClone(initial);
  let seq = 0;
  let expected: Request | undefined = { kind: 'turn' };
  let pending: Request | undefined;

  function receiveRequest(raw: unknown): Request {
    const message = parseFrame(raw, initial.messageBytes);
    if (!expected || pending || channel !== message.channel ||
        message.seq !== seq + 1 || !isDeepStrictEqual(message.body, expected)) invalid();
    seq++;
    pending = expected;
    return structuredClone(expected);
  }

  function receiveReply(raw: unknown): Response {
    const message = parseFrame(raw, initial.messageBytes);
    if (!expected || channel !== message.channel || message.seq !== seq) invalid();
    const reply = response.safeParse(message.body);
    if (!reply.success || (!pending && reply.data.kind !== 'cancel')) invalid();
    expected = pending ? nextRequest(local, pending, reply.data) : undefined;
    pending = undefined;
    return reply.data;
  }

  return {
    receiveRequest, receiveReply,
    sendRequest(body: Request) {
      const raw = JSON.stringify({ channel, seq: seq + 1, body });
      receiveRequest(raw);
      return raw;
    },
    sendReply(body: Response) {
      const raw = JSON.stringify({ channel, seq, body });
      receiveReply(raw);
      return raw;
    },
  };
}

export function parentChannel(channel: string, initial: Initial) {
  let state: ReturnType<typeof session> | undefined;
  return {
    init() {
      if (state) invalid();
      const raw = JSON.stringify({ channel, seq: 0, body: { kind: 'init', initial } });
      const { body } = parseFrame(raw, initial.messageBytes);
      if (body.kind !== 'init') invalid();
      state = session(channel, body.initial);
      return raw;
    },
    receive: (raw: unknown) => (state ?? invalid()).receiveRequest(raw),
    reply: (body: Response) => (state ?? invalid()).sendReply(body),
    cancel: () => (state ?? invalid()).sendReply({ kind: 'cancel' }),
  };
}

export function childChannel(raw: unknown) {
  // The trusted parent enforces the limit before sending this first frame.
  if (typeof raw !== 'string') invalid();
  const { channel, seq, body } = parseFrame(raw, Number.MAX_SAFE_INTEGER);
  if (seq !== 0 || body.kind !== 'init' || Buffer.byteLength(raw) > body.initial.messageBytes) invalid();
  const state = session(channel, body.initial);
  return { initial: body.initial, request: state.sendRequest, receive: state.receiveReply };
}

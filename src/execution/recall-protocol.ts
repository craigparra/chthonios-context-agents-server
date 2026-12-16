import { z } from 'zod';
import { levels } from '../retrieval/disclosure.ts';
import type { Command, Packet } from '../retrieval/session.ts';
import { lessonAction, lessonCard } from './lesson-protocol.ts';
import { validText } from './terms.ts';

export const text = z.string().refine(validText);
export const ref = z.strictObject({
  context: text, apiVersion: text, namespace: text, kind: text, name: text, revision: text,
});
const pin = ref.extend({ namespace: text.optional(), identity: text });
const level = z.enum(levels);
const operation = z.enum(['search', 'open', 'release', 'note', 'research', 'handover', 'proof', 'lesson']);
const address = { investigation: text, id: text, expected: z.int().nonnegative() };
const op = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('save'), ...address, text }),
  z.strictObject({ kind: z.literal('recover'), ...address, commission: text.optional() }),
  z.strictObject({ kind: z.literal('discard'), ...address }),
]);
const question = z.strictObject({
  requestId: text, question: text, scope: text, deliverable: text,
  deadline: z.int().positive(), maximum: z.int().nonnegative(),
});
const proof = z.strictObject({
  requirement: text, revision: text, reference: ref, level, citations: z.array(ref),
  passage: text.optional(), observation: text.optional(), significance: text.optional(),
  disposition: z.strictObject({ effect: text, reason: text }).optional(),
});

// The enclosing decision and both IPC frames have separate UTF-8 byte limits.
export const command: z.ZodType<Command> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('search'), query: text }),
  z.strictObject({ kind: z.literal('open'), offer: text, level }),
  z.strictObject({ kind: z.literal('release'), ref }),
  z.strictObject({ kind: z.literal('note'), op }),
  z.strictObject({ kind: z.literal('research'), question }),
  z.strictObject({ kind: z.literal('handover'), receipt: text }),
  z.strictObject({ kind: z.literal('lesson'), request: lessonAction }),
  z.strictObject({ kind: z.literal('proof'), items: z.array(proof).min(1).max(8)
    .refine(items => new Set(items.map(i => i.requirement)).size === items.length) }),
]);

export const packet: z.ZodType<Packet> = z.strictObject({
  changes: z.array(z.strictObject({ requirement: text, revision: text })).optional(),
  lesson: lessonCard.optional(),
  proofs: z.array(z.strictObject({
    requirement: text, revision: text, purpose: text, material: pin, level,
    operation: z.enum(['finding', 'research', 'recommend', 'approve']),
    assurance: z.enum(['awareness', 'inspection', 'consideration', 'comparison']),
    passage: text.optional(), requestId: text.optional(),
  })),
  research: question.omit({ requestId: true, question: true }).optional(),
  recoverable: z.array(z.strictObject({ ...address, commission: text })),
  account: ref, outstanding: z.array(text), notifications: z.array(text),
  response: z.enum(['inform', 'notify', 'reconsider']),
  brief: z.strictObject({
    required: z.array(pin), obligations: z.array(z.strictObject({ id: text, duty: pin })),
    gaps: z.array(text), complete: z.boolean(),
  }),
  offers: z.array(z.strictObject({ id: text, reason: text, levels: z.array(level).min(1) })),
  routes: z.array(z.strictObject({
    route: z.enum(['graph', 'property', 'temporal', 'association', 'semantic']),
    state: z.enum(['partial', 'exhausted', 'unavailable']),
  })),
  active: z.array(z.strictObject({ ref, level, content: text, qualified: z.boolean(), digest: text })),
  notes: z.array(z.strictObject({ ref, id: text, investigation: text, commission: text, version: z.int().positive(), text })),
  operations: z.array(operation),
  receipts: z.array(z.strictObject({ kind: z.literal('receipt'), id: text })),
  reports: z.array(z.strictObject({
    kind: z.literal('handover'), request: text, performer: text, finding: ref, answer: text,
    citations: z.array(ref), limitations: z.array(text), status: z.literal('complete'),
  })),
  assessments: z.array(z.strictObject({ satisfied: z.boolean() })).max(8),
  gap: z.literal(true).optional(),
  shortfall: z.strictObject({
    requirement: text, increase: z.int().positive(),
    missing: z.enum(['money', 'turns', 'actions', 'bytes', 'milliseconds', 'messageBytes', 'outputBytes', 'mandatory']),
  }).optional(),
});

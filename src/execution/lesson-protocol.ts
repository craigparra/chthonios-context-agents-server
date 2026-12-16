import { z } from 'zod';
import type { Action, Card } from '../lessons/actions.ts';
import { validText } from './terms.ts';

const text = z.string().refine(value => validText(value) && Buffer.byteLength(value) <= 2048);
const id = text.refine(value => !/[\u0000-\u001f\u007f]/.test(value));
const distinct = (values: readonly string[]) => new Set(values).size === values.length;
const references = z.array(id).max(32).refine(distinct);
const fields = { requestId: id, target: id, references };

export const lessonAction: z.ZodType<Action> = z.discriminatedUnion('action', [
  z.strictObject({ ...fields, action: z.literal('contribute'), observation: text, outcome: text }),
  z.strictObject({ ...fields, action: z.literal('propose'), guidance: text, purpose: text,
    conditions: z.array(text).max(32), limits: z.array(text).max(32), predecessor: id.optional() }),
  z.strictObject({ ...fields, action: z.literal('use'),
    relationship: z.enum(['investigated', 'applied', 'relied-upon', 'rejected', 'challenged']), reason: text }),
  z.strictObject({ ...fields, action: z.literal('challenge'), counterexample: id, reason: text }),
  z.strictObject({ ...fields, action: z.literal('impact'), cursor: id.optional() }),
  z.strictObject({ ...fields, action: z.literal('review'), reason: text }),
]).refine(request =>
  (request.action !== 'propose' || request.predecessor === undefined || request.references.includes(request.predecessor)) &&
  (request.action !== 'challenge' || request.references.includes(request.counterexample)));

const impactUse = z.strictObject({
  id, relationship: z.enum(['encountered', 'investigated', 'applied', 'relied-upon', 'rejected', 'challenged']),
});
const action = z.enum(['contribute', 'propose', 'use', 'challenge', 'impact', 'review']);
const ref = z.strictObject({ context: id, apiVersion: id, namespace: id, kind: id, name: id, revision: id });
export const lessonCard: z.ZodType<Card> = z.strictObject({
  task: text, actions: z.array(action).max(6).refine(distinct),
  bindings: z.array(z.strictObject({ action, requestId: id, target: id })).max(128),
  references: z.array(z.strictObject({ id, ref })).max(128),
  impact: z.strictObject({
    state: z.enum(['complete', 'partial', 'restart', 'pending']), examined: z.int().min(0).max(128),
    adoptions: z.array(id).max(128).refine(distinct),
    uses: z.array(impactUse).max(128).refine(rows => distinct(rows.map(row => row.id))),
  }).refine(page => page.adoptions.length + page.uses.length <= page.examined).optional(),
  cursor: id.optional(),
  receipt: z.strictObject({ kind: z.literal('committed'), id }).optional(),
}).refine(card => distinct(card.references.map(reference => reference.id)) &&
  distinct(card.bindings.map(binding => JSON.stringify([binding.action, binding.requestId, binding.target]))) &&
  card.bindings.every(binding => card.actions.includes(binding.action)));

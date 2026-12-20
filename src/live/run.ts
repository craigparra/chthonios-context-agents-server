import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Context, Material, Projection } from '../execution/context.ts';
import { modelAdapter } from '../execution/model.ts';
import { parseDecision } from '../execution/protocol.ts';
import { selectModel, type ModelPolicy } from '../execution/selection.ts';
import { supervise } from '../execution/supervisor.ts';
import type { ResourceRef } from '../execution/terms.ts';
import type { LanguageModelV4 } from './provider.ts';

export type Finding = {
  attemptId: string; provider: string; model: string; elapsedMs: number;
  usage: { input: number | 'unknown'; output: number | 'unknown' };
  answer: string; evidence: ResourceRef[];
};
type Input = { attemptId: string; question: string } & (
  { text: string; persona?: Material; skill?: Material } | { source: Material; persona: Material; skill: Material }
);

// These are local references for one invocation. They have no service authority.
function material(purpose: 'initial' | 'persona', name: string, text: string): Material {
  const digest = createHash('sha256').update(text).digest('hex');
  return {
    purpose, text, digest, bytes: Buffer.byteLength(text), sensitivity: 'public', locations: ['external'],
    ref: { context: 'local', apiVersion: 'local/v1', namespace: 'cli',
      kind: purpose === 'initial' ? 'Input' : 'Persona', name, revision: digest },
  };
}

function assemble(model: LanguageModelV4, input: Input, deadline: number): Context {
  const source = 'source' in input ? input.source : material('initial', input.attemptId, input.text);
  const projection: Projection = {
    task: input.question + '\nAnswer in one turn. Return only {"kind":"answer","answer":"...",' +
      '"evidence":[...]} with the exact full object from context.materials[0].ref as the sole evidence item.',
    result: 'finding-with-evidence', tools: [], offered: [], skills: [],
    persona: input.persona ?? material('persona', 'analyst', 'Give a concise answer grounded in the supplied code.'),
    materials: input.skill ? [source, input.skill] : [source],
  };
  const policy: ModelPolicy = {
    revision: 'local-1', preferred: model.modelId, models: [model.modelId], providers: [model.provider],
    deadline, contextBytes: 32768, sensitivity: 'public', locations: source.locations,
    catalogue: [{ model: model.modelId, provider: model.provider, location: 'external', sensitivity: 'public',
      tools: false, reasoning: [], maximum: 2, contextBytes: 32768 }],
  };
  return { projection, policy, bytes: Buffer.byteLength(JSON.stringify(projection)), delivered: [source.ref],
    sensitivity: source.sensitivity, locations: source.locations };
}

export class AttemptError extends Error {}

export async function runOnce(model: LanguageModelV4, input: Input, signal: AbortSignal): Promise<Finding> {
  const started = performance.now();
  const limit = 60_000;
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limit)]);
  const context = assemble(model, input, Date.now() + limit);
  const selection = selectModel(context.policy, context, 2, Date.now());
  if (selection.kind !== 'selected') throw new AttemptError('Model or input outside limits');
  const adapter = modelAdapter(() => model);
  // Hidden reasoning counts towards this limit, so leave room for it.
  const turn = { context, selection, outputBytes: 4096 };
  adapter.maximumCharge(turn);

  let failure = 'Worker failed';
  let usage: Finding['usage'] | undefined;
  let answer: Pick<Finding, 'answer' | 'evidence'> | undefined;
  const exit = await supervise({
    projection: context.projection, messageBytes: 65536, fixedModel: model.modelId,
  }, async (request, child) => {
    if (request.kind === 'turn' && !usage) {
      failure = 'Provider request failed';
      const reply = await adapter.generate(turn, AbortSignal.any([stop, child]));
      failure = 'Invalid provider response';
      if (reply.failure) {
        if (reply.usage.output === turn.outputBytes) failure = 'Reply reached the output limit';
        return { kind: 'cancel' };
      }
      failure = 'Expected a valid answer decision';
      const decision = parseDecision(reply.text);
      if (decision.kind !== 'answer') return { kind: 'cancel' };
      failure = 'Invalid evidence reference';
      if (!isDeepStrictEqual(decision.evidence, context.delivered)) return { kind: 'cancel' };
      usage = { input: reply.usage.input ?? 'unknown', output: reply.usage.output ?? 'unknown' };
      failure = 'Worker did not confirm answer';
      return { kind: 'ok', text: reply.text };
    }
    // The parent channel checks that the worker echoed the validated decision.
    if (request.kind === 'answer' && usage) {
      answer = { answer: request.answer, evidence: request.evidence };
      return { kind: 'end' };
    }
    return { kind: 'cancel' };
  }, stop);

  if (stop.aborted) throw new AttemptError(stop.reason?.name === 'TimeoutError' ? 'Provider timeout' : 'Cancelled');
  if (exit !== 'ended' || !answer || !usage) throw new AttemptError(failure);
  return { attemptId: input.attemptId, provider: model.provider, model: model.modelId,
    elapsedMs: Math.round(performance.now() - started), usage, ...answer };
}

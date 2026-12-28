import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Context, Material, Projection } from '../execution/context.ts';
import { modelAdapter } from '../execution/model.ts';
import { parseDecision } from '../execution/protocol.ts';
import { selectModel, type ModelPolicy } from '../execution/selection.ts';
import { supervise } from '../execution/supervisor.ts';
import type { ResourceRef } from '../execution/terms.ts';
import { DEFAULT_LIMITS, type LanguageModelV4, type Limits } from './provider.ts';

export type Finding = {
  attemptId: string; provider: string; model: string; elapsedMs: number;
  usage: { input: number | 'unknown'; output: number | 'unknown' };
  answer: string; evidence: ResourceRef[];
};
// The command line gives text. A task gives its sources, its task skill and any craft skills.
type Input = { attemptId: string; question: string } & (
  { text: string; persona?: Material; skill?: Material } |
  { sources: Material[]; persona: Material; skill: Material; skills?: Material[] }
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

// The tariff a call within the limits may cost: one unit for each started 32 KiB of input and 4 KiB of output.
const charge = (limits: Limits) => Math.ceil(limits.contextBytes / 32768) + Math.ceil(limits.outputBytes / 4096);

function assemble(model: LanguageModelV4, input: Input, deadline: number, limits: Limits): Context {
  const sources = 'sources' in input ? input.sources : [material('initial', input.attemptId, input.text)];
  if (!sources.length) throw new AttemptError('No material to work on');
  const source = sources[0]!;
  const skills = 'sources' in input ? [input.skill, ...(input.skills ?? [])] : input.skill ? [input.skill] : [];
  const cite = sources.length === 1
    ? 'with the exact full object from context.materials[0].ref as the sole evidence item.'
    : `citing in evidence the exact full ref object of each of context.materials[0] to [${sources.length - 1}] that you used.`;
  const projection: Projection = {
    task: input.question + '\nAnswer in one turn. Return only {"kind":"answer","answer":"...",' + '"evidence":[...]} ' + cite,
    result: 'finding-with-evidence', tools: [], offered: [], skills: [],
    persona: input.persona ?? material('persona', 'analyst', 'Give a concise answer grounded in the supplied code.'),
    materials: [...sources, ...skills],
  };
  const policy: ModelPolicy = {
    revision: 'local-1', preferred: model.modelId, models: [model.modelId], providers: [model.provider],
    deadline, contextBytes: limits.contextBytes, sensitivity: 'public', locations: source.locations,
    catalogue: [{ model: model.modelId, provider: model.provider, location: 'external', sensitivity: 'public',
      tools: false, reasoning: [], maximum: charge(limits), contextBytes: limits.contextBytes }],
  };
  return { projection, policy, bytes: Buffer.byteLength(JSON.stringify(projection)), delivered: sources.map((m) => m.ref),
    sensitivity: source.sensitivity, locations: source.locations };
}

export class AttemptError extends Error {}

// Whether the input fits the limits, checked before any call is counted.
export function fits(model: LanguageModelV4, input: Input, limits: Limits = DEFAULT_LIMITS) {
  const context = assemble(model, input, Date.now() + limits.callSeconds * 1000, limits);
  return selectModel(context.policy, context, charge(limits), Date.now()).kind === 'selected';
}

export async function runOnce(model: LanguageModelV4, input: Input, signal: AbortSignal, limits: Limits = DEFAULT_LIMITS): Promise<Finding> {
  const started = performance.now();
  const limit = limits.callSeconds * 1000;
  const timer = AbortSignal.timeout(limit);
  const stop = AbortSignal.any([signal, timer]);
  const context = assemble(model, input, Date.now() + limit, limits);
  const selection = selectModel(context.policy, context, charge(limits), Date.now());
  if (selection.kind !== 'selected') throw new AttemptError('Model or input outside limits: contextBytes');
  const adapter = modelAdapter(() => model);
  // Hidden reasoning counts towards this limit, so leave room for it.
  const turn = { context, selection, outputBytes: limits.outputBytes };
  adapter.maximumCharge(turn);

  let failure = 'Worker failed';
  let usage: Finding['usage'] | undefined;
  let answer: Pick<Finding, 'answer' | 'evidence'> | undefined;
  const exit = await supervise({
    projection: context.projection, messageBytes: 65536 + limits.outputBytes, fixedModel: model.modelId,
  }, async (request, child) => {
    if (request.kind === 'turn' && !usage) {
      failure = 'Provider request failed';
      const reply = await adapter.generate(turn, AbortSignal.any([stop, child]));
      failure = 'Invalid provider response';
      if (reply.failure) {
        if (reply.usage.output === turn.outputBytes) failure = 'Reply reached the output limit: outputBytes';
        return { kind: 'cancel' };
      }
      failure = 'Expected a valid answer decision';
      const decision = parseDecision(reply.text);
      if (decision.kind !== 'answer') return { kind: 'cancel' };
      failure = 'Invalid evidence reference';
      // Any material given may be cited, and nothing else. A skill is guidance, not a source.
      const cited = decision.evidence;
      if (!cited.length || !cited.every((e) => context.delivered.some((d) => isDeepStrictEqual(e, d)))) return { kind: 'cancel' };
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

  if (stop.aborted && stop.reason === timer.reason) throw new AttemptError(
    `Provider timeout after ${limits.callSeconds} s: the limit is callSeconds, or AGENT_LIMITS_<PROFILE>_CALL_SECONDS`);
  if (stop.aborted) throw new AttemptError(stop.reason?.name === 'TimeoutError' ? 'Provider timeout' : 'Cancelled');
  if (exit !== 'ended' || !answer || !usage) throw new AttemptError(failure);
  return { attemptId: input.attemptId, provider: model.provider, model: model.modelId,
    elapsedMs: Math.round(performance.now() - started), usage, ...answer };
}

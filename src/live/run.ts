import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Context, Material, Projection } from '../execution/context.ts';
import { modelAdapter, promptBytes } from '../execution/model.ts';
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
  const context = { projection, policy, bytes: 0, delivered: sources.map((m) => m.ref),
    sensitivity: source.sensitivity, locations: source.locations };
  // The whole prompt as it is sent, which the adapter holds to contextBytes too.
  context.bytes = promptBytes(context);
  return context;
}

// The most a message to or from the worker may hold. The first holds the projection, which is shorter than the prompt
// that contextBytes bounds. A reply holds the model's text, which is JSON, so escaping it at most doubles it. 1 KiB is
// for what the message adds.
const messageBytes = (limits: Limits) => 1024 + Math.max(limits.contextBytes, 2 * limits.outputBytes);

// What the provider said of a request, for the failure's reason. It never holds anything the provider wrote.
type Said = { status?: number; finish?: string; bytes?: number };
function watched(model: LanguageModelV4, said: Said): LanguageModelV4 {
  return {
    specificationVersion: 'v4', provider: model.provider, modelId: model.modelId, supportedUrls: model.supportedUrls,
    doStream: (options) => model.doStream(options),
    async doGenerate(options) {
      try {
        const result = await model.doGenerate(options);
        said.finish = result.finishReason.unified;
        said.bytes = result.content.reduce((sum, p) => sum + (p.type === 'text' ? Buffer.byteLength(p.text) : 0), 0);
        return result;
      } catch (error) {
        const status = (error as { statusCode?: unknown } | null)?.statusCode;
        if (typeof status === 'number') said.status = status;
        throw error;
      }
    },
  };
}

function refused({ status }: Said) {
  if (status === undefined) return 'Provider request failed';
  const hint = status === 400 || status === 413 ? ', so the input or outputBytes may be over what the model takes' : '';
  return `Provider request failed: HTTP ${status}${hint}`;
}

// Why a reply that came can't be used.
function unusable({ finish, bytes = 0 }: Said, output: number | undefined, outputBytes: number) {
  if (output === outputBytes || bytes > outputBytes) return 'Reply reached the output limit: outputBytes';
  if (finish !== 'length') return 'Invalid provider response';
  return output === undefined ? 'Reply cut at an output limit: outputBytes, or the model\'s own'
    : 'Reply cut at the model\'s own output limit, under outputBytes';
}

export class AttemptError extends Error {}
// The provider refused the request itself, so asking again would only spend another call.
export class RefusedRequest extends AttemptError {}
const REFUSED = [400, 401, 403, 404, 413, 422];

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
  const said: Said = {};
  const observed = watched(model, said);
  const adapter = modelAdapter(() => observed);
  // Hidden reasoning counts towards this limit, so leave room for it.
  const turn = { context, selection, outputBytes: limits.outputBytes };
  adapter.maximumCharge(turn);

  let failure = 'Worker failed';
  let usage: Finding['usage'] | undefined;
  let answer: Pick<Finding, 'answer' | 'evidence'> | undefined;
  const exit = await supervise({
    projection: context.projection, messageBytes: messageBytes(limits), fixedModel: model.modelId,
  }, async (request, child) => {
    if (request.kind === 'turn' && !usage) {
      failure = 'Provider request failed';
      const reply = await adapter.generate(turn, AbortSignal.any([stop, child])).catch((error) => {
        failure = refused(said);
        throw error;
      });
      failure = unusable(said, reply.usage.output, turn.outputBytes);
      if (reply.failure) return { kind: 'cancel' };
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
  // With no reason of its own, the worker's end says whether it started, stopped or was sent what it wouldn't take.
  if (exit !== 'ended' || !answer || !usage) {
    const Reason = REFUSED.includes(said.status!) ? RefusedRequest : AttemptError;
    throw new Reason(failure === 'Worker failed' ? `${failure}: ${exit}` : failure);
  }
  return { attemptId: input.attemptId, provider: model.provider, model: model.modelId,
    elapsedMs: Math.round(performance.now() - started), usage, ...answer };
}

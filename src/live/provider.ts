import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import { z } from 'zod';

export type LanguageModelV4 = Extract<LanguageModel, { specificationVersion: 'v4' }>;

const profileSchema = z.strictObject({
  driver: z.enum(['openai-compatible', 'anthropic']),
  model: z.string().regex(/^[a-zA-Z0-9._:/-]{1,128}$/),
  apiKeyEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  baseURL: z.string().url().optional(),
  sessionHeader: z.string().regex(/^x-[a-z0-9]+(?:-[a-z0-9]+)*$/i)
    .refine(name => !/^x-(api-key|auth|forwarded|real-ip|http-method-override)(-|$)/i.test(name)).optional(),
  contextBytes: z.int().positive().optional(),
  outputBytes: z.int().positive().optional(),
  callSeconds: z.int().positive().max(900).optional(),
  dailyCalls: z.int().positive().optional(),
});
export type Profile = z.infer<typeof profileSchema>;

// How big one model call may be, how long it may take, and how many calls a day a profile may make. A profile is one
// model at one provider, so these are per model and per provider.
export type Limits = { contextBytes: number; outputBytes: number; callSeconds: number; dailyCalls?: number };
export const DEFAULT_LIMITS: Limits = { contextBytes: 262144, outputBytes: 65536, callSeconds: 600 };
const MOST_SECONDS = 900;

// The profile's limits, each overridden by AGENT_LIMITS_<PROFILE>_<LIMIT> in the environment. <PROFILE> is the
// profile's name in capitals, with every other character than A-Z and 0-9 as _. An empty variable is unset.
export function limitsFor(name: string, profile: Profile, env: NodeJS.ProcessEnv): Limits {
  const prefix = 'AGENT_LIMITS_' + name.toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_';
  const read = (key: string, given: number | undefined, most = Infinity) => {
    const variable = prefix + key;
    // Empty is unset, as Compose passes ${VAR:-} when VAR isn't set.
    const value = env[variable] ?? '';
    if (value === '') return given;
    if (!/^[1-9][0-9]{0,9}$/.test(value) || Number(value) > most) throw Error('Invalid ' + variable);
    return Number(value);
  };
  const dailyCalls = read('DAILY_CALLS', profile.dailyCalls);
  return {
    contextBytes: read('CONTEXT_BYTES', profile.contextBytes) ?? DEFAULT_LIMITS.contextBytes,
    outputBytes: read('OUTPUT_BYTES', profile.outputBytes) ?? DEFAULT_LIMITS.outputBytes,
    callSeconds: read('CALL_SECONDS', profile.callSeconds, MOST_SECONDS) ?? DEFAULT_LIMITS.callSeconds,
    ...(dailyCalls !== undefined && { dailyCalls }),
  };
}

// Node's fetch gives up after 300 seconds without headers, or between two parts of a body. callSeconds is the only
// limit on a call, so those are turned off for the request. Everything else is left to Node's own dispatcher.
type Dispatch = { dispatch(options: object, handler: unknown): boolean };
const patient: Dispatch = {
  dispatch: (options, handler) => (globalThis as unknown as Record<symbol, Dispatch>)[Symbol.for('undici.globalDispatcher.1')]!
    .dispatch({ ...options, headersTimeout: 0, bodyTimeout: 0 }, handler),
};

// The name is Node's own. Without it, calls go by plain fetch, which has its 300 seconds.
let told = false;
function patience(scope: object) {
  new Headers(); // loads Node's fetch, which sets the name
  if (Symbol.for('undici.globalDispatcher.1') in scope) return patient;
  if (!told) console.error("Node's fetch dispatcher wasn't found, so a model call also ends after 300 seconds without a reply, whatever callSeconds says");
  told = true;
  return undefined;
}

// The Anthropic driver lowers a limit above a known model's own to it, and warns. A reply with a warning is refused,
// so that one warning is left out: the lower limit is the one that holds.
function lowered(model: LanguageModelV4): LanguageModelV4 {
  return {
    specificationVersion: 'v4', provider: model.provider, modelId: model.modelId, supportedUrls: model.supportedUrls,
    doStream: (options) => model.doStream(options),
    async doGenerate(options) {
      const result = await model.doGenerate(options);
      return { ...result, warnings: result.warnings.filter((w) => !(w.type === 'unsupported' && w.feature === 'maxOutputTokens')) };
    },
  };
}

// scope is where the dispatcher's name is looked for.
export function resolveProfile(profile: Profile, env: NodeJS.ProcessEnv, attemptId: string, scope: object = globalThis): LanguageModelV4 {
  const parsed = profileSchema.safeParse(profile);
  if (!parsed.success) throw Error('Invalid provider profile');
  const { driver, model, apiKeyEnv, baseURL, sessionHeader } = parsed.data;
  const key = Object.hasOwn(env, apiKeyEnv) ? env[apiKeyEnv] : undefined;
  if (!key || !/^[!-~]+$/.test(key)) throw Error('Missing or invalid provider credential');

  if (driver === 'openai-compatible' && !baseURL) throw Error('Missing provider URL');
  // Pin the endpoint explicitly so SDK environment defaults cannot redirect this profile.
  const url = new URL(baseURL ?? 'https://api.anthropic.com/v1');
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) throw Error('Invalid provider URL');

  const dispatcher = patience(scope);
  // generateText overrides the driver's user-agent. Identify this client on the wire.
  const send: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('user-agent', 'chthonios-context-agents-server/0.1 ' + (headers.get('user-agent') ?? ''));
    if (sessionHeader) headers.set(sessionHeader, attemptId);
    return fetch(input, { ...init, headers, redirect: 'error', ...(dispatcher && { dispatcher }) } as RequestInit);
  };
  const options = { baseURL: url.href, apiKey: key, fetch: send };
  if (driver === 'anthropic') return lowered(createAnthropic(options)(model) as LanguageModelV4);
  return createOpenAICompatible({
    ...options, name: driver,
    // The driver's default conversion fills absent counters with zero.
    convertUsage: usage => ({
      inputTokens: { total: usage?.prompt_tokens ?? undefined, noCache: undefined,
        cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: usage?.completion_tokens ?? undefined, text: undefined, reasoning: undefined },
    }),
  }).chatModel(model);
}

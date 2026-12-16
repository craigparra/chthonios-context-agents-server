import { MockLanguageModelV4 } from 'ai/test';

type Result = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>;
type Script = ConstructorParameters<typeof MockLanguageModelV4>[0];

export function completion(text: string, patch: Partial<Result> = {}): Result {
  return {
    content: [{ type: 'text', text }],
    finishReason: { unified: 'stop', raw: 'stop' },
    response: { modelId: 'observed-model' },
    usage: {
      inputTokens: { total: 100, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 20, text: undefined, reasoning: undefined },
    },
    warnings: [],
    ...patch,
  };
}

export function scriptedModel(doGenerate: NonNullable<Script>['doGenerate'], modelId = 'standard') {
  return new MockLanguageModelV4({ provider: modelId === 'local' ? 'local' : 'scripted', modelId, doGenerate });
}

// A switch continues at the next decision in the parent's transcript.
export function decisions(steps: object[], modelId = 'standard') {
  return scriptedModel(async ({ prompt }) => {
    const message = prompt.find(m => m.role === 'user')?.content[0];
    if (message?.type !== 'text') throw Error('Missing prompt');
    const index = JSON.parse(message.text).history.length;
    if (!steps[index]) throw Error('Script exhausted');
    return completion(JSON.stringify(steps[index]));
  }, modelId);
}

// Opaque offers and confirmed delivery references come from the actual prompt.
export function byTurn(steps: readonly object[], observe: (prompt: string) => void): ReturnType<typeof scriptedModel> {
  let index = 0;
  return scriptedModel(async ({ prompt }) => {
    const step = steps[index++];
    const message = prompt.find(m => m.role === 'user')?.content[0];
    if (message?.type !== 'text' || !step) throw Error('Missing prompt or decision');
    observe(message.text);
    return completion(JSON.stringify(typeof step === 'function' ? step(message.text) : step));
  });
}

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

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateText } from 'ai';
import { resolveProfile, type Profile } from '../src/live/provider.ts';
import { endpoint } from './live-http.ts';

const env = { ROUTINE_KEY: 'routine-secret', REASONING_KEY: 'reasoning-secret' };

test('same model, different connection and selected key', async t => {
  const { calls, routine, reasoning } = await endpoint(t, () => 'ok');
  for (const profile of [routine, reasoning]) {
    const model = resolveProfile(profile, env, 'attempt-1');
    assert.equal(model.specificationVersion, 'v4');
    assert.equal(model.modelId, profile.model);
    const reply = await generateText({ model, prompt: 'test', maxRetries: 0, maxOutputTokens: 64 });
    assert.equal(reply.text, 'ok');
  }
  assert.deepEqual(calls.map(r => r.path), ['/v1/chat/completions', '/v1/messages']);
  assert.equal(calls[0]!.headers.authorization, 'Bearer routine-secret');
  assert.equal(calls[1]!.headers['x-api-key'], 'reasoning-secret');
  assert.equal(calls[0]!.headers['x-opencode-session'], 'attempt-1');
  assert.equal(calls[1]!.headers['x-opencode-session'], undefined);
  for (const call of calls) {
    assert.match(call.headers['user-agent']!, /chthonios-context-agents-server/);
    assert.doesNotMatch(call.body, /secret/);
  }
});

test('missing selected key sends nothing, even with another available provider', async t => {
  const { calls, routine, reasoning } = await endpoint(t, () => 'unused');
  for (const profile of [routine, reasoning]) {
    assert.throws(() => resolveProfile(profile, { ANTHROPIC_API_KEY: 'unused' }, 'attempt'), /credential/);
  }
  assert.equal(calls.length, 0);
});

test('profiles reject unsafe connection options', async t => {
  const { routine } = await endpoint(t, () => 'unused');
  const changes: Partial<Profile>[] = [
    { baseURL: undefined }, { baseURL: 'http://example.org' },
    { baseURL: 'https://user:pass@example.org' }, { baseURL: 'https://example.org/?key=test' },
    { sessionHeader: 'Authorization' }, { sessionHeader: 'X-API-Key' },
    { sessionHeader: 'x-invalid header' }, { model: ' ' }, { apiKeyEnv: 'toString' },
  ];
  for (const change of changes) assert.throws(() => resolveProfile({ ...routine, ...change }, env, 'attempt'));
});

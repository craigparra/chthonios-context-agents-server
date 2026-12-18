# 3.3f.1 — First live agent implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run one genuine AI SDK request through the agent server’s supervised worker from a terminal. Change provider or model through configuration and run the same command again.

**Architecture:** The parent resolves one configured language model, holds its credential and calls the existing [model adapter](../../../src/execution/model.ts). The [worker](../../../src/execution/worker.ts) receives the question and one public input, and returns an answer citing that input. Use a short-lived local attempt for this demonstration.

**Tech Stack:** Node.js 24, TypeScript, the installed `ai` SDK, its OpenAI-compatible and Anthropic providers, `node:test`.

**Spec:** [First live call](../../live-agents.md#1-make-the-first-live-call). This is the first deliverable after the [offline prototype](../../../README.md).

## Global Constraints

- No provider names, endpoints, credentials or vendor-specific branches in the worker, agent persona, skills, dispatcher or decision protocol. The operator picks one provider and model before starting.
- One attempt, one generation, zero retries, no fallback or automatic upgrades. Keep the key in the parent. Give the worker its existing empty environment. Report usage as unknown when the provider omits it.
- Keep `npm test` offline. Record live acceptance only after seeing real answers. A recorded reply or green test suite cannot establish that a provider works.
- Defer deployment, HTTP triggers, Chthonios connections, hosted personas and skills to 3.3f.2. The interactive Secretary follows in 3.3f.3. No new policy engine, ontology or general agent framework.

## Review Focus

1. Switching providers with the same model ID selects the new connection and its own credential (Task 1).
2. A missing credential fails before any network request, even with unrelated keys in the environment (Task 1).
3. A plausible answer citing a different input revision fails validation (Task 2).
4. Missing usage stays unknown and a provider timeout ends the child without another request (Task 2).
5. Provider errors must never print headers, raw response bodies or credentials (Task 3).

---

## What the operator will run

Proposed interface after implementation. Set `CHTHONIOS_AGENT_PROFILES` to the path of a local [profile file](#example-profiles) outside the repository and supply the corresponding key through the parent environment. Only the profile name and public question appear in arguments.

```sh
printf '%s\n' 'const ledgerId = order.orderNumber' |
  npm run --silent agent -- --live --profile routine --question 'Which field does Ledger read?'
```

Expect one JSON record with `attemptId`, `provider`, `model`, `elapsedMs`, `usage`, `answer` and `evidence`. The answer should identify `orderNumber`. The evidence must reference this run’s stdin. Switching to `--profile reasoning` changes only the connection. Names are local aliases and can point at any supported backend.

## Task 1: Resolve one provider in the parent

**Files:** Create `src/live/provider.ts` and `test/live-provider.test.ts`. Update `package.json` and `package-lock.json`.

**Interfaces:** Export `Profile` with `driver` (`openai-compatible` or `anthropic`), `model`, `apiKeyEnv`, optional `baseURL` and optional `sessionHeader`. Export `resolveProfile(profile: Profile, env: NodeJS.ProcessEnv, attemptId: string): LanguageModelV4`. Export the v4 type as `LanguageModelV4` by extracting it from the SDK’s `LanguageModel` union as in `model.ts`. Keep each driver factory here. Adding a new protocol requires only a factory and configuration validation. Adding another compatible provider takes only a profile.

- [ ] **Write “same model, different connection” and “missing selected key sends nothing”.** Capture requests at local loopback HTTP endpoints with fake test secrets. Exercise both SDK adapters, including distinct paths, credentials and the optional session header.

```ts
assert.deepEqual(requests.map(r => r.path), ['/v1/chat/completions', '/v1/messages'])
assert.equal(requests[0]?.session, attemptId)
assert.equal(requests[1]?.session, undefined)
assert.throws(() => resolveProfile(routine, { OTHER_KEY: 'unused' }, attemptId))
assert.equal(requests.length, 2)
```

- [ ] **Red.** Run `node --test test/live-provider.test.ts` and confirm the missing resolver.
- [ ] **Implement.** Pin compatible releases of [@ai-sdk/openai-compatible](https://ai-sdk.dev/providers/openai-compatible-providers) and [@ai-sdk/anthropic](https://ai-sdk.dev/providers/ai-sdk-providers/anthropic) with the existing v4 model interface. Supply explicit keys and model IDs. Require an explicit base URL for the compatible driver. Use HTTPS outside loopback, disallow embedded credentials and accept only a valid non-reserved custom session header beginning with `x-`. Identify the client as the agent server. Keep credentials out of return metadata. Use the resolved model’s actual `provider` and `modelId` in the selection, since the model adapter checks both.
- [ ] **Green.** Rerun the focused tests and `node_modules/.bin/tsc --noEmit`. Expect no failures.
- [ ] **Commit** `feat: resolve a configured AI SDK model for a live attempt`.

## Task 2: Run the worker with one real question

**Files:** Create `src/live/run.ts` and `test/live-run.test.ts`. Reuse [supervise](../../../src/execution/supervisor.ts), [selectModel](../../../src/execution/selection.ts), [modelAdapter](../../../src/execution/model.ts) and [parseDecision](../../../src/execution/protocol.ts).

**Interfaces:** Export `runOnce(model: LanguageModelV4, input: { attemptId: string; question: string; text: string }, signal: AbortSignal): Promise<Finding>`. `Finding` is the operator record above. Keep `usage.input` and `usage.output` numeric or `'unknown'`.

- [ ] **Write “answer cites this input”, “wrong revision”, “unknown usage” and “timeout stops after one request”.** Use the real child and SDK adapter with local HTTP responses. Fail unsupported decisions and check the child terminates.

```ts
assert.equal(result.answer, 'orderNumber')
assert.deepEqual(result.evidence, [submittedRef])
assert.equal(result.usage.output, 'unknown')
await assert.rejects(wrongRevision, /evidence/)
await assert.rejects(timedOut, /timeout/)
assert.equal(timeoutRequests, 1)
```

- [ ] **Red.** Run `node --test test/live-run.test.ts` and confirm the missing runner.
- [ ] **Implement.** Build a [Context](../../../src/execution/context.ts) with one short local analyst instruction and one public initial material. Give stdin an attempt-specific reference with a SHA-256 revision over its UTF-8 bytes. Include the exact reference in the prompt. Set a single eligible candidate and fixed model, no tools or skills, 32 KiB context, 64 KiB IPC, 1,024 output bytes and 60 seconds total. Use the existing adapter’s charge estimate for local limits only. Report provider token counts separately.
- [ ] **Connect the actual loop.** On the child’s first `turn` call `modelAdapter(...).generate` with the cancellation signal. Require a valid `answer` with exactly the submitted reference, return the validated JSON in `ok`, and end on the child’s matching answer. Publish success only after `supervise` returns `ended`. Reject malformed results, stops, switches and further turns. No imported test fixtures or second execution loop. This exercises the supervisor and model path independently of commission admission and live storage.
- [ ] **Green.** Rerun both live test files offline and type-check. Expect one request on success and no child left after timeout.
- [ ] **Commit** `feat: run a single cited answer through the supervised worker`.

## Task 3: Ship the command and show it working

**Files:** Create `src/live/cli.ts` and `test/live-cli.test.ts`. Add the `agent` script in `package.json` and the verified procedure to [the runbook](../../live-agents.md) and [README](../../../README.md).

**Interfaces:** `main(args: string[], env: NodeJS.ProcessEnv): Promise<number>` reads a named profile from `CHTHONIOS_AGENT_PROFILES` (path to a JSON object indexed by alias), generates a fresh attempt ID, calls `resolveProfile` then `runOnce`, and writes JSON to stdout. Exit 0 for a validated finding, 2 for invalid configuration or input, 1 for a failed attempt.

- [ ] **Write “explicit live only” and “provider failure is sanitised”.** Spawn the CLI with loopback profiles in a temporary directory. Exercise missing `--live`, unknown profile, missing key, empty or oversized stdin, provider rejection and both successful drivers. Put a sentinel in the rejected response and auth header.

```ts
assert.equal(noOptIn.exitCode, 2)
assert.equal(rejected.exitCode, 1)
assert.equal(rejected.stdout, '')
assert.equal(rejected.stderr.includes(sentinel), false)
assert.equal(JSON.parse(success.stdout).answer, 'orderNumber')
```

- [ ] **Red.** Run `node --test test/live-cli.test.ts` and check the proposed command is absent.
- [ ] **Implement.** Use `node src/live/cli.ts`. Require explicit `--live`, `--profile` and `--question`. Cap the question at 1,024 UTF-8 bytes and stdin at 8,192 bytes while reading it. Reject blank input. Handle cancellation and timeout. Print a short failure category and attempt ID on stderr without raw exceptions. Keep ordinary `npm test` independent of keys and external calls.
- [ ] **Green.** Run `npm test` and verify type checking and the full offline suite. Ensure both driver cases used the same command and worker.
- [ ] **Commit** `feat: expose explicit live execution from the terminal`.
- [ ] **Live acceptance.** With the operator’s configured key, run the example above. Change the field to `invoiceReference` and ask “Which property is assigned to ledgerId?” Require a new attempt, changed answer and changed citation. Check the provider, model, elapsed time and usage on both. Record the real commands and redacted observations. If credentials or service access are unavailable, leave this step open and state the blocker. A second paid subscription is optional.
- [ ] **Commit** `docs: record live agent demonstration and provider setup` once observed.

## Example profiles

These illustrate configuration, with no credentials or fixed model catalogue. Choose an available model ID at run time. For [OpenCode Go](https://opencode.ai/docs/console/go/), use the [Go chat base URL](https://opencode.ai/docs/console/harnesses#base-urls) and the attempt ID as the session ID for this one-turn conversation. For direct Claude access use the Anthropic driver only when configured separately.

```json
{
  "routine": {
    "driver": "openai-compatible",
    "baseURL": "https://opencode.ai/inference/go/openai/v1",
    "model": "<enabled Go model ID>",
    "apiKeyEnv": "OPENCODE_API_KEY",
    "sessionHeader": "x-opencode-session"
  },
  "reasoning": {
    "driver": "anthropic",
    "model": "<enabled Claude model ID>",
    "apiKeyEnv": "ANTHROPIC_API_KEY"
  }
}
```

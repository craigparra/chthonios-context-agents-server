# Phase 3.3f — Run a live agent

**18 December 2026.** The supervised analyst passed [both live Ledger checks](#live-results) through OpenCode Go. The triggered analyst has also run against live services.

## 1. Make the first live call

The [command](../src/live/cli.ts) takes one question and one public input. The parent holds the provider key and calls [modelAdapter](../src/execution/model.ts). The worker uses a local analyst persona. This step needs no Chthonios account, hosted skill or event subscription. See the [implementation plan](superpowers/plans/2026-12-18-first-live-agent.md).

From the repository root with Node.js 24, run `npm ci`. To check the command without an account, run `node --test test/live-cli.test.ts`. The two loopback responses demonstrate command wiring and citation handling. They cannot establish how a real model will answer.

### Configure a profile

Save this JSON outside the checkout, for example in `~/.chthonios/agents/profile.json`. Keep only the profiles you need and choose model IDs enabled for your account. Use only a trusted file. Its endpoint receives your key and input.

```json
{
  "routine": {
    "driver": "openai-compatible",
    "baseURL": "https://opencode.ai/inference/go/openai/v1",
    "model": "deepseek-v4.1-flash",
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

The aliases are yours to choose. The [OpenCode Go example](https://opencode.ai/docs/console/harnesses#base-urls) uses the OpenAI-compatible chat driver and the attempt ID for its session header. Other compatible providers need their own HTTPS base URL and may omit `sessionHeader`. The Anthropic driver defaults to direct Messages access. Only the selected profile needs a key.

Run the exports in the same terminal that will launch the agent. A new terminal needs its own exports. You can put the profile path in `~/.zshrc` and enter the key at a hidden prompt. Keep the key out of shell startup files, profiles, command arguments and logs.

```zsh
export CHTHONIOS_AGENT_PROFILES="$HOME/.chthonios/agents/profile.json"
read -rs 'OPENCODE_API_KEY?OpenCode key: ' && export OPENCODE_API_KEY
echo
```

### Limits

Each profile may set its limits. A profile is one model at one provider, so the limits are per model and per provider.

| Field | Limits | Default |
| --- | --- | --- |
| `contextBytes` | The whole prompt of one call, as it is sent: persona, skills, materials and question, in UTF-8 bytes of their JSON, so quotes, backslashes and newlines count more than once | 262144 |
| `outputBytes` | The reply of one call. It is also the reply's token limit, which leaves room for hidden reasoning | 65536 |
| `callSeconds` | How long one model call may take, in seconds. At most 900 | 600 |
| `dailyCalls` | Model calls in any 24 hours on this profile | None. Only the settings' `daily` applies |

The environment overrides each field: `AGENT_LIMITS_<PROFILE>_CONTEXT_BYTES`, `AGENT_LIMITS_<PROFILE>_OUTPUT_BYTES`, `AGENT_LIMITS_<PROFILE>_CALL_SECONDS` and `AGENT_LIMITS_<PROFILE>_DAILY_CALLS`. `<PROFILE>` is the profile's name in capitals, with every character other than `A-Z` and `0-9` as `_`, so profile `a-b` reads `AGENT_LIMITS_A_B_CONTEXT_BYTES`. An empty variable counts as unset. A value that isn't a whole number above zero, or a `CALL_SECONDS` above 900, stops the agent server at start, naming the variable.

An input over `contextBytes` fails with `task input` and the detail `contextBytes`, before any call is counted. A reply that reaches `outputBytes` fails with the detail `Reply reached the output limit: outputBytes`.

A model has an output limit of its own, which may be under `outputBytes`. For a Claude model that the driver knows, the driver lowers the request to it. Another provider may refuse the request: the failure then reads `Provider request failed: HTTP 400, ...`. Set `outputBytes` in that profile to the model's limit or less. A call over `callSeconds` fails with a detail that starts `Provider timeout after`. A task asks such a call once more, as it does any unusable reply. It does the same for HTTP 408, 429 and 5xx, but not for 400, 401, 403, 404, 413 or 422, which would only be refused again. So so one run can take twice the limit. A waiting request is not started while others hold every place. Stopping the agent server cancels its calls at once. The provider, or a proxy on the way, may have a shorter limit of its own.

A call must also fit the model's own context window, which the agent server doesn't know.

### Verify the answer changes

These commands each send a request to the configured provider and may incur a charge. Use public input only. Keep the question within 1,024 UTF-8 bytes and stdin within 8,192 bytes including the trailing newline.

```sh
printf '%s\n' 'const ledgerId = order.orderNumber' |
  npm run --silent agent -- --live --profile routine --question 'Which field does Ledger read?'

printf '%s\n' 'const ledgerId = order.invoiceReference' |
  npm run --silent agent -- --live --profile routine --question 'Which property is assigned to ledgerId?'
```

Check for `orderNumber` then `invoiceReference`. Each success prints one JSON record on stdout. Compare `attemptId`, `provider` (SDK driver), `model`, `elapsedMs` and `usage`. The compatible driver reports each missing token count as `unknown`. The pinned Anthropic SDK requires both counts and rejects a response that omits them. The sole citation in `evidence` must name the new attempt and carry the SHA-256 revision of its exact input. The command checks that citation. Check the answer itself against the code.

The command makes at most one generation, with no retries or fallback. Exit 2 means to check flags, profile, key or input. Exit 1 indicates a failed attempt, including an invalid model decision, a mismatched citation, cancellation or a call over the profile's `callSeconds`. The command applies no other limit of the profile. Look for the attempt ID and failure category on stderr. To switch to a separately configured direct Claude account, use `--profile reasoning` with `ANTHROPIC_API_KEY` available.

### Live results

On 18 December 2026 the operator ran both commands above with `deepseek-v4.1-flash` through `openai-compatible.chat`. The first answer was “Ledger reads the orderNumber field of order (assigned to ledgerId).” After the assignment changed, the analyst answered “order.invoiceReference”.

| Attempt prefix | Field identified | Elapsed | Input tokens | Output tokens | SHA-256 prefix |
| --- | --- | ---: | ---: | ---: | --- |
| `92d1623a` | `orderNumber` | 1,939 ms | 547 | 176 | `17bb0cb8437e` |
| `3461fe5d` | `invoiceReference` | 2,758 ms | 554 | 260 | `c77f6ce09313` |

**3.3f.1 passed.** Each answer cited its own attempt exactly once. Both full SHA-256 revisions independently matched the corresponding input including the trailing newline. The next demonstration adds the event trigger and hosted persona and skill.

## 2. Deploy one triggered analyst

The [triggered analyst demonstration](triggered-analyst.md) ran twice on 18 December 2026. A native Chthonios Event reached the listener, a worker used the released analyst persona and research skill, and a separate process retrieved a finding for each Statement revision. The first answer was `orderNumber` and the second was `invoiceReference`. An unrelated Event made zero model calls.

## 3. Bring in the secretary

**Withdrawn.** On 18 and 19 December 2026, steps 3.3f.3 to 3.3f.5 ran a conversation, sign-in and commissioning inside this server through `POST /secretary`. That let clients connect directly to a server meant only for [events](architecture.md#the-contract), and it was removed on 20 December. Commit `900b5e6` has the last version.

The replacement splits the work along the contract. Both parts [ran live](../deploy/README.md#live-result) on 20 December 2026.

1. **In `chthonios-context-agents`** — [the secretary](secretary.md) as a kit skill and persona, with an example session hook, working through MCP.
2. **In this server** — [named tasks](named-tasks.md). A request Event names a released task, and several can run at once (3.3f.6).

## Container and network

The listener also runs [as a container](container.md). It is meant for a protected network inside one host or Kubernetes namespace. **Later:** validate server keys between Chthonios, eval and this server.

## Delivery order and cost

Choose a low-cost profile for routine work. OpenCode Go and Claude are examples of separately configured options. Changing providers should require no changes to the worker, persona or skills. Record provider usage per attempt and keep the default test suite offline. Make paid runs deliberate and small.

Finish each step with a repeatable live demonstration and document the actual command, required configuration, observed result and limitations. Keep changes to the service, vocabulary and policy limited to concrete gaps that prevent the demonstration. Use the existing offline rehearsals to catch regressions.

After these demonstrations, repeat the relevant [Ledger checks](architecture.md#memory-and-continuity) against live services. Verify Chthonios restart recovery, conditional decisions and historical citations. Measure retrieval quality, latency and cost as histories grow towards millions of observations. Scheduling, general delegation and the wider Secretariat remain on the [Phase 3 roadmap](../../chthonios-context-agents/docs/chthonios-vision.md#the-agent-server).

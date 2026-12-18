# Phase 3.3f — Run a live agent and talk to the Secretary

**18 December 2026.** The supervised analyst passed [both live Ledger checks](#live-results) through OpenCode Go. The next two steps connect an ingest Event to a deployed analyst and give the person at the terminal a persistent Secretary.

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

### Verify the answer changes

These commands each send a request to the configured provider and may incur a charge. Use public input only. Keep the question within 1,024 UTF-8 bytes and stdin within 8,192 bytes including the trailing newline.

```sh
printf '%s\n' 'const ledgerId = order.orderNumber' |
  npm run --silent agent -- --live --profile routine --question 'Which field does Ledger read?'

printf '%s\n' 'const ledgerId = order.invoiceReference' |
  npm run --silent agent -- --live --profile routine --question 'Which property is assigned to ledgerId?'
```

Check for `orderNumber` then `invoiceReference`. Each success prints one JSON record on stdout. Compare `attemptId`, `provider` (SDK driver), `model`, `elapsedMs` and `usage`. The compatible driver reports each missing token count as `unknown`. The pinned Anthropic SDK requires both counts and rejects a response that omits them. The sole citation in `evidence` must name the new attempt and carry the SHA-256 revision of its exact input. The command checks that citation. Check the answer itself against the code.

The command makes at most one generation, with no retries or fallback. Exit 2 means to check flags, profile, key or input. Exit 1 indicates a failed attempt, including an invalid model decision, a mismatched citation, cancellation or the 60-second timeout. Look for the attempt ID and failure category on stderr. To switch to a separately configured direct Claude account, use `--profile reasoning` with `ANTHROPIC_API_KEY` available.

### Live results

On 18 December 2026 the operator ran both commands above with `deepseek-v4.1-flash` through `openai-compatible.chat`. The first answer was “Ledger reads the orderNumber field of order (assigned to ledgerId).” After the assignment changed, the analyst answered “order.invoiceReference”.

| Attempt prefix | Field identified | Elapsed | Input tokens | Output tokens | SHA-256 prefix |
| --- | --- | ---: | ---: | ---: | --- |
| `92d1623a` | `orderNumber` | 1,939 ms | 547 | 176 | `17bb0cb8437e` |
| `3461fe5d` | `invoiceReference` | 2,758 ms | 554 | 260 | `c77f6ce09313` |

**3.3f.1 passed.** Each answer cited its own attempt exactly once. Both full SHA-256 revisions independently matched the corresponding input including the trailing newline. The next demonstration adds the event trigger and hosted persona and skill.

## 2. Deploy one triggered analyst

Ship a runnable Node.js service with a start command, example configuration without secrets, a health check and a short clean-install procedure. Demonstrate it on a host outside the test runner. Keep the first installation small enough to start alongside an existing Chthonios service.

1. On the service, identify one released analyst persona and a narrow research skill, one test corpus and one assignment waiting for that corpus’s ingest to finish. Use the [kit](../../chthonios-context-agents/docs/mcp.md#the-kit) to resolve `PersonaProfile` and `Skill` releases in `context-kit` under `kit.chthonios.org/v1`. Load and verify the versioned documents. Record both versions. Show a cold start that fetches them from Chthonios. Missing releases must be visible.
2. Configure a single subscription to resume that assignment on the [ingest completed Event](agent-dispatch.md#select-a-response). Start with a direct authenticated HTTP POST for diagnosis. Then have Chthonios publish the actual Event to `POST /events` with the native resource body and transport headers. Return an empty `202` immediately. Route locally and deterministically. The existing observation example makes zero model calls, so use the [resumption path](execution.md) to start the worker.
3. Run the real analyst under the loaded persona. Use the skill to read an authorised Statement and its evidence through the service. Ask the model to identify the field and cite the exact source revision. Keep the existing checks on tool access, output and spending. Write the finding or failure back to Chthonios and make it retrievable by event and attempt ID.

**Show it working.** From a fresh checkout, start the service, complete an ingest and follow the event to the worker, provider request and stored answer. Retrieve that answer from a second process after the worker exits. Change the mapping and repeat with a fresh occurrence and assignment. Demonstrate that an unrelated event makes no model call. A `202` only confirms receipt.

## 3. Talk to the Secretary

The **Secretary** is the standing agent a person addresses through an interactive CLI. Its service-hosted persona guides how it works. Its identity, conversation history and outstanding requests survive the CLI process. The **Secretariat** is the wider office behind it. It can coordinate other specialists, carry duties across panels and report decisions made by different people and agents.

Give the CLI a way to connect to the deployed server, continue a conversation and start a fresh one with the same Secretary. The server resolves the speaker and relevant work, loads the Secretary’s persona and skills, and uses the same live model path. Persist the conversation and links to work in Chthonios. Keep the speaker’s permissions and the analyst’s authorship intact.

**Try this conversation** once the Secretary is running. The replies illustrate the intended behaviour.

> **You** — Tell me when the next Orders ingest finishes and check which field Ledger reads.
>
> **Secretary** — I’ve asked the Ledger analyst to check the next ingest.

Close the CLI. Complete the ingest. Let the analyst run while the terminal is closed. Restart the agent server, reconnect and ask a follow-up.

> **You** — What did we find, and who checked it?
>
> **Secretary** — The Ledger analyst traced the order number to the field `orderNumber`. Here’s the mapping revision it used.
>
> **You** — What’s still outstanding?

The Secretary must recover the actual request, result and remaining work. If work is pending or failed, say so. The first delegation can use the same preconfigured analyst and assignment path as step 2. General commissioning can wait.

## Delivery order and cost

Choose a low-cost profile for routine work. OpenCode Go and Claude are examples of separately configured options. Changing providers should require no changes to the worker, persona or skills. Keep the Secretary’s identity and work across a model change. Record provider usage per attempt and keep the default test suite offline. Make paid runs deliberate and small.

Finish each step with a repeatable live demonstration and document the actual command, required configuration, observed result and limitations. Keep changes to the service, vocabulary and policy limited to concrete gaps that prevent the demonstration. Use the existing offline rehearsals to catch regressions.

After these demonstrations, repeat the relevant [Ledger checks](architecture.md#memory-and-continuity) against live services. Verify Chthonios restart recovery, conditional decisions and historical citations. Measure retrieval quality, latency and cost as histories grow towards millions of observations. Scheduling, general delegation and the wider Secretariat remain on the [Phase 3 roadmap](../../chthonios-context-agents/docs/chthonios-vision.md#the-agent-server).

# Phase 3.3f — Run a live agent and talk to the secretary

**18 December 2026.** The supervised analyst passed [both live Ledger checks](#live-results) through OpenCode Go. The triggered analyst has also run against live services. The [interactive CLI](secretary.md) has resumed a real conversation after a server restart.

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

The [triggered analyst demonstration](triggered-analyst.md) ran twice on 18 December 2026. A native Chthonios Event reached the listener, a worker used the released analyst persona and research skill, and a separate process retrieved a finding for each Statement revision. The first answer was `orderNumber` and the second was `invoiceReference`. An unrelated Event made zero model calls.

## 3. Talk to the secretary

People address [the secretary](secretary.md#voice-and-identity) through the CLI. This is the only public identity. Behind it, the Secretariat coordinates work. Delegation and authorship remain in the service records.

The [conversation runbook](secretary.md) covers the greeting hook, login, conversation recovery and live delegation. The operator can start a new conversation with the same appointment or continue by ID. A dedicated CLI token identifies the speaker. The Chthonios kit supplies the persona and briefing skill.

**Try this conversation** once the secretary is running. The replies illustrate the intended behaviour.

> **You** — Tell me when the next Orders ingest finishes and check which field Ledger reads.
>
> **the secretary** — I’ve arranged it. I’ll have the result here when you return.

Close the CLI. Complete the ingest. Let the analyst run while the terminal is closed. Restart the agent server, reconnect and ask a follow-up.

> **You** — What did we find, and who checked it?
>
> **the secretary** — I arranged the check. Ledger reads `orderNumber`. See revision 1 of the mapping.
>
> **You** — What’s still outstanding?

On return, the secretary must recover the actual request, result and remaining work. If work is pending or failed, say so. The first delegation can use the same preconfigured analyst and assignment path as step 2. General commissioning can wait.

## 4. Arrival and orientation

**3.3f.4 passed on 19 December 2026.** In a Chthonios context project, ask for [the secretary](secretary.md#call-on-demand) when you want to check in. The skill is `$chth-ctx-secretary`. The [greeting hook](secretary.md#greeting-hook) is optional.

Two fresh Codex sessions selected the skill implicitly. With no new work, `the secretary` returned “What would you like me to take care of?” With a shared context Event outstanding, `secretary` returned “Still open · Review the sample release notes”. The resumed conversation also showed the request on `/status`. After closure the project greeting returned and the global check stayed silent. The headless checks needed a temporary permission profile allowing loopback access and writes to the local greeting memory.

The [directory rehearsal](secretary.md#directory-sign-in) separately verified a real Chthonios development login through `/user/me`. It surfaced a shared request, omitted another person's request and recognised closure. No agent model was invoked. Deployment still uses one authorised speaker per listener. Directory mode requires a current user-service access token.

## 5. Commission a check in ordinary language

**3.3f.5 passed on 19 December 2026.** The [live conversation](secretary.md#natural-commissioning) clarified an ambiguous request, respected a refusal and recorded a later direct instruction. One native ingest Event triggered one check with the terminal closed. The CLI recovered `invoiceReference` from revision 1.

The listener supports one configured task. It checks the current wording alongside the model's decision before recording a duty. Each conversation turn can incur a model charge. The greeting and status commands remain free of model calls. Multiple concurrent assignments are the next step.

## Container and network

The listener also runs [as a container](container.md). It is meant for a protected network inside one host or Kubernetes namespace. **Later:** validate server keys between Chthonios, eval and this server.

## Delivery order and cost

Choose a low-cost profile for routine work. OpenCode Go and Claude are examples of separately configured options. Changing providers should require no changes to the worker, persona or skills. Keep the secretary’s identity and work across a model change. Record provider usage per attempt and keep the default test suite offline. Make paid runs deliberate and small.

Finish each step with a repeatable live demonstration and document the actual command, required configuration, observed result and limitations. Keep changes to the service, vocabulary and policy limited to concrete gaps that prevent the demonstration. Use the existing offline rehearsals to catch regressions.

After these demonstrations, repeat the relevant [Ledger checks](architecture.md#memory-and-continuity) against live services. Verify Chthonios restart recovery, conditional decisions and historical citations. Measure retrieval quality, latency and cost as histories grow towards millions of observations. Scheduling, general delegation and the wider Secretariat remain on the [Phase 3 roadmap](../../chthonios-context-agents/docs/chthonios-vision.md#the-agent-server).

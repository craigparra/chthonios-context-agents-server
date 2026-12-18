# Phase 3.3f — Run a live agent and talk to the Secretary

**Next work · 18 December 2026.** Start with a live AI SDK call. Then connect it to a real Chthonios event and give the person at the terminal a persistent Secretary. This is the delivery plan. The [existing prototype](../README.md) still supplies its model replies and service records from tests.

The first useful demonstration should answer a question someone actually has. After an ingest, **which field does Ledger read, and where is the evidence?** Change the source, run it again and get an answer grounded in the new revision.

## 1. Make the first live call

[3.3f.1 implementation plan](superpowers/plans/2026-12-18-first-live-agent.md) · One command, one supervised worker, one live generation.

When the current Context work finishes, start here. A provider key and a small input are enough to try the model independently of further vocabulary work.

- Give the agent server a runnable entry point with an explicit live mode. Wire a real provider into [modelAdapter](../src/execution/model.ts) and its AI SDK `generateText` call. Use the existing decision parser and worker loop. Select a provider and model by profile. Keep provider-specific setup in the parent process. OpenCode Go is the first proposed example. Confirm the configured model ID, provider interface and response format against an actual request.
- Supply the key to the server process at runtime. Keep provider credentials separate from Chthonios credentials. Keep both out of prompts, resource bodies, CLI history and logs.
- Give the worker a fresh, harmless input and a question. Print the validated answer, attempt ID, provider and model, elapsed time and reported token usage. Mark unavailable usage as unknown. Show a useful failure for a missing key, incompatible response or timeout. Never substitute a scripted reply or silently retry on a more expensive model.

**Show it working.** Run the command from a terminal, change the question and see the provider answer again. Record the commands and redacted output in the runbook. A direct provider probe helps diagnose configuration. The demonstration must go through the agent server’s AI SDK path.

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

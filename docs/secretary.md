# Talk to the secretary

## Voice and identity

**The only public name is “the secretary”.** Always use the definite article and lower case, including in speaker labels, introductions, help and resumed conversations. There is no personal name, title or visible appointment number.

The person at the terminal has a single point of contact. Speak in the first person. Take responsibility for the outcome, keep delegation private and never introduce the people, roles or machinery behind it. Preserve authorship in the service records. If asked who checked something, own the arrangement and offer the evidence without claiming to have performed the work personally.

The voice has quiet strength, a little mystery and effortless charm. Let that come through in timing, restraint and a useful detail remembered. Appear briefly, do the work, leave room for the person. Never make uncertainty mysterious. If something failed or remains open, say so plainly.

> **the secretary** › Hi, I’m the secretary. What would you like me to take care of?
>
> **You** › Who checked the Ledger mapping?
>
> **the secretary** › I arranged the check. Ledger reads `orderNumber`. You’ll find it in revision 1.

## Call on demand

In a Codex session with the [local skill](../.agents/skills/chth-secretary/SKILL.md), send `secretary` on its own. You can also use `the secretary`, `doll`, `lee`, `dream`, `Ms. Holloway` or `Mr. Holloway`. Case and the period after Ms or Mr are optional. These shortcuts stay local. Only the authenticated identity and recorded work shape the response.

> **the secretary** › What would you like me to take care of?

Codex chooses skills for plain text. Select `$chth-secretary` explicitly if a cue goes unrecognised. The skill uses a private launcher at `~/.chthonios/agents/bin/secretary` if present. With the environment below configured, the equivalent command from this checkout is `npm run --silent secretary -- --call secretary`. It checks for work without generating a model turn or opening a conversation.

*Prefer a greeting on arrival?* You can [install and trust a session hook](#codex-session-start) in a chosen project.

## Connect

Use Node 24 and `npm ci`. For a running server, set `AGENT_URL` to its trusted origin (default `http://127.0.0.1:19101`) and supply the operator-issued `SECRETARY_TOKEN` to the CLI. The provider key stays with the server.

```zsh
read -rs 'SECRETARY_TOKEN?Token for the secretary: ' && export SECRETARY_TOKEN
echo
npm run --silent secretary
```

The first visit greets the verified speaker. Plain messages call the model once. Only `/delegate` initiates the configured check. Use public examples only. Conversation text and work are stored on Chthonios and the model receives the current message, up to three recent exchanges and the relevant work snapshot.

| Command | Effect |
| --- | --- |
| `npm run --silent secretary -- --hello` | Check for an introduction or changed work without opening a conversation or invoking a model. |
| `npm run --silent secretary` | Continue the last local conversation or start one on the first visit. |
| `npm run --silent secretary -- --new` or `/new` | Start with empty history with the same appointment. The assignment remains visible. |
| `npm run --silent secretary -- --resume UUID` | Recover a conversation by ID, including from another terminal. |
| `/delegate MESSAGE` | Record a request and arm the one configured Ledger assignment. |
| `/id` | Show the conversation ID for use in another terminal. |
| `/status` | Read the stored state and evidence without a model call. |
| `/quit` | Disconnect. The server continues to receive Events. |

### Greeting hook

An interactive connection checks identity and work before opening the conversation. A host CLI can run the hook once per session start and display nonempty stdout. Pass the scope of the installation. A home-wide installation stays global even when the terminal opens inside a repository.

```sh
npm run --silent secretary -- --hello --scope project
```

On the first visit, the secretary introduces itself and reports any work or asks what the person has in mind. After that, arrival depends on where the person invited the secretary to stay.

| Installation | On return |
| --- | --- |
| Repository (`--scope project`) | Report pending or failed work, or a newly completed check. Otherwise offer a brief opening for a new intent, even if the previous visit was quiet. |
| Home (`--scope global` or plain `--hello`) | Report changes once. Stay silent when nothing has changed. |

> **the secretary** › Hi Craig. Unless you have something in mind, I’ll take my leave.

The invitation leaves the terminal free. It costs no model tokens, waits for no reply and creates no intent or conversation. Open the conversation to respond. The hook runs on arrival only.

Unknown callers get a sign-in prompt. The server maps the dedicated token to one configured speaker. A name typed in chat grants no access. There is no SSO integration yet.

The CLI stores only the last conversation ID and notification markers under `~/.chthonios/agents/secretary/`, keyed by server origin, appointment and speaker. The identity, requests, replies, linked assignment and findings live in Chthonios. Notices appear on the next check. There is no background notification daemon.

### Codex session start

The [adapter](../src/live/session-start.ts) accepts a Codex SessionStart event on stdin. Register it in the trusted project's `.codex/hooks.json` with the following group under `hooks.SessionStart`, preserving any existing groups. Replace both paths with absolute paths. Supply `SECRETARY_TOKEN` and the trusted `AGENT_URL` through the local environment or a private launcher. Keep credentials out of the checkout.

```json
{
  "matcher": "^(startup|resume)$",
  "hooks": [{
    "type": "command",
    "command": "/path/to/node /path/to/chthonios-agent-server/src/live/session-start.ts project",
    "timeout": 4
  }]
}
```

Launch Codex in that project, open `/hooks` and check the **Project** entry for `SessionStart`. Review the command and trust it if it matches your installation. Start a fresh session there. A [Codex system message](https://developers.openai.com/codex/hooks/) displays the greeting. The adapter ignores compaction, returns quietly if the listener is offline and stops waiting after 2.5 seconds. It never forwards the host transcript or injects work records into model instructions.

For now an intent is a recorded Ledger request. The server uses the speaker's Chthonios connection to list Events with `where=reason=LedgerRequested` in the configured namespace. It checks the speaker, appointment and original conversation before offering one earlier pending or failed request. Use `--resume` with the supplied conversation ID. An incomplete list, including more than 16 requests, yields an unavailable notice. The hook never commissions work.

## Repeat the live demonstration

Use the [triggered analyst prerequisites](triggered-analyst.md#repeat-the-demonstration), including local Chthonios with the kit at port 8080, the adjacent toolkit with dependencies installed, the Knative-enabled Chthonios jar, Java 25 and a [routine model profile](live-agents.md#configure-a-profile). Use an isolated local service with trusted demo data. The commands publish the demo items if absent, create a global publication policy on a disposable publisher at port 18080, and write public records in `ledger-secretary-demo`. Use a dedicated publisher and keep the same terminal environment for this rehearsal.

```sh
node examples/ledger/release.mjs --secretary
node examples/ledger/release.mjs --release --secretary
export LEDGER_SPEAKER=operator
export AGENT_SENDER_TOKEN="$(openssl rand -hex 32)"
export SECRETARY_TOKEN="$(openssl rand -hex 32)"
work="$(mktemp -d)"
sh examples/ledger/publisher.sh "$PWD"/../chthonios/deployment-all/target/*-exec.jar &
publisher_pid=$!
```

Wait for the publisher to accept requests. Then prepare a new assignment and start the agent server.

```sh
node examples/ledger/demo.mjs setup --secretary
node examples/ledger/demo.mjs prepare "$work/job.json" orderNumber --secretary
node src/live/server.ts "$work/job.json" &
server_pid=$!
```

Wait for the listener URL. The health state begins at `unassigned`. A foreground server can also use `npm start -- "$work/job.json"`. The server uses separate bearer tokens for Events and conversation access. For protected deployments, configure `CHTHONIOS_SPEAKER_AUTHORIZATION` with the speaker's scoped service credential. The chat client uses that grant for its service operations, independently of the analyst's `CHTHONIOS_AUTHORIZATION`. Without such credentials the example relies on the local service allowing those operations anonymously.

The next steps can incur four model charges. The first CLI exits before the ingest completes.

```sh
npm run --silent secretary -- --hello
npm run --silent secretary -- --hello
printf '%s\n' '/delegate Tell me when the next Orders ingest finishes and check which field Ledger reads.' '/quit' |
  npm run --silent secretary -- --new
curl -fsS http://127.0.0.1:19101/health
node examples/ledger/demo.mjs complete "$work/job.json" --secretary
```

Wait for `AnalystCompleted` from `/health`. Retrieve the result, restart the agent server with the same settings and reconnect once the listener is ready.

```sh
node examples/ledger/demo.mjs result "$work/job.json" --secretary
kill "$server_pid"
wait "$server_pid"
node src/live/server.ts "$work/job.json" &
server_pid=$!
```

```sh
npm run --silent secretary -- --hello
printf '%s\n' 'What did we find, and who checked it?' "What's still outstanding?" '/quit' |
  npm run --silent secretary
kill "$server_pid" "$publisher_pid"
```

The server stores one `SecretaryAppointed` Event per demo namespace. `ConversationStarted` and numbered `SecretaryTurn` Events preserve each exchange. A `LedgerRequested` Event identifies the speaker, conversation, actual request and assigned occurrence. The server verifies this record before arming the subscription and checks the analyst's Event, author and Statement revision before reporting completion. `AnalystFailed` shows the failure stage. A missing result remains pending. Check `/health` for delivery or write-back problems. A failed reply leaves the recorded duty in place.

Use one server writer, one speaker and one preconfigured assignment. Start a new conversation after 32 turns or for a newly configured assignment. Only the assignment pinned at conversation creation is available in that conversation. There is no general intent search, cross-user delegation or replay of missed Events.

## Observed on 18 December 2026

The first visit prompted for an intent. The next check printed nothing. Neither generated a model request.

The server loaded `ledger-demo-secretary-9f03cd649c68` and `ledger-demo-briefing-9a814ce04957`. A native ingest Event reached the analyst while the CLI was closed. After restart, conversation `be06699d…` and the original appointment resumed. The CLI reported `orderNumber`, cited `ledger-mapping` revision 1 and confirmed no work remained on this assignment. A further reconnect with the publisher stopped retrieved all three exchanges and the original finding.

| DeepSeek V4.1 Flash call | Attempt prefix | Elapsed | Input / output tokens |
| --- | --- | ---: | ---: |
| the secretary records the request | `cee50edd` | 2,948 ms | 1,044 / 281 |
| Ledger analyst checks the Statement | `9c959e3e` | 1,518 ms | 732 / 119 |
| the secretary identifies the finding and author | `8bb2048b` | 3,156 ms | 1,223 / 211 |
| the secretary reports outstanding work | `b7913f4d` | 3,498 ms | 1,259 / 321 |


## Voice revision

The subsequent releases `ledger-demo-secretary-6e3ef3948788` and `ledger-demo-briefing-4a0350967a99` implement the voice above. The server excludes internal attribution from conversation work summaries and suppresses older replies that identify internal roles. The original records remain intact. A fresh greeting and a resumed finding were checked against these releases. The four paid calls above preceded this revision.

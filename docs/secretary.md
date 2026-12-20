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

In a Codex session with the [local skill](../.agents/skills/chth-ctx-secretary/SKILL.md), send `secretary` or `the secretary` on its own. The cue stays local. Only the authenticated identity and recorded work shape the response.

> **the secretary** › What would you like me to take care of?

Codex chooses skills for plain text. Select `$chth-ctx-secretary` explicitly if a cue goes unrecognised. The skill uses a private launcher at `~/.chthonios/agents/bin/secretary` if present. With the environment below configured, the equivalent command from this checkout is `npm run --silent secretary -- --call secretary`. It checks for work without generating a model turn or opening a conversation.

*Prefer a greeting on arrival?* You can [install and trust a session hook](#codex-session-start) in a chosen project.

## Connect

Use Node 24 and `npm ci`. For a running server, set `AGENT_URL` to its trusted origin (default `http://127.0.0.1:19101`). Set `SECRETARY_TOKEN` in the CLI to the dedicated demo credential or the directory access token described below. The provider key stays with the server.

```zsh
read -rs 'SECRETARY_TOKEN?Token for the secretary: ' && export SECRETARY_TOKEN
echo
npm run --silent secretary
```

The first visit greets the verified speaker. Plain messages call the model once and can initiate one configured Ledger check. Use public examples only. Conversation text and work are stored on Chthonios and the model receives the current message, up to three recent exchanges and the relevant work snapshot.

| Command | Effect |
| --- | --- |
| `npm run --silent secretary -- --hello` | Check for an introduction or changed work without opening a conversation or invoking a model. |
| `npm run --silent secretary` | Continue the last local conversation or start one on the first visit. |
| `npm run --silent secretary -- --new` or `/new` | Start with empty history with the same appointment. The assignment remains visible. |
| `npm run --silent secretary -- --resume UUID` | Recover a conversation by ID, including from another terminal. |
| `npm run --silent secretary -- --message` | Send one line from stdin to the current conversation and print only the latest answer. |
| `/delegate MESSAGE` | Explicitly arm the configured Ledger assignment. Retained for older clients and scripts. |
| `/id` | Show the conversation ID for use in another terminal. |
| `/status` | Read the stored state and evidence without a model call. |
| `/quit` | Disconnect. The server continues to receive Events. |

## Natural commissioning

On 19 December 2026 the following conversation ran against the released briefing `ledger-demo-briefing-d8a90fe64e1e`. Both the question and the refusal left the listener unassigned.

> **You** › Keep an eye on Ledger.
>
> **the secretary** › Shall I check which field Ledger reads after the next Orders ingest?
>
> **You** › No thanks.
>
> **the secretary** › I’ll leave it there.
>
> **You** › After the next Orders ingest, check which field Ledger reads.
>
> **the secretary** › I’ve arranged the check. I’m waiting for the result.

The listener wrote one verified request. With the terminal closed, a native ingest Event triggered one check. On return the recorded answer was `invoiceReference` in `ledger-mapping`, revision 1. DeepSeek V4.1 Flash used four calls in total.

| Turn | Attempt prefix | Input / output tokens |
| --- | --- | --- |
| Clarification | `7bbcc980` | 1,204 / 220 |
| Refusal | `479693f2` | 1,231 / 195 |
| Direct instruction | `ecbe8dc8` | 1,268 / 203 |
| Triggered check | `8b3d85c9` | 740 / 152 |

The server checks the model's choice against the current message and the configured check. State the field check and the Orders ingest in the same request. Less familiar wording may need clarification. A direct yes to the immediately preceding clarification can accept it after reconnecting to that same conversation. A refusal or another message ends the offer. Declining a proposal leaves existing work unchanged. The demo cannot cancel an accepted check or schedule another occurrence on the same assignment.

For an addressed follow-up in Codex, the skill passes a single public message through stdin. The equivalent terminal command is

```sh
printf '%s\n' 'After the next Orders ingest, check which field Ledger reads.' |
  npm run --silent secretary -- --message
```

This can incur one charge now and one when the Event arrives. Only the latest answer is printed. If delivery is uncertain, reconnect and use `/status` before trying again.

One-line requests keep their own conversation per Codex thread. In a terminal outside Codex, use the interactive CLI or set a distinct `SECRETARY_SESSION` per conversation. A terminal session ID is used when available. With no stable session ID, each one-line request starts afresh. Use `--message --new` to start over. A conversation has room for 32 turns. If there is no room for a follow-up, the secretary suggests a new conversation instead of asking a question you cannot answer.

### Directory sign-in

The listener serves one configured person. To use an existing Chthonios login, set `directory` to a trusted, single-realm [user service](../../chthonios/docs/api-user.md) origin and `speaker` to that person's exact directory subject. For example, the development server's `secretary` settings can be

```json
{
  "speaker": "chthonios",
  "directory": "http://127.0.0.1:8080",
  "persona": "ledger-demo-secretary",
  "skill": "ledger-demo-briefing"
}
```

Plain HTTP is accepted for a directory on a [protected network](container.md#network). Use HTTPS elsewhere. Supply the CLI with a current bearer token scoped to `user:self` for the user service alone. The listener checks `GET /user/me` on every request and accepts only a fresh person profile matching `speaker`. It refuses a different subject or an expired login. It never falls back to a demo key. An unavailable or stale directory returns HTTP 503. Renew credentials through your login provider. The CLI does not collect passwords or start a browser sign-in.

The user token goes only to the listener and its configured directory. The listener reads work with its separately configured `CHTHONIOS_SPEAKER_AUTHORIZATION`. Restrict that connection to the person's context namespace. Omitting `directory` keeps the original dedicated demo token mode.

To repeat the [live orientation rehearsal](../examples/ledger/arrival.mjs), use the local service at port 8080 with the Ledger demo releases installed. Export a development person's `user:self` token as `SECRETARY_TOKEN`. Set `ARRIVAL_DIRECTORY` if the development directory runs on another loopback port. Run `node examples/ledger/arrival.mjs`. It creates a fresh namespace with public demo Events, starts a temporary listener and checks the shared request, the other person's request, closure and quiet return. It makes no model calls. Demo records remain for inspection.

### Open context work

The context application records an opening and a closure as separate native Events. The pair shares one occurrence ID. For example, the following opening lets two people see the same work.

```yaml
apiVersion: iac.chthonios.org/v1
kind: Event
metadata:
  namespace: context-example
  name: open-release
  annotations:
    context.chthonios.org/protocol: "1"
    context.chthonios.org/process: intent
    context.chthonios.org/transition: opened
    context.chthonios.org/intent: release
    context.chthonios.org/participants: [craig, editor]
spec:
  time: 1797638400000
  type: Normal
  reason: IntentOpened
  note: Review the release notes
  context: {}
```

To close it, create `closed-release` with the same intent ID, a new time, transition `closed` and reason `IntentClosed`. Use a fresh ID for a later occurrence. Treat the opening note as a short public title, up to 160 characters. Only trusted producers should write these records.

On arrival the listener checks the configured namespace for matching context Events. It returns one open item involving the verified speaker. A matching closure removes it from the next check. The CLI keeps a digest locally and refreshes the item on `/status`. No participant lists or titles go into the greeting memory. The check does not start a conversation or submit the title to the agent server's model.

Earlier Ledger requests remain separate. The listener checks the speaker, appointment and original conversation before offering one earlier pending or failed check. Use `--resume` with the supplied conversation ID. Each indexed search reads at most four pages of 32 Events per reason. Incomplete reads produce an unavailable notice so a failed check never looks like a free agenda.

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

Unknown callers get a sign-in prompt. A name typed in chat grants no access.

The CLI stores only the last conversation ID and notification markers under `~/.chthonios/agents/secretary/`, keyed by server origin, appointment and speaker. The identity, requests, replies, linked assignment and findings live in Chthonios. Notices appear on the next check. There is no background notification daemon.

### Codex session start

The [adapter](../src/live/session-start.ts) accepts a Codex SessionStart event on stdin. Register it in the trusted project's `.codex/hooks.json` with the following group under `hooks.SessionStart`, preserving any existing groups. Replace both paths with absolute paths. Supply `SECRETARY_TOKEN` and the trusted `AGENT_URL` through the local environment or a private launcher. Keep credentials out of the checkout.

```json
{
  "matcher": "^(startup|resume)$",
  "hooks": [{
    "type": "command",
    "command": "/path/to/node /path/to/chthonios-context-agents-server/src/live/session-start.ts project",
    "timeout": 4
  }]
}
```

Launch Codex in that project, open `/hooks` and check the **Project** entry for `SessionStart`. Review the command and trust it if it matches your installation. Start a fresh session there. A [Codex system message](https://developers.openai.com/codex/hooks/) displays the greeting. The adapter ignores compaction, returns quietly if the listener is offline and stops waiting after 2.5 seconds. It never forwards the host transcript or injects work records into model instructions.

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
printf '%s\n' 'After the next Orders ingest, check which field Ledger reads.' '/quit' |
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

Use one server writer, one speaker and one preconfigured assignment. Start a new conversation after 32 turns or for a newly configured assignment. Only the assignment pinned at conversation creation is available for delegation in that conversation. The listener can surface other open context work. Cross-user delegation and replay of missed Events remain outside this demo.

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

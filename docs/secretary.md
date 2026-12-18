# Talk to the Secretary

The **Secretary** is the standing contact for a person at the terminal. The **Secretariat** is the wider office it represents. The first live conversation delegates one specific job to the Ledger analyst. The analyst signs its own finding.

## Connect

Use Node 24 and `npm ci`. For a running server, set `AGENT_URL` to its trusted origin (default `http://127.0.0.1:19101`) and supply the operator-issued `SECRETARY_TOKEN` to the CLI. The provider key stays with the server.

```zsh
read -rs 'SECRETARY_TOKEN?Secretary token: ' && export SECRETARY_TOKEN
echo
npm run --silent secretary
```

The first visit greets the verified speaker. Plain messages call the model once. Only `/delegate` requests analyst work. Use public examples only. Conversation text and work are stored on Chthonios and the model receives the current message, up to three recent exchanges and the relevant work snapshot.

| Command | Effect |
| --- | --- |
| `npm run --silent secretary -- --hello` | Check for an introduction or changed work without opening a conversation or invoking a model. |
| `npm run --silent secretary` | Continue the last local conversation or start one on the first visit. |
| `npm run --silent secretary -- --new` or `/new` | Start with empty history under the same Secretary. The assignment remains visible. |
| `npm run --silent secretary -- --resume UUID` | Recover a conversation by ID, including from another terminal. |
| `/delegate MESSAGE` | Record a request and arm the one configured Ledger assignment. |
| `/status` | Read the stored state and analyst citation without a model call. |
| `/quit` | Disconnect. The server continues to receive Events. |

### Greeting hook

An interactive connection checks identity and work before opening the conversation. A host CLI can also run the following once at session start and display nonempty stdout.

```sh
npm run --silent secretary -- --hello
```

A new speaker receives an introduction and a question about what they want to do. A repeat check stays silent until the configured work changes. Unknown callers get a sign-in prompt. The server maps the dedicated token to one configured speaker. A name typed in chat grants no access. This demo has no SSO integration or automatic discovery of other intents. No shell or host hooks are installed.

The CLI stores only the last conversation ID and notification marker under `~/.chthonios/agents/secretary/`, keyed by server origin, appointment and speaker. The identity, requests, replies, linked assignment and analyst findings live in Chthonios. Notices appear on the next check. There is no background notification daemon.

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

The server stores one `SecretaryAppointed` Event per demo namespace. `ConversationStarted` and numbered `SecretaryTurn` Events preserve each exchange. A `LedgerRequested` Event identifies the speaker, conversation, actual request and assigned occurrence. The server verifies this record before arming the subscription and checks the analyst's Event, author and Statement revision before reporting completion. `AnalystFailed` shows the failure stage. A missing result remains pending. Check `/health` for delivery or write-back problems. A failed Secretary reply leaves the recorded duty in place.

Use one server writer, one speaker and one preconfigured assignment. Start a new conversation after 32 turns or for a newly configured assignment. Only the assignment pinned at conversation creation is available in that conversation. There is no general intent search, cross-user delegation or replay of missed Events.

## Observed on 18 December 2026

The first check printed “Hi craig, I’m the Secretary. I represent the Secretariat.” It then asked “What would you like me to do?” The next check printed nothing. Neither generated a model request.

The server loaded `ledger-demo-secretary-9f03cd649c68` and `ledger-demo-briefing-9a814ce04957`. A native ingest Event reached the analyst while the CLI was closed. After restart, conversation `be06699d…` and Secretary `7bfab6b0…` resumed. The CLI reported that the Ledger analyst had found `orderNumber`, cited `ledger-mapping` revision 1 and confirmed no work remained on this assignment. A further reconnect with the publisher stopped retrieved all three exchanges and the original analyst attempt.

| DeepSeek V4.1 Flash call | Attempt prefix | Elapsed | Input / output tokens |
| --- | --- | ---: | ---: |
| Secretary records the request | `cee50edd` | 2,948 ms | 1,044 / 281 |
| Ledger analyst checks the Statement | `9c959e3e` | 1,518 ms | 732 / 119 |
| Secretary identifies the finding and author | `8bb2048b` | 3,156 ms | 1,223 / 211 |
| Secretary reports outstanding work | `b7913f4d` | 3,498 ms | 1,259 / 321 |

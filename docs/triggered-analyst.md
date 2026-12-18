# Run a Ledger analyst from an ingest Event

On 18 December 2026 two native Chthonios Event publications each resumed a waiting assignment. The server loaded `ledger-demo-analyst-e2cee1b3456c` and `ledger-demo-research-7b8930b3ade7` from the kit at startup. A supervised worker answered through `deepseek-v4.1-flash` on OpenCode Go. A separate process retrieved the following findings from the `ledger-trigger-demo` namespace.

| Ingest Event | Attempt | Cited Statement revision | Answer | Model and worker time | Input / output tokens |
| --- | --- | --- | --- | ---: | ---: |
| `ingest-22833e35-e5bb-4dff-a40f-f74bb93facbe` | `e57f76fa-5a2f-4d47-9ff1-054d2522e40e` | `ledger-mapping` 1 | `orderNumber` | 2,151 ms | 732 / 175 |
| `ingest-fdc54277-c471-41d8-a1f7-b2be68261fe2` | `2c9ecbea-3642-4ba2-8654-82990efd274e` | `ledger-mapping` 2 | `invoiceReference` | 1,927 ms | 739 / 132 |

An authenticated but unrelated transition received an empty 202 and left the model attempt count at zero. Reposting the first completed Event incremented the duplicate count and left the attempt count at one.

## Scope

This is a single-process, public-data demonstration. Run one listener per assignment. The [settings](../examples/ledger/agent.json) bind the subscription to one Event name, namespace, sender, Statement and revision. The operator supplies these bindings locally. The server compiles a temporary analyst's `resume` subscription with the existing dispatch matcher. It uses the one-turn live runner and a fixed, parent-side Statement read. It does not implement the prototype's general commissioning service, distributed locking, kit dependency loading or replay.

A cold start resolves the released PersonaProfile and Skill through their Version records. The [reader](../src/live/chthonios.ts) checks item identity, version hash, manifest and document digest. Only single-file releases with the standard main filenames are accepted. Restart to load new releases. The parent sends the public persona, skill and pinned evidence to the configured provider. Use trusted kit releases and public Statements only.

The listener authenticates binary CloudEvents and returns an empty 202 before the service reads or generation. It checks the committed Event and reads the assigned Statement's verbatim evidence. A valid answer must cite that exact Statement revision. The worker has an empty environment, no open-ended tools and one bounded generation. The service writes a separate `AnalystCompleted` or `AnalystFailed` Event. A restart checks for the existing result. A crash between generation and write-back can lose the result.

## Repeat the demonstration

Use Node 24. Run `npm ci` in this checkout and [configure the routine profile](live-agents.md#configure-a-profile). Start with a local Context service at `http://127.0.0.1:8080/iac` with the context and kit vocabularies installed. The setup commands assume local permission to create the demonstration resources. Use a dedicated demo namespace. Repeating the exercise updates its mapping Statement.

The one-time kit setup uses the adjacent `chthonios-context-agents` checkout with its dependencies installed. The second command publishes and releases the two new items. Existing differing releases are rejected. The running server is independent of both adjacent checkouts.

```sh
node examples/ledger/release.mjs
node examples/ledger/release.mjs --release
```

The demonstration uses a **second, isolated Chthonios instance** for native publication. The setup creates a global publication policy on port 18080. Reserve that port for this disposable instance. The publisher needs Java 25 and the adjacent Chthonios deployment jar with Knative support. Run the following in one shell. The generated sender token is separate from the provider key.

```sh
export AGENT_SENDER_TOKEN="$(openssl rand -hex 32)"
work="$(mktemp -d)"
sh examples/ledger/publisher.sh "$PWD"/../chthonios/deployment-all/target/*-exec.jar &
publisher_pid=$!
```

Wait for the publisher's [destination collection](http://127.0.0.1:18080/iac/namespaces/default/CloudEventDestination?apiVersion=iac.chthonios.org/v1) to respond. Run setup once per publisher. Allow the publication configuration to refresh before completing the first ingest.

```sh
node examples/ledger/demo.mjs setup
node examples/ledger/demo.mjs prepare "$work/one.json" orderNumber
node src/live/server.ts "$work/one.json" &
analyst_pid=$!
```

The equivalent foreground command is `npm start -- "$work/one.json"`. Wait for the listener URL and both release versions. Check the unrelated transition first. The following `complete` command writes an actual Event on the publisher and can incur one model charge. The demo creates a small public corpus directly through IAC and verifies the Statement before creating the Event.

```sh
curl -fsS http://127.0.0.1:19101/health
node examples/ledger/demo.mjs unrelated "$work/one.json"
curl -fsS http://127.0.0.1:19101/health
node examples/ledger/demo.mjs complete "$work/one.json"
```

Wait for `GET /health` to report `AnalystCompleted`. Inspect `AnalystFailed` records for the failure stage. A `write-failed` state means the server could not confirm storage. A direct authenticated diagnostic POST is available with `demo.mjs direct "$work/one.json"` after the Event exists. It can cause a charge if the original publication was dropped and the assignment is still waiting.

```sh
node examples/ledger/demo.mjs result "$work/one.json"
kill "$analyst_pid"
wait "$analyst_pid"
node examples/ledger/demo.mjs prepare "$work/two.json" invoiceReference
node src/live/server.ts "$work/two.json" &
analyst_pid=$!
```

Once the new listener reports `waiting`, repeat `complete` and `result` with `"$work/two.json"`. Compare the two citations and answers. Stop the demonstration processes with `kill "$analyst_pid" "$publisher_pid"`. The publisher's in-memory Event store lasts for the life of that JVM. The kit, Statements and result Events live on the Context service.

## Look up a stored result

With the recorded example IDs, either of these reads finds the second result without an agent or a provider key.

```sh
base=http://127.0.0.1:8080/iac/namespaces/ledger-trigger-demo/Event
curl -fsS "$base/result-ingest-fdc54277-c471-41d8-a1f7-b2be68261fe2?apiVersion=iac.chthonios.org/v1"
curl -fsS "$base?apiVersion=iac.chthonios.org/v1&labelSelector=attempt%3D2c9ecbea-3642-4ba2-8654-82990efd274e"
```

## Use one Chthonios instance

Omit `publisher` from the assignment file to verify events against `base`. Configure the native producer source, connection, sender authorization and a policy and binding restricted to the intended namespace and Event creates. See [the Chthonios deployment procedure](../../chthonios/docs/iac/knative.md). The server accepts optional complete Authorization header values in `CHTHONIOS_AUTHORIZATION` for the data service and `CHTHONIOS_PUBLISHER_AUTHORIZATION` for a separate publisher.

The core primer skips an existing database once the root Cryptograph exists. The three publication kinds require their API group entries, seven schemas and three aliases as well as a running build with the controllers. Preserve local additions when migrating. Restarting alone cannot install missing primer records. The demo setup script is exclusively for the split deployment.

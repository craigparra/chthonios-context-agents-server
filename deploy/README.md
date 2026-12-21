# Run the whole stack

Chthonios, eval and the agents server, with the [routes](routes.yaml) for every [task](../docs/named-tasks.md#what-makes-a-task) ready to request.

```text
your CLI session ──> Chthonios :18080 ──> agents
                           │        ──> eval
                     only this port is published, on 127.0.0.1
```

> **Development only.** The `standalone` profile has public passwords and no roles. Data is kept in a Docker volume until you [remove it](#remove).

You need Docker, Node.js 24, the [`chthonios-context-agents`](../../chthonios-context-agents/README.md) and [`chthonios-context`](../../chthonios-context/README.md) checkouts beside this one, and an OpenCode key. Run these from the root of this repository.

## 1. Start

The published images don't run routes yet, so build the agents server here. Its image holds the toolkit packed in [`vendor/`](../vendor).

```sh
docker build -t chthonios/context-agents-server:local .
export AGENTS_TAG=local
export AGENT_SENDER_TOKEN=$(openssl rand -hex 32)
read -rs 'OPENCODE_API_KEY?OpenCode key: ' && export OPENCODE_API_KEY
docker compose -f deploy/compose.yml up -d
```

## 2. Prepare the server

Loading the pack takes about two minutes.

The routes need the pack's `agent` vocabulary, which no published pack has yet. Install the pack from the checkout:

```sh
(cd ../chthonios-context/installer && npm run bundle)
node ../chthonios-context/installer/bin/chthonios-context.js install --server http://localhost:18080/iac --eval standalone
node deploy/setup.mjs
```

`setup.mjs` creates the namespaces, two Statements, and the policy that sends new Events in `context-requests` to the agents server. It applies [`routes.yaml`](routes.yaml) each time it runs. The agents server's [`config/kit-mcp.json`](config/kit-mcp.json) points the toolkit at Chthonios on the private network.

## 3. Release the tasks

Seed the packaged skills, then publish each persona and its task. Each `publish` prints a version. Release that version.

```sh
export CHTHONIOS_MCP_CONFIG="$PWD/deploy/mcp.json"
kit() { node ../chthonios-context-agents/bin/cli.js kit "$@"; }
kit publish
kit publish examples/ledger/analyst --name ledger-analyst --type PersonaProfile --change "First version"
kit release ledger-analyst-<hash> --reason "Reviewed"
kit publish examples/tasks/ledger-field --name task-ledger-field --requires PersonaProfile/ledger-analyst --change "First version"
kit release task-ledger-field-<hash> --reason "Reviewed"
kit publish examples/tasks/evidence-checker --name evidence-checker --type PersonaProfile --change "First version"
kit release evidence-checker-<hash> --reason "Reviewed"
kit publish examples/tasks/evidence-check --name task-evidence-check --requires PersonaProfile/evidence-checker --change "First version"
kit release task-evidence-check-<hash> --reason "Reviewed"
kit publish examples/tasks/completeness-checker --name completeness-checker --type PersonaProfile --change "First version"
kit release completeness-checker-<hash> --reason "Reviewed"
kit publish examples/tasks/completeness-check --name task-completeness-check --requires PersonaProfile/completeness-checker --change "First version"
kit release task-completeness-check-<hash> --reason "Reviewed"
```

## 4. Ask the secretary

In the same terminal, so that your session uses [this stack's profile](mcp.json) and not your usual one:

```sh
cd ../chthonios-context-agents && npm run dev:skills
claude
```

> Secretary, please check which field Ledger reads.

> Secretary, does the evidence for `ledger-fields` hold up?

> Secretary, check the corpus `context-bench-supplier-handbook-r4`.

A check of a corpus needs the corpus loaded and indexed, as `chth-ctx-ingest` leaves it. It writes one request for each claim and unit to judge, makes three paid model calls for each, and ends in a summary. `ledger-field` makes one call, and `evidence-check` three. [The secretary](../../chthonios-context-agents/docs/secretary.md) explains signing in and adding tasks.

## Change the settings

| Variable | Default |
| --- | --- |
| `CHTHONIOS_PORT` | `18080`. Change `mcp.json` to match |
| `CHTHONIOS_TAG`, `AGENTS_TAG` | `unstable` |
| `EVAL_TAG` | `0.1.7` |

[`config/`](config) holds the [task settings](../docs/named-tasks.md#configure) and [model profiles](../docs/live-agents.md#configure-a-profile). Tasks may read any namespace. To limit them, list the namespaces in `corpora` and restart `agents`. The `frontier` profile uses Claude and needs `ANTHROPIC_API_KEY`. The stack runs `routine` unless you change `profile`.

## Remove

This deletes the stack and its data. Leave out `-v` to keep the data in its volume.

```sh
docker compose -p chthonios-agents down -v
```

## Live result

On 20 December 2026 the published images ran three requests through MCP, each collected by a separate process. The model was `deepseek-v4.1-flash`.

| Request | Answer | Statement revision | Time to result |
| --- | --- | --- | ---: |
| First | `orderNumber` | 1 | 3.4 s |
| After the mapping changed | `invoiceReference` | 2 | 3.1 s |
| By a signed-in person, who saw only that request | `invoiceReference` | 2 | not noted |

The evidence check then ran once from a local build of this version. `ledger-fields` claims that Ledger reads the order number and the invoice date, with only `const ledgerId = order.orderNumber` as evidence. The answer took 4.2 seconds.

> partly supported: The passage shows reading the order number (`order.orderNumber`) but says nothing about the invoice date.

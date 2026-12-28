# Run the whole stack

Chthonios, eval, the flow service and the agent server, ready for the [tasks](../docs/named-tasks.md#what-makes-a-task) of the praxes you install.

```text
your CLI session ──> Chthonios :18080 ──> agents
                           │        ──> eval
                           │        ──> flow
                     only this port is published, on 127.0.0.1
```

> **Development only.** The `standalone` profile has public passwords and no roles. Data is kept in Docker volumes until you [remove it](#remove).

You need Docker, Node.js 24, an OpenCode key, and checkouts of [`chthonios-context-agents`](https://github.com/craigparra/chthonios-context-agents), [`chthonios-context-praxes`](https://github.com/craigparra/chthonios-context-praxes) and [`chthonios-context-flow-server`](https://github.com/craigparra/chthonios-context-flow-server) beside this one. Give Docker 8 GB of memory. Run these from the root of this repository.

## 1. Start

```sh
export AGENT_SENDER_TOKEN=$(openssl rand -hex 32)
read -rs 'OPENCODE_API_KEY?OpenCode key: ' && export OPENCODE_API_KEY
docker compose -f deploy/compose.yml up -d
```

## 2. Prepare the server

Loading the pack takes a few minutes. The last command connects the flow service, so that Chthonios checks a flow when it changes.

```sh
npx @chthonios/context@next install --server http://localhost:18080/iac --eval standalone
node deploy/setup.mjs
../chthonios-context-flow-server/deploy/apply-routes.sh http://localhost:18080/iac ../chthonios-context-flow-server/deploy/standalone.env
```

`setup.mjs` creates the namespace `context-requests` and the policy that sends its new Events to the agent server. Give it praxis folders to install as well, once their kit items are released. The agent server's [`config/kit-mcp.json`](config/kit-mcp.json) points the toolkit at Chthonios on the private network. Flows are delivered to a git repository in the volume `deliver`. To deliver them somewhere else, set the variables in [the container page](../docs/container.md#deliver-flows-with-git).

## 3. Install a praxis

A praxis is one area of agent work, with its routes, personas and skills. [`chthonios-context-praxes`](https://github.com/craigparra/chthonios-context-praxes) holds them, and its README lists them. Publish a praxis's kit items, release each version it prints, then install it.

```sh
export CHTHONIOS_MCP_CONFIG="$PWD/deploy/mcp.json"
export CHTH_CTX="node $PWD/../chthonios-context-agents/bin/cli.js"    # the toolkit publish.sh runs
node ../chthonios-context-agents/bin/cli.js kit publish    # the packaged skills
../chthonios-context-praxes/tools/publish.sh <praxis>
node ../chthonios-context-agents/bin/cli.js kit release <version> --reason "Reviewed"
node deploy/setup.mjs ../chthonios-context-praxes/<praxis>
```

An install refuses while a kit item isn't released, and prints the commands that release it.

## 4. Ask the secretary

In the same terminal, so that your session uses [this stack's profile](mcp.json) and not your usual one:

```sh
cd ../chthonios-context-agents && npm run dev:skills
claude
```

> Secretary, what can you arrange?

[The secretary](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/secretary.md) explains signing in and adding tasks.

## Change the settings

| Variable | Default |
| --- | --- |
| `CHTHONIOS_PORT` | `18080`. Change `mcp.json` to match |
| `CHTHONIOS_TAG`, `AGENTS_TAG`, `FLOW_TAG` | `unstable` |
| `EVAL_TAG` | `0.1.9` |
| `EVAL_CHECK_DEBOUNCE_SECONDS` | `30`. How long eval waits for more verdicts before it scores again |
| `AGENT_DAILY_CALLS` | The settings' `daily`: model calls in any 24 hours, across all profiles |
| `AGENT_LIMITS_ROUTINE_CONTEXT_BYTES`, `AGENT_LIMITS_ROUTINE_OUTPUT_BYTES`, `AGENT_LIMITS_ROUTINE_CALL_SECONDS`, `AGENT_LIMITS_ROUTINE_DAILY_CALLS` | The `routine` profile's [limits](../docs/live-agents.md#limits) |
| `AGENT_LIMITS_FRONTIER_CONTEXT_BYTES`, `AGENT_LIMITS_FRONTIER_OUTPUT_BYTES`, `AGENT_LIMITS_FRONTIER_CALL_SECONDS`, `AGENT_LIMITS_FRONTIER_DAILY_CALLS` | The `frontier` profile's limits |

[`config/`](config) holds the [task settings](../docs/named-tasks.md#configure) and [model profiles](../docs/live-agents.md#configure-a-profile). Tasks may read any namespace. To limit them, list the namespaces in `namespaces` and restart `agents`. The `frontier` profile uses Claude and needs `ANTHROPIC_API_KEY`. The stack runs `routine` unless you change `profile`.

## Remove

This deletes the stack and its data. Leave out `-v` to keep the data in its volumes.

```sh
docker compose -p chthonios-agents down -v
```

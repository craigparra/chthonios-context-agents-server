# chthonios-context-agents-server

The agent server does background work for people who use [Chthonios](https://github.com/craigparra/chthonios), a server
that stores resources and context graphs. A request names a task, such as reviewing a poem or checking a claim against
its source. The agent server runs the model or tool the task needs, and writes the result back to Chthonios.

```text
your CLI session             Chthonios                   agent server
the secretary     ──MCP──>   stores the request  ─────>  runs the model or tool
                  <──MCP──   stores the result   <─────  writes the result
```

You never connect to the agent server. You ask [the secretary](docs/secretary.md), a skill in your own CLI session, and
only Chthonios talks to the agent server.

It knows no task by name. Each task is an `AgentRoute`, a resource that Chthonios stores. A *praxis* is a set of routes
with the skills they use, so you add tasks by installing one. Nothing is rebuilt or restarted.

## Start

Ask a model one question about one line of code. This runs a worker as the server does, and needs no Chthonios. You need
Node.js 24 and an [OpenCode](https://opencode.ai) key.

```zsh
git clone https://github.com/craigparra/chthonios-context-agents-server.git
cd chthonios-context-agents-server
npm ci
export CHTHONIOS_AGENT_PROFILES="$PWD/deploy/config/profiles.json"
read -rs 'OPENCODE_API_KEY?OpenCode key: ' && export OPENCODE_API_KEY
```

The next command sends the line to the provider, which may charge for it.

```zsh
printf '%s\n' 'const ledgerId = order.orderNumber' |
  npm run --silent agent -- --live --profile routine --question 'Which field does Ledger read?'
```

It prints one line of JSON. The answer names `orderNumber`, and `evidence` cites the text you sent. To use Claude instead,
export `ANTHROPIC_API_KEY` and give `--profile frontier`.

[Run the whole stack](deploy/README.md) continues from here. It starts Chthonios, the service that scores evidence and the
agent server with Docker Compose, then adds tasks.

The Chthonios repositories are pre-release and move together. Changes break things, so use the newest of each.

## Before you expose it

- **Publish no port.** Only Chthonios should reach the agent server. Keep both on
  [a private network](docs/container.md#network).
- **Any task may read any namespace** until you [list the ones it may](docs/named-tasks.md#configure).
- **Judging code isn't contained.** If you add [the judge's tools](docs/container.md#judge-bodies-here) to the image, a
  task can run code that a model wrote, in the container that holds your keys. The published image has none of those tools.

## What a task can do

A route takes one or more of these steps.

| Step | Does |
|------|------|
| Prepare | Calls a tool from the [toolkit](https://github.com/craigparra/chthonios-context-agents) to gather what the task needs |
| Enact | Has a model follow a released skill, as a persona. A task that judges can run up to five times and count the votes |
| Split | Turns one request into many. A rule can ask for a last step when every part has a result |
| Record | Stores the answer as a resource, such as a verdict on a claim |

A route with only a tool calls no model. Each model call runs in a worker process that never holds the provider key, within
the [limits](docs/live-agents.md#limits) of its profile.

## Documentation

| To | Read |
|----|------|
| Run everything and install a praxis | [Run the whole stack](deploy/README.md) |
| Configure the image, git delivery or the judge | [Run in a container](docs/container.md) |
| Write a route, or look up its fields | [Named tasks](docs/named-tasks.md) |
| Set up models, keys and limits | [Live agents](docs/live-agents.md) |
| Understand how requests are made | [The secretary](docs/secretary.md) |
| Understand the design | [Architecture](docs/architecture.md) |

The repository also holds rehearsals of longer-term ideas: [memory](docs/memory.md), [retrieval](docs/retrieval.md),
[shared lessons](docs/class-memory.md) and [preservation](docs/preservation.md). They run only in tests, against a
simulated Chthonios.

## Test

```sh
npm test
```

This checks the types and runs the tests. They need no key and call no model.

## Related repositories

| Repository | Holds |
|------------|-------|
| [`chthonios`](https://github.com/craigparra/chthonios) | The server that stores resources and publishes their changes |
| [`chthonios-context`](https://github.com/craigparra/chthonios-context) | The context pack: vocabularies, kinds and the service that scores evidence |
| [`chthonios-context-agents`](https://github.com/craigparra/chthonios-context-agents) | The toolkit: skills, the MCP server and the `chth-ctx` command |
| [`chthonios-context-praxes`](https://github.com/craigparra/chthonios-context-praxes) | Praxes to install |

## License

[MIT](LICENSE)

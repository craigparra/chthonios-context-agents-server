# Named tasks

**A request names a task, and the agent server does what the task's route says.** People ask through [the secretary](secretary.md). Chthonios publishes the request to the agent server, which writes the result back to Chthonios.

## What makes a task

A task is an `AgentRoute` (`agent.chthonios.org/v1`) in the requests namespace. A route says:

- `task`: the name a request gives in `spec.context.task`. Exactly one route must match it.
- `takes`: what the request must carry: `text`, `refs` or both, with `?` after an optional one, such as `[refs, "text?"]`.
- `refKinds`: if given, the kinds a ref may be, as `<apiVersion>/<kind>`, such as `iac.chthonios.org/v1/Event`.
- `tool` and `args`: the kit tool that prepares the input, and a JSON object of its arguments, each a dotted path into the request's `spec`, such as `context.refs.0.name`. A request may carry only the refs and parts these paths read.
- `skill` and `persona`: the released kit Skill a model enacts on what the tool wrote, and optionally its persona.
- `profile`: the [model profile](live-agents.md#configure-a-profile). Without it, the settings' `profile`.
- `emit`: what the agent server writes. `result` writes the result Event. `record` also stores a resource made from the answer. `requests` writes one request for each entry in the tool's `requests` list.
- `record`: with `emit: record`, the kit tool that turns the answer into the resource to store.
- `timeout`: how long the route's `tool` may run, in whole seconds from 1 to 3,600. Without it, the tool has 60 seconds. A tool that runs longer is stopped, and the request fails at `prepare`. A route whose `timeout` is anything else matches no request. The `record` tool always has 60 seconds.

A route needs a tool, a skill or both. The agent server reads the routes for each request, so a new or changed route applies without a restart. To add tasks, install a praxis with `chth-ctx praxis install`, or apply a route to the Chthonios server.

A skill is a released kit Skill. It holds one `SKILL.md` and requires exactly one PersonaProfile, the agent that does the work. It may also require other Skills, its craft skills, which the model gets after the task skill. The agent server loads them all when a request arrives, and the result's `versions` names each.

A route that carries the label `praxis: <name>` belongs to that praxis. Its results carry the same label, so a praxis's work can be listed by it.

The tools come from the toolkit, `@chthonios/context-agents`. The agent server runs its MCP server as a child process.

### Tasks that judge

A task can declare its verdicts and up to five runs in the frontmatter of `SKILL.md`.

```yaml
verdicts: sound, weak, wrong
runs: 3
```

The first verdict accepts and the others reject. Each answer must begin with one of them. The result adds `verdict`, `votes` and every run.

- If all runs accept, the verdict is the first one.
- If all runs reject, it is the commonest reason.
- If they split on accepting, it is `unsure`.

An unusable reply, such as one that runs out of room, is tried once more within the daily limit. That run then carries `retried` with the reason. If the second reply is unusable too, the task fails. Tasks without verdicts get the same second try.

Repeats show whether the model is steady. They aren't independent evidence, because one model can repeat the same mistake.

### What a task takes

A request carries what its route's `takes` asks for, and nothing else. Otherwise it fails with `task input` before anything is read or spent.

- `text` is what the person wants, in their words: 1 to 8,000 characters, not blank.
- `refs` are 1 to 10 links to resources on the Chthonios server, each `{apiVersion, kind, namespace, name}`. A ref may also name a `part`, if the route's `args` read it. With a tool, a request may carry only as many refs as `args` read: `context.refs.0.name` reads one. If the settings list `namespaces`, a ref must name one of them or the requests namespace.

Without a tool, the model gets the text as a material, then each ref. A ref to a finished result gives its answer. A ref to anything else gives its kind, name and `spec` as YAML. A ref that doesn't exist, that the Chthonios server refuses, such as one of a kind it doesn't know, or to a result that failed, fails the request at `refs`, naming it. A request with neither `text` nor `refs` fails at `task input`. The model may cite any of these materials, and must cite at least one. It can't cite a skill.

With a tool, the model gets exactly the `text` the tool wrote, as one material. It is named after the request's first ref, at the `revision` the tool gave. A tool that answers `{unchecked: <reason>}` fails the request with that reason, before any model call.

### Tasks that store something

A route with `emit: record` calls its `record` tool with `{request, prepared, judgement, versions}`: the request's context, what the route's `tool` returned, the answer with its `verdict`, `votes`, `model` and `provider`, and the versions of the skill and persona. The tool stores nothing itself, and a call that fails is made once more. It returns one of these:

- `{resource}`: the agent server stores it and names it in the result's `record`. If the settings list `namespaces`, its namespace must be one of them.
- `{refused: <reason>}`: the answer can't be used.

The tool sees each run's answer as it arrives. One it refuses is unusable, and is tried once more. Then it sees the final judgement, and returns what to store. If it refuses a second time or fails, the request fails at `record` and nothing is stored.

### Tasks that split

A route with `emit: requests` writes one request for each entry in its tool's `requests`. Each entry is that part's `spec.context`. A part is named `<request>-<digest>`, where the digest is 10 hex digits of the SHA-256 of the entry's JSON, so the same entry always gets the same name. It carries the label `part-of: <request>`, and so does its result.

The split request's own result lists the parts in `items`. It is the record that the parts' results are counted against. When every part has a result, a rule of the praxis may write one follow-up request, `<request>-final`, labelled `part-of: <request>` and `step: final`. Its result is the answer to the whole request.

## Configure

Start from [`examples/server.json`](../examples/server.json).

| Setting | Means |
| --- | --- |
| `requests` | The namespace that holds requests and results |
| `namespaces` | If given, the only namespaces a request may name. Leave it out to allow any |
| `source` | The `ce-source` that Chthonios sends |
| `profile` | The [model profile](live-agents.md#configure-a-profile) for a route that names none |
| `base`, `publisher`, `port` | As for the [triggered analyst](triggered-analyst.md) |
| `concurrent`, `waiting` | How many requests run and wait at once. Defaults are 2 and 32 |
| `daily` | Model calls allowed in any 24 hours, across all profiles. The default is 50. `AGENT_DAILY_CALLS` overrides it. A profile may also set its own [`dailyCalls`](live-agents.md#limits) |
| `poll` | Seconds between looks for open requests on the Chthonios server. The default is 30 |
| `pending` | Hours a request stays open to be taken. The default is 168 |

Each result records the `profile` it used and the model `calls` it made, 0 if it made none. On its first request after a start, the agent server counts the results of the last 24 hours on the Chthonios server, so a restart keeps the count. An older result without `calls` counts as one call, towards `daily` only. A count below 0 counts as 0 and one above `daily` as `daily`, and a result timed in the future isn't counted. A request over either limit fails with `daily limit`, and the detail `daily` or `dailyCalls`.

`CHTHONIOS_MCP_CONFIG` names the toolkit's MCP configuration, whose profile points at the Chthonios server. The image sets it to `/config/kit-mcp.json`.

Configure Chthonios to publish Event creations in the `requests` namespace to `/events`. Anyone who can write Events there can spend model calls within these limits, so restrict who can.

## Request and result

```yaml
apiVersion: iac.chthonios.org/v1
kind: Event
metadata:
  namespace: context-requests
  name: request-0b8f6c1e-6f0e-4c56-9a55-0f0c8f0d2a11
  annotations:
    context.chthonios.org/protocol: "1"
    context.chthonios.org/process: task
    context.chthonios.org/transition: requested
    context.chthonios.org/participants: [craig]
spec:
  type: Normal
  reason: TaskRequested
  time: 1797638400000
  note: Is the last line earned?
  context:
    task: review
    text: Is the last line earned?
    refs:
      - { apiVersion: iac.chthonios.org/v1, kind: Event, namespace: context-requests, name: result-request-5d0e7c52-8f0b-4f8e-9a54-7f5c1f0a9b11 }
```

A request's context holds only its `task`, `text` and `refs`. It is named `request-<uuid>`. Names stay within the Chthonios server's 63 characters, results included.

The result is `result-<request name>`, with reason `TaskCompleted` or `TaskFailed`. Its context holds the request, its `text` and `refs` if it had them, the `profile` and model `calls`, and the answer with its evidence and kit versions, or the `failure`. A failed model call adds a short `detail`, such as `Reply reached the output limit: outputBytes`.

A route without a skill puts what the tool returned in `output`, and its `text`, if it has one, in `answer`. A result keeps the request's `part-of` and `step` labels. When a tool wrote what the model read, `judged` holds everything the tool returned.

The agent server re-reads the request from Chthonios before acting. `note` is never sent to the model. An existing result prevents a second run.

Besides the requests Chthonios publishes, the agent server looks for open requests every `poll` seconds, and when a place frees with nothing waiting. Its first look lists the last `pending` hours of Events. Later looks list only the Events since the one before, and it remembers which requests are open. It takes the oldest open request first. A request left open, because its routes or its result could not be read or written, is tried again at the next look. Each such failure is one line on the agent server's error output, with the request's name, what was being done, the HTTP status if Chthonios gave one, and the reason. It never holds a body or a header.

## Limits

- The agent server forgets waiting and running work when it stops. The request stays open, and is taken again when the agent server starts.
- A request dropped because every place was full counts in `dropped` on `/health`, and is taken later.
- Run one instance. Two could both enact the same request.
- A task makes one model call, or as many as its skill declares `runs`, or none.

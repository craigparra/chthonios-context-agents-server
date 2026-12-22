# Named tasks

**A request names a task, and the agent server does what the task's route says.** People ask through [the secretary](secretary.md). Chthonios publishes the request to the agent server, which writes the result back to Chthonios.

## What makes a task

A task is an `AgentRoute` (`agent.chthonios.org/v1`) in the requests namespace. A route says:

- `task`: the name a request gives in `spec.context.task`. Exactly one route must match it.
- `takes`: what the request must carry: `text`, `refs` or both, with `?` after an optional one, such as `[refs, text?]`. For the checks of a corpus, exactly one of `statement`, `claim`, `unit` or `corpus`.
- `refKinds`: if given, the kinds a ref may be, as `<apiVersion>/<kind>`, such as `iac.chthonios.org/v1/Event`.
- `tool` and `args`: the kit tool that prepares the input, and a JSON object of its arguments, each a dotted path into the request's `spec`.
- `skill` and `persona`: the released kit Skill a model enacts on what the tool wrote, and optionally its persona.
- `profile`: the [model profile](live-agents.md#configure-a-profile). Without it, the settings' `profile`.
- `emit`: what the agent server writes. `result` writes the result Event. `verdict` also stores a `Verdict` for a judged claim or unit. `requests` writes one request for each entry in the tool's `requests` list.

A route needs a tool, a skill or both. The agent server reads the routes for each request, so a new or changed route applies without a restart. [`deploy/routes.yaml`](../deploy/routes.yaml) holds the routes for every task the deployment offers. To add a task, add a route there, or apply one to the Chthonios server.

A skill is a released kit Skill. It holds one `SKILL.md` and requires exactly one PersonaProfile, the agent that does the work. It may also require other Skills, its craft skills, which the model gets after the task skill. The agent server loads them all when a request arrives, and the result's `versions` names each.

A route that carries the label `praxis: <name>` belongs to that praxis. Its results carry the same label, so a praxis's work can be listed by it.

| Task | Tool | Skill | Does |
| --- | --- | --- | --- |
| `ledger-field` | `write_statement` | [`task-ledger-field`](../examples/tasks/ledger-field/SKILL.md) | Finds the order field Ledger reads |
| `evidence-check` | `write_statement` | [`task-evidence-check`](../examples/tasks/evidence-check/SKILL.md), with the persona [`evidence-checker`](../examples/tasks/evidence-checker/PERSONA.md) | Judges whether a Statement's evidence supports its claim |
| `check-corpus` | `corpus_work` | | Writes one request for each claim and unit of a corpus to judge |
| `check-claim`, `check-unit` | `write_claim`, `write_unit` | `task-evidence-check`, `task-completeness-check` | Judge one claim or unit, and store a `Verdict` |
| `summarise-check` | `corpus_summary` | | Summarises a check once every item has a result |

The tools come from the toolkit, `@chthonios/context-agents`. The agent server runs its MCP server as a child process.

### Tasks that judge

A task can declare its verdicts and up to five runs in the frontmatter of `SKILL.md`.

```yaml
verdicts: entailed, overstated, unsupported, contradicted
runs: 3
```

The first verdict accepts and the others reject. Each answer must begin with one of them. The result adds `verdict`, `votes` and every run.

- If all runs accept, the verdict is the first one.
- If all runs reject, it is the commonest reason.
- If they split on accepting, it is `unsure`.

A judge can also report how to fix what it rejects, with `reports: correction` or `reports: omissions`. See [Results](#request-and-result).

An unusable reply, such as one that runs out of room, is tried once more within the daily limit. That run then carries `retried` with the reason. If the second reply is unusable too, the task fails. Tasks without verdicts get the same second try.

Repeats show whether the model is steady. They aren't independent evidence, because one model can repeat the same mistake.

### What a task takes

A request carries what its route's `takes` asks for, and nothing else. Otherwise it fails with `task input` before anything is read or spent.

- `text` is what the person wants, in their words: 1 to 8,000 characters, not blank.
- `refs` are 1 to 10 links to resources on the Chthonios server, each `{apiVersion, kind, namespace, name}`. A ref may also name a `part`, which only a route with a tool can read. If the settings list `corpora`, a ref must name one of them or the requests namespace.

Without a tool, the model gets the text as a material, then each ref. A ref to a finished result gives its answer. A ref to anything else gives its kind, name and `spec` as YAML. A ref that doesn't exist, that the Chthonios server refuses, such as one of a kind it doesn't know, or to a result that failed, fails the request at `refs`, naming it. A request with neither `text` nor `refs` fails at `task input`. The model may cite any of these materials, and must cite at least one. It can't cite a skill.

For the checks of a corpus, a request names one Statement, one claim or one unit of a corpus, or a corpus. It fails with `task input` if it carries none of them, or more than one.

### What the agent sees

The agent sees exactly what the route's tool wrote. For one Statement, `write_statement` writes its current claim and evidence as JSON.

```json
{
  "claim": { "subject": "ledger-demo:g-ledger", "predicate": "dcterms:description", "object": "Ledger reads the order number" },
  "evidence": "const ledgerId = order.orderNumber"
}
```

References are shown as `<namespace>:<name>`. Labels aren't looked up, so a claim made of opaque names is hard to judge.

For a claim or a unit, `write_claim` or `write_unit` writes it out from the corpus, its ledger and its Statements. No model writes any of it.

```text
Section: Duties
Unit u6-de25, lines 7-7: notify the Trust within 2 days
Context u5-fe1a, lines 7-7: Except in emergencies, suppliers must:
Claim s02-c01:
- Entity 1 | except when | emergency
- Entity 1 | time limit | P2D
Background, about objects of this claim:
- Harbour Water Trust (also: the Trust) | type | Organization
```

- A claim is the Statements whose `context.chthonios.org/claim` annotation holds its ID, in one corpus member.
- The unit's text and its context are cut from the source. Context is the unit's lead-in and the units that its claims cite.
- A subject is shown by its label only if the label's words appear in order within one unit. Otherwise it is shown as its kind and a number, so a label that states a claim can't stand in for the Statements.
- Objects are shown by their label, or their name if they have none.
- Background is every Statement of another claim about an object of this claim, one step away.
- A unit is written with every claim that the ledger links to it. A claim with no Statements shows `(no Statements)`.

A claim with no Statements, or only `rdf:type` Statements, isn't judged. Neither is a text too big for the profile's [`contextBytes`](live-agents.md#limits), which is never cut short. The request fails with the reason and costs nothing.

## Configure

Start from [`examples/tasks/server.json`](../examples/tasks/server.json).

| Setting | Means |
| --- | --- |
| `requests` | The namespace that holds requests and results |
| `corpora` | If given, the only namespaces a request may name. Leave it out to allow any |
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
  note: Check which field Ledger reads
  context:
    task: ledger-field
    statement: { namespace: ledger-demo, name: ledger-mapping }
```

In place of `statement`, a request may name one claim or one unit of a corpus member, by its ID in the member's ledger, or a corpus:

```yaml
    claim: { namespace: context-bench-supplier-handbook-r4, member: supplier-handbook, id: s02-c01 }
    unit: { namespace: context-bench-supplier-handbook-r4, member: supplier-handbook, id: u6-de25 }
```

A request names exactly one. Claim IDs are unique only within one ledger, so `member` is required.

A request is named `request-<uuid>`. A check's item requests are `<check>-<digest>`, where the digest is 10 hex digits of the SHA-256 of the entry's JSON, so the same entry always gets the same name. Names stay within the Chthonios server's 63 characters, results included. Its summary request is `<check>-summary`. Each item carries the label `check: <check>`.

The result is `result-<request name>`, with reason `TaskCompleted` or `TaskFailed`. Its context holds the request, its `text` and `refs` if it had them, the `profile` and model `calls`, and the answer with its evidence and kit versions, or the `failure`. A failed model call adds a short `detail`, such as `Reply reached the output limit: outputBytes`.

A route without a skill puts the tool's answer in `output`. A `requests` route's result also lists the item requests it wrote in `items`, and is the record a check's results are counted against. A `verdict` route's result names the stored `Verdict` in `verdict`. A result keeps the request's `check` label.

A judged result adds `judged`: the `text` the agent saw, each Statement's `name` and `revision`, and for a claim or unit the `sourceDigest` of its source. A rejection from a judge that reports one adds:

- `correction`: the claim as it should read, from a line `Correction: …` in the answer.
- `omissions`: what a unit's claims leave out, from lines `- <kind> | "<words>" | <what to add>`. The kind is `fact`, `condition`, `exception`, `date`, `party` or `modality`. An omission whose words aren't in the unit or its context is dropped. An `incomplete` answer with none left is unusable, and is tried once more.

They come from the first run that gave the final verdict. An `unsure` result has neither.

The agent server re-reads the request from Chthonios before acting. `note` is never sent to the model. An existing result prevents a second run.

Besides the requests Chthonios publishes, the agent server looks for open requests every `poll` seconds, and when a place frees with nothing waiting. Its first look lists the last `pending` hours of Events. Later looks list only the Events since the one before, and it remembers which requests are open. It takes the oldest open request first. A request left open, because its routes or its result could not be read or written, is tried again at the next look.

## How well the evidence check does

Measured on 20 December 2026 with `deepseek-v4.1-flash`, three runs for each claim.

### Damaged claims

[Ten invented passages](../examples/tasks/evidence-damage.json) each have two faithful rewordings and six damaged claims. The pass mark, set before the first run, was 90% for each kind. Unsure and failed count as misses.

| Kind | First rule | Current rule |
| --- | ---: | ---: |
| Faithful rewording accepted | 20 of 20 | 20 of 20 |
| Dropped exception | 9 of 10 | 10 of 10 |
| Changed obligation or certainty | **5 of 10** | 10 of 10 |
| Wrong amount or date | 10 of 10 | 10 of 10 |
| Widened scope | 10 of 10 | 10 of 10 |
| Swapped parties | **6 of 10** | 10 of 10 |
| Added detail | 10 of 10 | 10 of 10 |

The rule and the vote were changed after the first run. [New passages](../examples/tasks/evidence-damage-strength.json) about obligation and certainty then scored 16 of 16 on damage and 16 of 16 on rewordings.

That rule was too strict about ordinary verbs. It rejected "threatened" when the passage said "abolished". [Cases about the force of verbs](../examples/tasks/evidence-damage-force.json), written before the fix, went from 8 of 12 to 12 of 12 for milder wording. Exaggerated verbs stayed at 12 of 12. The other sets above were then run again and still passed.

All these passages are short and clear.

### A real graph

80 Statements from an essay on copyright, then the same claims paired with a passage from a different Statement.

| Verdict | Real | Mismatched |
| --- | ---: | ---: |
| Entailed | 58 | 0 |
| Unsure | 14 | 1 |
| Overstated, unsupported or contradicted | 8 | 79 |
| Failed | 0 | 0 |

Nobody has marked these independently, so the table shows what the check said, not how often it was right. Verdicts near the line can change from one check to the next.

Many of the unsure claims quote a passage too short to say who or what it is about.

## How well the corpus checks do

Measured on 21 December 2026 with `deepseek-v4.1-flash` and `claude-opus-5-5`, three runs for each judgement, by
[`corpus-damage.ts`](../examples/tasks/corpus-damage.ts).

Two documents were damaged in memory, five cases of each kind:

- [The supplier handbook](../examples/tasks/corpus-damage-handbook.json), whose graph the checks were written against.
- [An invented lending policy](../examples/tasks/corpus-damage-lending.json) that no check had seen. Another model
  (`kimi-k3.1-pro`, through the `chth-ctx-ingest` skill) made its graph.

Each document also has ten correct graphs modelled differently, such as "2 days" as text, a renamed resource or two
claims merged. A case is caught when either judge rejects it. Unsure and failed count as misses, and as rejections of
a correct graph. The pass marks were set before the first run: catch 90% of each kind, and reject at most 10% of the
correct graphs.

A judge measures a case only if it accepted the same claim or unit unchanged. Otherwise it can't tell new damage from
something already wrong. A case that neither judge can measure is left out. This rule was added after the first
DeepSeek run, which had counted those cases as misses. The DeepSeek figures below were scored again from the same
replies, without new calls.

Opus judged only the kinds that DeepSeek left below the mark, and every correct graph. Opus cost US$11.39 in all,
including US$1.27 for a first run that hit the account's rate limit and for two probes. The script then counted only the
runs that gave a verdict, so retried attempts were left out and the true cost was a little higher. It now counts every
call.

Each cell is cases caught of cases measured.

| Kind | Handbook, DeepSeek | Handbook, Opus | Lending, DeepSeek | Lending, Opus |
| --- | ---: | ---: | ---: | ---: |
| Claim dropped | 4 of 4 | | 5 of 5 | |
| Exception dropped or changed | 5 of 5 | | **2 of 3** | **4 of 5** |
| Condition dropped | **4 of 5** | **3 of 5** | **3 of 4** | **4 of 5** |
| Must, should or may changed | 5 of 5 | | 4 of 4 | |
| Date or period changed | **4 of 5** | 5 of 5 | 4 of 4 | |
| Scope widened | **3 of 4** | 5 of 5 | 4 of 4 | |
| Parties swapped | **3 of 5** | 5 of 5 | **0 of 4** | **3 of 5** |
| Detail added | **4 of 5** | 5 of 5 | **3 of 4** | 5 of 5 |
| Negation lost | 5 of 5 | | 4 of 4 | |
| Correct graphs rejected | 0 of 10 | 0 of 10 | 0 of 8 | 0 of 10 |

Bold marks a result below the pass mark. Neither model passes every kind.

- A dropped claim is caught only by the completeness judge, and most other damage mainly by the faithfulness judge. Each
  catches some damage that the other misses.
- Opus catches swapped parties, added detail and changed dates that DeepSeek misses.
- Most cases that both models miss are damage that something else in the graph covers. "When the contact changes" is
  dropped, but the action still says "confirm the new contact". The lending graph names its parties with `rule subject`
  and `rule recipient`, which don't say who acts, so a swap still reads plausibly. These are faults in how a graph is
  modelled as much as misses by a judge.
- On the 16 unchanged claims and units of the lending policy, DeepSeek gave 7 unsure verdicts. Opus gave one on 15.

### The evidence check again

The earlier sets were run again through Chthonios with the released evidence check, which now also reports a correction.

| Set | Before | Now |
| --- | ---: | ---: |
| [Obligation and certainty](../examples/tasks/evidence-damage-strength.json), damage and rewordings | 32 of 32 | 32 of 32 |
| [The force of verbs](../examples/tasks/evidence-damage-force.json), milder and exaggerated | 24 of 24 | 24 of 24 |
| [Damaged claims](../examples/tasks/evidence-damage.json) | 80 of 80 | 34 of 34 judged |
| Twelve Statements with known verdicts | Not recorded | 10 of 12 |

The damaged claims set was cut short. It was sent with the other two sets at once, and the server dropped the requests
over its waiting limit. Every case that was judged was right. Running it again in full needs more calls than were left
in that day's limit.

Of the twelve Statements, one expected to be entailed was judged overstated: its claim covers all orders and its passage
only completed ones. One expected to be overstated was judged contradicted. Both are still rejections.

## Limits

- The agent server forgets waiting and running work when it stops. The request stays open, and is taken again when the agent server starts.
- A request dropped because every place was full counts in `dropped` on `/health`, and is taken later.
- Run one instance. Two could both enact the same request.
- A task takes one Statement, claim, unit or corpus. It makes one model call, or as many as its skill declares `runs`, or none.

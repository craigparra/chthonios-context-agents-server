# Named tasks

**A request names a task, and an agent enacts it.** People ask through [the secretary](secretary.md). Chthonios publishes the request to this server, which writes the result back to Chthonios.

## What makes a task

A task is a released kit Skill named `task-<name>`. It holds one `SKILL.md` and requires exactly one PersonaProfile, the agent that does the work. The server loads both when a request arrives, so releasing a skill adds a task without a restart.

| Example | Does |
| --- | --- |
| [`ledger-field`](../examples/tasks/ledger-field/SKILL.md) | Finds the order field Ledger reads |
| [`evidence-check`](../examples/tasks/evidence-check/SKILL.md), with the persona [`evidence-checker`](../examples/tasks/evidence-checker/PERSONA.md) | Judges whether any Statement's evidence supports its claim |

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

A request names one Statement, one claim or one unit of a corpus. A task says which it takes, and refuses the others:

```yaml
takes: statement, claim
```

Without `takes`, a task takes one Statement.

### What the agent sees

For one Statement, the agent receives its current claim and evidence as JSON.

```json
{
  "claim": { "subject": "ledger-demo:g-ledger", "predicate": "dcterms:description", "object": "Ledger reads the order number" },
  "evidence": "const ledgerId = order.orderNumber"
}
```

References are shown as `<namespace>:<name>`. Labels aren't looked up, so a claim made of opaque names is hard to judge.

For a claim or a unit, code writes it out from the corpus, its ledger and its Statements. No model writes any of it.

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

A claim with no Statements, or only `rdf:type` Statements, isn't judged. Neither is a text over 8 KB, which is never cut short. The request fails with the reason and costs nothing.

## Configure

Start from [`examples/tasks/server.json`](../examples/tasks/server.json).

| Setting | Means |
| --- | --- |
| `requests` | The namespace that holds requests and results |
| `corpora` | If given, the only namespaces whose Statements may be sent to the model provider. Leave it out to allow any |
| `source` | The `ce-source` that Chthonios sends |
| `profile` | The [model profile](live-agents.md#configure-a-profile) |
| `base`, `publisher`, `port` | As for the [triggered analyst](triggered-analyst.md) |
| `concurrent`, `waiting` | How many requests run and wait at once. Defaults are 2 and 32 |
| `daily` | Model calls allowed in any 24 hours. The default is 50. A restart resets the count |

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

In place of `statement`, a request may name one claim or one unit of a corpus member, by its ID in the member's ledger:

```yaml
    claim: { namespace: context-bench-supplier-handbook-r4, member: supplier-handbook, id: s02-c01 }
    unit: { namespace: context-bench-supplier-handbook-r4, member: supplier-handbook, id: u6-de25 }
```

A request names exactly one. Claim IDs are unique only within one ledger, so `member` is required.

The result is `result-<request name>`, with reason `TaskCompleted` or `TaskFailed`. Its context holds the request, the answer with its evidence and kit versions, or the `failure`. A failed model call adds a short `detail`, such as `Reply reached the output limit`.

A claim or unit result adds `judged`: the `member`, the `sourceDigest` of its source, each Statement's `name` and `revision`, and the `text` the agent saw. A rejection from a judge that reports one adds:

- `correction`: the claim as it should read, from a line `Correction: …` in the answer.
- `omissions`: what a unit's claims leave out, from lines `- <kind> | "<words>" | <what to add>`. The kind is `fact`, `condition`, `exception`, `date`, `party` or `modality`. An omission whose words aren't in the unit or its context is dropped. An `incomplete` answer with none left is unusable, and is tried once more.

They come from the first run that gave the final verdict. An `unsure` result has neither.

The server re-reads the request from Chthonios before acting. `note` is never sent to the model. An existing result prevents a second run.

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

- Delivery is best effort. The server forgets waiting and running work when it stops, and the request stays open. The person can ask again.
- A dropped request appears only in the `dropped` count on `/health`.
- Run one instance. Two could both enact the same request.
- A task takes one Statement, claim or unit. It makes one model call, or as many as it declares `runs`.

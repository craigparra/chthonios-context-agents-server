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

An unusable reply, such as one that runs out of room, is tried once more within the daily limit. That run then carries `retried` with the reason. If the second reply is unusable too, the task fails. Tasks without verdicts get the same second try.

Repeats show whether the model is steady. They aren't independent evidence, because one model can repeat the same mistake.

### What the agent sees

The agent receives the Statement's current claim and evidence as JSON.

```json
{
  "claim": { "subject": "ledger-demo:g-ledger", "predicate": "dcterms:description", "object": "Ledger reads the order number" },
  "evidence": "const ledgerId = order.orderNumber"
}
```

References are shown as `<namespace>:<name>`. Labels aren't looked up, so a claim made of opaque names is hard to judge.

## Configure

Start from [`examples/tasks/server.json`](../examples/tasks/server.json).

| Setting | Means |
| --- | --- |
| `requests` | The namespace that holds requests and results |
| `corpora` | The only namespaces whose Statements may be sent to the model provider |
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

The result is `result-<request name>`, with reason `TaskCompleted` or `TaskFailed`. Its context holds the request, the answer with its evidence and kit versions, or the `failure`. A failed model call adds a short `detail`, such as `Reply reached the output limit`.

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

## Limits

- Delivery is best effort. The server forgets waiting and running work when it stops, and the request stays open. The person can ask again.
- A dropped request appears only in the `dropped` count on `/health`.
- Run one instance. Two could both enact the same request.
- A task takes one Statement. It makes one model call, or as many as it declares `runs`.

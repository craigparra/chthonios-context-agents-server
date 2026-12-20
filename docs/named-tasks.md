# Named tasks

**A request names a task, and an agent enacts it.** People ask through [the secretary](secretary.md). Chthonios publishes the request to this server, which writes the result back to Chthonios.

## What makes a task

A task is a released kit Skill named `task-<name>`. It holds one `SKILL.md` and requires exactly one PersonaProfile, the agent that does the work. The server loads both when a request arrives, so releasing a skill adds a task without a restart.

| Example | Does |
| --- | --- |
| [`ledger-field`](../examples/tasks/ledger-field/SKILL.md) | Finds the order field Ledger reads |
| [`evidence-check`](../examples/tasks/evidence-check/SKILL.md), with the persona [`evidence-checker`](../examples/tasks/evidence-checker/PERSONA.md) | Judges whether any Statement's evidence supports its claim |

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

On 20 December 2026 the check ran with `deepseek-v4.1-flash` on 80 Statements from a real graph of an essay on copyright. Each claim was then paired with a passage from a different Statement, which should not support it.

| Verdict | Real Statements | Mismatched pairs |
| --- | ---: | ---: |
| Supported | 33 | 0 |
| Supported, with a stated assumption | 32 | 0 |
| Partly supported | 12 | 1 |
| Not supported | 3 | 79 |

- **It rejects unrelated passages.** Most mismatches were plainly off topic, so this doesn't show that it catches subtle errors.
- **It isn't fully consistent.** Over two runs, 59 of 67 real Statements got the same verdict, counting an assumption as supported. The others moved between neighbouring verdicts or, in one case, from supported to not supported. Treat a single verdict as a prompt to look.
- **Nobody has marked the 80 real Statements independently.** The table shows what the check said, not how often it was right.

An earlier set of [12 invented Statements](../examples/tasks/evidence-trial.mjs) has verdicts written beforehand.

## Limits

- Delivery is best effort. The server forgets waiting and running work when it stops, and the request stays open. The person can ask again.
- A dropped request appears only in the `dropped` count on `/health`.
- Run one instance. Two could both enact the same request.
- A task takes one Statement and makes one model call.

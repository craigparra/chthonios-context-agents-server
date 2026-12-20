# Named tasks and the secretary

**Approved 20 December 2026.** A request names a task. The request is an asynchronous Event that some agent enacts. The list of tasks grows until it covers the work of a complete Secretariat.

## Design

```text
the secretary (CLI session)      Chthonios                        agents server
  request_task  ───────────────> Event TaskRequested ──────────> POST /events, 202
                                 Skill task-<name>   <── loads ── the agent's persona and skill
  open_work     <─────────────── Event TaskCompleted <─ writes ── finding and evidence
```

- **A task is a released kit Skill** named `task-<name>`. It requires one PersonaProfile, the agent that enacts it. Publishing and releasing a skill adds a task. The server loads it per request, so nothing is redeployed. Releasing stays a person's decision.
- **A request is one Event**, `request-<uuid>`, naming the task and one Statement to work on. The person's wording goes in its note and is never sent to the model.
- **The result is one Event**, `result-request-<uuid>`, with reason `TaskCompleted` or `TaskFailed`.
- **The server** re-reads each Event from Chthonios before acting. It limits concurrent, waiting and daily attempts, and reads Statements only from the namespaces in its settings.
- **The secretary** is a kit skill with its persona beside it. Two MCP tools read and write its Events under the person's own login.

## Approaches set aside

- **Free-text requests.** They need judgement about scope and spending first.
- **A task list in the server's settings.** Every new task would need a redeploy, and the secretary could not read it.
- **A new AgentTask kind.** It needs a vocabulary change for what a Skill already expresses.

## Limits for now

Delivery is best effort. A request that was lost, or was waiting when the server restarted, stays open until someone asks again. Tasks take one Statement and one model turn. Scheduling and waiting for another Event come later. A Chthonios rule can already turn an ingest completion into a request.

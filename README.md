# Chthonios Agent Server

The agent server coordinates agents that can take responsibility for work across sessions. The **Secretary** is the standing agent you talk to in the CLI. It represents the **Secretariat**, the office that coordinates work across panels. A temporary analyst has a narrower assignment, such as checking how Ledger uses an order number. A worker process can exit while the appointment and its obligations remain.

**Status** — [Development prototype](VERSION). Identity, supervised execution, memory formation, bounded retrieval, class memory, preservation and HTTP dispatch run locally. The listener uses a real loopback socket and the supervisor launches real child processes. Tests use an in-memory Chthonios service, synthetic principals and local provider fixtures. The [triggered analyst](docs/triggered-analyst.md) also runs against live Chthonios services. There is no published release.

## Talk to the Secretary

With an agent server configured for the [Secretary demo](docs/secretary.md) and your `SECRETARY_TOKEN` exported, run the following from this checkout.

```sh
npm run --silent secretary -- --hello
npm run --silent secretary
```

The greeting remembers your last visit. Use `/delegate` to request the configured Ledger check, `/status` to inspect it and `/quit` to disconnect. Reopening the CLI restores the conversation. The [live demonstration](docs/secretary.md#observed-on-18-december-2026) recovered the analyst’s finding after a server restart.

## Ask an analyst about one input

The supervised worker made its [first live call](docs/live-agents.md#live-results) through the AI SDK using DeepSeek V4.1 Flash on OpenCode Go. It identified the field Ledger reads and cited the exact input revision. Both supported drivers have also passed local HTTP checks.

After installing dependencies and [configuring a profile and key](docs/live-agents.md#configure-a-profile), send a public snippet to the selected model. Each invocation can incur a charge.

```sh
printf '%s\n' 'const ledgerId = order.orderNumber' |
  npm run --silent agent -- --live --profile routine --question 'Which field does Ledger read?'
```

Look for `orderNumber` and a citation to this input. Change `--profile` to switch connections. For HTTP delivery, use `npm start -- /path/to/assignment.json` after [preparing an assignment](docs/triggered-analyst.md#repeat-the-demonstration).

## Run the prototype

Use Node.js 24 and npm from this repository’s root.

```sh
npm ci
npm test
```

This type-checks the TypeScript sources and runs the full suite. Once dependencies are installed, the tests need no credentials, live model, broker or adjacent checkout.

| Start here | What to look for |
| --- | --- |
| [3.1 · Identity and lifecycle](docs/identity-and-lifecycle.md) | Two clients recover one standing appointment. The Secretariat retains its outstanding review and the original attribution of two archived analysts’ findings. |
| [3.2 · Execute a commission](docs/execution.md) | A supervised worker loads a pinned skill, reads Ledger mapping revision 7 and cites it. The service accounts for one attempt and its budget. |
| [3.3b · Recover two recollections](docs/memory.md) | A Ledger analyst runs out of budget. A replacement client recovers the analyst’s judgement and an independent account of the failure. |
| [3.3c · Reconsider the Orders plan](docs/retrieval.md) | The Secretariat commissions the Librarian. A new Ledger counterexample prevents approval even when its publication is lost. |
| [3.3d · Learn a shared lesson](docs/class-memory.md) | Billing checks a Ledger alias, challenges the technique and traces the contract after two Orders analysts retire. |
| [3.3e · Follow an archived citation](docs/preservation.md) | The Secretariat checks Ledger revision 7 after the analyst retires. Compare a missing copy with an authorised destruction. |
| [3.4 · Dispatch a publication](docs/agent-dispatch.md) | Send a native Event to `POST /events`. Verify an empty `202`, one scoped observation and zero model calls. |

For the handoff from dispatch to execution, run `node --test test/dispatch.test.ts`. A native publication and an explicit workflow notification can satisfy the same wait. Both receive an acknowledgement while one worker handles the commission.

## How the pieces fit

Follow [one Ledger review](docs/architecture.md) from an analyst’s finding to the Secretariat’s outstanding duty. The walkthrough shows which parts run today and how memory and dispatch will work together.

Fastify accepts the native JSON resource with CloudEvents metadata in HTTP headers. The [dispatcher](src/dispatch/dispatcher.ts) matches locally cached subscriptions without model calls. A match can record an observation, resume an existing commission or request commissioning. Each response needs current authority. Only resumption can launch a worker.

Delivery is best effort. An accepted publication can be lost. A replacement client can recover records while the same test service remains available. Recovery after loss of that service is untested.

| Component | Responsibility |
| --- | --- |
| Chthonios service | Store resources and memory graphs, identify principals, enforce access and publish resource changes. |
| `chthonios-context` | Define the vocabulary, kinds and schemas exposed by the service. |
| `chthonios-context-agents` | Provide the kit, skills, MCP tools and offline measurement workflows. |
| `chthonios-agent-server` | Manage appointments, dispatch events, supervise execution and check mandates and budgets. |

## Roadmap and design

The [memory rehearsal](docs/memory.md) follows the [3.3b design](docs/superpowers/specs/2026-12-16-memory-formation-design.md). It retrieves individual verified entries. The [3.3c rehearsal](docs/retrieval.md) adds bounded retrieval and conditional decisions. The [roadmap](docs/architecture.md#memory-and-continuity) follows a shared lesson through class memory and a citation through preservation.

Broader restart and scale checks follow the first live demonstrations. The prototype already exercises HTTP dispatch (3.4) and one bounded research commission (3.5). Scheduling and general commissioning remain open. Cross-repository links assume adjacent checkouts. The prototype tests run independently.

- [Memory implementation plan](docs/superpowers/plans/2026-12-16-memory-formation.md) and [working notes](docs/superpowers/notes/2026-12-16-memory-model.md)
- [Memory vocabulary](../chthonios-context/memory/index.md) and [Ledger claims and corrections](../chthonios-context/memory/examples/README.md)
- [Commitments and custody](docs/commitments-and-custody.md) and the [context pack’s Orders examples](../chthonios-context/commitment/examples/README.md)
- [Chthonios ResourceScope contract](../chthonios/docs/iac/resource-scope-contract.md) for the live conditional decision checks
- [Agent identity under the platform constitution](docs/superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md)
- [Supervised execution design](docs/superpowers/specs/2026-12-15-agent-execution-design.md)
- [HTTP delivery scope and checks](docs/http-dispatch.md)
- [HTTP dispatch and subscriptions design](docs/superpowers/specs/2026-12-16-agent-http-dispatch-design.md)
- [Launch 2 coordination discussion](docs/launch-2-agent-coordination.md) · historical reference for rules, routes and Knative

With the toolkit checked out alongside this repository, see the [Phase 3 roadmap](../chthonios-context-agents/docs/chthonios-vision.md#the-agent-server) and [logical resource model](../chthonios-context-agents/docs/superpowers/specs/2026-12-15-agent-resource-model.md).

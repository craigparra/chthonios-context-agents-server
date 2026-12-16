# Phase 3.2 — Executing a commission

**Design record · 15 December 2026** · [Prototype guide to supervised execution](../../execution.md)

An Orders analyst must find out whether Ledger reads the order number. The analyst loads a research skill, inspects the permitted mapping revision and returns a finding with evidence. The worker exits. A reviewer can still identify the analyst, trace the exact instructions and evidence supplied, and account for the attempt. If Orders withdrew its mandate before the read, the read must never happen.

## Decisions and approaches

**Chthonios owns the execution loop.** A fresh worker process runs one attempt for an existing appointment. The agent server supervises the worker, controls resources and records what happens. The agent’s identity, commission and lifetime memory survive the process. Multiple model calls can belong to one attempt.

| Decision | Alternatives considered | Choice and trade-off |
|---|---|---|
| Isolation | In-process sessions are cheap but share failures. Containers give stronger isolation with more operational work. | A disposable worker process gives each attempt separate memory and a clear termination boundary. Trusted worker code is still required. |
| Loop | An embedded agent runtime could handle iteration and tool execution. | Own the loop so every step can be authorised, measured, interrupted and eventually compared. We maintain the protocol and stop rules. |
| Model choice | A fixed default is predictable. A separate selector agent could reason about difficulty at an extra cost. | Apply a deterministic class policy to eligible models first. Allow the agent to request a different permitted model during the same attempt. |

The remaining details are proposed for this phase. Use Node.js 24, TypeScript and the [Phase 3.1 registry](2026-12-15-agent-identity-and-lifecycle-design.md). Exercise **real child processes** and a single-call AI SDK adapter with a scripted provider, controlled service and read-only tools. Accept an injected model provider through the same adapter. The acceptance suite runs offline without credentials. No deployment or live model spend is required.

## What the server and worker each control

| Parent agent server | Worker process |
|---|---|
| Authenticate the caller, resolve the exact commission, reserve the attempt and budget, and supervise the deadline. | Receive one bounded task context. Maintain the turn history and decide the next step using Chthonios code. |
| Own model connections, credentials, approved skill and tool adapters, policy checks and recording. | Request one model turn, skill, permitted read or model change at a time. Handle returned material as data. |
| Validate each request, check current permissions, persist results and terminate the worker. | Return a result or a specific reason for stopping. Exit on cancellation or loss of the parent connection. |

Use a fixed worker entry point, a minimal explicit environment and a private process communication channel. Give it no provider secrets, service credentials, ambient profile, arbitrary filesystem tools, shell or executable skill content. Process separation limits faults. It does not safely contain untrusted code. Running supplied programs or equipping agents with general computational workspaces is outside this phase.

Bind one channel to one attempt and one child. Validate message shape, size and increasing sequence before dispatch. Reject duplicate, malformed, unsolicited or out-of-order messages without repeating an action. Accept a single outstanding request. The parent derives all identities and scope from the admitted attempt. No message can change its principal, programme or commission.

## Admission is a single decision

Expose an internal asynchronous operation that runs an attempt and returns its recorded result or status. The trusted caller supplies the actor, server context, appointment, immutable commission reference and caller-generated attempt ID. The server resolves the rest. An incoming event alone cannot authorise execution.

Extend the controlled service with immutable execution terms keyed to the exact commission. Include the task and expected result, allowed input revisions, attempt limit, maximum budget per attempt, deadline, step and byte limits, allowed model and skill versions, and any fixed trial settings. Extend class and mandate fixtures with their model, skill and data-handling constraints. Existing identity-only fixtures remain valid for registry tests. Missing execution terms deny execution.

1. Resolve the active appointment, its current principal, class revision, pinned persona, programme, goal revision, mandate chain and any temporary assignment. Apply the same checks as [registry eligibility](../../../src/identity.ts). Prepare a proposed start against the appointment generation and current policy version. A prior eligibility result grants no reservation.
2. Atomically compare those versions and the current capacity, claim the attempt ID, consume one attempt, reserve the budget and write the start. A stale or denied proposal changes nothing. Only the caller that creates the start may launch a worker. A launch failure still consumes the attempt.
3. Scope attempt IDs to the server context. An identical retry by the same authorised caller returns the existing status or result without another launch. Reject conflicting reuse. Check access before returning prior records. Require a fresh ID for an intentional retry. Allow only one running or unresolved attempt per commission. Independent commissions can run concurrently for the same standing agent.

Use nonnegative safe integer units for the controlled service. Each commission has a total ceiling within the existing grants. Reserve the attempt maximum once against the commission and every ancestor’s remaining balance. Treat a shared ancestor as one account across commissions. Model and tool adapters declare a maximum charge before each action. Reject an action that cannot fit. Deduct confirmed use, refund unused capacity on known completion and retain the full charge bound for an action whose cost remains unknown. Record actual measurements separately. Do not count a reservation as measured expenditure.

The Phase 3.1 fixture currently compares the entire commission budget with unspent grants. Extract the shared authority checks and distinguish the original ceiling from the additional amount needed now. During execution validate the attempt’s own reservation without charging it again. Spending by another commission must never consume reserved capacity. Test these operations in one shared service with atomic updates across clients.

For example, two commissions share ten units. An attempt reserves seven, leaving three available to siblings. It spends two on a confirmed call and loses contact during a call capped at three. On finish the service commits five units against the shared budget and releases two. The record distinguishes two measured units from the three charged conservatively. Late measurements append evidence. They do not change the settled balance in this phase.

## Starting context and model policy

After admission, assemble only the exact persona, task, relevant constraints, directly authorised input revisions and any permitted trigger data. Resolve resources by server context, `apiVersion`, namespace, kind, name and immutable revision. Use bounded reads. Keep private records from other commissions out of both the worker and model context. Supply skill descriptions on demand and load only an authorised, pinned version. A skill supplies guidance and cannot expand permissions.

Filter the class’s ordered model catalogue by the current mandate and commission, permitted provider and processing location, sensitivity of material, required tool support, available context, deadline and remaining budget. A fixed model or reasoning setting is binding. Otherwise prefer the configured class default when eligible, then the first eligible alternative in declared order. Record the policy revision, requested settings, selection and a short operational reason. If nothing qualifies, record the constraint and stop without sending task data. Never silently replace a trial’s fixed model.

A worker can request a change for the next turn with a short reason. The parent repeats the checks for the entire material going to the proposed model, including earlier tool results. No change can loosen trial settings. A switch preserves the agent, attempt, history and existing spend.

If new evidence disqualifies the current model, withhold the entire next request. The worker’s control code can request the next eligible model using the same deterministic class policy without asking the old model to inspect the evidence. Record the reason and recheck the candidate before sending anything. If switching is forbidden or no model qualifies, stop.

## One turn at a time

1. The worker requests a turn. The parent checks the attempt is open and the appointment, principal, revision, assignment, grants, available resources and deadline still permit the action. Recheck immediately before every protected dispatch and before releasing returned material. A new unrelated policy version calls for a fresh check. Suspension, rotation, revision adoption or withdrawal affecting the attempt stops further work under the old conditions.
2. Use the AI SDK for a [single generation](https://ai-sdk.dev/docs/reference/ai-sdk-core/generate-text) through the parent. Set `maxRetries` to zero, propagate cancellation and disable automatic tool execution. Do not supply executor callbacks or provider-hosted tools. Keep provider-specific objects behind the adapter.
3. The worker interprets a final answer or a structured request. For the first increment accept one request per turn. Reject mixed final answers and actions, multiple requests or unknown actions. Validate names, arguments and exact permitted resources in the parent. A requested read must satisfy both tool and input permissions. New context and every subsequent turn count against limits.
4. On a permitted read or skill load, return a bounded result and continue. On a model change, continue with that model. A final answer must satisfy the commission’s declared result shape and may cite only evidence actually supplied. Record success after the parent checks authority and commits the result. Model output alone cannot establish a fact in the shared graph.
5. Stop on failure, cancellation, lost authority, exhausted limits, invalid output or timeout. No automatic retries. The parent enforces elapsed time independently of the worker and bounds each message, total context, turns, protected actions and result size. Abort outstanding requests and reap the worker, escalating to forced termination if necessary.

### Withdrawal during an action

Order the authorisation check and the start of each protected action together. For the controlled read adapter, check at the point where it reads the mapping, even if the parent queued the request earlier. For an external call, dispatch is the point at which material leaves the parent. If withdrawal wins, block the action. If dispatch wins, the parent can request cancellation but cannot recall data already sent. Record the action and its cost, withhold the response and end the attempt. Do not deliver a successful answer under withdrawn authority.

Keep a record of invalidation for open attempts when an applicable grant is withdrawn or an appointment is interrupted. Restoring authority between checks cannot revive that attempt. A fresh attempt requires its own start. Ordinary changes to unrelated grants do not invalidate the work.

## The execution record

Keep one start, ordered action records and at most one finish in a service-owned store separate from private worker memory. Authorise inspection by programme and attempt. Capture the following without credentials, raw private prompts in logs or hidden model reasoning.

- **Start** — attempt and commission, actor and principal, programme and goal revision, authority evidence and ordering, class and persona revisions, execution policy and runtime versions, limits, reserved resources and time.
- **Actions** — requested and reported model settings separately, selection reasons, exact skill and tool versions, input references offered, material actually delivered, use claimed by the agent, call outcomes and reported measurements. Retain digests or protected references for evidence. Preserve unknown measurements explicitly.
- **Finish** — performer, reporting component, elapsed time, result or failure category, output references and digests, final charges, releases and any unresolved action. Keep failures as reviewable as successes.

Commit finish and budget settlement together. Repeating the same finish is harmless. A conflicting finish cannot overwrite the first. A failed attempt does not itself end the commission or archive the agent. A separate lifecycle decision establishes its terminal outcome.

If the supervising parent observes a child failure, record a failed attempt. If the supervisor disappears without establishing the outcome, keep the start unresolved and its reservation held. An authorised replacement client can inspect that start. It cannot release the reservation, relaunch the worker or start another attempt for that commission. Defer the procedure for proving the former supervisor has lost authority and resolving abandoned starts to operational governance. Record late evidence without reopening a finished attempt or releasing protected data after withdrawal. The in-memory service demonstrates client replacement only.

## Acceptance scenarios

1. Run the Ledger example through an actual child, scripted model, pinned skill and read-only mapping tool. Check a single start, multiple turns, an evidence-backed answer, separate requested and observed settings, one finish and child exit.
2. Race two clients with the same attempt ID and then different IDs against the last attempt or shared budget. Verify one launch, no double charge and no negative balance. Test stale approval, failed spawn, duplicate finish, conflicting reuse and an unresolved start.
3. Exercise an eligible default, deterministic fallback, authorised mid-attempt switch, newly restricted evidence, insufficient context and unavailable pinned trial model. Verify that disallowed providers receive no data.
4. Run Orders and Procurement through the same Secretariat concurrently with identical local resource names. Verify independent histories, access and budgets under the same principal. Withdraw Orders before a read, after dispatch and briefly between checks. Procurement continues, and the Orders worker receives no further protected material.
5. Try an unauthorised skill, an allowed tool on a forbidden revision, a forged channel message and repeated sequence number. Confirm no forbidden action ran. Show that a model cannot enlarge its own grant.
6. Kill, hang and disconnect a worker. Exhaust each configured limit. Verify bounded shutdown, no duplicate side effects, preserved costs and the ability to start a separately authorised later attempt.
7. Reproduce the ten-unit example, then report the missing measurement late. Verify the historical measurement and the unchanged settled balance.

## Scope and implementation discretion

The builder chooses module boundaries, message encoding, fixture values, error types and test clocks. Keep the process launcher, model provider, tool adapters and storage contracts replaceable. No autonomous commissioning, live service adapter, general memory search, container orchestration, HTTP listener, event replay or scheduler. Retain the existing Phase 3.1 suite and leave the toolkit’s offline evaluation workflows unchanged.

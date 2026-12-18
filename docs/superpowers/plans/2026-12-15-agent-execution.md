# Phase 3.2 Agent Execution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run a commission in a disposable worker, account for every attempt and enforce the agent’s authority through the last protected action.

**Architecture:** The parent admits an attempt atomically, owns the model and read adapters, and settles its record. A trusted Node child runs the Chthonios loop over private IPC. Independent parent clients share controlled service state, including grant balances and invalidations.

**Tech Stack:** Node.js 24, strict TypeScript with native type stripping, `node:test`, `node:child_process`, AI SDK with an injected scripted provider.

**Spec:** [Executing a commission](../specs/2026-12-15-agent-execution-design.md) at `2af6d64`. Read the approved design alongside this plan.

## Global Constraints

- Work in `chthonios-context-agents-server` on a feature branch based on `2af6d64`. Preserve existing working-copy drafts and all 71 Phase 3.1 tests.
- One actual child process per newly admitted attempt. Use a fixed trusted entry point, one private channel and one outstanding request. No arbitrary execution, inherited credentials or service profiles.
- One start, ordered actions, at most one finish. One open or unresolved attempt per commission. No automatic retries. A failed launch consumes its attempt.
- Use nonnegative safe integer budget units. Charge each ancestor once. Keep reported measurements distinct from reservations and conservative charges.
- Deny inconsistent, absent or stale authority. Check before dispatch, release and successful finish. Do not disclose secrets, private prompts, hidden reasoning or another programme’s material.
- Pin resources by context, `apiVersion`, namespace, kind, name and revision. Treat skills and resource contents as data.
- Use the existing TypeScript configuration and `npm test`. All acceptance tests run offline with controlled data. No live model spend, service calls, HTTP, scheduler, deployment or toolkit changes.

## Review Focus

- Two server contexts reuse the same attempt ID. Neither exposes the other’s status or result (Task 1).
- A late or duplicate charge arrives after an unknown cost was settled. Preserve the original balance and history (Task 2).
- A grant is withdrawn and restored between turns. The running attempt remains invalid, while unrelated changes permit revalidation (Task 3).
- A new restricted document disqualifies the current provider. No part of the next request reaches it (Task 4).
- A child returns a valid answer and immediately exits while the deadline fires. Settle once and reap the process (Task 7).

---

## Files and test conventions

| Files | Responsibility |
|---|---|
| `src/identity.ts`, `src/authority.ts`, `test/policy.ts`, `test/service.ts` | Share Phase 3.1 eligibility and grant checks, metering and lifecycle notifications. |
| `src/execution/terms.ts`, `admission.ts`, `journal.ts`, `guard.ts` | Immutable execution constraints, admission, ordered records and action authorisation. |
| `src/execution/context.ts`, `selection.ts`, `model.ts` | Bounded material, deterministic model selection and the parent’s single-turn SDK boundary. |
| `src/execution/protocol.ts`, `loop.ts`, `worker.ts`, `supervisor.ts`, `execute.ts` | Message validation, worker decisions, process management and parent orchestration. |
| `test/execution-service.ts`, `test/execution-fixture.ts`, `test/scripted-model.ts` | In-memory shared transactions, reusable Ledger scenario and scripted SDK provider. |
| `test/*.test.ts` | Keep tests at this level to match the existing npm script. Each task names its files. |

Use `src/execution/` for the short source names in the table. Keep production code independent of the test service. Put the full service contract behind replaceable interfaces. For the Ledger fixture use context `orders`, programme `Orders`, analyst `ledger-analyst`, commission `C1`, mapping revision `7` and one pinned `chth-ctx-research` skill. Use a new execution-specific class revision or an independent fixture for these permissions. Leave the original `setup()` defaults intact. Use `import type` and explicit `.ts` paths. The commands below run from the server root. Bind the named test locals from each scenario with fresh fixtures. For each case, run the focused test red for the stated behaviour, implement the minimum change, rerun and refactor while green. Use deterministic barriers for races. Commit only the listed files from a clean index. Each task builds on the preceding tasks.

### Task 1: Admit exactly one funded attempt

**Files:** Create `src/execution/terms.ts`, `src/execution/admission.ts`, `test/execution-service.ts`, `test/execution-fixture.ts`, `test/admission.test.ts`. Modify `src/identity.ts`, `src/authority.ts`, `test/policy.ts`, `test/service.ts`.

**Interfaces**
- Consume `registry(store, context, actor, policy).eligible(id, principal, commission)`, `Policy.check`, `Policy.commission`, `TestService` and `setup()`. Extract a shared permit check retaining every existing actor, binding, assignment and mandate comparison.
- Define `AttemptKey = { context: string, attempt: string }` and `Run = AttemptKey & { actor: string, appointment: string, commission: string }`. The authenticated parent supplies the actor. `admit(service: ExecutionService, request: Run): Promise<Admission>` yields `created` with a parent-only handle, `existing` with an authorised snapshot, or `denied` with a reason. Only `created` conveys launch rights.
- `ExecutionService.prepare(request: Run): Promise<Proposal>` resolves authoritative terms, generation, policy version, evidence and exact commission-to-root chain. `claim(proposal: Proposal): Admission` is the atomic commit. `scenario(): Promise<Fixture>` creates the service, a real assigned Orders analyst and a valid request.

- [ ] **1. Test admission.** Seed two attempts allowed on C1, a seven-unit maximum, ten-unit commission and shared root, plus sibling C2. For each race synchronise clients after prepare. Exercise absent terms, wrong actor, changed assignment, suspension, withdrawal and external spend before commit. Use separate cases for duplicate IDs, the last attempt, the last shared units and the same ID in another context.

```ts
// only one client owns the launch
assert.deepEqual(same.map(x => x.kind).sort(), ['created', 'existing'])
assert.equal(sibling.kind, 'denied')
assert.equal(root.available, 3)
assert.equal(attemptsUsed, 1)
// stale proposals and conflicting reuse write nothing
assert.equal(stale.kind, 'denied')
assert.deepEqual(after, before)
assert.equal(conflict.kind, 'denied')
assert.equal(otherContext.kind, 'created')
assert.equal(unauthorisedRetry.kind, 'denied')
```

- [ ] **2. Run** `node --test test/admission.test.ts`. Expect missing admission or a second successful claim.
- [ ] **3. Implement terms and eligibility.** Key immutable task, result schema, allowed and initial inputs, trigger, skill versions, attempt limit, per-attempt cap, exclusive deadline, turn/action/message/context/output limits and trial pins to the exact commission. Require separate class and grant execution policies. Reject invalid limits and overflow. Keep identity-only eligibility working without execution terms. Share the chain walk in `TestPolicy.currentCommission`. Preserve original class and grant ceilings. For admission check the additional reservation against current headroom, for ongoing work validate its existing hold, and keep `eligible` read-only.
- [ ] **4. Implement the claim.** Recheck identity, authorisation and versions inside the service transaction. Resolve identical authorised duplicates before capacity checks, including after settlement. Hide records from unauthorised callers. Compare all account balances and open-attempt indexes before any mutation. Use structured tuple keys and a single synchronous commit in the fixture. Freeze or clone snapshots at trust boundaries. Authorise retries and inspection with a separate, exact programme and attempt scope. Distinguish a caller lacking read permission from a caller still entitled to see a recorded failure after losing permission to work. Integrate `TestPolicy.spend` with held balances. Record start fields from the spec, including pinned revisions, authority order, runtime, attempt caps and reservation. Keep the launch handle out of snapshots.
- [ ] **5. Run** `npm test`. Expect green admission races and all 71 original tests.
- [ ] **6. Commit** `git add -- src/identity.ts src/authority.ts src/execution/{terms,admission}.ts test/{policy,service,execution-service,execution-fixture,admission.test}.ts && git commit -m "Admit a single attempt against shared commission limits"`.

### Task 2: Record actions and settle the budget once

**Files:** Create `src/execution/journal.ts` and `test/journal.test.ts`. Modify `src/execution/admission.ts`, `test/execution-service.ts`, `test/execution-fixture.ts` and `test/policy.ts`.

**Interfaces**
- Consume the Task 1 handle, start record and reservation. Define `Journal.begin(handle: Handle, action: Action): Ticket`, `complete(ticket: Ticket, report: Report): void`, `finish(handle: Handle, finish: Finish): Snapshot`, `inspect(actor: string, key: AttemptKey): Snapshot` and `appendMeasurement(ticket: Ticket, measurement: Measurement): void`. Keep writes inside the shared service. Extend the start snapshot from Task 1 without changing its key. Use statuses `running`, `unresolved`, `succeeded` and `failed`. If the service cannot establish that an owner is gone, preserve `running` and the reservation. Simulate confirmed supervisor loss explicitly in the fixture.
- `Snapshot` exposes an immutable start, ordered action records, optional finish and status. Never expose mutable internals. Key action tickets by attempt and sequence. Report cost as integer units or unknown.

- [ ] **1. Test the ten-unit example.** Reserve seven. Spend two, dispatch another action capped at three and lose its reply. Finish, deliver a late measurement twice, then try conflicting finish and unauthorised inspection. Drop another supervisor without a finish.

```ts
// five charged, two released, three unknown at settlement
assert.deepEqual([finish.charged, finish.released, finish.measured], [5, 2, 2])
assert.equal(root.available, 5)
assert.deepEqual(repeated.finish, finish)
assert.equal(late.measurements.length, 1)
assert.throws(conflictingFinish)
assert.throws(crossProgrammeRead)
assert.equal(abandoned.finish, undefined)
assert.equal(replacement.kind, 'denied')
```

- [ ] **2. Run** `node --test test/journal.test.ts`. Expect missing journal or incorrect settlement.
- [ ] **3. Implement the journal.** Check handle ownership, sequence, action limits and the maximum charge against the hold before dispatch. Distinguish undispatched work from an in-flight unknown. Refuse negative, nonfinite or unsafe charges. Treat a reported overrun as a failed action with a capped conservative charge and record the anomaly. Capture actual zero distinctly from missing cost. Keep reporter, performer, settings, input delivery, usage claims, references, digests, elapsed time and failure category separate. Scope inspection to a current permission for the programme and attempt, including duplicate retrieval.
- [ ] **4. Implement settlement.** Atomically persist the first finish, convert holdings to charges across every account and clear only that commission’s open index. Compare immutable finish inputs on retries. Late reports append keyed evidence without changing the finish or balance. Confirmed supervisor loss invalidates its handle and leaves an unresolved start and hold. No replacement acquires its handle. Test the last permitted retry after a known failed finish.
- [ ] **5. Run** `npm test`. Expect all balances, duplicate and abandoned-start cases green.
- [ ] **6. Commit** `git add -- src/execution/{admission,journal}.ts test/{execution-service,execution-fixture,policy,journal.test}.ts && git commit -m "Record attempts and settle confirmed and uncertain charges once"`.

### Task 3: Order protected actions against withdrawal

**Files:** Create `src/execution/guard.ts` and `test/guard.test.ts`. Modify `src/execution/{admission,journal}.ts` and `test/{execution-service,execution-fixture,policy,service}.ts`.

**Interfaces**
- Consume `Handle`, `Ticket` and the Task 1 authority checks. Produce `guarded<T>(handle: Handle, action: Action, invoke: (signal: AbortSignal) => Promise<T>): Promise<T>` bound to the service and supervisor signal. `ExecutionService.invalidate(scope: Scope, reason: string): void` marks affected open attempts. `Journal.finish` validates success at commit.

- [ ] **1. Test both orderings.** Gate a queued mapping read before it actually accesses bytes. Withdraw before access, after access but before delivery, and briefly between calls. Repeat with a principal rotation, suspension and reinstatement, class revision adoption, terminal outcome, binding withdrawal, exclusive deadline and an unrelated Procurement change.

```ts
// withdrawn work never releases more data
assert.equal(readsBeforeWithdrawalWins, 0)
assert.equal(dispatchedBeforeWithdrawal, 1)
assert.equal(deliveriesAfterWithdrawal, 0)
assert.equal(restoredAttempt.invalidated, true)
assert.equal(unrelatedAttempt.invalidated, false)
assert.equal(staleResult.status, 'failed')
```

- [ ] **2. Run** `node --test test/guard.test.ts`. Expect a restored permission to revive work or an unchecked delivery.
- [ ] **3. Implement versioned guards.** Index open attempts by context and relevant appointment, binding, commission and ancestor grants. Latch invalidations inside existing mutation paths even on immediate restoration. Revalidate unrelated changes. Couple the final check and ticket issue to synchronous dispatch. Move any queue wait before this boundary. Check again at actual controlled reads, before returning material and at success commit. Abort in-flight calls on revocation. Capture costs even on denial and allow failure settlement after loss of work authority. Avoid reopening a completed attempt.
- [ ] **4. Run** `npm test`. Expect no stale delivery, double charge or unrelated interruption.
- [ ] **5. Commit** `git add -- src/execution/{admission,journal,guard}.ts test/{execution-service,execution-fixture,policy,service,guard.test}.ts && git commit -m "Enforce current authority through dispatch and delivery"`.

### Task 4: Assemble authorised context and select a model

**Files:** Create `src/execution/{context,selection}.ts`, `test/context.test.ts`. Modify `src/execution/terms.ts` and `test/{execution-service,execution-fixture}.ts`.

**Interfaces**
- Consume the admitted execution terms and `guarded`. Define `ResourceRef` with all six fields in Global Constraints. `assemble(handle: Handle): Promise<Context>`, `loadSkill(handle: Handle, ref: ResourceRef): Promise<Material>` and `readInput(handle: Handle, tool: string, ref: ResourceRef): Promise<Material>` are parent operations. `selectModel(policy: ModelPolicy, context: Context, remaining: number, now: number, requested?: string): Selection` returns an exact candidate and operational reason or a typed constraint.

- [ ] **1. Test scoped material.** Use two programmes with the same local mapping name. Permit Ledger mapping revision 7 and a pinned research skill. Deny revision 8, wrong namespace, wrong API group, a disallowed tool and a substituted skill. Exercise default, fallback, permitted switch, fixed settings, unsupported tools, insufficient capacity and a new restricted result.

```ts
// only delivered evidence is citable
assert.deepEqual(context.delivered, [mapping7])
await assert.rejects(readRevision8)
await assert.rejects(loadUnpinnedSkill)
assert.equal(preferred.model, 'standard')
assert.equal(afterRestrictedRead.model, 'local')
assert.equal(disallowedProviderCalls, 0)
assert.equal(unavailablePin.kind, 'constraint')
```

- [ ] **2. Run** `node --test test/context.test.ts`. Expect missing context assembly or an ineligible selection.
- [ ] **3. Implement exact resolution.** Use the controlled service for pinned persona, constraints, allowed trigger and initial data. Keep offered references separate from delivered revisions. Resolve only requested, permitted skill descriptions and guidance. Require both tool permission and exact input scope. Carry sensitivity, location restrictions and UTF-8 byte counts with material. Charge each read through the guard. Treat text as inert. Keep a parent-owned record of delivered items and digests.
- [ ] **4. Implement deterministic choice.** Intersect the ordered class catalogue with every applicable grant, execution terms, capability, provider, location, sensitivity, full next context size, remaining time and cost cap. Apply fixed trial settings strictly. Otherwise honour an eligible explicit request, prefer the eligible default initially, then use declared order. Retain the current eligible model until a switch. Withhold all data on failure. Record policy revision, reason and exact selection.
- [ ] **5. Run** `npm test`. Expect scoped reads and every model policy case green.
- [ ] **6. Commit** `git add -- src/execution/{context,selection,terms}.ts test/{context.test,execution-service,execution-fixture}.ts && git commit -m "Bound execution context and choose an eligible model deterministically"`.

### Task 5: Make one cancellable SDK call

**Files:** Create `src/execution/model.ts`, `test/{scripted-model,model.test}.ts`. Modify `package.json` and `package-lock.json`.

**Interfaces**
- Consume `Selection` and `Context`. Define `modelAdapter(resolve: (id: string) => Exclude<LanguageModel, string>): ModelAdapter` with `generate(turn: Turn, signal: AbortSignal): Promise<Reply>`. Resolve to an injected provider object only. `Reply` carries one candidate text response plus separate reported metadata, usage and a charge report. No provider objects cross IPC.

- [ ] **1. Test the real SDK boundary.** Use `npm install --save-exact --ignore-scripts --no-audit ai@7.1.5 zod@4.6.7` in the implementation checkout. Use [AI SDK testing utilities](https://ai-sdk.dev/docs/ai-sdk-core/testing) with `MockLanguageModelV4` from `ai/test` with scripted successes, a retryable error, cancellation, truncated output and absent usage. Never select a default gateway.

```ts
// exactly one provider invocation per requested generation
await assert.rejects(retryableTurn)
assert.equal(providerCalls, 1)
assert.equal(providerOptions.tools?.length ?? 0, 0)
assert.equal(cancelledSignal.aborted, true)
assert.equal(reply.reported.model, 'observed-model')
assert.equal(reply.cost, undefined)
```

- [ ] **2. Run** `node --test test/model.test.ts`. Expect missing adapter or incorrect retry behaviour.
- [ ] **3. Implement** [one generation](https://ai-sdk.dev/docs/reference/ai-sdk-core/generate-text) with `generateText`, `maxRetries: 0`, bounded output, `abortSignal` and telemetry disabled. Send only approved text and the one-response JSON contract. No SDK tools, provider-hosted actions or automatic loop. Reject unsupported finish reasons, extra actions or unsupported pinned settings. Keep raw reasoning, prompts, provider errors and secrets out of records. Map reported settings without filling gaps from requested values. Use explicit fixture rates for measured units, preserving unknowns. Provide a synchronous `maximumCharge(turn: Turn): number` on the adapter. Cap input and output to that quote before submitting a call. Recheck authority at the provider invocation if SDK preparation yields first.
- [ ] **4. Run** `npm test`. Expect one call even for a retryable failure and no network or credentials.
- [ ] **5. Commit** `git add -- package.json package-lock.json src/execution/model.ts test/{scripted-model,model.test}.ts && git commit -m "Adapt a single AI SDK generation with explicit cancellation"`.

### Task 6: Own the worker loop and validate messages

**Files:** Create `src/execution/{protocol,loop,worker}.ts` and `test/loop.test.ts`.

**Interfaces**
- Consume the safe projection of `Context` and model response text. Define `parseFrame(raw: unknown, limit: number): Frame`, `parseDecision(text: string): Decision` and `runLoop(initial: Initial, exchange: Exchange): Promise<void>`. `Exchange` sends one request and awaits its matching response. `worker.ts` is the fixed trusted child entry point.
- Parent initiates with `init` at sequence 0. Child requests `turn`, `describeSkill`, `loadSkill`, `read`, `switch`, `answer` or `stop` starting at 1. Parent replies to the same sequence with `ok`, `reselect`, `end` or `cancel`. Only the parent assigns the opaque channel ID. Allow an out-of-band cancellation on the current sequence.

- [ ] **1. Test protocol and loop.** Script a skill request, a read, a required reselection and an answer. Also test an explicit permitted switch and a request that would violate trial settings. Send mixed actions and answers, multiple actions, unknown fields, malformed JSON, wrong channel, repeated or skipped sequences, an unsolicited reply, concurrent messages and a multibyte payload just over the cap.

```ts
// worker makes at most one request at a time
assert.deepEqual(requests, ['turn','loadSkill','turn','read','turn','switch','turn','answer'])
assert.equal(maxOutstanding, 1)
for (const raw of invalidFrames) assert.throws(() => parseFrame(raw, limit))
assert.throws(() => parseDecision(mixedAnswer))
assert.equal(repeatedActions, 0)
assert.deepEqual(explicitSwitchModels, ['standard', 'local'])
assert.equal(forbiddenSwitchCalls, 0)
```

- [ ] **2. Run** `node --test test/loop.test.ts`. Expect absent protocol or acceptance of invalid messages.
- [ ] **3. Implement** strict discriminated JSON frames with UTF-8 limits and independent channel state on both ends. Separate shape validation from sequence and outstanding-request checks. Carry no authority fields from the child. Retain turn history in the worker. Count a reselect response as a control exchange, with no generation charge or provider call. For a normal switch require a model ID and a short reason. Let the parent reconstruct the approved request from its own delivered transcript and validated requests, never arbitrary worker-supplied prompts. Parse exactly one model decision. Validate the corresponding worker request against that decision in the parent. Handle `reselect` with control code, without a call to the disqualified model. Stop on `end`, cancellation, invalid response or parent disconnect.
- [ ] **4. Run** `npm test`. Expect the scripted sequence and rejection cases green.
- [ ] **5. Commit** `git add -- src/execution/{protocol,loop,worker}.ts test/loop.test.ts && git commit -m "Drive one validated execution loop per worker"`.

### Task 7: Supervise and reap a real worker

**Files:** Create `src/execution/supervisor.ts`, `test/supervisor.test.ts` and `test/fixtures/execution-child.ts`. Modify `src/execution/{worker,protocol}.ts` as needed.

**Interfaces**
- Consume `Frame` and `Initial`. Define `supervise(initial: Initial, dispatch: Dispatch, signal: AbortSignal, launcher: Launcher): Promise<Exit>`. `Dispatch` accepts a validated child request and abort signal and returns one parent response. `Launcher` owns process creation. The production launcher resolves only `worker.ts` relative to its module. Inject the test-only fault launcher from the test harness.

- [ ] **1. Test real child behaviour.** Confirm a different PID, no sentinel secret from the parent environment and no inherited Node flags. Simulate launch failure, crash, disconnected IPC and a hung child. Exercise timeout during dispatch, forged frames, an immediate exit after an answer and a parent disconnect. Use explicit ready/exit barriers and a hard outer test timeout.

```ts
// timeout and answer cannot both win
assert.notEqual(childPid, process.pid)
assert.equal(inheritedSecret, false)
assert.equal(terminalEvents.length, 1)
assert.equal(activeChildren.size, 0)
assert.equal(actionsAfterDisconnect, 0)
assert.equal(hungChild.forced, true)
```

- [ ] **2. Run** `node --test test/supervisor.test.ts`. Expect missing process management or duplicate terminal signals.
- [ ] **3. Implement** `fork` with the fixed module, explicit empty `execArgv`, minimal environment, private IPC and no inherited standard streams. Validate channel and bounds before dispatch. Use one terminal transition for errors, deadline, cancellation, disconnect and child exit. Abort pending work, stop accepting messages, request shutdown, then force termination after a bounded grace period. Clear timers and await child close even when an adapter ignores cancellation. A successful finish must already be committed before sending `end`. A later exit cannot overwrite it.
- [ ] **4. Run** `npm test`. Expect bounded shutdown, no surviving children or duplicate dispatch.
- [ ] **5. Commit** `git add -- src/execution/{supervisor,worker,protocol}.ts test/supervisor.test.ts test/fixtures/execution-child.ts && git commit -m "Supervise a disposable Node process per attempt"`.

### Task 8: Execute Ledger and prove independent panel work

**Files:** Create `src/execution/execute.ts`, `test/execution.test.ts` and `docs/execution.md`. Modify `test/{execution-fixture,scripted-model}.ts`.

**Interfaces**
- Compose Tasks 1–7 behind `executor(deps: Dependencies).run(request: Run, signal?: AbortSignal): Promise<RunResult>`. Inject the service, model adapter, controlled read and skill adapters, clock and launcher. Return a denied reason or an authorised existing or newly finished snapshot. Expose no handle or private provider state.

- [ ] **1. Test the public operation.** Assign the Ledger analyst C1, use a pinned research skill, read mapping revision 7 on demand and return a structured finding with a nonempty answer and evidence list citing that revision. Use a separate run for reselection when the mapping raises sensitivity. Confirm the original provider receives no further request. Race duplicate runs and then run Orders and Procurement concurrently for one Secretariat with same-named mappings. Withdraw Orders during the read. Repeat with failed launch, forged output citations, an unavailable pinned model, invalid result shape, failed child, duplicate finish and exhaustion of every configured limit.

```ts
// Ledger runs through the actual child and SDK adapter
assert.deepEqual([starts, launches, providerCalls, finishes, exits], [1,1,3,1,1])
assert.deepEqual(answer.evidence, [mapping7])
assert.equal(record.start.performer, analyst.id)
assert.equal(record.finish.reporter, 'agent-server')
assert.equal(record.actions.some(a => a.kind === 'loadSkill'), true)
assert.equal(record.actions.some(a => a.kind === 'read'), true)
// same principal, separate mandates
assert.equal(orders.status, 'failed')
assert.equal(procurement.status, 'succeeded')
assert.equal(ordersMaterialInProcurement, false)
assert.equal(deniedProviderCalls, 0)
assert.equal(failedSpawn.attemptsUsed, 1)
assert.deepEqual(restrictedRun.models, ['standard','standard','local'])
assert.equal(restrictedRun.standardSawMapping, false)
for (const failed of limitCases) assert.equal(failed.status, 'failed')
```

- [ ] **2. Run** `node --test test/execution.test.ts`. Expect a missing executor or an incorrect lifecycle count.
- [ ] **3. Implement orchestration.** Only a successful new claim launches. Resolve bounded context, select the initial model and run the guarded request handlers. Count actual generations, protected actions and bytes separately. Check all evidence references against delivered revisions and validate the commission’s result schema. Store outputs under scoped references with SHA-256 digests. Commit success before acknowledging the answer. Convert every post-claim failure into a single classified finish when an observer knows the outcome. If the supervisor disappears leave the hold untouched. Never treat a finish as a commission outcome, write a finding into shared memory or automatically retry.
- [ ] **4. Document** the internal entry point, scripted example, test commands, authority and isolation boundaries and unresolved-start limitation in `docs/execution.md`. Preserve any local documentation drafts. Do not advertise a live model connection or durable service.
- [ ] **5. Verify** `npm ci --offline --ignore-scripts --no-audit && npm test && git diff --check` after the SDK packages have been cached. Expect strict type checking, the original 71 plus new cases, zero failures or skips, no unhandled rejections, no pending child processes and clean whitespace. Verify the committed tree independently before handoff.
- [ ] **6. Commit** `git add -- src/execution/execute.ts test/{execution.test,scripted-model,execution-fixture}.ts docs/execution.md && git commit -m "Execute an authorised commission through the supervised agent loop"`.

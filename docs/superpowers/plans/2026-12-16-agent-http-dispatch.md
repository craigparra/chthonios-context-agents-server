# HTTP Dispatch and Agent Subscriptions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Accept native and explicitly typed Chthonios publications over HTTP, respond immediately and delegate authorised observations, resumptions and commissioning requests.

**Architecture:** Fastify verifies one publication and hands it to a bounded in-memory dispatcher. One immutable subscription snapshot selects candidates, then a controlled service verifies scope and current permissions at each effect. Only resumption enters the existing supervised executor.

**Tech Stack:** Node.js 24, strict TypeScript, Fastify 5.8.4, Zod, `node:test`, the existing scripted AI SDK provider and real child processes.

**Spec:** [HTTP dispatch and agent subscriptions](../specs/2026-12-16-agent-http-dispatch-design.md), approved at `6c57530`. Read the spec alongside each task. This is dispatch from Phase 3.4.

## Global Constraints

- Work in an isolated feature worktree of `chthonios-context-agents-server` based on the plan commit. Preserve all existing drafts and the 210 offline tests.
- One CloudEvents 1.0 binary-mode publication per `POST /events`. Native JSON body, transport metadata in headers. Empty 202 after local validation and before matching or service work.
- Use the existing TypeScript settings, explicit `.ts` imports, type-only imports and `npm test`. Use controlled data, loopback HTTP and no live services, credentials, models, broker or Kubernetes.
- Match only declarative exact conditions. Every effect requires current authority. Never mix server contexts, appointments, programmes, mandates, commissions or budgets.
- No model for routing, observation or initiation. No caller credentials, raw body, arbitrary headers or private selector values in worker inputs, stored observations or diagnostics.
- Best effort only. No durable queue, receipts, delivery retries, windowing, cross-POST deduplication, replay or scheduler. Keep observation and initiation behind controlled service interfaces.
- No changes to the toolkit, pack or main server. The Knative migration and producer milestone identities remain separate dependencies.

## Review Focus

- A duplicated header arrives with different casing, or an escaped JSON key repeats an earlier member. Reject before dispatch (Tasks 1 and 8).
- A high-volume Statement has the right RDF name in the wrong API group. Unrelated candidates must remain untouched (Task 2).
- A slower refresh returns after a newer revision disabled a subscription. Never reinstall the old route or extend its lifetime (Task 3).
- A delegated response uses a parent annotation copied from another programme or a previous resource incarnation. Require independent scope evidence (Task 5).
- A subscription changes after preparation but before claim. Deny stale work without reserving funds. After admission only live execution authority governs continuation (Task 6).

---

## File map and conventions

| Files under `src/dispatch/` | Responsibility |
| --- | --- |
| `publication.ts`, `http.ts` | Wire contract and Fastify adapter. Extract shared duplicate detection into `src/json.ts` from `src/execution/protocol.ts`. |
| `subscriptions.ts`, `cache.ts` | Validate class selectors, subscriptions and bindings. Compile and refresh per-context indexes. |
| `delegation.ts`, `responses.ts` | Group eligible interests, project safe references and call service ports. |
| `dispatcher.ts`, `server.ts` | Capacity, counters, asynchronous handoff, composition and lifecycle. |
| `src/execution/admission.ts`, `src/execution/execute.ts` | Carry an optional service-issued activation to the existing atomic claim. |

Keep tests in `test/*.test.ts` to match the existing script. Share example data in `test/dispatch-fixture.ts` and service state in `test/dispatch-service.ts`. Reuse `scenario()`, `panels()`, `ExecutionFixture` and `decisions()`. Do not import test modules into production code. Each task below names its files. Run from the server root with a clean index. Bind assertion variables using fresh scenarios. Use barriers and injected clocks for races. Repeat red, green and refactor for each behaviour. Before each commit run `npm test && git diff --check` and require strict type checking, all old and new tests green and clean whitespace.

### Task 1: Validate one native resource publication

**Files:** Create `src/json.ts`, `src/dispatch/publication.ts`, `test/dispatch-fixture.ts`, `test/publication.test.ts`. Modify `src/execution/protocol.ts`.

**Interfaces:**
- Consume the spec's complete example. Export `sample(): { rawHeaders: string[], body: Buffer, verify: Verify }` with synthetic authorisation. Keep the native Event and optional headers in a literal fixture. Export `source(): Source` and `publication(): Publication` for the spec's `urn:chthonios:orders` and `orders` context.
- `parseUnique(raw: string): unknown` serves both the existing protocol decoder and `readPublication(rawHeaders: readonly string[], body: Uint8Array, verify: Verify): Publication`. Invalid contract input throws `InputError` with a fixed status in 400, 401, 403 or 415. Task 8 enforces 413.
- `Verify = (credential: string) => readonly Source[] | undefined`. Each Source binds one source URI to one context, a catalogue of apiVersion/kind pairs with namespaced flags, permitted native types and explicit workflow type-to-kind lists. `nativeType(apiVersion: string, kind: string): string` reverses group labels.
- Publication owns `context, source, id, type, verb, resource` and optional `correlation, cause, timestamp, resourceId`. Use strings except epoch milliseconds and the native JSON object. Type its apiVersion, kind and metadata, preserve all resource fields. Represent global scope by absent namespace internally.

- [ ] **1. Test “raw Event and broker delivery agree”.** Remove optional headers and compare routing identity. Also use an explicit review with a distinct ID, cause and custom verb. Exercise missing CE fields, wrong scope, empty identity, strings containing encoded JSON, wrappers, invalid UTF-8, duplicate nested members, conflicting Chthonios headers and unauthorised sources.

```ts
assert.equal(event.type, 'org.chthonios.iac.v1.Event')
assert.deepEqual(event.resource, JSON.parse(sample().body.toString()))
assert.equal(explicit.type, 'org.chthonios.context.evidence.review')
assert.deepEqual([noCredential, forbiddenType, repeatedCeId, escapedDuplicate], [401, 403, 400, 400])
assert.deepEqual([globalWithNamespace, namespacedWithoutNamespace, conflictingVerb], [400, 400, 400])
```

- [ ] **2. Run** `node --test test/publication.test.ts`. Expect the missing publication module or failed contract assertions.
- [ ] **3. Implement** the interfaces above. Read original header pairs before merging, reject duplicate contract names case-insensitively and compare all supplied aliases. Support application/json with optional UTF-8 charset. Verify credentials locally and select exactly one source. Validate disjoint workflow and native types against its catalogue. Treat unknown permission as forbidden and malformed identity as invalid. Strictly decode bytes, reuse the duplicate-member check, omit arbitrary headers from the result and sanitise errors.
- [ ] **4. Run** `node --test test/publication.test.ts test/loop.test.ts`. Expect both suites green, including earlier IPC rejection cases.
- [ ] **5. Commit** `git add -- src/json.ts src/execution/protocol.ts src/dispatch/publication.ts test/dispatch-fixture.ts test/publication.test.ts && git commit -m "Validate binary CloudEvents with a native Chthonios body"`.

### Task 2: Compile class interests into a deterministic index

**Files:** Create `src/dispatch/subscriptions.ts` and `test/subscriptions.test.ts`. Extend `test/dispatch-fixture.ts`.

**Interfaces:**
- Consume `Publication`, `Source`, `nativeType` and the spec's two YAML examples as plain objects. Export `compile(config: Configuration, limits: MatchLimits): Index` and `Index.match(event: Publication): { hits: Hit[], examined: number }`. `MatchLimits` bounds path depth, predicates per subscription and candidates per bucket. Reject configurations exceeding limits.
- Configuration carries context, increasing integer revision, source catalogues, approved class revisions and selectors, subscription resources with immutable revisions, activation approvals and scope bindings. Keep class configuration separate from the identity store, joined by class revision. Each approval binds an exact resource revision including labels, allowed response and configuration namespace to an authorised class. Use the three distinct approval levels from the spec.
- Hit contains the qualified subscription reference and revision, response kind and a copy of its binding. Binding carries ID and revision, context, appointment, generation, class revision, programme, mandate, qualified subject scope, response grant, applicable commission and commissioning policy. Use `'observe' | 'resume' | 'initiate'` as string literals. Only active appointments with matching generation qualify. Require commission scope for temporary agents and resume, and a policy for initiate. Export `configuration(): Configuration` in the fixture using the class selector and subscription from the spec.

- [ ] **1. Test “only the exact Statement bucket is evaluated”.** Include 1,000 unrelated subscriptions, one exact candidate and 10,000 publications. Vary source, RDF API group, verb, labels, absent selector, approval level, temporary assignment and configuration namespace. Match Event creation separately from series updates and from explicit workflow types.

```ts
assert.equal(totalExamined, 10_000)
assert.equal(wrongRdfGroup.hits.length, 0)
assert.deepEqual([eventCreate, seriesUpdate, legacy, explicitOnly].map(x => x.hits.length), [1, 0, 0, 1])
assert.equal(emptySelector.hits.length, 0)
assert.deepEqual([wrongApproval, missingAssignment, wrongNamespace].map(x => x.hits.length), [0, 0, 0])
assert.equal(inheritedValueMatches, 0)
assert.throws(() => compile(executablePredicate, limits))
```

- [ ] **2. Run** `node --test test/subscriptions.test.ts`. Expect missing compiler or failing selection assertions.
- [ ] **3. Implement** `compile` and `match`. Validate strict resource specs, nonempty verb lists and exact label intersections. Require an explicit `context.chthonios.org/protocol: "1"` condition when matching the process, transition or workflow annotations in that group. Cover `spec.series.count` with an update-only match and preserve legacy native creation filters. Keep annotation keys literal. Allow only bounded own-property paths rooted at `spec` with simple identifiers, no prototype keys, scripts, operators, regexes or arrays. Reject partial individual RDF references. Use typed scalar equality. Index by a collision-free tuple of context, source, CE type, API version, kind and verb. Return stable hits without exposing mutable index state. A hit still requires service scope verification.
- [ ] **4. Run** `node --test test/subscriptions.test.ts`. Expect deterministic results and no unrelated candidate evaluations. Mutating supplied configuration or returned hits must not affect later matches.
- [ ] **5. Commit** `git add -- src/dispatch/subscriptions.ts test/{dispatch-fixture,subscriptions.test}.ts && git commit -m "Index authorised subscription revisions by publication identity"`.

### Task 3: Refresh immutable routing snapshots

**Files:** Create `src/dispatch/cache.ts`, `test/dispatch-cache.test.ts`.

**Interfaces:**
- Consume `Configuration`, `compile`, `MatchLimits` and `Index`. A `ConfigSource` provides `load(context: string): Promise<Configuration>` and `watch(changed: (context: string) => void): () => void` for configuration, adoption, appointment and grant changes.
- `routeCache(source: ConfigSource, contexts: readonly string[], limits: MatchLimits, clock: Clock, refreshMs: number, ttlMs: number): Cache`. Inject `Clock.now(): number` in monotonic milliseconds and `Clock.every(ms: number, tick: () => void): () => void`. Expose `start(): Promise<void>`, `refresh(context: string): Promise<void>`, `capture(context: string): Snapshot | 'missing' | 'expired'` and `close(): void`. Snapshot holds context, revision, expiresAt and index.

- [ ] **1. Test “late refresh cannot restore a disabled selector”.** Hold an old load, publish revision 3, release revision 2, then fail refresh with invalid configuration. Advance the fake clock through expiry. Also test initial failure, an unchanged successful reload, a periodic repair after missed notification and independent contexts.

```ts
assert.equal(capturedBefore.index.match(event).hits.length, 1)
assert.equal(current.revision, 3)
assert.equal(current.index.match(event).hits.length, 0)
assert.equal(cache.capture('orders'), 'expired')
assert.equal(watchesAfterClose, 0)
```

- [ ] **2. Run** `node --test test/dispatch-cache.test.ts`. Expect missing cache or incorrect revision.
- [ ] **3. Implement** the cache. Watch before initial load. Compile a whole detached configuration, reject wrong contexts and ignore older revisions. Equal revisions may renew only identical data from a fresh successful load. Prevent delayed earlier loads from extending expiry. Retain a last good entry only while `now < expiresAt`. Coalesce refresh bursts with bounded outstanding work. Close timers and watchers and ignore late results.
- [ ] **4. Run** `node --test test/dispatch-cache.test.ts`. Expect all races green with no open timers.
- [ ] **5. Commit** `git add -- src/dispatch/cache.ts test/dispatch-cache.test.ts && git commit -m "Refresh complete routing snapshots per server context"`.

### Task 4: Group responses without combining authority

**Files:** Create `src/dispatch/delegation.ts`, `test/delegation.test.ts`.

**Interfaces:**
- Consume `Publication` and `Hit`. Export `delegate(event: Publication, hits: readonly Hit[], maxEffects: number): Delegation[] | 'overflow'`. One Delegation holds context, appointment and a list of Effects.
- An Effect identifies one response, target and scope, retaining all contributing binding and subscription revisions separately. Include a `Notice` containing source, publication ID, verb, type, qualified resource identity, optional revision, graph hint, correlation, cause, publication time and Event occurrence time. Use `resourceKey` from `src/execution/terms.ts` for scoped resource revisions. Read `iac.chthonios.org/revision` as a nonempty string or normalise a safe nonnegative integer to its decimal string. Unusable revisions cannot prove scope. Keep global or unversioned notices distinct.

- [ ] **1. Test “one Secretariat receives independent scoped effects”.** Match two equivalent Orders observations, an initiation and a Procurement observation. Reverse hit order, repeat one hit and try an over-limit fan-out.

```ts
assert.equal(groups.length, 1)
assert.deepEqual([effects.length, ordersObservation.contributors.length], [3, 2])
assert.deepEqual(reversed, groups)
assert.doesNotMatch(JSON.stringify(groups), /private note|secret credential/)
assert.equal(delegate(event, hits, 2), 'overflow')
```

- [ ] **2. Run** `node --test test/delegation.test.ts`. Expect missing delegation module or incorrect counts.
- [ ] **3. Implement** deterministic grouping by context and appointment, then programme, mandate, subject, applicable commission, response and target graph or policy. Preserve separate proofs. Never combine partial grants. Sort by full tuple and drop the entire publication on overflow before effects. Project only Notice fields, retaining the parent or Statement context as an untrusted hint. Keep `spec`, notes and arbitrary annotations local to matching.
- [ ] **4. Run** `node --test test/delegation.test.ts`. Expect order-invariant results including separate temporary assignments and identical names across contexts.
- [ ] **5. Commit** `git add -- src/dispatch/delegation.ts test/delegation.test.ts && git commit -m "Delegate once per appointment and isolate each response scope"`.

### Task 5: Verify scope and commit observations or commissioning requests

**Files:** Create `src/dispatch/responses.ts`, `test/dispatch-service.ts`, `test/responses.test.ts`.

**Interfaces:**
- Consume `Effect`, `Notice`, `ConfigSource`, `ExecutionFixture`, `scenario({service})` and `panels()`. Export `Outcome = 'dispatched' | 'denied' | 'failed' | 'capacity'` and `ResponseStore.commit(effect: Effect): Promise<'dispatched' | 'denied'>` for observe and initiate. Export `respond(store: ResponseStore, effect: Effect): Promise<Outcome>`. Deny resume here until Task 6.
- In tests provide `DispatchService` implementing ResponseStore and ConfigSource around the same ExecutionFixture. Store current bindings, approvals, permission facts, trusted revision/occurrence associations, opportunities, scoped observations and requests. Reuse appointment and policy state directly. Expose fixture operations for replacing configuration, withdrawing response grants and arranging barriers before commit.

- [ ] **1. Test “scope proof and permission meet at commit”.** Supply the exact Orders parent and trusted association. Vary the parent, access, class revision, principal, assignment and response grant between selection and commit. Try a deleted or moved subject, absent revision with and without a trusted publication record, expired mandate and a response assembled from two insufficient grants.

```ts
assert.deepEqual([forgedParent, unknownMove, missingProof, revoked], Array(4).fill('denied'))
assert.equal(verifiedOccurrence, 'dispatched')
assert.deepEqual([observations.length, requests.length, modelCalls], [1, 1, 0])
assert.equal(newCommissions, 0)
assert.doesNotMatch(JSON.stringify(observations), /private note|prompt text/)
```

- [ ] **2. Run** `node --test test/responses.test.ts`. Expect a missing store or failed permission assertions.
- [ ] **3. Implement** the port and fixture. In a single synchronous commit after any preparation verify current selector membership, exact approved revisions, generation, principal, grant chain, subject access and effect-specific permission. Require a complete live contributor. Resolve scope from trusted exact resource revision or source and publication ID bound to the occurrence, resource and scope. Reject contradictory hints. Use the authorised instance graph for an observation. Store only safe references, scope, occurrence metadata and attribution. A trusted notice record must agree with supplied scope hints and revision. Never use an ID alone to override contradictory evidence. Resolve exactly one eligible initiation opportunity by scope, policy and expected occurrence. Atomically accept at most one request per opportunity across publication IDs. Deny ambiguous or expired opportunities. Never create an agent, commission or worker. Sanitize errors into fixed outcomes.
- [ ] **4. Run** `node --test test/responses.test.ts`. Expect one request across racing native and explicit publications, independent observations per POST, and no protected write after withdrawal.
- [ ] **5. Commit** `git add -- src/dispatch/responses.ts test/{dispatch-service,responses.test}.ts && git commit -m "Verify graph scope and commit authorised non-model responses"`.

### Task 6: Admit a waiting activation through Phase 3.2

**Files:** Modify `src/dispatch/responses.ts`, `src/execution/admission.ts`, `src/execution/execute.ts`, `test/dispatch-service.ts`, `test/execution-service.ts`. Create `test/resume.test.ts`.

**Interfaces:**
- Consume the Task 5 checks, `Run`, `Proposal`, `ExecutionService.prepare/claim`, `executor(deps).run` and the Ledger fixture. Define an opaque `Activation` capability in admission.ts. A new `ResponseStore.resolve(effect: Effect): Promise<{ request: Run, activation: Activation } | undefined>` issues it only for resume.
- Extend `admit(service: ExecutionService, request: Run, activation?: Activation): Promise<Admission>` and `run(request: Run, signal?: AbortSignal, activation?: Activation): Promise<RunResult>`. For an activation require `ExecutionService.prepareResume?(request: Run, activation: Activation): Promise<Proposal>`. Fail closed if absent. Keep plain prepare for independent callers.
- Export `Resume = (request: Run, activation: Activation) => Promise<Outcome>`. Extend `respond(store: ResponseStore, effect: Effect, resume?: Resume): Promise<Outcome>`. Provide `resumeWith(agent: ReturnType<typeof executor>): Resume` that consumes the private result, returning only a fixed outcome.

- [ ] **1. Test “one activation owns the launch”.** Race two publication IDs against the same wait for Ledger mapping revision 7. Place barriers before claim and after worker launch. Exercise disabled subscriptions, grant changes, a later wait for revision 8, two ambiguous waits, token substitution, wrong principal, missing resume support and a closed commission.

```ts
assert.deepEqual([starts, launches, settlements], [1, 1, 1])
assert.deepEqual([disabledBeforeClaim, heldBeforeClaim, spentBeforeClaim], ['denied', 0, 0])
assert.equal(disabledAfterClaim.status, 'succeeded')
assert.equal(mandateWithdrawnAfterClaim.status, 'failed')
assert.deepEqual([lateSeven, ambiguous, wrongToken, closed], Array(4).fill('denied'))
```

- [ ] **2. Run** `node --test test/resume.test.ts`. Expect failed activation checks or missing resolution.
- [ ] **3. Implement** `resolve` using a service-owned wait ID, expected occurrence or exact revision, target commission and stable attempt ID. Correlation, workflow ID and arrival order cannot select work. Validate any `terms.trigger` against the permitted exact revision. Bind the capability to the copied request, wait, scope and contributor revisions inside the service. Let `DispatchService` register the capability and its synchronous revalidation with the shared `ExecutionFixture` through a test-only method. Bind the opaque proposal to this entry in `prepareResume`. Use private WeakMaps for capabilities and proposals and invalidate stale bindings without callbacks into untrusted code.
- [ ] **4. Extend** admission and the executor. Verify dispatch conditions inside the existing synchronous claim before prior-result disclosure or reservation. Reject changed waits or permissions without effects. Keep activation evidence separate from Run identity so two publications for one wait share the same attempt. Assert that a mismatched `terms.trigger` denies before launch and a valid trigger comes only from the controlled reader. Attribute the winning handoff in the service. Only a created claim launches. Preserve inspection, unresolved starts, cancellation and ordinary execution guards. A subscription disable after claim leaves the worker alone. Map authorised existing attempts to dispatched without relaunch, denied to denied and newly failed attempts to failed.
- [ ] **5. Run** `node --test test/resume.test.ts test/admission.test.ts test/execution.test.ts`. Expect green, including a separate authorised later activation with a fresh attempt ID and all independent caller tests.
- [ ] **6. Commit** `git add -- src/dispatch/responses.ts src/execution/{admission,execute}.ts test/{dispatch-service,execution-service,resume.test}.ts && git commit -m "Validate dispatch authority atomically when claiming a waiting attempt"`.

### Task 7: Bound asynchronous delivery and isolate failures

**Files:** Create `src/dispatch/dispatcher.ts` and `test/dispatcher.test.ts`.

**Interfaces:**
- Consume `Cache.capture`, `Index.match`, `delegate`, `respond`, `ResponseStore` and `Resume`. Export `dispatcher(cache: Cache, store: ResponseStore, resume: Resume, limits: Capacity): Dispatcher`. Capacity provides positive integer `pending, dispatches, attempts, maxEffects`. Dispatcher exposes `accept(event: Publication): void`, `invalid(): void`, `counts(): Counts`, `idle(): Promise<void>` and `close(): Promise<void>`.
- Counts are fixed saturating integer counters. Track accepted, invalid and unmatched per publication. Track denied, dispatched and failed per effect, with a separate dispatch failure counter for matching errors. Count publication drops by missing, expired, capacity, fan-out or shutdown, and attempt capacity drops separately.

- [ ] **1. Test “bounded work survives independent failures”.** Set dispatches, pending and attempts to one. Hold the first dispatch, queue the second and overflow the third. Swap configuration while queued. Exercise attempt saturation separately with two active dispatches. Throw from matching and one programme's response. Close with queued work.

```ts
assert.equal(matchesBeforeAcceptReturns, 0)
assert.deepEqual([counts.accepted, counts.dropped.capacity, peakDispatches], [3, 1, 1])
assert.equal(queuedSnapshotRevision, 2)
assert.deepEqual([peakAttempts, attemptsDropped, procurementWrites], [1, 1, 1])
assert.equal(restarted.counts().accepted, 0)
```

- [ ] **2. Run** `node --test test/dispatcher.test.ts`. Expect missing dispatcher or failed capacity assertions.
- [ ] **3. Implement** synchronous local snapshot capture and bounded FIFO admission, with matching deferred to a later event-loop turn. Reject expired queued snapshots before matching. Never switch revisions for queued work. Process bounded effects independently, limiting concurrent executor calls before claim. Count excess work without retry. Release all slots on exceptions. Close intake, discard pending entries and await active work. Never retain payloads in counters, error labels or history.
- [ ] **4. Run** `node --test test/dispatcher.test.ts`. Expect all counters and concurrency peaks correct, no replay or unhandled rejection, and an unmatched event with zero service and model calls.
- [ ] **5. Commit** `git add -- src/dispatch/dispatcher.ts test/dispatcher.test.ts && git commit -m "Bound in-memory dispatch and count drops by cause"`.

### Task 8: Accept binary CloudEvents over a real HTTP socket

**Files:** Create `src/dispatch/http.ts` and `test/dispatch-http.test.ts`. Modify `package.json` and `package-lock.json`.

**Interfaces:**
- Consume `Verify`, `InputError`, `readPublication` and `Dispatcher`. Export `eventApp(verify: Verify, sink: Pick<Dispatcher, 'accept' | 'invalid'>, bodyBytes: number): FastifyInstance`. The caller owns listen and shutdown.
- Use Node HTTP on `127.0.0.1` with port 0. For the acknowledgement test, have the sink defer a blocked matcher and use Task 9 for the real worker barrier. Preserve raw header pairs for duplicate tests. Use the complete sample from Task 1.

- [ ] **1. Test “POST acknowledges while routing is blocked”.** Hold dispatch behind a barrier, await the actual response before releasing work and close the socket in teardown. Exercise all invalid statuses and both declared and chunked body overflow. Include case-variant duplicates, rejected sources, structured CloudEvents and a valid publication dropped at capacity.

```ts
assert.deepEqual([response.statusCode, response.body, workCompleted], [202, '', false])
assert.equal(droppedResponse.statusCode, 202)
assert.deepEqual(invalidStatuses, [400, 401, 403, 413, 413, 415])
assert.equal(invalidDispatches, 0)
assert.doesNotMatch(diagnostics, /Bearer |private note|selector-secret/)
```

- [ ] **2. Run** `node --test test/dispatch-http.test.ts`. Expect the missing HTTP module.
- [ ] **3. Install** `npm install --save-exact --ignore-scripts --no-audit --no-fund fastify@5.8.4` using cached packages when available. Verify a single new direct dependency, its lockfile and unchanged AI SDK pins. Keep tests offline.
- [ ] **4. Implement** `eventApp` with a bounded raw buffer parser for JSON and explicit content-type handling. Use raw request headers. Replace default parser errors and logging with fixed responses. On valid admission hand off to the synchronous sink and immediately send an empty 202. No async work in the request path beyond reading and replying. Count invalid input exactly once even for framework-level rejection.
- [ ] **5. Run** `node --test test/dispatch-http.test.ts test/publication.test.ts`. Expect successful loopback checks with no lingering listener or timer.
- [ ] **6. Commit** `git add -- src/dispatch/http.ts test/dispatch-http.test.ts package.json package-lock.json && git commit -m "Accept raw Chthonios resources at POST /events"`.

### Task 9: Prove the end-to-end handoff and document the server

**Files:** Create `src/dispatch/server.ts`, `test/dispatch.test.ts` and `docs/agent-dispatch.md`. Extend `test/dispatch-fixture.ts` as needed. Preserve the separate local HTTP draft and Launch 2 reference.

**Interfaces:**
- Compose Tasks 1–8 as `dispatchServer(options: Options): { app: FastifyInstance, start(): Promise<string>, counts(): Counts, idle(): Promise<void>, close(): Promise<void> }`. Options supply `verify: Verify`, `contexts: readonly string[]`, `source: ConfigSource`, `clock: Clock`, `store: ResponseStore`, `execution: Dependencies`, `limits: Capacity & MatchLimits` and positive integer `bodyBytes`, `refreshMs`, `ttlMs` with `refreshMs < ttlMs`. Use a real loopback listener, `resumeWith(executor(deps))` and the shared controlled service. Start cache loading before listening. Close the listener, dispatcher and cache on shutdown or failed start.

- [ ] **1. Test “Orders and Procurement stay independent from POST to worker exit”.** Send the native Event and a Statement, proving observation and request-only initiation. Use `panels()` for a shared Secretariat and `scenario()` for two temporary analysts. In a separate case disable a route during a real POST, holding the handoff behind a barrier. Withdraw Orders after matching. In a fresh Ledger scenario, hold the first scripted model call until both the native and explicit HTTP responses arrive. Release it to load the pinned research skill, read mapping 7 and cite it. Use the service's `C1` and `ledger-analyst` with the existing `decisions()` order of `loadSkill`, `read` and `answer`. Leave `terms.trigger` unset here so the analyst must request the mapping. Include a private marker in the publication body. Check both prompts and diagnostics.

```ts
assert.deepEqual([ordersEffects, procurementEffects, otherAnalystEffects], [0, 1, 0])
assert.deepEqual([nativeStatus, workflowStatus, completedAtAck], [202, 202, false])
assert.deepEqual([starts, launches, providerCalls, settlements, exits], [1, 1, 3, 1, 1])
assert.deepEqual(finding.evidence, [mapping7])
assert.doesNotMatch(JSON.stringify([prompts, counters]), /private-marker|Bearer /)
```

- [ ] **2. Run** `node --test test/dispatch.test.ts`. Expect a missing server or broken handoff.
- [ ] **3. Implement** composition and lifecycle. Demonstrate a same-ID POST can be observed twice, while one waiting activation cannot spend twice. Show overload and restart discard pending notifications and preserve service-owned facts. Verify the service never substitutes an incoming snapshot for a controlled read.
- [ ] **4. Document** a runnable offline example, sender and catalogue injection, header contract, selector examples, scope checks, independent response permissions, configuration expiry, counter units and known delivery limits. Link the approved spec and execution guide. Distinguish the controlled listener from deployment, producer migration and general commissioning.
- [ ] **5. Verify** `npm ci --offline --ignore-scripts --no-audit --no-fund && npm test && git diff --check` after dependency caching. Run the guide example. Expect strict type checking, 210 original tests plus all new cases, zero failures, skips or cancellations, an empty 202, an authorised effect and no remaining listener or child.
- [ ] **6. Commit** `git add -- src/dispatch/server.ts test/dispatch.test.ts test/dispatch-fixture.ts docs/agent-dispatch.md && git commit -m "Exercise and document scoped dispatch through a supervised Ledger run"`.

## Final acceptance

Verify a fresh archive of the committed branch independently with `npm ci --offline --ignore-scripts --no-audit --no-fund && npm test`. Expect the same green totals as Task 9. Run `git diff --check 6c57530...HEAD` and `git status --porcelain -uall` in the implementation worktree. Expect no output. Confirm that only the agent server changed and the original drafts remain intact.

# Bounded Retrieval and Attention Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Demonstrate a Secretariat using a Librarian’s investigation to review Orders, surviving worker replacement and reconsidering Ledger after a missed refutation invalidates approval.

**Architecture:** A single controlled service owns identities, duties, indexed evidence, permissions, accounts and conditional decisions. The agent-server supervisor builds authorised prompts and brokers bounded requests from two real supervised agents. Script the provider’s choices and competing writes, then assert actual prompts, journal entries, decisions and balances.

**Tech Stack:** Node.js 24, strict erasable TypeScript with explicit `.ts` imports, `node:test`, Zod, existing AI SDK mock and supervised child processes.

**Spec:** [Approved 3.3c design](../specs/2026-12-16-bounded-retrieval-design.md), reviewed at `374e127`. Read it with this plan. [Working decisions](../notes/2026-12-16-bounded-retrieval.md) explain the policy choices.

## Global Constraints

- Execute in `chthonios-context-agents-server`. Preserve all 420 existing tests, ordinary pinned reads, `finding-with-evidence`, 3.3b formation, HTTP dispatch and its empty 202.
- Use one in-memory service, controlled time, scripted providers and real supervised children. No new dependencies, live credentials, external inference, pack reads or adjacent repository changes.
- Require explicit terms, class and every grant policy plus a configured adapter for retrieval. Recheck authority at each effect, disclosure, generation and decision. A reference, prior grant or receipt cannot confer permission.
- Keep restricted text, hidden activity, internal scope revisions and private decisions out of general journals, prompts for unauthorised recipients and errors. Return detached views. Never hold a transaction across an await.
- A finding, a determination, a decision and a duty disposition have separate identities. Preserve historical attribution and exact revisions. No implicit approval, duty closure or automatic retry.
- Give the Secretariat at least three starts and the Librarian at least one. Count actual actions, model turns, UTF-8 bytes, time and money separately.
- Leave live integration and scale, general transactional indexing, class learning, automatic curation, archival moves and active independent reviewers to their own workstreams.

## Review Focus

1. A full page of duplicates or an old continuation after a permission change must neither loop nor expose a restricted hit (Task 3).
2. Equal names and revisions after recreation must not make an old offer or approval valid (Tasks 2 and 4).
3. A multibyte field at the prompt limit or a released passage still present in history must not bypass capacity or confidentiality (Tasks 5 and 10).
4. An accepted delegation with a lost reply and a concurrent claim for the same funds must yield one child allocation and preserve the Secretariat’s reserves (Tasks 6 and 7).
5. A private change during public pagination must cause no visible retry or change in ranking, while still preventing an unsafe approval (Tasks 2 and 9).

---

## File map and conventions

| Owner | Responsibility |
| --- | --- |
| `src/retrieval/policy.ts`, `basis.ts`, `discovery.ts`, `disclosure.ts` | Resolve bindings, validate snapshot evidence, select authorised candidates and project material. |
| `src/retrieval/window.ts`, `funding.ts`, `research.ts` | Bound the working set, retain private notes, allocate funds and delegate explicitly. |
| `src/retrieval/attention.ts`, `decision.ts` | Check proofs and interruptions, bind findings and guard consequential decisions. |
| `src/retrieval/session.ts`, `src/execution/` | Broker the above through existing admission, protocol, prompts, delivery and settlement. |
| `test/retrieval-*.ts`, `test/policy.ts`, `test/execution-service.ts` | Controlled facts, indexes, transactional fixture, fault injection and focused tests. Keep policy decisions in production modules. |
| `test/scripted-model.ts`, `docs/retrieval.md` | Drive the full rehearsal and explain how to reproduce it. |

Implement in order. Use `node --version` to verify 24.x and `npm ci --offline --ignore-scripts --no-audit` if dependencies are absent and cached. Confirm `npm test` passes before editing. The original baseline passed on 24.14.0.

Each test block lists assertions inside the named test. Use `node:assert/strict`, actual service outputs and fixture values, with injected barriers rather than sleeps. Before **each commit** run `npm test` (type check and all tests, zero failures), stage only the listed paths, run `git diff --cached --check` and commit only those paths. Every task adds its own test file unless marked otherwise.

Shared types come from [memory policy](../../../src/memory/policy.ts) (`Access`, `Pin`, `pinKey`), [terms](../../../src/execution/terms.ts) (`Terms`, `ExecutionPolicy`, `ResourceRef`, `resourceKey`), [admission](../../../src/execution/admission.ts) (`Start`, `Handle`, `Run`, `Snapshot`) and [the reader](../../../src/memory/read.ts) (`View`, `retrieve`). Task-local record descriptions below define the required fields. Use readonly records and discriminated unions. Signatures name the exporting file in the task. Service writes are synchronous, conditional and idempotent under immutable bindings.

### Task 1: Resolve authority and mandatory context

**Files:** Create `src/retrieval/policy.ts`, `test/retrieval-fixture.ts` · modify `src/execution/terms.ts` · test `test/retrieval-policy.test.ts`.

**Interfaces:** Add optional `retrieval?: true` on Terms and ExecutionPolicy. In `policy.ts` export `resolve(start: Start, terms: Terms, policies: readonly ExecutionPolicy[], bindings: readonly Binding[]): Profile | undefined` and `mandatory(profile: Profile, facts: DutyFacts): Brief`. OrdersFacts includes Start, Terms, execution policies, bindings and DutyFacts. Binding carries owner level, scoped identity, revision, allowed routes, limits, ranking and requirements. Profile retains ordered binding pins and effective values. DutyFacts supplies acceptance, trigger, constraints and linked findings, corrections and evidence by revision. Brief carries required pins, obligations, gaps and completeness. Export `orders(): OrdersFacts` in the fixture with those inputs.

- [ ] **1. Test “The duty survives a missing recollection”.** Remove the acceptance memory, reverse binding order, omit one grant, introduce conflicting commission rankings and truncate required links.

```ts
assert.deepEqual(brief.obligations.map(o => o.id), ['check-ledger'])
assert.deepEqual(reversed, effective)
assert.equal(effective.ranking.name, 'commission')
assert.deepEqual([noGrant, conflict, incomplete.complete], [undefined, undefined, false])
```

- [ ] **2. Run** `node --test test/retrieval-policy.test.ts`. Expect failure on the missing policy module.
- [ ] **3.** Extend `validTerms` to reject invalid opt-in values. Retain disabled behaviour. In `resolve` verify start, class, programme, mandate and commission bindings and revisions. Union requirements, intersect routes, take minimum compatible ceilings and prefer commission over mandate over class for ranking. Deny ambiguity.
- [ ] **4.** Build `orders()` with exact pins for plan, duty, alias finding, mapping 7, current mapping 8 and a correction. Implement `mandatory` using explicit links, bounded visited identities and protected continuation or gap on overflow. Keep obligations out of ranking.
- [ ] **5. Run** `node --test test/retrieval-policy.test.ts test/admission.test.ts test/continuity.test.ts`. Expect all tests to pass.
- [ ] **6. Commit** after the common checks.

```sh
git add -- src/retrieval/policy.ts test/retrieval-fixture.ts src/execution/terms.ts test/retrieval-policy.test.ts
git commit -m "Resolve scoped retrieval policy and mandatory Ledger obligations" -- src/retrieval/policy.ts test/retrieval-fixture.ts src/execution/terms.ts test/retrieval-policy.test.ts
```

### Task 2: Keep visible and protected knowledge bases separate

**Files:** Create `src/retrieval/basis.ts`, `test/retrieval-scopes.ts` · test `test/retrieval-basis.test.ts`.

**Interfaces:** Use `orders()`. Export `ScopeStamp` (scope Pin including definition revision and incarnation, collection revision), `Basis` (context, proposal Pin, policy pins, temporal mode, ordered stamps), `sameBasis(a: Basis, b: Basis): boolean` and `reconcile(pages: readonly ScopePage[], expected: Basis): Check` from `basis.ts`. Pages carry basis, continuation pair, readiness and member pins. Check is complete with members and basis, restart or pending. Fixture `ScopeStore` exposes `snapshot(view: "visible" | "full"): Basis`, `page(view, cursor?: string): ScopePage` and `mutate(change: Change): void` for controlled indexed deltas.

- [ ] **1. Test “Private writes leave visible pages stable”.** Interleave a private objection between pages of one member. Repeat with public refutation, changed definition, recreated name, label removal, status change, namespace move, a new linked member, Billing and incomplete indexing.

```ts
assert.deepEqual(publicAfter, publicControl)
assert.equal(sameBasis(fullBefore, fullAfter), false)
assert.equal(mixed.kind, 'restart')
assert.equal(rebuilding.kind, 'pending')
assert.equal(sameBasis(before, recreated), false)
assert.equal(sameBasis(before, billing), true)
```

- [ ] **2. Run** `node --test test/retrieval-basis.test.ts`. Expect failure on missing basis operations.
- [ ] **3.** Implement exact ordered binding comparison. Require complete consecutive pages of the same basis with a final exhausted cursor. Reject repeats, skips, unready or missing scopes and unknown contexts.
- [ ] **4.** Implement independent indexed views for dependencies, refutations and statuses. Apply test deltas and affected collection revisions synchronously before any notification. Use the full view only inside trusted checks. Simulate rebuild and sensitivity outcomes without building the general IAC engine.
- [ ] **5. Run** `node --test test/retrieval-basis.test.ts`. Expect all tests to pass.
- [ ] **6. Commit** after the common checks.

```sh
git add -- src/retrieval/basis.ts test/retrieval-scopes.ts test/retrieval-basis.test.ts
git commit -m "Check scope continuity without exposing confidential activity" -- src/retrieval/basis.ts test/retrieval-scopes.ts test/retrieval-basis.test.ts
```

### Task 3: Discover and rank a bounded set

**Files:** Create `src/retrieval/discovery.ts`, `test/retrieval-index.ts` · test `test/retrieval-discovery.test.ts`.

**Interfaces:** In `discovery.ts` export `Query` (Access, Profile, visible Basis, purpose, seed pins or search terms, remaining limits), `Hit` (entry Pin, original observation pins, route, perspective, authorised reason and signals), `Source.page(q: Query, cursor?: string): Page`, `discover(q: Query, sources: readonly Source[]): Search` and `rank(hits: readonly Hit[], profile: Profile): Hit[]`. Page and Search carry hits, examined count, continuation and exhausted, partial or unavailable state per route. Search also retains the ranked selection in `selected`. `test/retrieval-index.ts` supplies `indexed(facts: OrdersFacts): Source[]` with work counters.

- [ ] **1. Test “Repeated leads do not crowd out independent evidence”.** Repeat one source 50 times. Vary route order, tie order, auditor and architect profile, page size, unrelated history, hidden branches and unavailable semantics. Reuse a cursor after revocation and return a duplicate-only page.

```ts
assert.deepEqual(reversed.selected, original.selected)
assert.equal(repeated.origins.length, 1)
assert.notDeepEqual(auditor.selected, architect.selected)
assert.deepEqual(hidden.selected, original.selected)
assert.ok(duplicatePage.examined <= limit)
assert.equal(revoked.hits.length, 0)
assert.ok(noSemantic.hits.length > 0)
```

- [ ] **2. Run** `node --test test/retrieval-discovery.test.ts`. Expect failure on the missing discovery module.
- [ ] **3.** Build authorised prefiltered indexes for graph links, properties, time and explicit associations. Add optional controlled similarity. Bind opaque cursors to caller, authority revision, query, route and visible basis. Limit examined entries, depth, fan-out, pages, hits and bytes before fetching details. Charge duplicates to work limits. Stop repeated cursors with partial status.
- [ ] **4.** Merge hits by `pinKey`, union routes and origins without counting agreement twice. Select greedily by weighted proximity, significance, recency and similarity plus bonuses for new perspectives and independent sources, minus redundant coverage. Break ties by canonical pin key. Apply limits after stable ordering for a fixed candidate set.
- [ ] **5. Run** `node --test test/retrieval-discovery.test.ts`. Expect all tests to pass.
- [ ] **6. Commit** after the common checks.

```sh
git add -- src/retrieval/discovery.ts test/retrieval-index.ts test/retrieval-discovery.test.ts
git commit -m "Bound and diversify authorised recall candidates" -- src/retrieval/discovery.ts test/retrieval-index.ts test/retrieval-discovery.test.ts
```

### Task 4: Disclose exactly the requested evidence

**Files:** Create `src/retrieval/disclosure.ts`, `test/retrieval-service.ts` · test `test/retrieval-disclosure.test.ts`.

**Interfaces:** In `disclosure.ts` export `Level` (awareness, synopsis, inspection, source), `Offer` (opaque ID, authorised reason and permitted levels), `Delivery` (unique ResourceRef, original Pin, Level, digest, content, qualification flag, sensitivity and locations), `project(view: View, level: Level, checked: Review): Delivery | Gap`. Review binds current authority, source pins, requested target, visible Basis and dated synopsis dependencies. Create `RetrievalService extends MemoryService` with `offer(handle: Handle, hit: Hit): Offer` and `open(handle: Handle, id: string, level: Level): Delivery | Gap`.

- [ ] **1. Test “An old synopsis cannot stand in for mapping 7”.** Form a verified entry through `test/memory-fixture.ts`. Change its scope, hide contrary evidence, remove mapping 7, recreate the target at the same address and try another appointment’s offer.

```ts
assert.equal(aged.qualified, true)
assert.notDeepEqual(synopsis.ref, source.ref)
assert.deepEqual([hidden, missing7, recreated, stolen].map(x => x.kind), Array(4).fill('gap'))
assert.equal(historical.pin.revision, '7')
```

- [ ] **2. Run** `node --test test/retrieval-disclosure.test.ts`. Expect failure on the missing disclosure module.
- [ ] **3.** Resolve offers through private bindings to recipient, context, purpose, commission, appointment, incarnation, level and revision. Verify a current authorised hit before issue and recheck on every open. Read via `retrieve` with service-derived Access. Preserve verified extracts and gap handling.
- [ ] **4.** Project the four levels per design. Qualify aged interpretations with permitted disputes or withhold unsafe branches. Use an immutable service-issued namespaced ResourceRef per disclosure, retaining the source Pin, revision and level in its private binding. Expose only permitted resource metadata. Record whether the synopsis needs a qualification in the qualified field. Source and synopsis cannot share a citation key. Offer IDs must not grant raw reads through the ordinary pinned-input path.
- [ ] **5. Run** `node --test test/retrieval-disclosure.test.ts test/memory-read.test.ts`. Expect all tests to pass.
- [ ] **6. Commit** after the common checks.

```sh
git add -- src/retrieval/disclosure.ts test/retrieval-service.ts test/retrieval-disclosure.test.ts
git commit -m "Bind recall offers and disclosure levels to verified evidence" -- src/retrieval/disclosure.ts test/retrieval-service.ts test/retrieval-disclosure.test.ts
```

### Task 5: Retain private notes and bound the prompt

**Files:** Create `src/retrieval/window.ts` · modify `test/retrieval-service.ts` · test `test/retrieval-window.test.ts`.

**Interfaces:** In `window.ts` export `WindowState` (protected Brief, active deliveries, selected notes, history, dependencies, restrictions), `edit(state: WindowState, op: Edit): WindowState` and `fit(state: WindowState, measure: (s: WindowState) => number, limit: number): WindowState | undefined`. Edit adds, releases or selects items. Define `NoteOp` (save, recover, discard with investigation, ID and expected version), `Note` and `RetrievalService.note(handle: Handle, request: NoteOp): Note | Gap`.

- [ ] **1. Test “Release frees bytes without clearing restrictions”.** Put a unique passage into active material and model history. Release it, recover a note under a replacement worker, then try a stale writer, another instance, a related commission without permission and revoked source access.

```ts
assert.ok(!rendered.includes(uniquePassage))
assert.equal(released.sensitivity, 'restricted')
assert.deepEqual(released.brief, original.brief)
assert.equal(recovered.version, 1)
assert.equal(stale.kind, 'gap')
assert.equal(fit(state, measure, measure(state) - 1), undefined)
```

- [ ] **2. Run** `node --test test/retrieval-window.test.ts`. Expect failure on missing window operations, using a state containing only protected content for the final assertion.
- [ ] **3.** Keep owner identity and original author separate from current handle. Version notes under context, instance, investigation and commission. Require authorised reuse, dependency checks and conditional versions. Distinguish discard from release. Preserve notes through replacement, flag closed investigations for housekeeping and exercise existing retirement dispositions. No durable formation on save.
- [ ] **4.** Implement immutable edits. After release drop dependent history, conservatively clearing the whole retained transcript if necessary. Accumulate restrictions across all prior inputs. Trim optional automatic items in reverse rank until the measured prompt fits. Preserve selected and protected material or return shortfall.
- [ ] **5. Run** `node --test test/retrieval-window.test.ts test/context.test.ts`. Expect all tests to pass.
- [ ] **6. Commit** after the common checks.

```sh
git add -- src/retrieval/window.ts test/retrieval-service.ts test/retrieval-window.test.ts
git commit -m "Maintain private investigation notes and bounded working context" -- src/retrieval/window.ts test/retrieval-service.ts test/retrieval-window.test.ts
```

### Task 6: Protect future starts and fund the investigation once

**Files:** Create `src/retrieval/funding.ts` · modify `test/policy.ts`, `test/execution-service.ts` · test `test/retrieval-funding.test.ts`.

**Interfaces:** In `funding.ts` export `Capacity` (remaining money, turns, actions, bytes and milliseconds), `fits(left: Capacity, cost: Capacity, reserve: Capacity): boolean`, `Allocation` (context, request key, chain, beneficiary, ceiling, purpose, expiry) and `allocate(ledger: FundingLedger, plans: readonly Allocation[]): boolean`. FundingLedger implements synchronous conditional holds on the existing TestPolicy accounts. Extend `TestPolicy.reserve` and admission checks with commission-bound earmarks.

- [ ] **1. Test “The 80-unit grant cannot promise the same units twice”.** Reserve 20 on the Secretariat chain. Allocate two future starts of 20 and research of 12. Race a second allocation. Settle the first for 14, then claim research. Try a forged beneficiary and an identically named formation hold.

```ts
assert.deepEqual([first.available, settled.available, started.available], [8, 14, 14])
assert.equal(secondAccepted, false)
assert.equal(heldAfterConversion, 52)
assert.equal(fits(left, freeRead, protectedLastAction), false)
assert.equal(uncertain.available, beforeLateMeasurement.available)
```

- [ ] **2. Run** `node --test test/retrieval-funding.test.ts`. Expect failure on missing allocation operations.
- [ ] **3.** Implement componentwise safe-integer checks. A discretionary action must also leave the next required call affordable. Account for separate message and output limits at dispatch. Protect capacity for mandatory work before offering discretionary options.
- [ ] **4.** Extend HoldKind with earmarks. Stage all affected accounts, check the entire common grant chain and transfer allocations atomically. Include only a beneficiary’s matching credit during `currentCommission`, `fundingChain`, admission preparation and claim. Recheck at claim, convert to exact attempt holds and add any missing commission-level reservation. Public free balance excludes earmarks.
- [ ] **5.** Preserve unrelated attempt and formation holds. Release unused earmarks only on authorised cancellation or settlement. Keep uncertain exposure unavailable under the journal’s maximum charge rule and record late measurements without refunding twice. Verify no partial writes on expiry, withdrawal or stale proposal.
- [ ] **6. Run** `node --test test/retrieval-funding.test.ts test/admission.test.ts test/journal.test.ts test/memory-acceptance.test.ts`. Expect all tests to pass.
- [ ] **7. Commit** after the common checks.

```sh
git add -- src/retrieval/funding.ts test/policy.ts test/execution-service.ts test/retrieval-funding.test.ts
git commit -m "Protect decision capacity and convert dedicated research funds atomically" -- src/retrieval/funding.ts test/policy.ts test/execution-service.ts test/retrieval-funding.test.ts
```

### Task 7: Commission the Librarian and project the result

**Files:** Create `src/retrieval/research.ts`, `test/retrieval-orders.ts` · modify `test/retrieval-service.ts` · test `test/retrieval-research.test.ts`.

**Interfaces:** Export `Question` (request ID, question, requested scope, deliverable, deadline and maximum), `ResearchReceipt` (opaque ID), `Handover` (request, performer, finding revision, permitted citations, limitations and status), `commission(store: ResearchStore, handle: Handle, q: Question): ResearchReceipt | Gap` and `handover(store: ResearchStore, handle: Handle, id: string): Handover | Gap`. RetrievalService implements ResearchStore. Export `reviewOrders(): Promise<ReviewFixture>` in `test/retrieval-orders.ts` with service, appointments, Secretariat Run builder and explicit `childRun(receipt: ResearchReceipt): Run` for the harness.

- [ ] **1. Test “Lost acknowledgement does not duplicate research”.** Drop the first reply after acceptance. Retry identically and with changed terms, then repeat the child start. Exercise expired mandate, failed launch, incomplete answer and restricted dependencies in each direction.

```ts
assert.deepEqual(retry, recorded)
assert.equal(issued.length, 1)
assert.equal(conflicting.kind, 'gap')
assert.equal(duplicate.kind, 'existing')
assert.equal(restrictedQuestion.kind, 'gap')
assert.equal(restrictedAnswer.kind, 'gap')
assert.equal(service.attemptsUsed(child), 1)
```

- [ ] **2. Run** `node --test test/retrieval-research.test.ts`. Expect failure on missing research operations.
- [ ] **3.** Build the two appointments through the existing registry and test authority using `test/execution-fixture.ts` as a pattern. Use independent terms, personas and accounts. Seed a delegating Orders grant of 80, Secretariat ceiling 60 with three starts capped at 20, and issue the Librarian ceiling 12 for one start only on acceptance. Use 10 turns per Secretariat attempt and 6 for the Librarian at a maximum of 2 units per call. Give each 48 actions, a service deadline within the issued term, 32,768 context bytes, 65,536 message bytes and 4,096 output bytes.
- [ ] **4.** Use a scoped tuple of context, appointment, commission and request ID. Bind the exact request and authorised terms. In one conditional write verify current delegation, child mandate and recipient, commit allocation, narrow commission and receipt. Recover a committed retry before attempting new allocation. Deny conflicting reuse or changed authority.
- [ ] **5.** Advance child work explicitly after the first attempt settles. Recover the result by request even without a notification. Verify the successful child snapshot and finding digest. Apply all authoring dependencies, including released inputs, to outgoing questions, notes and findings. Withhold unreadable text, expose only independently allowed status. Leave unmet work open.
- [ ] **6. Run** `node --test test/retrieval-research.test.ts test/assignment.test.ts test/authority.test.ts`. Expect all tests to pass.
- [ ] **7. Commit** after the common checks.

```sh
git add -- src/retrieval/research.ts test/retrieval-orders.ts test/retrieval-service.ts test/retrieval-research.test.ts
git commit -m "Issue and recover one bounded Librarian investigation" -- src/retrieval/research.ts test/retrieval-orders.ts test/retrieval-service.ts test/retrieval-research.test.ts
```

### Task 8: Enforce attention and interruption policy

**Files:** Create `src/retrieval/attention.ts` · modify `test/retrieval-service.ts` · test `test/retrieval-attention.test.ts`.

**Interfaces:** In `attention.ts` export `Proof` (requirement, level, reference, exact passage or field, observation, significance, disposition and citations), `Requirement` (duty, responsible party, revision, temporal basis, assurance and governed operation), `assess(req: Requirement, record: ProofRecord): Assessment` and `interrupt(changes: readonly ChangeNotice[]): ResponsePolicy`. ProofRecord includes confirmed deliveries, attempt, actor, findings and mandate. ResponsePolicy is inform, notify, reconsider, suspend or invalidate. Add `RetrievalService.recordProof(handle: Handle, proof: Proof): Assessment`.

- [ ] **1. Test “A citation proves neither inspection nor consideration”.** Try an acquisition without acknowledgement, a synopsis, fabricated passage, prior-attempt mapping, missing refutation disposition and the Librarian’s authorised comparison. Vary interruptions at the final answer.

```ts
assert.deepEqual([unconfirmed, synopsis, wrongField, oldAttempt].map(x => x.satisfied), [false,false,false,false])
assert.equal(comparison.satisfied, true)
assert.equal(comparisonAsPersonal.satisfied, false)
assert.equal(noReasons.satisfied, false)
assert.equal(interrupt([notice, stop]), 'suspend')
```

- [ ] **2. Run** `node --test test/retrieval-attention.test.ts`. Expect failure on the missing attention module.
- [ ] **3.** Implement the design’s Ledger evidence table. Check exact delivered level, revision, target field or passage, actor, purpose and current attempt. Require reasons and citations for each material exception. Reuse only the authorised historical comparison on a valid basis. Independent assessment remains separate.
- [ ] **4.** Record assessments against immutable proof and requirement revisions. Carry unfinished work to the responsible custodian. Select the strongest applicable response in the listed order and store the affected basis. Expose notifications on the next turn and gate substantive operations immediately.
- [ ] **5. Run** `node --test test/retrieval-attention.test.ts test/continuity.test.ts`. Expect all tests to pass.
- [ ] **6. Commit** after the common checks.

```sh
git add -- src/retrieval/attention.ts test/retrieval-service.ts test/retrieval-attention.test.ts
git commit -m "Verify attributable attention and carry unmet requirements forward" -- src/retrieval/attention.ts test/retrieval-service.ts test/retrieval-attention.test.ts
```

### Task 9: Commit current decisions under scope and assurance checks

**Files:** Create `src/retrieval/decision.ts`, `test/retrieval-decisions.ts` · test `test/retrieval-decision.test.ts`.

**Interfaces:** In `decision.ts` export `Determination` (proposal, criterion, actor, finding, proofs, policy, temporal mode, basis, cited revisions, recommendation), `determine(store: DecisionStore, access: Access, snapshot: Snapshot, proposal: Proposal): Determination | Gap` and `decide(store: DecisionStore, access: Access, op: Operation): Outcome`. Proposal carries the structured recommendation and proof references. Operation binds ID, exact determination and expected basis. Outcome is approved, amendment, stale, pending or denied. `decisions(service: RetrievalService, scopes: ScopeStore): DecisionStore` in the test adapter joins the same service state.

- [ ] **1. Test “A new relationship defeats stale approval”.** Pause between determination and approval. Add just a refutation, with publication disabled. Repeat with Billing only, private activity, policy withdrawal, missing assurance, changed definition, concurrent pagination, conflicting operation retry and a write after approval.

```ts
assert.equal(stale.kind, 'stale')
assert.equal(staleWrites, 0)
assert.deepEqual([billing.kind, billingCommits], ['approved', 1])
assert.deepEqual(hiddenPending, routinePending)
assert.equal(disputed.kind, 'pending')
assert.equal(afterChange.historicalDecision.kind, 'approved')
```

- [ ] **2. Run** `node --test test/retrieval-decision.test.ts`. Expect failure on missing decision operations.
- [ ] **3.** Bind successful finding and proof records to a current permit and checked proposal. Allow provisional findings without certifying readiness. Require consideration before recommendation and explicit independent and routine protected assessments before approval. Preserve disputed versus insufficient evidence privately.
- [ ] **4.** Check current authority, mandate, policies, complete required scope set including full confidential basis and assurance in one synchronous conditional write. Persist the decision once and preserve unsuccessful attempts separately. Exact authorised retries return the recorded outcome. Never rebind an old determination. Return pending without public token changes for confidential renewal. Keep amendment separate from approval and duty disposition.
- [ ] **5. Run** `node --test test/retrieval-decision.test.ts test/retrieval-basis.test.ts test/retrieval-attention.test.ts`. Expect all tests to pass.
- [ ] **6. Commit** after the common checks.

```sh
git add -- src/retrieval/decision.ts test/retrieval-decisions.ts test/retrieval-decision.test.ts
git commit -m "Condition approval on current knowledge and independent assurance" -- src/retrieval/decision.ts test/retrieval-decisions.ts test/retrieval-decision.test.ts
```

### Task 10: Broker retrieval through a guarded session

**Files:** Create `src/retrieval/session.ts` · modify `src/execution/journal.ts`, `test/retrieval-service.ts` · test `test/retrieval-session.test.ts`.

**Interfaces:** In `session.ts` export `Retrieval` (service operations from Tasks 1–9), `session(api: Retrieval, handle: Handle, signal: AbortSignal): Session`, `Command`, `Packet` and `Session`. Session exposes `begin(): Packet`, `apply(command: Command): Packet`, `current(): Packet`, `check(effect: Effect): void` and `canCite(ref: ResourceRef): boolean`. Effect covers disclose, model, substantive work and finish. Packet contains visible brief, offers, active deliveries, notes, permitted operations, receipts and remaining obligations. Keep dependencies private. RetrievalService implements Retrieval.

- [ ] **1. Test “Acquisition without a next turn grants no citation”.** Admit a start, acquire a source, withhold acknowledgement, then confirm, release and revoke. Try a fresh worker, expired offer, altered policy and cancellation during acquisition.

```ts
assert.equal(beforeAck, false)
assert.deepEqual([afterAck, afterRelease, afterRevoke, otherAttempt], [true,true,false,false])
assert.ok(!JSON.stringify(journal).includes(privateText))
assert.equal(freeReadActions, 1)
```

- [ ] **2. Run** `node --test test/retrieval-session.test.ts`. Expect failure on the missing session module.
- [ ] **3.** Build the session from current service-owned start and policy. On begin resolve mandatory work before bounded associative offers. Apply explicit search, open, release, note, research, handover and proof commands through the preceding interfaces. Reconcile on changes and re-evaluate each effect. A bounded shortfall reports the outstanding requirement, missing capacity and requested increase without changing limits. Expose it to the authorised custodian even when the prompt cannot fit. Enforce Task 6 reserves before each discretionary action and generation.
- [ ] **4.** Add a retrieval journal action. Use the existing begin, complete and acknowledgement flow for actual dispatch, including zero-cost actions. Count each bounded protected operation, limit internal page work separately, record permitted offer and acquisition references and digests. Store exact level, purpose, policy, author, dependencies and assessment privately. Never treat an offer as acquired.
- [ ] **5.** Bind delivery to a successfully transmitted packet. Reject overflow before publishing acquisitions. Confirm only the corresponding init or reply at the next valid turn. Derive `canCite` from current rights and the attempt’s confirmed records. Audit effects even if the worker exits before acknowledgement.
- [ ] **6. Run** `node --test test/retrieval-session.test.ts test/journal.test.ts test/guard.test.ts`. Expect all tests to pass.
- [ ] **7. Commit** after the common checks.

```sh
git add -- src/retrieval/session.ts src/execution/journal.ts test/retrieval-service.ts test/retrieval-session.test.ts
git commit -m "Broker bounded retrieval with attributable delivery records" -- src/retrieval/session.ts src/execution/journal.ts test/retrieval-service.ts test/retrieval-session.test.ts
```

### Task 11: Expose progressive disclosure in supervised prompts

**Files:** modify `src/execution/context.ts`, `src/execution/protocol.ts`, `src/execution/model.ts`, `src/execution/execute.ts`, `test/scripted-model.ts` · test `test/retrieval-worker.test.ts`.

**Interfaces:** Extend `Dependencies.retrieval?: Retrieval` and `Projection.recall?: Packet`. Add a strict `{kind:"recall", command: Command}` decision with operations search(query), open(offer ID, level), release(ref), note(NoteOp), research(Question), handover(receipt ID) and proof(items) for one to eight Proof records. Validate each independently against confirmed deliveries and preserve one assessment per requirement. Bound the complete request by the output and message limits. Use `{kind:"recall", packet: Packet}` as the matching response. Export `byTurn(steps: readonly object[], observe: (prompt: string) => void): ReturnType<typeof scriptedModel>` from the scripted fixture.

- [ ] **1. Test “Releasing history keeps the next worker turn in sequence”.** Run real children with and without retrieval. Inject malformed frames, a forged offer, lost reply, disabled grant, restricted location, an input containing → exactly at and one byte above the bound, and a reply-sized resource that overflows the prompt.

```ts
assert.deepEqual(seenTurns, [1,2,3,4])
assert.ok(!lastPrompt.includes(uniquePassage))
assert.deepEqual([atLimit, oneOver], [true,false])
assert.equal(unauthorisedCalls, 0)
assert.equal(synopsisAsSource, false)
```

- [ ] **2. Run** `node --test test/retrieval-worker.test.ts`. Expect failure on missing byTurn or unsupported recall decisions.
- [ ] **3.** Extend both strict channel state machines and the model contract together. Validate allowed operations per packet, fixed field shapes and text bounds. Accept recall replies only for recall requests, then request a turn. Keep existing callers’ projection and system prompt unchanged. In `byTurn` advance on provider invocation, independently of retained history.
- [ ] **4.** Create a session only for explicit opt-in. Deliver the initial packet through init, renew it on authorised replies and project it into the measured prompt. Run `fit` against `promptBytes` including persona, decision contract, ordinary materials, history and receipts. Clear released content from actual input history. Recompute sensitivity, locations and model eligibility for every generation. Preserve trial restrictions.
- [ ] **5.** Call session checks at actual model dispatch and before supervisor release. In the answer path accept existing ordinary deliveries or `canCite` with an exact delivery reference. Validate claims at finish against current authority. Exercise initial and reply loss, revoked access and the disabled path.
- [ ] **6. Run** `node --test test/retrieval-worker.test.ts test/loop.test.ts test/model.test.ts test/supervisor.test.ts test/remember.test.ts`. Expect all tests to pass.
- [ ] **7. Commit** after the common checks.

```sh
git add -- src/execution/context.ts src/execution/protocol.ts src/execution/model.ts src/execution/execute.ts test/scripted-model.ts test/retrieval-worker.test.ts
git commit -m "Run governed recall through the supervised worker protocol" -- src/execution/context.ts src/execution/protocol.ts src/execution/model.ts src/execution/execute.ts test/scripted-model.ts test/retrieval-worker.test.ts
```

### Task 12: Interrupt and resume without bypassing attention

**Files:** modify `src/retrieval/session.ts`, `src/execution/execute.ts`, `test/retrieval-service.ts` · test `test/retrieval-interrupt.test.ts`.

**Interfaces:** Extend Session with `boundary(effect: Effect): ResponsePolicy | undefined` and RetrievalService with `liftHold(access: Access, commission: string, resolution: Pin): void`. Use the existing `executor(deps).run` and unsuccessful finish path. Reuse `interrupt`, `assess`, the admission path and TestPolicy holds.

- [ ] **1. Test “The last model reply is still subject to policy”.** Inject changes during generation just before answer. Try all five responses and an unresolved finish. Attempt a second start before and after lifting suspension.

```ts
assert.equal(reconsidered.approvals, 0)
assert.equal(suspended.finish?.failure, 'suspended')
assert.equal(whileHeld.kind, 'denied')
assert.notEqual(resumed.start.attempt, suspended.start.attempt)
assert.equal(unresolvedRetry.kind, 'denied')
assert.equal(invalidated.authorisedEffects, 0)
```

- [ ] **2. Run** `node --test test/retrieval-interrupt.test.ts`. Expect failure because the existing answer path has no attention interruption behaviour.
- [ ] **3.** At commencement, each protected effect and final operation, make inform discoverable, queue notify for the next turn and block substantive action on reconsider. Allow remedial inspection and proof. For a blocked final reply settle it unsuccessfully and require a new authorised attempt. Never turn a worker answer directly into approval.
- [ ] **4.** On suspension hold the commission, settle the interrupted attempt and reap the worker. Invalidation also disqualifies its basis. Check hold and authority at prepare and claim. Only an authorised resolution enables a fresh ID. Retain uncertain holds on unresolved finish and preserve recoverable notes and open requirements.
- [ ] **5. Run** `node --test test/retrieval-interrupt.test.ts test/resume.test.ts test/execution.test.ts`. Expect all tests to pass.
- [ ] **6. Commit** after the common checks.

```sh
git add -- src/retrieval/session.ts src/execution/execute.ts test/retrieval-service.ts test/retrieval-interrupt.test.ts
git commit -m "Recheck attention and authority through final replies and suspension" -- src/retrieval/session.ts src/execution/execute.ts test/retrieval-service.ts test/retrieval-interrupt.test.ts
```

### Task 13: Rehearse the Ledger review end to end

**Files:** Create `docs/retrieval.md` · modify `test/retrieval-orders.ts`, `docs/architecture.md`, `docs/memory.md`, `README.md` · test `test/retrieval-ledger.test.ts`.

**Interfaces:** In `test/retrieval-orders.ts` export `rehearse(change: "refutation" | "billing"): Promise<Trace>`. Trace holds authorised observations of starts, offers, confirmed citations, request IDs, dispositions, balances and committed outcomes. Use `reviewOrders`, `byTurn`, `executor`, `determine` and `decide`. No test-only bypass of worker choices or approval checks.

- [ ] **1. Test “The Librarian returns evidence and the Secretariat changes its mind”.** Run the two branches with the personal acceptance memory absent and a qualified synopsis. Keep service state but replace worker and client. Commit the competing change after recording the determination, suppress publication and deliver no notification.

```ts
assert.deepEqual(race.performers, ['Secretariat','Librarian','Secretariat','Secretariat'])
assert.deepEqual(race.outcomes, ['stale','amendment'])
assert.equal(race.approvals, 0)
assert.equal(race.dutyOpen, true)
assert.equal(race.refutationConsidered, true)
assert.deepEqual([control.approvals, control.performers.length], [1,3])
assert.equal(control.outstandingResearchHolds, 0)
```

- [ ] **2. Run** `node --test test/retrieval-ledger.test.ts`. Expect failure on the missing rehearsal export.
- [ ] **3.** Implement the design’s six steps. Use turn scripts that check actual prompt contents and choose offered IDs. Supply the plan and original finding as mandatory initial evidence. Budget the first attempt for inspection, note, release, research and interim answer. On each recommendation, receive the comparison, read mappings 7 and 8 and any new refutation, submit a bounded batch of observations and dispositions, then answer. Check actual usage against each reserved cap. Require a bounded initial synopsis, direct inspection, released material, saved private note, genuine research request, interim finding and worker exit. Run the child once and recover its finding without a notification.
- [ ] **4.** Start the second Secretariat attempt with the note, comparison, reopened personal evidence and exact proof records. Record its successful finding, determination and controlled independent assessments. Apply the public mutation barrier, then call the conditional service. On stale status run a third funded attempt with the newly inspected counterexample. Check the amendment, preserved history, open duty, citations, distinct attribution and balances. On Billing replay the same approval ID and count one commit. Authorise cancellation of the unused final start allocation and verify its release. Do not infer a duty disposition from approval.
- [ ] **5.** Document the offline command `node --test test/retrieval-ledger.test.ts`, observed bounds, interpretation of each record and limits in `docs/retrieval.md`. Link it from the roadmap, memory guide and README. Distinguish the controlled rehearsal from pending live verification and preserve the 3.3b example.
- [ ] **6. Run** `node --test test/retrieval-ledger.test.ts test/memory-ledger.test.ts test/dispatch-http.test.ts`. Expect all tests to pass.
- [ ] **7. Commit** after the common checks.

```sh
git add -- docs/retrieval.md test/retrieval-orders.ts docs/architecture.md docs/memory.md README.md test/retrieval-ledger.test.ts
git commit -m "Rehearse a delegated Ledger review with a lost refutation notice" -- docs/retrieval.md test/retrieval-orders.ts docs/architecture.md docs/memory.md README.md test/retrieval-ledger.test.ts
```

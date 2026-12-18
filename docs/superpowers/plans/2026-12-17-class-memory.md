# Class Memory and Shared Lessons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a Billing analyst learning an authorised technique from two retired Orders analysts, correcting it with the standing Curator and satisfying a duty after the original method fails.

**Architecture:** One controlled service retains history across real supervised workers. A lesson module governs typed proposals, scoped disclosure, succession and impact review. The existing recall channel delivers bounded inputs, while separate authorities determine whether to adopt, certify and close a duty.

**Tech Stack:** Node.js 24, strict erasable TypeScript, explicit `.ts` imports, Zod, `node:test`, existing AI SDK scripted provider and child supervisor.

**Spec:** [Approved 3.3d design](../specs/2026-12-17-class-memory-design.md), reviewed at `4bd4398`. Read it with the [working decisions](../notes/2026-12-17-class-memory.md) and [Context vocabulary handoff](../notes/2026-12-17-lesson-vocabulary.md).

## Global Constraints

- Execute in `chthonios-context-agents-server`. Preserve the 3.3b and 3.3c rehearsals, HTTP dispatch, best-effort notifications and all clients without lesson actions.
- Supervise three temporary analysts of one class and one standing Curator. Use scripted models and controlled independent decisions. One service per branch survives worker and client replacement.
- Separate Orders and Billing duties, private instance graphs, shared lesson identity, class adoption, endorsement, disclosure, obligation, satisfaction, certification and disposition.
- Use current authority at every effect. Keep actor, authority, graph, precise source identities, revisions and evidence behind consequential work. Never infer permission from a reference or delivery.
- Bound pages, examined candidates, bytes, actions, turns, money and time. Keep private branches out of public responses and side effects. Perform conditional writes synchronously without an intervening await.
- No live services, pack reads, extra dependencies or adjacent checkouts for these tests. Defer archive operations to 3.3e, live integration and scale to 3.3f and general commissioning to 3.5.

## Review Focus

1. Recreating a source under the same name and revision cannot validate an earlier citation (Tasks 1 and 10).
2. A replay after loss of access must preserve the committed effect without disclosing its receipt (Task 2).
3. Two simultaneous succession decisions cannot both replace one effective adoption for the same purpose (Task 4).
4. Removing a reader’s grant mid-page must invalidate their continuation without leaking the next row (Task 6).
5. A multibyte proposal that fits in characters but exceeds a byte limit must never reach the write path (Task 9).

---

## File map and conventions

| Paths | Ownership |
| --- | --- |
| `src/lessons/records.ts`, `operations.ts`, `contributions.ts` | Pinned evidence, atomic effects, independent origins and lesson proposals. |
| `src/lessons/adoption.ts`, `disclosure.ts`, `impact.ts`, `certification.ts` | Authority, audience, review and conditional decisions. |
| `src/lessons/actions.ts`, `src/execution/`, `src/retrieval/session.ts` | Worker requests, projections, effect checks, accounting and replies. |
| `test/lesson-*.ts` | Controlled data, indexes, transaction adapter, worker scripts, faults and tests. Put reusable decisions under `src/`. |
| `docs/class-memory.md`, `docs/architecture.md`, `README.md` | Operator walkthrough and roadmap. |

Work in order. Verify `node --version` reports 24.x. If dependencies are absent use `npm ci --offline --ignore-scripts --no-audit` with the locked cache. Run `npm test` before edits. The planning baseline passed 537 tests on 24.14.0. Tests use `node:assert/strict`. Each snippet gives the assertions inside the named test. Build its local inputs from the stated fixture and run the actual functions. Use controlled clocks and write barriers.

Each task's **commit** step means run `npm test` (type check and all tests, zero failures), stage only its listed paths, run `git diff --cached --check` and commit those paths with the stated message. Stop on a failing check. Use the [memory policy](../../../src/memory/policy.ts) exports `Access`, `Pin` and `pinKey`, [execution terms](../../../src/execution/terms.ts) `ResourceRef` and [retrieval basis](../../../src/retrieval/basis.ts) `Basis`, `ScopePage`, `sameBasis` and `reconcile`. Use readonly records, detached results and discriminated unions. The numbered tasks below are for the agent server. The independent Context workstream can start from the linked handoff without waiting for these commits.

### Task 1: Preserve assertion identity and lesson history

**Files:** Create `src/lessons/records.ts`, `test/lesson-fixture.ts` and `test/lesson-records.test.ts`.

**Interfaces:** Export `Origin` (occurrence and exact source pins), `Assertion` (pin, graph, author, status, origins), `Claim` (pin and assertion pins), `Contribution` (pin, assertion, instance, class, class revision, persona revision, circumstances, outcome, authority, effective and recorded times, mode), `Lesson` (pin with stable identity, predecessor pin if any, steward, author, guidance, purpose, conditions, limits, supporting pins) and `Use` (actor, source of account, work pin, lesson, adoption, evidence pins, relationship, time, reasons). Use the six [relationships](../notes/2026-12-17-class-memory.md#how-a-lesson-influenced-the-work). Export `validateLesson(next: Lesson, prior: Lesson | undefined, available: readonly Pin[]): boolean`. Fixture `example()` returns fresh L1, L2, mapping 7, independently authored second mapping, derivative report and their attributed assertions under Orders.

- [ ] **Write “one proposition retains two sources” and “revision pins survive recreation”.** Use a shared Claim referencing both assertions. Also exercise L1 with direct Statements alone.

```ts
assert.equal(new Set(claim.assertions.map(pinKey)).size, 2)
assert.equal(validateLesson(l1, undefined, originals), true)
assert.equal(validateLesson(l2, l1, originals), true)
assert.equal(validateLesson(l1, undefined, recreated), false)
assert.equal(validateLesson({ ...l2, prior: wrongRevision }, l1, originals), false)
```

- [ ] **Verify red.** `node --test test/lesson-records.test.ts` fails on the missing records module.
- [ ] **Implement the interfaces.** Match complete pins including incarnation. Validate distinct revisions of one identity, stable predecessor links, well-formed text and resolved supports. Use `context.chthonios.org/v1` Statements. Treat fixture kinds for the pending vocabulary as local contract examples. No required Claim or Recollection per edge.
- [ ] **Verify green.** Repeat the focused command. Both cases pass.
- [ ] **Commit** `preserve lesson revisions and independent source identities`.

### Task 2: Commit one attributable effect and recover it

**Files:** Create `src/lessons/operations.ts`, `test/lesson-store.ts` and `test/lesson-operations.test.ts`.

**Interfaces:** Consume Task 1 pins. Export `Operation<T>` with stable request ID, actor or policy owner, target pin, input basis and payload. `Receipt` has an effect pin and opaque ID. `Result` is committed with receipt, or denied, pending, stale or conflict. Export `commit<T>(store: Store, access: Access, op: Operation<T>, prepare: () => readonly Entry[] | undefined): Result`. `Entry` is a tagged immutable record with pin, graph, issuer, authority, effective and recorded times and typed payload. `Store` supplies a synchronous atomic callback over current permissions, prior operations, snapshots, exact reads and conditional append of entries, index updates and result. Implement `LessonStore` in the test adapter with `effectCount(): number` and `activeAdoptions(): readonly Pin[]` for inspection. Define generic `Entry<T = unknown>` here and narrow payloads by tag at reads. Share it by composition with the later retrieval fixture.

- [ ] **Write “response lost after commit”.** Drop the first reply, change clients and repeat the same binding. Try changed contents, another actor and a revoked grant.

```ts
assert.ok(recovered.kind === 'committed')
assert.deepEqual(recovered.receipt, persistedReceipt)
assert.equal(changed.kind, 'conflict')
assert.deepEqual(revoked, { kind: 'denied' })
assert.equal(otherActor.kind, 'denied')
assert.equal(store.effectCount(), 1)
```

- [ ] **Verify red.** `node --test test/lesson-operations.test.ts` fails without `commit`.
- [ ] **Implement the interfaces.** Authorise before lookup and replay. Bind the request within server and owner to immutable input and target. Compare prior bindings before checking freshness for new writes. Never re-run preparation on recovery. Apply a complete batch once or leave all entries, indexes and receipt absent. Exercise an injected failure before append and mutation of a returned copy.
- [ ] **Verify green.** Repeat the focused command with zero failures.
- [ ] **Commit** `recover authorised lesson operations without duplicate effects`.

### Task 3: Contribute evidence and synthesise a candidate

**Files:** Create `src/lessons/contributions.ts`, `test/lesson-contributions.test.ts`. Extend `test/lesson-fixture.ts` and `test/lesson-store.ts`.

**Interfaces:** Consume `Store`, `Operation<T>`, `Result` and Task 1 records. In `contributions.ts` export `contribute(store: Store, access: Access, op: Operation<Contribution>): Result`, `origins(rows: readonly Contribution[]): { independent: readonly Origin[], unknown: readonly Pin[] }` and `propose(store: Store, access: Access, op: Operation<Lesson>): Result`. Export `recoverContributions(store: Store, policy: Pin, limit: number): number` returning the number of newly committed policy contributions from an indexed pending queue.

- [ ] **Write “three reports, two origins”, “missed policy trigger” and “candidate has no authority”.**

```ts
assert.equal(origins([first, copy, second]).independent.length, 2)
assert.deepEqual(origins([untraced]).unknown, [untraced.pin])
assert.deepEqual([recoverContributions(store, policy, 1), recoverContributions(store, policy, 1)], [1, 0])
assert.equal(candidate.kind, 'committed')
assert.equal(store.activeAdoptions().length, 0)
```

- [ ] **Verify red.** `node --test test/lesson-contributions.test.ts` fails on missing functions.
- [ ] **Implement.** Validate deliberate submissions against the admitted author, delivery, graph and mandate. Policy uses the policy revision and occurrence as its binding. Validate custody eligibility separately. Resolve common lineage from service-held provenance, preserve conflicts and unknowns and deduplicate by underlying occurrence and evidence, including copies with new report IDs. Validate proposed supports with `validateLesson` and a permitted Curator mandate. Additional evidence appends links without changing the guidance revision.
- [ ] **Verify green.** Repeat the focused command including unauthorised retirement-era submissions and duplicate notifications. All pass.
- [ ] **Commit** `trace contributions and accept candidate guidance under mandate`.

### Task 4: Decide adoption and succession

**Files:** Create `src/lessons/adoption.ts`, `test/lesson-adoption.test.ts`. Extend `test/lesson-store.ts` and `test/lesson-fixture.ts`.

**Interfaces:** Consume `Store`, `Operation<T>`, `Result` and `Lesson`. Export `Level` with values `informative`, `recommended`, `consider`, `presumptive`, `mandatory`. `Adoption` binds a class graph, purpose, conditions, period, exact lesson, level, succession policy and decision pins. `Review` pins the actor, mandate, criterion, proposal, evidence, basis, period, reasons and satisfied, disputed or insufficient conclusion. `Endorsement` binds authority, revision, use and conditions. Export `adopt(store: Store, access: Access, op: Operation<Adoption>): Result`, `continuity(adoption: Adoption, current: Conditions): 'eligible' | 'review' | 'outside'` and `requirement(level: Level): 'recall' | 'prefer' | 'consider' | 'justify' | 'comply'`. Conditions describe class, mandate, purpose, persona, skills, evidence requirements and technique dependencies.

- [ ] **Write “same lesson, different uses” and “only one successor”.** Race two operations through a barrier before their conditional writes.

```ts
assert.deepEqual(levels.map(requirement), ['recall','prefer','consider','justify','comply'])
assert.equal(continuity(analyst, largerBudget), 'eligible')
assert.equal(continuity(analyst, changedMatchingSkill), 'review')
assert.equal(continuity(analyst, extraPurpose), 'outside')
assert.equal(autoMandatory.kind, 'denied')
assert.deepEqual(race.map(r => r.kind).sort(), ['committed','stale'])
```

- [ ] **Verify red.** `node --test test/lesson-adoption.test.ts` fails without the adoption module.
- [ ] **Implement.** Validate specialist, endorsement and adoption independently against authority and current facts. Keep effective adoption per class and use. Compare prior pin and overlapping periods atomically. Limit automatic succession to authorised assessed changes within policy and current release. Require explicit approval for the new procedure. Read validated release facts through the store, supplied as explicit fixtures here and exercised through the release operation in Task 5. Preserve prior versions, prevent automatic revival of suspended guidance and record an obligation on unresolved material change. Include a second class using L1 as a recommendation.
- [ ] **Verify green.** Repeat the command. Include expired authority, curator self-endorsement, stale assessment and permitted clarification. Expect all pass.
- [ ] **Commit** `govern lesson adoption and conditional succession by use`.

### Task 5: Release guidance and verify its audience

**Files:** Create `src/lessons/disclosure.ts`, `test/lesson-disclosure.test.ts`. Extend `test/lesson-fixture.ts`.

**Interfaces:** Consume `Adoption`, `Review` and `Store`. Export `Release` (lesson, exact approved text and limitations, audience, purpose, authority and interval), `Guidance` (visible lesson and adoption references, approved content, limits, level and clearance state), `release(store: Store, access: Access, op: Operation<Release>): Result` and `guidance(store: Store, access: Access, adoption: Pin): Guidance | undefined`. Store private review links separately from the audience projection.

- [ ] **Write “Billing learns the technique only” and “same visible account during private review”.** Pair routine pending review with hidden suspension.

```ts
assert.deepEqual(billing, approvedView)
assert.doesNotMatch(JSON.stringify(billing), /private-note|mapping-7|Orders-reviewer/)
assert.equal(alteredText.kind, 'denied')
assert.equal(afterRevocation, undefined)
assert.deepEqual(routinePending, confidentialHold)
```

- [ ] **Verify red.** `node --test test/lesson-disclosure.test.ts` fails without `guidance`.
- [ ] **Implement.** Check exact release wording, expiry, role, purpose, conditions and access at offer, delivery and reuse. Only an explicit release permits the approved generalisation across restrictions. Preserve other authoring dependencies. Under confidential review show identical historical guidance, need for clearance and availability of the pre-authorised alternative. Keep private reasons and scope revisions internal. Test refusal of an otherwise valid endorsement with no disclosure decision.
- [ ] **Verify green.** Repeat the command including purpose mismatch and a change between offer and open. Expect all pass.
- [ ] **Commit** `release approved guidance without exposing source investigations`.

### Task 6: Trace uses and recover review work after challenge

**Files:** Create `src/lessons/impact.ts`, `test/lesson-index.ts`, `test/lesson-impact.test.ts`. Extend `test/lesson-store.ts`.

**Interfaces:** Consume `Use`, `Adoption` and `Store`. Export `recordUse(store: Store, access: Access, op: Operation<Use>): Result` and `challenge(store: Store, access: Access, op: Operation<Challenge>): Result`. `Challenge` binds assertion or revision, counterevidence, scope and authority. Export `impact(store: Store, access: Access, query: Query): Page` where `Query` contains challenge pin, cursor and positive examined-row and byte limits. `Page` carries visible adoptions, uses, examined count, continuation and complete, partial, restart or pending state. Export `review(store: Store, access: Access, op: Operation<ReviewBatch>): Result` for a reviewed page, reasons, disposition and successor assignments. `LessonIndex` maintains origin, assertion-to-revision, revision-to-adoption, revision-to-use and unresolved-review lookups as part of append.

- [ ] **Write “one affected finding after a lost page” and “a revoked cursor stops”.** Add 1,000 unrelated uses, two relevant completed decisions and an offer without delivery.

```ts
assert.ok(pages.every(p => p.examined <= 2))
assert.equal(revokedPage.state, 'restart')
assert.deepEqual(revokedPage.uses, [])
assert.deepEqual(reviewTargets, [dependentFinding])
assert.equal(duplicateDutyCount, 0)
assert.equal(originalDecision.status, 'approved')
```

- [ ] **Verify red.** `node --test test/lesson-impact.test.ts` fails on missing impact functions.
- [ ] **Implement.** Distinguish all six relationships, including simultaneous rejection and application. Preserve service delivery, declaration and assessment separately. Bind accounts to actual work and delivered revisions. Follow explicit evidence links and filter by authority before pagination. Bind opaque continuation to reader, permissions, query and basis. Invalidate on change. Reject looping or incomplete coverage. Suspend reliance as policy requires immediately, reconcile pending work after replacement and create at most one duty per trigger, use and requirement. Require protected review for hidden coverage. Route to an authorised successor and retain the historic decision.
- [ ] **Verify green.** Repeat the command. Lose a page, change scope, retry a batch, challenge a supporting assertion and compare mere delivery with decisive reliance. Expect all pass.
- [ ] **Commit** `trace affected uses and reconcile independent review duties`.

### Task 7: Certify conditionally and dispose of duties separately

**Files:** Create `src/lessons/certification.ts`, `test/lesson-decisions.ts` and `test/lesson-certification.test.ts`. Extend `test/lesson-store.ts`.

**Interfaces:** Consume `Store`, `Review`, `Use`, `Adoption`, `Basis`, `ScopePage` and `Assessment` from `src/retrieval/attention.ts`. Export `Certification` (duty, finding, method, use, applicable policy and proof pins, visible basis, independent review), `certify(store: Store, access: Access, op: Operation<Certification>): Result` and `dispose(store: Store, access: Access, op: Operation<Disposition>): Result` where `Disposition` pins duty, original authority, qualifying decision and `DutyDisposition` from `src/identity.ts`. In the fixture expose `billingDecisions(): BillingDecisions` with visible and protected scope pages and competing mutations.

- [ ] **Write “a lost namespace correction prevents stale certification” and “authority alone cannot fulfil the duty”.**

```ts
assert.equal(stale.kind, 'stale')
assert.equal(unrelated.kind, 'committed')
assert.deepEqual([hidden.kind, routine.kind], ['pending','pending'])
assert.equal(unassessedAlternative.kind, 'pending')
assert.equal(verifiedAlternative.kind, 'committed')
assert.deepEqual(dutyStates, ['open','open','closed'])
```

- [ ] **Verify red.** `node --test test/lesson-certification.test.ts` fails without `certify`.
- [ ] **Implement.** Derive duties, required scope set, assessments, grants, current class conditions and policy from service records. Reconcile all pages including new refutations. Compare expected visible basis again in the write. Keep protected checks internal. Reject stale proposals and missing proof for each level from Task 4. Test a justified departure, a required exception and a pre-authorised contract trace. Require a fresh finding and independent evidence assessment for the trace. Permit only authorised separate disposition after certification. Check open Billing duty before and after certification, then closure. Preserve the Orders duty. Scope the earlier review to further reliance on its conclusion.
- [ ] **Verify green.** Repeat the command including insufficient, disputed and missing assessments, revocation at commit, replay and a historic use awaiting review. Expect all pass.
- [ ] **Commit** `require current assurance before Billing certification and closure`.

### Task 8: Bind lesson proposals to supervised inputs

**Files:** Create `src/lessons/actions.ts`, `test/lesson-actions.test.ts`. Modify `src/execution/terms.ts` and `test/lesson-fixture.ts`.

**Interfaces:** Add optional `lessons?: true` to `Terms` and `ExecutionPolicy`. Export `allowsLessons(terms: Terms, policies: readonly ExecutionPolicy[]): boolean` requiring retrieval and lesson opt-in in terms, class and every grant. In `actions.ts` export `Action` (discriminated by `action`), `Card` (visible task, allowed actions, request bindings, references, optional impact page, cursor and receipt), `Inputs` (handle, current admitted snapshot, effective grants, allowed card, confirmed deliveries, authoring dependencies and remaining capacity), `applyLesson(store: Store, inputs: Inputs, request: Action): Result | Page`. Consume Tasks 2–6. Never accept reviewer decisions on this path.

- [ ] **Write “borrowed reference”, “archive between calls” and “only a confirmed delivery supports a proposal”.**

```ts
assert.equal(allowsLessons(terms, missingGrant), false)
assert.deepEqual([borrowed.kind, unconfirmed.kind, retired.kind], ['denied','denied','denied'])
assert.equal(authorised.kind, 'committed')
assert.equal(effect.issuer, admittedAppointment)
```

- [ ] **Verify red.** `node --test test/lesson-actions.test.ts` fails on missing actions.
- [ ] **Implement.** Validate optional flags in `validTerms`. Each request contains request ID, server-issued target and delivered references. Use action names `contribute`, `propose`, `use`, `challenge`, `impact` and `review`. A contribution adds observation and outcome. A proposal adds guidance, purpose, limits and optional predecessor. A use adds relationship and reason. A challenge adds counterexample and reason. An impact request returns Task 6’s bounded page without writing a review. The service projects the page or permitted result into the next card. A review proposal identifies uses and reasons. Derive graph, authority, period, appointment and exact pins inside the service. Restrict proposals to admitted operations. Bind declarations to the current work identity and link a successfully finished finding from its journal before relying on it. An abandoned attempt cannot yield a completed finding.
- [ ] **Verify green.** Repeat the command including changed policy, wrong graph, unconfirmed citation, forged review and missing grant. All pass.
- [ ] **Commit** `bind lesson proposals to admitted and confirmed inputs`.

### Task 9: Carry bounded lesson actions through recall

**Files:** Create `src/execution/lesson-protocol.ts` and `test/lesson-protocol.test.ts`. Modify `src/execution/recall-protocol.ts`, `src/execution/execute.ts`, `src/execution/model.ts` and `src/retrieval/session.ts`.

**Interfaces:** Export strict Zod `lessonAction` and `lessonCard` matching Task 8. Extend `Command` with `{ kind: 'lesson', request: Action }`, `Contract` with optional `lesson?: Card`, and `Retrieval` with optional `lesson(handle: Handle, request: Action): Card`. Preserve `session(api: Retrieval, handle: Handle, signal: AbortSignal): Session`. `src/execution/protocol.ts` imports the existing command and packet schemas. Use `parseDecision` and round-trip the worker protocol.

- [ ] **Write “strict opt-in and frame limits”.** Include valid requests for all six actions, extra identity fields, malformed IDs and a one-byte overflow using multibyte text.

```ts
assert.deepEqual(parseDecision(encoded), expected)
assert.equal(lessonAction.safeParse(forged).success, false)
assert.equal(disabled.operations.includes('lesson'), false)
assert.equal(overflowWrites, 0)
assert.equal(oversizePage.shortfall?.missing, 'messageBytes')
```

- [ ] **Verify red.** `node --test test/lesson-protocol.test.ts` fails without the schemas.
- [ ] **Implement.** Extend both operation and request unions and validate replies. Use `lesson` only with the active adapter and Task 8 opt-ins. List visible fields and allowed actions in the prompt. Refresh cards from current authority without carrying stale cards across projections. Check substantive attention before writes, suppress blocked operations, allow authorised challenge inspection during reconsideration. Use existing retrieval tickets, report only safe digests and visible references, and count UTF-8 frames, actions and protected reserves. Reject oversized requests before dispatch. Preflight page requests using the measured frame, returning a shortfall on the existing packet if the minimum page cannot fit. Preserve the protected capacity for required work and charge discretionary impact paging against the remaining allowance. Bound receipts and page results before release. Recover any committed effect whose response cannot be delivered. Clear obsolete quoted history before replacing released material.
- [ ] **Verify green.** `node --test test/lesson-protocol.test.ts test/retrieval-worker.test.ts test/loop.test.ts` passes with ordinary recall unchanged.
- [ ] **Commit** `broker bounded lesson commands through supervised recall`.

### Task 10: Connect the controlled service to identity, visibility and work

**Files:** Create `test/lesson-service.ts`, `test/lesson-appointments.ts` and `test/lesson-service.test.ts`. Modify `test/retrieval-service.ts` only for shared dependency checks and `src/lessons/actions.ts` for authorised card construction.

**Interfaces:** Export `LessonService extends RetrievalService` with one `LessonStore`, `lesson(handle: Handle, request: Action): Card`, and overrides of `contract`, `recordProjection` and `validateInputs`. Export `lessonAppointments(): Promise<World>` where `World` supplies service, registry, identity store, policy, appointment requests, commissions and the controlled Billing decision fixture. Export `card(store: Store, inputs: Omit<Inputs, 'card'>): Card | undefined`. Follow `test/retrieval-orders.ts` for setup and `test/retrieval-session.ts` for authorised indexed reads.

- [ ] **Write “no active analysts”, “one standing slot” and “revoked after offer”.**

```ts
assert.deepEqual(firstTwo.map(a => a.state), ['archived','archived'])
assert.equal(new Set(analysts.map(a => a.classGraph)).size, 1)
assert.equal(new Set(analysts.map(a => a.graph)).size, 3)
assert.equal(resumed.id, curator.id)
assert.equal(recreatedSourceAccepted, false)
assert.equal(privateNoteVisible, false)
```

- [ ] **Verify red.** `node --test test/lesson-service.test.ts` fails on the missing fixture.
- [ ] **Implement.** Create appointments lazily through `registry`, verify custody, terminal outcomes and closure before retirement. Seed the separate Billing duty and controlled reviewer grants. Resolve class graph, task and current authority from the handle. Select mandatory requirements before bounded recommendations. Project authorised releases through the same confirmed delivery and proof checks as other material. Keep exact visible dependencies through notes, reopened content, offers, proof requests, prior projections and handovers. Recheck disclosures before authoring and on grant changes. Rebuild only authorised indexes. Leave general graph item types unchanged.
- [ ] **Verify green.** Repeat the command. Include revoked grants, same-name recreation, missing mandatory capacity and a hidden hit preceding an eligible one. Expect all pass.
- [ ] **Commit** `connect lesson records to controlled appointments and protected retrieval`.

### Task 11: Exercise the complete Ledger cycle

**Files:** Create `test/lesson-rehearsal.ts`, `test/lesson-scripts.ts` and `test/lesson-ledger.test.ts`. Extend `test/lesson-appointments.ts`.

**Interfaces:** Export `rehearse(change: 'namespace' | 'unrelated' | 'unavailable' | 'insufficient' | 'review-open'): Promise<Trace>`. `Trace` records actual performers, graph IDs, origins, delivery history, effect IDs, adoptions, findings, use and review targets, certification outcomes, duty states and balances. Use `executor`, `launchWorker` and `byTurn` following `test/retrieval-rehearsal.ts`. Scripts receive only the prompt and permitted projection. Trace assertions use committed records.

- [ ] **Write “Ledger learning survives retirement and a lost notification”.** Run the five branches in isolated worlds.

```ts
assert.equal(main.origins.length, 2)
assert.equal(new Set(main.performers).size, 4)
assert.deepEqual(main.adoptions, ['L1','L2'])
assert.deepEqual(main.certifications, ['stale','committed'])
assert.deepEqual(main.dutyStates, ['open','open','closed'])
assert.deepEqual(control.certifications, ['committed'])
assert.ok([unavailable, insufficient].every(t => t.dutyStates.at(-1) === 'open'))
assert.deepEqual(openReview.adoptions, main.adoptions)
assert.equal(main.outstandingHolds, 0)
```

- [ ] **Verify red.** `node --test test/lesson-ledger.test.ts` fails without the rehearsal.
- [ ] **Implement.** Follow the [approved Ledger sequence](../specs/2026-12-17-class-memory-design.md#ledger-rehearsal). Reap each child and replace executor and model for the next attempt. Lose the first acknowledgement, recover one contribution, archive both contributors and replace the Curator worker. Link the third analyst’s actual use and proof to the first finding. Inject the namespace mutation after proposal without publication. Restart the analyst to challenge, run the Curator’s impact pages and recover the correct successor review. Prove the contract alternative, close separately and retrieve L2 only after explicit succession. Keep the earlier review open in its variant. Preserve earlier decisions and method suspension. Check per-attempt journals, charges, bounds and no duplicate effects. Populate the asserted Trace fields `origins`, `performers`, `adoptions`, `certifications`, `dutyStates` and `outstandingHolds` from those records. Include only supervised performers and effective adoption transitions. Record duty states before certification, immediately afterwards and after disposition.
- [ ] **Verify green.** Repeat the focused command. All five branches pass without network access.
- [ ] **Commit** `rehearse the Ledger lesson through correction and succession`.

### Task 12: Verify confidentiality and document the offline walkthrough

**Files:** Create `test/lesson-privacy.test.ts`, `docs/class-memory.md`. Modify `test/lesson-rehearsal.ts`, `docs/architecture.md` and `README.md`.

**Interfaces:** Export `pendingView(hidden: boolean): Promise<VisibleTrace>` from the rehearsal. `VisibleTrace` contains actual Billing prompts, offer ordering, page behaviour, notifications, proof requests, visible revisions, errors, scripted clock events, alternative availability and permitted responses. Use the same visible identifiers and deterministic fixture clock in both histories. Map genuine per-run random IDs consistently by first occurrence, preserving relationships, counts and lengths. Include `decision` and `alternativeAvailable` in the visible trace. No filtering of protected leaks from captured output.

- [ ] **Write “a hidden suspension resembles routine clearance”.**

```ts
assert.deepEqual(hidden, routine)
assert.equal(hidden.decision, 'pending')
assert.equal(hidden.alternativeAvailable, true)
assert.doesNotMatch(JSON.stringify(hidden), /private-note|protected-review-id|mapping-7/)
```

- [ ] **Verify red.** `node --test test/lesson-privacy.test.ts` fails without `pendingView`.
- [ ] **Implement.** Pair a hidden suspension with a routine review still awaiting clearance. Verify the protected records differ and neither can certify. Compare all permitted outputs above and inspect journal fields for private text. Document the actual records and reproduction commands, link the walkthrough from the roadmap and README, and describe 3.3e, 3.3f and 3.5 limits.
- [ ] **Verify green.** `node --test test/lesson-privacy.test.ts test/lesson-ledger.test.ts test/memory-ledger.test.ts test/retrieval-ledger.test.ts` passes. Follow the guide from a fresh checkout with dependencies installed. Check links and run the full suite.
- [ ] **Commit** `verify confidential review and document the class memory rehearsal`.

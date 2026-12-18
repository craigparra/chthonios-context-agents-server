# Memory Formation and Reconciliation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recover both an analyst’s deliberate recollection and an independent institutional account of a failed Ledger attempt after worker exit and notification loss.

**Architecture:** The controlled service owns historical facts, operation identity, reservations, protected outputs and decisions. The supervised parent submits one bounded request. A deterministic listener and an authorised reconciliation client use the same formation operations independently of HTTP dispatch.

**Tech Stack:** Node.js 24, strict TypeScript with explicit `.ts` imports, `node:test`, Zod, the existing AI SDK scripted provider and child processes.

**Spec:** [Approved 3.3b design](../specs/2026-12-16-memory-formation-design.md) as reviewed at `de90fa3`. Read it alongside this plan. The [shared comparison cases](../../commitments-and-custody.md#how-to-compare-the-designs) define the historical examples.

## Global Constraints

- Work in `chthonios-context-agents-server` from the plan commit. Preserve the 309 baseline tests and the existing `finding-with-evidence` result.
- Use test principals, a controlled clock and one in-memory service surviving replacement of clients and workers. No live writes, network services, new dependencies, pack file reads or changes to adjacent repositories.
- Load the profile through the service fixture. Preserve context, API version, kind, namespace where applicable, spelling, independent identity and exact revision. Recheck present authority for each effect and disclosure.
- Keep private decisions, text and evidence out of general journals and diagnostics. No authority derives from a receipt, reference, publication, prior result or historical grant.
- Keep HTTP dispatch and its empty 202 unchanged. No broker, replay, scheduler, window, archive operations, ranking, class promotion or automatic commissioning.
- One act can serve several compatible requirements. Preserve one assessment per requirement and distinct attribution per act. A recollection cannot close the underlying duty.

## Review Focus

1. Reusing an address with case changes or a different incarnation must neither split a real retry nor merge different sources (Tasks 1 and 5).
2. An attempt ID can equal a formation ID. Both holds must survive and settle independently through every ancestor (Task 2).
3. A successful commit followed by a lost reply or revoked access must leave exactly one paid submission and disclose no protected receipt (Tasks 3 and 4).
4. A stale writer can return after takeover or a late conflict. Reject its write and preserve earlier evidence and costs (Tasks 6 and 8).
5. A page of one item, identical timestamps and newly recorded historical evidence must allow progress on both discovery and unfinished work (Task 10).

---

## File map and test conventions

| Area | Responsibility |
| --- | --- |
| `src/memory/policy.ts`, `acceptance.ts`, `submission.ts` | Historical qualification, scoped identity, funding and guarded deliberate submission. |
| `src/execution/` | Task 3 adds a journal action. Task 4 extends terms, projection, protocol, prompt and parent dispatch. Retain the existing worker and supervisor. |
| `src/memory/profile.ts`, `formation.ts`, `verification.ts` | Produce named graph resources, recover interrupted steps and bind verification to exact outputs. |
| `src/memory/assessment.ts`, `read.ts`, `reconcile.ts` | Evaluate each requirement, project an authorised view and compare history with accepted work. |
| `test/memory-fixture.ts`, `test/memory-service.ts` | Data builders and the shared controlled adapter. Extend `ExecutionFixture` for memory scenarios. Reuse `scenario()`, `TestPolicy`, the identity service and journal. |
| `test/*.test.ts`, `docs/memory.md` | Focused tests in the existing discovery glob and a runnable Ledger guide in Task 11. |

Implement in order. Each task owns the named production decisions and declares the narrow service operations it uses. Supply those operations on the shared test adapter. Keep mutable storage and fault switches there. Put qualification, eligibility, verification, assessment and disclosure rules in the production modules so a different adapter can enforce the same decisions. Use synchronous conditional commits and detached snapshots. Never hold a transaction across an await. Test with explicit barriers and injected faults, without sleeps.

Use `node:assert/strict`. The assertion blocks give test names and expected values. Bind local observations from fresh fixtures for each case. Run each behaviour red then green. Before each commit run `npm test && git diff --check` and require type checking, all tests green and clean whitespace. When starting in a new worktree install with `npm ci --offline --ignore-scripts --no-audit` and confirm the baseline first.

### Task 1: Derive intended acts from historical facts

**Files:** Create `src/memory/policy.ts`, `test/memory-fixture.ts`, `test/memory-policy.test.ts`.

**Interfaces:** In `policy.ts` export `Pin` (qualified reference, context, identity, revision), `Access` (authenticated actor, context, programme, recipient, purpose), `Occurrence`, `Requirement` and `Facts` following the design’s service facts table. `Facts` includes an occurrence, subject, complete-view flag and applicable requirements with coverage evidence. `qualify(facts: Facts): Selection` returns `{ intents: Intent[], gaps: Gap[] }`. An `Intent` carries origin, key, immutable binding, subject, scope, pinned procedure, funding authority and attached requirements. A `Gap` identifies the responsible authority, reason and affected scope. Export `Intent`, `Selection`, `Gap`, `qualify`, `pinKey(pin: Pin): string` and `deliberateKey(start: Start, requestId: string): string` using execution’s `Start`. In the fixture export `monday(): Facts` for the Orders acceptance.

- [ ] **1. Test “Monday attaches before delivery”.** Vary acceptance period, conditions, mandate, reservation winner, missing evidence, dispute and operational capacity. Reverse the order of two compatible matches. Change only the procedure revision within one shared group, then split the slots. Try a restricted view and unrelated mutation.

```ts
assert.deepEqual(coverage, ['covered', 'excluded', 'unknown', 'disputed'])
assert.equal(shortfall.coverage, 'covered')
assert.equal(shared.intents.length, 1)
assert.equal(shared.intents[0]!.requirements.length, 2)
assert.equal(reversed.intents[0]!.key, shared.intents[0]!.key)
assert.equal(independent.intents.length, 2)
assert.deepEqual([conflict.intents.length, restricted.intents.length, ordinary.intents.length], [0, 0, 0])
assert.equal(pinKey(caseVariant), pinKey(original))
assert.notEqual(pinKey(recreated), pinKey(original))
```

- [ ] **2. Run** `node --test test/memory-policy.test.ts`. Expect a missing policy module.
- [ ] **3. Implement** the exports in `policy.ts`. Use the spec’s two key tuples, JSON arrays of validated fields and case-fold only service resource names. Separate effective time from recording time. Explicit triggers are duty acceptance, committed success and committed failure. Keep the review trigger distinct from the subject. Require proof of identity on reusable addresses. Check complete sharing groups before deriving full keys. Preserve requirement revisions outside the key for shared acts. For deliberate requests scope the key to context, programme, author, appointment and generation, commission, attempt and request ID. Record unresolved custody against the originating authority.

- [ ] **4. Run** `node --test test/memory-policy.test.ts test/continuity.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/policy.ts test/memory-fixture.ts test/memory-policy.test.ts
git commit -m "Derive scoped memory acts and coverage from historical facts" -- src/memory/policy.ts test/memory-fixture.ts test/memory-policy.test.ts
```

### Task 2: Accept once and reserve funds on the selected chain

**Files:** Create `src/memory/acceptance.ts`, `test/memory-service.ts`, `test/memory-acceptance.test.ts`. Modify `test/policy.ts`.

**Interfaces:** Consume Task 1’s `Intent` and `Access`. In `acceptance.ts` export `Receipt = { request: string }`, `Activity` (receipt, immutable intent, acceptance time, version, funding chain and ceiling, state and step records) and `AcceptanceStore`. Its `commit(access: Access, intent: Intent, ticket?: Ticket): Receipt` atomically publishes a validated acceptance. `recover(access: Access, key: string): Receipt | undefined` is read-only. Export `accept(store: AcceptanceStore, access: Access, intent: Intent, ticket?: Ticket): Receipt`. Reject deliberate intents without their original service-issued ticket and verified delivery. Task 3 supplies that journal participant. Denial throws a fixed operation error. Recovery returns `undefined` for unknown or inaccessible keys. Implement `MemoryService extends ExecutionFixture` with this store and `activity(access: Access, receipt: Receipt): Activity`. Use `TestPolicy.reserve`, `holds` and `settle` with an optional trailing `kind: 'attempt' | 'formation'` defaulting to `'attempt'`.

- [ ] **1. Test “one acceptance despite a lost reply”.** Race identical clients. Inject faults before publish and after commit. Change the binding under one key. Repeat with disabled office funding, explicit delegated funding, a depleted ancestor and equal attempt and formation IDs. Use cents for the shortage case.

```ts
assert.deepEqual([before.requests, before.formationHolds], [0, 0])
assert.deepEqual(recovered, winner)
assert.deepEqual([after.requests, after.formationHolds], [1, 1])
assert.equal(conflict.overwrites, 0)
assert.deepEqual([available, required, accepted], [20, 500, false])
assert.equal(delegated.payer, 'office')
assert.deepEqual(heldAfterAttempt, [2, 2, 2])
```

- [ ] **2. Run** `node --test test/memory-acceptance.test.ts`. Expect missing acceptance operations.
- [ ] **3. Implement** Task 2’s interfaces. Tag both kinds of hold with JSON tuple keys inside `TestPolicy`. Preserve existing callers. Verify authority, full binding, original inputs, scope and historical decisions inside the transaction. Use service-issued opaque IDs. On a match return the original receipt before seeking new funds. Attach additional compatible requirements once. Stage all writes, check the entire account chain, then publish synchronously with no throwing work between mutations. Preserve mandatory shortfalls for later repair. Never fall back to an alternative payer without its own authority.

- [ ] **4. Run** `node --test test/memory-acceptance.test.ts test/admission.test.ts test/journal.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/acceptance.ts test/memory-service.ts test/memory-acceptance.test.ts test/policy.ts
git commit -m "Commit memory requests and independent formation holds together" -- src/memory/acceptance.ts test/memory-service.ts test/memory-acceptance.test.ts test/policy.ts
```

### Task 3: Bind deliberate acceptance to one guarded journal action

**Files:** Create `src/memory/submission.ts`, `test/memory-submission.test.ts`. Modify `src/execution/journal.ts`, `test/execution-service.ts`, `test/memory-service.ts`.

**Interfaces:** Consume `deliberateKey`, `accept` and `recover` from Tasks 1–2. Export `Remember = { kind: 'remember', requestId: string, ref: ResourceRef, interpretation: string }` and `Submission.submit(handle: Handle, input: Remember, signal: AbortSignal): Receipt` from `submission.ts`. `submitMemory(service: Submission, handle: Handle, input: Remember, signal: AbortSignal): Receipt` checks abort and delegates to the service. Implement the service method on `MemoryService` using explicit fixture authority. Extend `Action.kind` with `'remember'`. Export `makeObservation(start: Start, input: Remember, facts: Facts): Intent` for the protected service to bind the original scope and delivery to the analyst’s act. Expose a protected `submissionContext(handle: Handle): Snapshot` on `ExecutionFixture` for service-side journal validation.

- [ ] **1. Test “receipt and ticket have one commit point”.** Admit a real handle. Use `contextOps` to acquire a mapping, then acknowledge it. Test before acknowledgement on a separate handle. Vary offered-only, persona, skill, revision, permission to retain, graph owner, cancellation, suspension, exhausted actions and closed handles. Interrupt dispatch, retry identical and conflicting payloads, and revoke read access after commit.

```ts
assert.equal(undelivered.requests, 0)
assert.deepEqual(submissions.map(a => [a.cost, a.pending]), [[1, false]])
assert.deepEqual(afterLoss, accepted)
assert.equal(afterClose.newTickets, 0)
assert.equal(deniedLookup, undefined)
assert.equal(JSON.stringify(journal).includes(interpretation), false)
assert.deepEqual([uncertain.cost, uncertain.maximum], ['unknown', 1])
```

- [ ] **2. Run** `node --test test/memory-submission.test.ts`. Expect missing submission support.
- [ ] **3. Implement** the exports above. Derive the intent from the authenticated start, exact acknowledged initial/read input, digest and protected service facts. Require live submission, source and retention grants. Reject mismatched sensitivity, location, scope or identity. Resolve an existing acceptance or outstanding ticket before starting a new action. Recheck handle and abort at dispatch and commit. Use `begin` with maximum one. Factor a protected `prepareCompletion(ticket: Ticket, report: Report): () => void` out of `ExecutionFixture.complete`. Validate and snapshot the report before returning the synchronous apply function. Use it immediately within the transaction, with no intervening callbacks. Stage the validated `complete` report and private ticket-to-receipt link in Task 2’s commit. Keep general audit fields limited to safe projections. Charge one for a dispatched rejection, zero before dispatch and the maximum for unknown dispatch. Reconcile a lost reply before reporting failure. The ordinary `guard.deferred` path completes after return, so using it here would close the ticket twice.

- [ ] **4. Run** `node --test test/memory-submission.test.ts test/journal.test.ts test/guard.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/submission.ts test/memory-submission.test.ts src/execution/journal.ts test/execution-service.ts test/memory-service.ts
git commit -m "Guard deliberate remembering and commit the journal receipt atomically" -- src/memory/submission.ts test/memory-submission.test.ts src/execution/journal.ts test/execution-service.ts test/memory-service.ts
```

### Task 4: Carry remember through the supervised protocol

**Files:** Create `test/remember.test.ts`. Modify `test/memory-submission.test.ts`, `src/memory/submission.ts`, `src/execution/terms.ts`, `src/execution/context.ts`, `src/execution/protocol.ts`, `src/execution/model.ts`, `src/execution/execute.ts`, `test/execution-fixture.ts`, `test/memory-service.ts`.

**Interfaces:** Consume `Remember`, `Submission`, `submitMemory` and `Receipt`. Extend `Terms`, `ExecutionPolicy` and `Projection` with optional `remember?: true`. Add `receipts?: readonly Receipt[]` to the projection and `memory?: Submission` to `Dependencies`. Extend `Submission` with `enabled(handle: Handle): boolean` and `canInspect(handle: Handle, receipt: Receipt): boolean`. Extend `Decision` and `Request` with `Remember` and `Response` with `{ kind: 'accepted', receipt: Receipt }`. In `execute.ts` keep `memory` optional on the parent dependencies. Pass its availability into `contextOps` at assembly and recheck before dispatch. Use the existing `parseDecision`, `nextRequest`, `promptBytes` and `executor(deps).run` signatures.

- [ ] **1. Test “only the expected decision accepts a receipt”.** Run real protocol peers and a child with scripted read, remember and answer. Repeat with default terms, a missing grant, duplicate JSON keys, forged payer, extra triple, wrong channel, oversized UTF-8, blank interpretation, cancelled dispatch and revoked receipt access. Capture the next bounded prompt.

```ts
assert.deepEqual(next, { kind: 'turn' })
assert.equal(prompt.history.length, 2)
assert.deepEqual(prompt.context.receipts, [receipt])
assert.equal(finish.status, 'succeeded')
assert.equal(malformed.failure, 'invalid-output')
assert.equal(denied.failure, 'remember')
assert.equal(forbiddenPromptCount, 0)
assert.throws(() => parseDecision(oversizedId))
```

- [ ] **2. Run** `node --test test/remember.test.ts`. Expect protocol rejection of the valid remember decision.
- [ ] **3. Implement** the extensions in their existing modules. Enable the operation only for opted-in terms, class and all grant policies with an available adapter and service permission. Recheck terms and policies at commit inside the service. Opt in the Task 3 positive cases explicitly. Pass the same MemoryService as both service and memory in the parent dependencies. Validate projection and receipt with strict Zod objects, `parseUnique`, well-formed nonblank text, a 128 UTF-8 byte request ID limit and existing frame and output limits. Keep request IDs opaque. Permit the accepted response only after the expected remember request. Dispatch in the parent with the existing deadline, signal and handle checks. Store receipts separately from model decision history. Before each prompt recheck disclosure, include receipts in the byte quote and advertise the shape only when enabled. Fail closed if permission is lost.

- [ ] **4. Run** `node --test test/remember.test.ts test/memory-submission.test.ts test/loop.test.ts test/context.test.ts test/model.test.ts test/execution.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- test/remember.test.ts test/memory-submission.test.ts src/memory/submission.ts src/execution/terms.ts src/execution/context.ts src/execution/protocol.ts src/execution/model.ts src/execution/execute.ts test/execution-fixture.ts test/memory-service.ts
git commit -m "Expose supervised remember to explicitly authorised attempts" -- test/remember.test.ts test/memory-submission.test.ts src/memory/submission.ts src/execution/terms.ts src/execution/context.ts src/execution/protocol.ts src/execution/model.ts src/execution/execute.ts test/execution-fixture.ts test/memory-service.ts
```

### Task 5: Produce and validate the memory profile

**Files:** Create `src/memory/profile.ts`, `test/memory-profile.test.ts`. Modify `test/memory-fixture.ts`.

**Interfaces:** Consume `Activity` and `Pin`. In `profile.ts` export `Profile` (service terms, graph ownership, claim template and resolved target pins), `Output` (role, ordinal, pin and resource), `buildOutputs(activity: Activity, profile: Profile, formedAt: number): readonly Output[]` and `validateOutputs(activity: Activity, profile: Profile, outputs: readonly Output[]): void`. In the fixture add `profile(): Profile` with the controlled service vocabulary and `procedure(kind: 'record' | 'retain' | 'investigate'): Intent['procedure']`.

- [ ] **1. Test “one pinned original, individually contestable claims”.** Construct an outcome, an open acceptance, the analyst observation and a three-claim investigation. Vary original identity, graph parent, scheme, API group, duplicate links, forged author and missing evidence. Supply a punctuation-heavy request ID.

```ts
assert.deepEqual(interpretationCounts, [0, 0, 1, 3])
assert.deepEqual(acceptanceTypes, ['episodic', 'prospective'])
assert.equal(originalLinks.length, 1)
assert.equal(candidateStatuses.length, claims.length + relationships.length)
assert.ok(names.every(name => /^[a-zA-Z0-9]([-_a-zA-Z0-9]*[a-zA-Z0-9])?$/.test(name)))
assert.throws(() => validateOutputs(activity, terms, wrongIdentity))
```

- [ ] **2. Run** `node --test test/memory-profile.test.ts`. Expect a missing profile module.
- [ ] **3. Implement** both functions and the fixture. Allocate stable service names from the activity and role, independent of user data. Follow the spec’s exact `memory.chthonios.org/v1` fields and `context.chthonios.org/v1` Statement profile. Set graph and parent consistently, link each claim separately, and end status expansion after one layer. Use the permitted literal template. Preserve executor, procedure and policy plan on the activity, exact input history and true formation time. Enforce evidence roles for investigation, distinct from citations. Require eval Evidence as subject for support or refutation. Validate against the frozen contract and authoritative targets.

- [ ] **4. Run** `node --test test/memory-profile.test.ts test/memory-policy.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/profile.ts test/memory-profile.test.ts test/memory-fixture.ts
git commit -m "Build and check attributed recollections against the service profile" -- src/memory/profile.ts test/memory-profile.test.ts test/memory-fixture.ts
```

### Task 6: Recover interrupted work and fence stale writers

**Files:** Create `src/memory/formation.ts`, `test/formation.test.ts`. Modify `src/memory/acceptance.ts`, `test/memory-service.ts`.

**Interfaces:** Consume `Activity`, `Receipt`, `Access`, `Output` and `buildOutputs`. Export `Step` (request, role, ordinal, invocation ID, fence and maximum), `FormationStore` extending `AcceptanceStore` with `activity(access: Access, receipt: Receipt): Activity`, `profile(access: Access, receipt: Receipt): Profile`, `claim(access: Access, receipt: Receipt): Step | undefined` and `publish(access: Access, step: Step, outputs: readonly Output[], cost: number): void`. In `formation.ts` export `advance(store: FormationStore, access: Access, receipt: Receipt): 'progress' | 'ready' | 'blocked'` for one step. Extend `MemoryService` and the activity’s step records accordingly.

- [ ] **1. Test “takeover preserves two claims and rejects a stale third”.** Interrupt after each write, after all three claims and before confirming an external effect. Repeat with withdrawal of the original worker, independent continuing authority, revoked executor or payer, archived graph, changed retention, conflicting content and lost step acknowledgement.

```ts
assert.equal(partial.claims.length, 2)
assert.deepEqual(resumed.claims.slice(0, 2), partial.claims)
assert.equal(resumed.claims.length, 3)
assert.throws(() => store.publish(access, stale, outputs, 1))
assert.deepEqual([uncertain.invocations, uncertain.state], [1, 'blocked'])
assert.equal(resumed.formedAt, partial.formedAt)
assert.equal(denied.additionalWrites, 0)
```

- [ ] **2. Run** `node --test test/formation.test.ts`. Expect missing claim and publish operations.
- [ ] **3. Implement** conditional claims and writes. Record the invocation and maximum before spending. Check measured plus pending exposure against the ceiling. Fence takeover by activity version. Use stable roles for the base record and each claim with its links, statuses and evidence. Write the first formation timestamp with the first output. Persist a measured step once. Recover a matching output by role and identity. Only an authorised repair may append a new version. Revalidate live permissions and conflicts at both boundaries. For uncertain non-idempotent work, accept a proven result by invocation ID or block. Supply the investigation through the fixture with one unit per claim and a ceiling of three. Routine procedures reserve two, charge one for the base and zero for remaining deterministic writes.

- [ ] **4. Run** `node --test test/formation.test.ts test/memory-profile.test.ts test/memory-acceptance.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/formation.ts test/formation.test.ts src/memory/acceptance.ts test/memory-service.ts
git commit -m "Resume missing formation steps without repeating effects" -- src/memory/formation.ts test/formation.test.ts src/memory/acceptance.ts test/memory-service.ts
```

### Task 7: Verify exact outputs and settle once

**Files:** Create `src/memory/verification.ts`, `test/verification.test.ts`. Modify `test/memory-service.ts`.

**Interfaces:** Consume Task 6’s `FormationStore` and Task 5’s `validateOutputs`. Export `Manifest` (activity, version, procedure and criteria pins, individually pinned and digested inputs, outputs and evidence), `Verdict` (manifest version, verifier, authority, time, reasons, result), and `VerificationStore` extending `FormationStore` with `outputs(access: Access, receipt: Receipt): readonly Output[]`, `recordManifest(access: Access, manifest: Manifest, version: number): Manifest`, `recordVerdict(access: Access, verdict: Verdict, version: number): Verdict` and `settle(access: Access, receipt: Receipt, version: number): boolean`. Use the observed activity version for conditional writes and refresh between steps. Export `verify(store: VerificationStore, access: Access, receipt: Receipt): Verdict | undefined` and `settleFormation(store: VerificationStore, access: Access, receipt: Receipt): boolean`.

- [ ] **1. Test “a lost verdict cannot repeat an investigation”.** Try executor self-review, a missing claim, changed bytes at the same pin, an authorised repair and a reviewer racing a write. Fail after committing the verdict and after account settlement. Include authorised termination with unknown cost.

```ts
assert.equal(selfReview, undefined)
assert.equal(incomplete.result, 'failed')
assert.equal(independent.result, 'verified')
assert.deepEqual(afterRetry, independent)
assert.notEqual(repaired.version, original.version)
assert.equal(stalePositiveWrites, 0)
assert.deepEqual([settlements, investigations], [1, 1])
assert.equal(unknown.held, 2)
```

- [ ] **2. Run** `node --test test/verification.test.ts`. Expect missing verification operations.
- [ ] **3. Implement** versioned manifests and checks. Use SHA-256 over exact retained bytes or UTF-8 JSON with recursively sorted object keys and preserved array order for controlled resources. Validate role counts, graph, target and evidence pins, contents, criteria and verifier independence against the frozen revision. Bind verdicts to immutable manifests, reject stale writes and preserve failed determinations. Permit routine deterministic checks. Keep verified and settled states distinct. Atomically settle on every payer ancestor only after verification or authorised termination with known costs. While exposure is unresolved retain the hold. Repeated settlement returns the recorded result.

- [ ] **4. Run** `node --test test/verification.test.ts test/formation.test.ts test/memory-acceptance.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/verification.ts test/verification.test.ts test/memory-service.ts
git commit -m "Bind verification and settlement to exact formation outputs" -- src/memory/verification.ts test/verification.test.ts test/memory-service.ts
```

### Task 8: Assess requirements and resolve disputed formation

**Files:** Create `src/memory/assessment.ts`, `test/memory-assessment.test.ts`. Modify `test/memory-service.ts`, `test/memory-fixture.ts`.

**Interfaces:** Consume `Requirement`, `Verdict`, `Manifest` and `qualify`. Export `Determination` with the spec’s assessment history fields and `result: 'satisfied' | 'unmet' | 'indeterminate'`. Export `AssessmentStore` extending `VerificationStore` with `history(access: Access, requirement: Requirement): readonly Determination[]`, `facts(access: Access, requirement: Requirement): Facts` and `recordAssessment(access: Access, decision: Determination, version: number): Determination`. Resolve pinned versions, authorised remedy decisions and permitted reuse candidates from these facts. Implement `assess(store: AssessmentStore, access: Access, requirement: Requirement, receipt: Receipt): Determination` and `remedy(store: AssessmentStore, access: Access, requirement: Requirement): 'reuse' | 'form' | 'wait' | 'closed'`. Extend the fixture with revision 2 and a bounded Friday Curator decision.

- [ ] **1. Test “Friday recognition preserves Wednesday authorship”.** Exercise shared formation with different requirement results, explicit reuse and independence, failed and unknown reuse, failed integrity, a terminated act and a late incompatible instruction. Try a stale writer after conflict and a new authorised decision.

```ts
assert.deepEqual(results, ['satisfied', 'unmet', 'indeterminate'])
assert.deepEqual([formedDay, recognisedDay], ['Wednesday', 'Friday'])
assert.equal(planDuty.open, true)
assert.deepEqual(retentionHistory, [['January', 'satisfied'], ['June', 'unmet']])
assert.equal(conflict.additionalOutputs, 0)
assert.deepEqual([repeated.newHolds, authorisedReplacement.newHolds], [0, 1])
assert.equal(refutation.changedVerdicts, 0)
```

- [ ] **2. Run** `node --test test/memory-assessment.test.ts`. Expect missing determination and remedy logic.
- [ ] **3. Implement** separate assessments by requirement revision, subject, obligation, assessed interval and exact evidence. Recheck attribution, completeness, evidence, assurance, preservation and reuse authority. Recover matching decisions without changing their time. Keep a later integrity failure alongside earlier compliance. Freeze disputed acts, positive determinations and spending until confirmed or terminated under a recorded decision. For unmet reuse allow the first act only under explicit fallback. Indeterminate results wait. Any replacement requires a new funded decision, distinct slot and prior-act link. Keep the responsible custodian or escalation visible within authority.

- [ ] **4. Run** `node --test test/memory-assessment.test.ts test/verification.test.ts test/formation.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/assessment.ts test/memory-assessment.test.ts test/memory-service.ts test/memory-fixture.ts
git commit -m "Separate requirement decisions from verification and replacement authority" -- src/memory/assessment.ts test/memory-assessment.test.ts test/memory-service.ts test/memory-fixture.ts
```

### Task 9: Project an authorised view of one entry

**Files:** Create `src/memory/read.ts`, `test/memory-read.test.ts`. Modify `test/memory-service.ts`, `test/memory-fixture.ts`.

**Interfaces:** Consume Task 7’s versioned records and Task 8’s assessments. Export `ReadStore` with `progress(access: Access, receipt: Receipt): Progress | undefined`, `resolve(access: Access, pin: Pin): Output | undefined` and `permitted(access: Access, pin: Pin, operation: string): boolean`. Export `Progress` (permitted state, optional exception and completed reference), `View` (permitted outputs, statuses, determinations, evidence gaps and provisional flag). Export `inspect(store: ReadStore, access: Access, receipt: Receipt): Progress | undefined` and `retrieve(store: ReadStore, access: Access, entry: Pin): View | undefined`. Supply existing private challenge, correction, refutation and preserved revision as fixture records.

- [ ] **1. Test “a reference never reveals a restricted target”.** Compare unknown and denied lookups. Inspect incomplete work under recovery, oversight and investigation grants. Permit an incident response for one recipient only. Try a hidden original, private response, replacement claim, revoked access, disputed entry, missing revision, corrupt extract and shared valid copy.

```ts
assert.equal(denied, undefined)
assert.deepEqual(denied, unknown)
assert.equal(ordinaryPartial, undefined)
assert.equal(provisional.provisional, true)
assert.equal(otherRecipient, undefined)
assert.equal(hiddenOriginal, undefined)
assert.equal(JSON.stringify(publicView).includes(privateReason), false)
assert.deepEqual([distinctSources, recalledRevision], [1, '7'])
assert.equal(missing.gaps.length, 1)
```

- [ ] **2. Run** `node --test test/memory-read.test.ts`. Expect missing progress and retrieval functions.
- [ ] **3. Implement** both projections and fixture lookups. Recheck current graph, record, link, manifest, evidence, target, purpose and recipient access. Traverse dependencies with a visited set. Suppress restricted branches including indirect identifiers, counts and reasons. Hide entries whose required link leaks a protected target. Default to the exact verified undisputed version. Return provisional results only under specific authority. Preserve candidate status, contrary evidence and original claims. For a permitted direct copy verify distinct location, source identity, revision, provenance, byte range and digest. Report authorised gaps without substituting revision 8 or searching archives.

- [ ] **4. Run** `node --test test/memory-read.test.ts test/memory-assessment.test.ts test/memory-profile.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/read.ts test/memory-read.test.ts test/memory-service.ts test/memory-fixture.ts
git commit -m "Protect memory progress, provisional use and historical evidence" -- src/memory/read.ts test/memory-read.test.ts test/memory-service.ts test/memory-fixture.ts
```

### Task 10: Reconcile both discovery and outstanding work

**Files:** Create `src/memory/reconcile.ts`, `test/reconcile.test.ts`. Modify `test/memory-service.ts`, `test/memory-fixture.ts`, `test/execution-service.ts`.

**Interfaces:** Consume `qualify`, `accept`, `advance`, `verify`, `settleFormation`, `assess` and `remedy`. Export `ReconciliationStore` extending `AssessmentStore` with `occurrence(access: Access, id: string): Facts | undefined` and `scan(access: Access, window: Window): Batch`. A `Batch` contains a bounded sequence of either committed occurrence IDs or outstanding work IDs, coverage and an optional cursor. Resolve each work ID under fresh authority to its requirement or accepted activity. Export `Window = { from: number, until: number, limit: number, cursor?: string }` and `Page` (checked scope, covered interval, permitted results, optional continuation and partial flag). Implement `observe(store: ReconciliationStore, access: Access, occurrenceId: string): readonly Receipt[]` and `reconcile(store: ReconciliationStore, access: Access, window: Window): Page`. Extend `ExecutionFixture` with a protected `committedFinishes(context: string, programme: string): Iterable<{ snapshot: Snapshot, effectiveAt: number }>` scoped iterator and preserve controlled effective time with each unique committed finish. Add fixture RuleSession and Route callers over `observe`.

- [ ] **1. Test “one-item pages repair missed work across periods”.** Race both listeners with two clients, interrupt paging, interleave equal timestamps and a failed attempt, and add a historical fact after the pass. Include the Monday to Friday scenario, an unfunded older gap, changed coverage, pre-existing requests, missing assessments and settlement, inaccessible history, successful and unresolved starts and a second programme.

```ts
assert.deepEqual([requests, holdsCreated, outputSets, assessments], [1, 1, 1, 2])
assert.equal(openBeforeWednesday, true)
assert.equal(tuesday.reviews, 0)
assert.equal(wednesday.policyRevision, '1')
assert.equal(friday.newActs, 0)
assert.deepEqual([olderGapRepaired, lateFoundNow, lateFoundOnRevisit], [true, false, true])
assert.equal(restricted.partial, true)
assert.equal(unresolved.terminalOccurrences, 0)
assert.deepEqual([otherProgrammeWrites, modelCalls], [0, 0])
```

- [ ] **2. Run** `node --test test/reconcile.test.ts`. Expect missing reconciliation operations.
- [ ] **3. Implement** the listener and bounded pass. Project stable qualified outcome identities from committed journal finishes without depending on delivery. Reload authoritative facts on every hint. Gate review on a bounded commission. For each candidate apply the same qualification, conflict, remedy and acceptance logic. Advance accepted work only under independent service grants for each role. Never turn the caller into the verifier. Recheck blocked and partial activities from their committed phase. Stop on unresolved effects.

  Use a scope-bound opaque continuation carrying a high-water mark, both last keys and which scan goes next. Alternate candidates against a positive integer work limit. Scan occurrences by effective time in `[from, until)` then stable ID, and outstanding obligations, gaps and requests of any age by stable creation order then ID. Bound a visit to one lifecycle transition per candidate. Use further passes for new work. Reject scope or period substitution. Expose only authorised coverage, leaving incomplete views partial.

- [ ] **4. Run** `node --test test/reconcile.test.ts test/memory-assessment.test.ts test/dispatch.test.ts test/continuity.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- src/memory/reconcile.ts test/reconcile.test.ts test/memory-service.ts test/memory-fixture.ts test/execution-service.ts
git commit -m "Reconcile authorised historical occurrences and outstanding memory work" -- src/memory/reconcile.ts test/reconcile.test.ts test/memory-service.ts test/memory-fixture.ts test/execution-service.ts
```

### Task 11: Prove learning survives the failed Ledger attempt

**Files:** Create `test/memory-ledger.test.ts`, `docs/memory.md`. Modify `README.md`, `docs/architecture.md`, `docs/execution.md`.

**Interfaces:** Use `scenario({ service, terms: { cap: 5, remember: true } })` with Task 4’s opted-in fixture, `decisions`, `modelAdapter`, `launchWorker`, `executor(deps).run`, Task 10’s `reconcile` and `observe`, and Task 9’s `inspect` and `retrieve`. Keep one `MemoryService` and replace the client. No additional public interface.

- [ ] **1. Test “Ledger learns twice after its analyst runs out of budget”.** Assert the full demonstration in the approved design, including the model-constraint cause. Count launches, exits and actual provider calls. Pause formation until the child exits. Drop the failure notification, discard all client state, reconcile to quiescence with a finite pass limit and deliver twice. Repeat the personal interpretation scenario through Task 3 with the Secretariat’s own valid handle and delivered acceptance.

```ts
assert.deepEqual([launches, exits, providerCalls], [1, 1, 2])
assert.deepEqual([finish.status, failure, result], ['failed', 'model-constraint', undefined])
assert.deepEqual([remaining, cheapestEligibleMaximum], [0, 2])
assert.deepEqual([acceptedAtExit, verifiedAtExit], [1, 0])
assert.deepEqual(before, { ceiling: 10, spent: 5, held: 2, available: 3 })
assert.deepEqual(after, { ceiling: 10, spent: 6, held: 0, available: 4 })
assert.deepEqual(officeAfter, { ceiling: 10, spent: 1, held: 0, available: 9 })
assert.deepEqual([entries.length, authors.size, manifests.size, verified.size], [2, 2, 2, 2])
assert.deepEqual(claimCounts, [1, 0])
assert.deepEqual(afterLateDeliveries, recoveredState)
assert.deepEqual([secretariatPerspectives, acceptanceSources], [2, 1])
```

- [ ] **2. Run** `node --test test/memory-ledger.test.ts`. Expect the full assertions to fail before seeding the independent failure rule and office funding.
- [ ] **3. Complete the rehearsal** in `test/memory-ledger.test.ts` with mapping 7, the `ledger-alias` decision from the spec, an independent office grant of ten and explicit service role bindings. Inspect every ancestor, exact originals, author, graph, activity, funding, verification and requirement links. Confirm one semantic candidate and one episodic failure. Assert the original attempt is unchanged. Document the command, observed balances, receipt inspection, limits and remaining live work in `docs/memory.md`. Link the runnable guide from all three modified documents and distinguish 3.3c onward.

- [ ] **4. Run** `node --test test/memory-ledger.test.ts test/execution.test.ts test/dispatch-http.test.ts`. Expect all listed tests to pass.
- [ ] **5. Commit** after the common checks.

```sh
git add -- test/memory-ledger.test.ts docs/memory.md README.md docs/architecture.md docs/execution.md
git commit -m "Demonstrate two verified Ledger recollections after worker failure" -- test/memory-ledger.test.ts docs/memory.md README.md docs/architecture.md docs/execution.md
```

# Preservation and Curation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove that the Secretariat can verify a retired analyst’s Ledger citation through an authorised retained revision or identify a gap and trace responsibility for it.

**Architecture:** One controlled service commits the Orders determination with the protection it needs. A replaceable custodian client discovers outstanding work even after notification loss. Current grants govern discovery, citation, curation and disposition throughout the same history.

**Tech Stack:** Node.js 24, strict erasable TypeScript with explicit `.ts` imports, `node:crypto`, `node:test` and `node:assert/strict`.

**Spec:** [Approved 3.3e design](../specs/2026-12-17-preservation-and-curation-design.md) at `4e03ab2` and [working decisions](../notes/2026-12-17-preservation-and-curation.md).

## Global Constraints

- Execute offline in `chthonios-context-agents-server`. Keep the existing formation, retrieval, lesson, worker and dispatch contracts working. No new dependencies, live services, pack reads or adjacent repositories at runtime.
- Use one controlled service per history with replaceable clients, clock, grants and competing mutations. Use controlled attributed judgements and exercise real policy, access, evidence and transaction checks.
- Before commitment protect every material item for its required period. One operation publishes the decision, custody and work. Notifications are hints.
- Bound traversal, bytes, pages and work. Recheck current authority at each effect and disclosure. Never substitute revision 8 for 7 or infer historical coverage from current access.
- Scope deletion claims to the controlled inventory. Leave live transactions, restart durability and scale to 3.3f. Exclude new vocabulary, scheduling, transport, general commissioning and backup erasure.

## Review Focus

1. Permission changes mid-traversal with unchanged membership must invalidate the historical view (Task 1).
2. An extract split inside the UTF-8 arrow must fail even if a replacement character decodes successfully (Task 2).
3. A retry after access revocation must reveal no receipt and create no second obligation (Task 3).
4. An unaffordable item at the front of the queue must leave independent work reachable (Task 5).
5. A delayed archival action after destruction must never repopulate a deleted source (Task 9).

---

## File map and conventions

| Paths | Responsibility |
| --- | --- |
| `src/preservation/manifest.ts`, `protection.ts` | Historical coverage, selection, evidence adequacy and byte verification. |
| `src/preservation/operations.ts`, `commitment.ts`, `maintenance.ts` | Conditional effects, acceptance, recovery and recurring checks. |
| `src/preservation/archive.ts`, `pruning.ts`, `impact.ts`, `disposition.ts` | Authorised views and changes through final disposition. |
| `test/preservation-*.ts` | Controlled service, synthetic decisions, faults, assertions and Ledger walkthrough. |
| `test/execution-service.ts`, `test/memory-service.ts` | Narrow protected access to existing original and retained stores for the rehearsal. |
| `docs/preservation.md`, `docs/architecture.md`, `README.md` | Runnable example, boundaries and roadmap. |

Work in order. Run `node --version` and `npm test` before editing. Baseline on Node 24.14.0 passed 622 tests. Use [Access, Pin and pinKey](../../../src/memory/policy.ts), [Basis, ScopePage, reconcile and sameBasis](../../../src/retrieval/basis.ts), [Operation<T>, Result and Receipt](../../../src/lessons/operations.ts) and [Copy and retrieve](../../../src/memory/read.ts). Keep preservation manifests separate from formation manifests. Use detached readonly records. Times come from the controlled service. Periods include the start and exclude the end.

Each test block gives assertions inside the named test. Construct local inputs using that task’s fixture. For each red run expect a missing export or the stated failing assertion, then rerun the same command for zero failures. Each commit step runs `npm test`, stages only that task’s listed paths, checks `git diff --cached --check` and commits those paths with the given message. Keep product decisions under `src/` and service facts under `test/`.

### Task 1: Establish what Monday’s analyst could see

**Files:** Create `src/preservation/manifest.ts`, `test/preservation-fixture.ts` and `test/preservation-manifest.test.ts`.

**Interfaces:** Export `Member` (pin, digest, labelled edges), `Coverage` (scope stamps with generation, effective view, time, criteria and limits, member pins and digests, status), `Frame` (basis, bounded pages, view and generation per page, terminal coverage authority, actor, time, policy, members, seeds and limits), `Manifest` (version, perspective, authority, actor, effective and recorded times, purpose, criterion, policy, coverage, required and additional pins) and `select(frame: Frame): { manifest: Manifest; ready: boolean; gaps: readonly string[] }`. Fixture `monday(): Frame` uses a two-page Orders scope.

- [ ] **Write “Monday availability survives Tuesday discovery” and “scope access changes between pages”.** Compare an unexamined member, a later arrival and a designated refutation whose notification was lost.

```ts
assert.equal(select(visible).manifest.coverage.members.some(m => pinKey(m.pin) === counterKey), true)
assert.equal(select(visible).manifest.required.some(p => pinKey(p) === counterKey), false)
assert.equal(select(designated).manifest.required.some(p => pinKey(p) === counterKey), true)
for (const f of [changedView, missingBranch, exhausted, partialConstitutional])
  assert.equal(select(f).ready, false)
assert.equal(select(noCoverageGrant).manifest.coverage.status, 'unknown')
```

- [ ] **Red.** Run `node --test test/preservation-manifest.test.ts`.
- [ ] **Implement selection.** Reconcile bounded pages, check grants, generation and representation independently of collection revision. Require explicit terminal authority for coverage. Store routine references, operational criteria and limits, consequential membership and access, and explicit constitutional assurance. Traverse required Statement, mapping, field, namespace and material contrary relationships in stable order with a visited pin set. Preserve additional contributions separately. Test a cycle, missing required edge and mismatched digest. Keep considered, available, subsequent and reassessed manifests independently versioned.
- [ ] **Green.** Rerun the focused test.
- [ ] **Commit** `feat: bind preservation manifests to historical access and purpose`.

### Task 2: Prove protection before commitment

**Files:** Create `src/preservation/protection.ts` and `test/preservation-protection.test.ts`. Extend `test/preservation-fixture.ts`.

**Interfaces:** Consume Task 1 `Manifest`. Export `Requirement` (pin, manifest, purpose, boundary, period, policy, criteria, custodian), `Evidence` (member, authorised source bytes, retention terms, optional retained bytes and independent provenance, destination grant, assessment), `Protection` (kind, source, digest, boundary, guaranteed end, optional `Copy`) and `protect(r: Requirement, e: Evidence): Protection | undefined`.

- [ ] **Write “one hundred revisions cannot assure seven years” and “extract scope and byte boundaries”.** Use `Ledger reads order number → orderNumber.` and byte range [7,12).

```ts
assert.equal(protect(seven, guaranteed)?.kind, 'existing')
assert.equal(protect(seven, countOnly), undefined)
assert.equal(protect(seven, authorisedSnapshot)?.kind, 'copy')
assert.equal(protect(quote, extract)?.copy?.text, 'reads')
for (const e of [extract, wrongIdentity, wrongDigest, deniedDestination])
  assert.equal(protect(dependency, e), undefined)
assert.equal(protect(quote, splitArrow), undefined)
```

- [ ] **Red.** Run `node --test test/preservation-protection.test.ts`.
- [ ] **Implement protection.** Validate the attributed assessment against the exact requirement, criterion, manifest and authorised assessor. Verify SHA-256 over the original representation, independent provenance, source size, byte boundaries, range digest, distinct location and incarnation. Prefer adequate existing coverage. Require a verified authorised fallback otherwise. Reuse only within a compatible boundary and period. Add a test with identical bytes and different access boundaries.
- [ ] **Green.** Rerun the focused test.
- [ ] **Commit** `feat: verify exact retained evidence against each preservation requirement`.

### Task 3: Make retries and competing writes safe

**Files:** Create `src/preservation/operations.ts`, `test/preservation-store.ts` and `test/preservation-operations.test.ts`.

**Interfaces:** Export `Store.atomic<T>(run: (tx: Transaction) => T): T` and `apply<T>(store: Store, access: Access, op: Operation<T>, decide: (tx: Transaction) => Change | 'pending' | 'stale' | 'denied'): Result`. Define `Transaction` with service time, scoped grants, receipt lookup, current basis, protected version, detached facts and conditional publish. `Change` groups the effect pin, records, reservations, work, index and inventory changes. Extend its typed variants in later tasks. Fixture `PreservationStore` provides a synchronous write barrier and failure injection.

- [ ] **Write “lost reply recovers one effect” and “protected change aborts the entire batch”.**

```ts
assert.deepEqual(retryAfterBasisAdvance, original)
assert.equal(reuseWithChangedPayload.kind, 'conflict')
assert.deepEqual(retryWithoutAccess, { kind: 'denied' })
assert.equal(store.effects(), 1)
assert.deepEqual(afterRejectedPublish, beforePublish)
```

- [ ] **Red.** Run `node --test test/preservation-operations.test.ts`.
- [ ] **Implement apply.** Follow the lesson transaction conventions. Check current authority before exposing prior effects. Key retries by context, owner and operation ID. Require an exact request match and current grants to act for that owner and read the original receipt. Replacement clients cannot create another effect by changing principal. Keep bytes out of operations and receipts. Recheck authority, visible basis and protected dependencies at publish. Return stale for visible drift and pending for protected shortfalls. Stage privately and publish all changes or none, with no await. Test mutation of returned data and failure just before publication.
- [ ] **Green.** Rerun the focused test.
- [ ] **Commit** `feat: commit preservation effects atomically with authorised retry`.

### Task 4: Commit an Orders decision with accepted custody

**Files:** Create `src/preservation/commitment.ts`, `test/preservation-service.ts` and `test/preservation-commitment.test.ts`. Extend `src/preservation/operations.ts`, `test/preservation-store.ts`, `test/execution-service.ts` and `test/memory-service.ts`.

**Interfaces:** Use `select`, `protect` and `apply`. Export `Determination` (entry, proposal, mandate, criterion, policy and assessment pins, examined and additional pins, effective time), `Attachment` (decision, requirement, protection, accepted undertaking, authority, reservation and work reference) and `determine(store: Store, access: Access, op: Operation<Determination>): Result`. Create `PreservationService extends MemoryService` owning one `PreservationStore`. Export `ordersCase(): Promise<OrdersCase>` with service, store, grant, operation, entry, source, reviewer, attempt handle, memory receipt and authorised test controls.

- [ ] **Write “secure revision 7 or publish nothing” and “one reservation for the last place”.** Use [the existing delivery sequence](../../../test/memory-read.test.ts#L300) through formation verification, with `started({service, remember: true, terms: {remember: true}})`. Never seed the copy or its provenance in this rehearsal.

```ts
assert.equal(determine(store, grant, op).kind, 'committed')
assert.equal(store.effects(), 1)
assert.equal(shared.attachments.length, 2)
assert.equal(shared.retained.length, 1)
assert.equal(competing.filter(r => r.kind === 'committed').length, 1)
assert.deepEqual(blocked.inventoryAfter, blocked.inventoryBefore)
```

- [ ] **Red.** Run `node --test test/preservation-commitment.test.ts`.
- [ ] **Implement determination.** Resolve policy and required perspectives from trusted records. Bind analyst and actual verified entry, distinguish delivery from consideration, and validate authorised Curator assessment, effective undertaking, scope, conditions, dispute status and hard reservation. Recheck versions of evidence, mandates, access, clock and custody at publication. Stage verified copies, provenance, shared coverage, attachments, one charge and outstanding work with the decision. Add protected inventory hooks for exact material identity and for retained candidates by boundary. Resolve permitted copies through the existing projection, retaining independent provenance checks and old fixture behaviour. Prepare all changes before a single synchronous publish. Test no-copy guarantees, capacity contention, unapproved overrides, changed evidence and injected failure after staging. In the shared case assert two attachments reference one compatible historical view. Change access alone and require separate views.
- [ ] **Green.** Run `node --test test/preservation-commitment.test.ts test/memory-read.test.ts`.
- [ ] **Commit** `feat: secure evidence and attach custody with an Orders determination`.

### Task 5: Recover custodial work and renew assurance

**Files:** Create `src/preservation/maintenance.ts` and `test/preservation-maintenance.test.ts`. Extend `src/preservation/operations.ts` and `test/preservation-store.ts`.

**Interfaces:** Consume `Attachment` and `apply`. Export `Work` (attachment pin, action, due time, cycle and version), `maintain(store: Store, access: Access, work: Work): Result` and `sweep(store: Store, access: Access, limit: number, cursor?: string): { results: Result[]; next?: string; partial: boolean }`. The store owns the due index and retained assessments.

- [ ] **Write “notification loss, concurrent reconciliation and replacement client” and “failed check keeps the duty”.** Drop the first notification. Read two pages of size one. Deliver a duplicate across the page boundary.

```ts
assert.equal(first.partial, true)
assert.equal(archiveEffects, 1)
assert.equal(second.results.some(r => r.kind === 'committed'), true)
assert.deepEqual(checks.map(c => c.result), ['verified', 'failed'])
assert.equal(remediation.open, true)
```

- [ ] **Red.** Run `node --test test/preservation-maintenance.test.ts`.
- [ ] **Implement recovery.** Use the same service-derived operation identity for notification and scan per attachment, action and cycle. Bind continuations to current authority. Rotate blocked work behind unvisited rows. Verify exact destination bytes, access, continuing period, references and provenance before releasing prior protection. Record due checks, reasons, issuer and basis. Require renewed Curator judgement on changed sufficiency. Test operational exhaustion first in the queue, revoked authority, corruption, remediation and recovery without overwriting earlier verdicts. Never discharge custody through a failed check.
- [ ] **Green.** Rerun the focused test.
- [ ] **Commit** `feat: reconcile missed custodial work and retain verification history`.

### Task 6: Separate routine search, citation and commissioned research

**Files:** Create `src/preservation/archive.ts` and `test/preservation-archive.test.ts`. Extend `test/preservation-service.ts`, `test/preservation-store.ts` and `src/preservation/operations.ts`.

**Interfaces:** Consume Task 4 service facts and [discovery Source, Query and discover](../../../src/retrieval/discovery.ts). Export `sources(store: Store, access: Access, commission?: Pin): readonly Source[]`, `restore(store: Store, access: Access, op: Operation<{ item: Pin; mandate: Pin }>): Result` and `dispositionHistory(store: Store, access: Access, source: Pin): readonly Pin[]` for separately granted disposition references.

- [ ] **Write “hidden archive and absent archive have the same observable results” and “only explicit restoration changes routine discovery”.** Compare paired histories, including route counts, continuation, ranks and gaps.

```ts
assert.deepEqual(hidden.search, absent.search)
assert.deepEqual(hidden.view, absent.view)
assert.equal(deniedCitation, undefined)
assert.deepEqual(routine.selected.map(h => h.entry.revision), ['8'])
assert.equal(permitted.sources[0]?.pin.revision, '7')
assert.equal(afterRead.archived, true)
assert.equal(afterAuthorisedRestore.archived, false)
```

- [ ] **Red.** Run `node --test test/preservation-archive.test.ts`.
- [ ] **Implement archive access.** Filter before counting and paging. Require current service authority for each route, citation, location, provenance and history. Use `retrieve(service, reviewer, entry)` with the original unavailable. Compare corrupt, missing, recreated and restricted sources. Test Librarian commission, task, expiry, wrong recipient and recipient permission loss before continuation. Require a distinct Curator mandate for restoration and preserve the original citation. Check denied restoration leaves selection unchanged.
- [ ] **Green.** Run `node --test test/preservation-archive.test.ts test/retrieval-discovery.test.ts test/memory-read.test.ts`.
- [ ] **Commit** `feat: separate archive citation and commissioned search from routine retrieval`.

### Task 7: Prune only after checking every dependent use

**Files:** Create `src/preservation/pruning.ts` and `test/preservation-pruning.test.ts`. Extend `src/preservation/operations.ts`, `test/preservation-store.ts` and `test/preservation-service.ts`.

**Interfaces:** Consume `Attachment`, `protect` and `apply`. Export `Pruning` (source, policy, dependent index revision, optional Curator decision), `eligible(store: Store, access: Access, limit: number, cursor?: string): { items: readonly Pruning[]; next?: string }` and `prune(store: Store, access: Access, op: Operation<Pruning>): Result`.

- [ ] **Write “three years end while seven remain” and “new dependent prevents stale pruning”.** Use the same source under two different purposes and preservation periods.

```ts
assert.equal(pruned.kind, 'committed')
assert.equal(retrieve(service, reviewer, entry)?.sources[0]?.text, original)
for (const r of [unknownDependants, inadequateCopy, lostGrant, ambiguous, newUse])
  assert.notEqual(r.kind, 'committed')
assert.equal(approvedException.kind, 'committed')
```

- [ ] **Red.** Run `node --test test/preservation-pruning.test.ts`.
- [ ] **Implement pruning.** Select by versioned policy and bounded pages. Require Curator assessment for significant or ambiguous material. Recheck all dependent requirements, current access, sufficient alternatives and outstanding exceptions under the write barrier. Remove only the eligible operational representation. Test a valid quotation extract that cannot cover the longer dependency requirement, a protected dependency, and an independently authorised prune after complete coverage.
- [ ] **Green.** Rerun the focused test.
- [ ] **Commit** `feat: guard operational pruning with continuing coverage for every use`.

### Task 8: Trace the destruction order through derived knowledge

**Files:** Create `src/preservation/impact.ts`, `test/preservation-dependencies.ts` and `test/preservation-impact.test.ts`.

**Interfaces:** Use [origins](../../../src/lessons/contributions.ts#L60) and `Contribution`. Export `Order` (pin, source, policy, authority, scope, permitted history), `ImpactPage` (protected index revision, cursor, next, rows, coverage), `Judgement` (issuer, authority, item, order, basis, time, reasons, action) and `assessImpact(order: Order, pages: readonly ImpactPage[], reviews: readonly Judgement[], authorised: (review: Judgement) => boolean): Impact`. `Impact` binds the order and index revision to affected pins, actions, independent origins, unresolved items and readiness. Fixture `dependencies(source: Pin)` adapts [the class example](../../../test/lesson-fixture.ts#L13) to the actual Orders pin and context. Include a separate Claim supported only by 7.

- [ ] **Write “the report adds no origin” and “one source supports only a narrower lesson”.**

```ts
assert.equal(complete.independent.length, 1)
assert.equal(actionFor(report), 'remove')
assert.equal(actionFor(soleClaim), 'unsupported')
assert.equal(actionFor(narrowerLesson), 'retain')
for (const impact of [incomplete, wrongReviewer, staleIndex, noDisclosureReview])
  assert.equal(impact.ready, false)
```

- [ ] **Red.** Run `node --test test/preservation-impact.test.ts`.
- [ ] **Implement impact assessment.** Traverse a bounded, complete protected index with compatible pages and cycle detection. Include copies, extracts, quoting report, summaries, Claims, lesson and prior determination. Remove affected origins before counting independent support. At disposition bind the review checks to current transaction grants, exact subject and impact version. Require current authorised specialist and Curator judgements as specified by policy, including separate checks of support and disclosure. A missing page, disputed scope or unknown origin cannot justify retaining affected content. Test an independently supported lesson without disclosure permission.
- [ ] **Green.** Rerun the focused test.
- [ ] **Commit** `feat: trace destruction requirements through evidence and lessons`.

### Task 9: Execute disposition and inspect actual stored bytes

**Files:** Create `src/preservation/disposition.ts` and `test/preservation-disposition.test.ts`. Extend `src/preservation/operations.ts`, `test/preservation-store.ts`, `test/preservation-service.ts`, `test/execution-service.ts` and `test/memory-service.ts`.

**Interfaces:** Consume `apply` and `assessImpact`. Export `Disposition` (order pin, decision pin, impact revision, action `'retain' | 'destroy'`), `dispose(store: Store, access: Access, op: Operation<Disposition>): Result`. Add protected service inventory snapshots and exact-identity mutation hooks. Fixture `inventory()` returns detached sections for assertions, outside the client interface.

- [ ] **Write “expiry gives no destruction authority”, “hold wins during disposition” and “late archive cannot resurrect revision 7”.** Run destruction with the primary material still present and again in a separate history after pruning. Inspect raw inventory independently of reader permissions. Materialise maps and sets into arrays. Use a delayed request that has never committed for the rejection assertion.

```ts
assert.notEqual(expiredOnly.kind, 'committed')
assert.deepEqual(afterHold, beforeDestroyWithHold)
assert.equal(permanent.kind, 'committed')
assert.deepEqual(retry, destroyed)
assert.equal(JSON.stringify(inventory()).includes('Ledger reads order number → orderNumber.'), false)
assert.equal(inventory().affectedExtracts.length, 0)
assert.equal(retrieve(service, reviewer, entry)?.gaps.some(p => pinKey(p) === pinKey(source)), true)
assert.notEqual(delayedArchive.kind, 'committed')
assert.deepEqual(inventory(), afterDestroy)
```

- [ ] **Red.** Run `node --test test/preservation-disposition.test.ts`.
- [ ] **Implement disposition.** Resolve current governing authority, order, all obligations, holds, extensions, impact and decisions inside the transaction. Escalate unresolved conflicts without deletion. Recheck all dependencies at publish. Apply the approved order across original material, staging, copies, extracts, quoting records and indexes. Verify exact removal per affected pin, including partial passages. Preserve 8. Allow only the synthetic order’s permitted metadata, historical determination and non-disclosing retry record. Invalidate outstanding writes for 7. Check actual contents of receipts, journals and pending work. A previously successful retry may return its existing receipt but must never repeat an effect. Test aborted publication, unauthorised history and a new use racing destruction.
- [ ] **Green.** Run `node --test test/preservation-disposition.test.ts test/preservation-maintenance.test.ts test/memory-read.test.ts`.
- [ ] **Commit** `feat: enforce authorised disposition across the controlled evidence inventory`.

### Task 10: Rehearse the whole Ledger history

**Files:** Create `test/preservation-rehearsal.ts`, `test/preservation-ledger.test.ts` and `docs/preservation.md`. Update `README.md` and `docs/architecture.md`.

**Interfaces:** Export `rehearse(branch: 'archive' | 'gap' | 'destroy' | 'late'): Promise<Summary>`. Use Tasks 4–9 on one `ordersCase()` per branch. Return a detached summary of appointment state, authorised citation revisions, gaps, routine revisions, effects, temporal judgements and outstanding duties. Never return source text in the walkthrough.

- [ ] **Write “the Secretariat follows a retired analyst’s citation after a lost notification”.** Compare the counterexample already visible on Monday with one that arrives Tuesday. Record Wednesday’s assessment separately.

```ts
const run = await rehearse('archive')
assert.equal(run.appointment, 'archived')
assert.deepEqual(run.routine, ['8'])
assert.deepEqual(run.citations, ['7'])
assert.equal(run.archiveEffects, 1)
assert.deepEqual(run.monday, { available: true, considered: false })
assert.equal((await rehearse('late')).monday.available, false)
for (const branch of ['gap', 'destroy'] as const)
  assert.deepEqual((await rehearse(branch)).gaps, ['7'])
```

- [ ] **Red.** Run `node --test test/preservation-ledger.test.ts`.
- [ ] **Implement the walkthrough.** Commit the Orders determination, lose its reply and notification, replace the client, reconcile and check custody. Use the original handle to finish with a non-quoting answer and exact source reference, settle formation and check balances. Close the temporary appointment through the registry using [the existing retirement pattern](../../../test/lesson-appointments.ts#L117). In the rehearsal, gate retirement on traceable accepted custody and show an unresolved attachment prevents the registry call. Keep standing coverage distinct from transfer of a separate duty. Advance to revision 8, prune, and use real discovery and citation results. Compare a missing copy with an authorised destruction. Only the former opens remediation for an outstanding duty. Compare separately authorised disposition history and verify that an ordinary reviewer sees the same gap in both cases. Verify that later assessments leave Monday’s attributed history intact.
- [ ] **Document the exercise.** Link the rehearsal, approved design and plan on the roadmap and advance the README to 3.3f. Explain controlled inputs, inspection grants, actual service inventory, recovery and the limits of offline deletion.
- [ ] **Green.** Run `node --test test/preservation-*.test.ts test/memory-ledger.test.ts test/retrieval-ledger.test.ts test/lesson-ledger.test.ts test/lesson-privacy.test.ts`. Expect zero failures. Run `node --input-type=module -e "import {rehearse} from './test/preservation-rehearsal.ts'; console.log(await rehearse('archive'))"` and compare with the assertions above.
- [ ] **Commit** `test: follow the Ledger citation through custody and disposition`.

# Phase 3.1 Agent Identity and Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recover one Secretariat across workers and panels, with independent mandates, attributable decisions and one finite commission per temporary analyst.

**Architecture:** A TypeScript registry checks identity and lifecycle invariants. A trusted service supplies versioned decisions, scoped records and conditional writes. Two clients share one controlled in-memory service so tests can order a withdrawal and a competing write precisely.

**Tech Stack:** Node.js 24 LTS, TypeScript 5.9.3, strict NodeNext, native TypeScript stripping, `node:test` and `node:assert/strict`.

**Spec:** [Agent identity under the platform constitution](../specs/2026-12-15-agent-identity-and-lifecycle-design.md) · approved design at `6c5f04d`. Read both documents before implementation.

## Global Constraints

- Work in `chthonios-context-agents-server`. Keep the real service untouched. Use no credentials, adjacent pack files or live vocabulary.
- Scope by stable server context and canonical class reference with `apiVersion`, namespace, kind and name. Preserve the prototype’s key encoding until live canonicalisation is verified.
- A standing class has at most one lifetime instance, including archived appointments. Panel, worker, revision, model and principal never enter its key.
- Keep one class graph and one graph per instance. Preserve ownership, historical attribution and programme boundaries. Use keyed lookups rather than reading a graph’s entire history.
- Trust authenticated fixture identities and explicit, current decisions only. Deny unknown or inconsistent authority. Store no secrets. Eligibility reserves no resources.
- Exercise public registry operations. Supply approvals, grants, commissions, evidence, duties and handovers as fixture facts. Leave voting, policy authorship, live adapters, execution, scheduling and HTTP delivery to later phases.

## Review Focus

- An interrupted retry encounters a graph owned by someone else. Preserve the graph and block activation (Task 1).
- A mandate changes after authorisation but before commit. A stale write must lose even if the appointment generation is unchanged (Task 2).
- An approved revision for another class uses the same persona. Reject adoption and preserve earlier attribution (Task 3).
- Two panels use the same local evidence ID. A permission for one must never expose the other’s content (Task 4).
- Two valid assignments race, then the winner is retried after a lost response. Preserve exactly one binding and one decision (Task 5).

---

## Working baseline and files

The approved design is tracked. The exploratory package, registry and test file are **untracked** in the original checkout. A new Git worktree will omit them. Before Task 1, bring only the five named baseline files into an empty implementation checkout from the original checkout, preserving relative paths. Skip the copy when already present. Leave unrelated README and documentation edits intact. Include reviewed baseline files in Task 1’s commit. Use explicit paths throughout. Start each task with an empty staging area so its commit contains only its named files.

| File | Responsibility |
|---|---|
| `package.json`, `package-lock.json`, `tsconfig.json` | Existing strict type check and native test runner. No new dependencies. |
| `src/identity.ts` | Existing registry, deterministic identities, graph allocation and public operations. |
| `src/authority.ts` | Trusted decision, actor, version and scope contracts. |
| `src/lifecycle.ts` | Pure transitions, binding and adoption, ordered decision history and retirement checks. |
| `test/service.ts` | Shared store, cloned records, controlled faults, clock and versioned facts. |
| `test/policy.ts` | Explicit constitutional and programme decisions for the test service. |
| `test/identity.test.ts`, `test/authority.test.ts`, `test/lifecycle.test.ts` | Identity races, policy boundaries and transitions. |
| `test/programmes.test.ts`, `test/assignment.test.ts`, `test/continuity.test.ts` | Panel isolation, binding races and end-to-end recovery. |

Run commands from the server root. Test fragments below name the test and show its assertions. Bind local variables using the fixture described in that step. Use fresh fixtures per test and independent clients over the same service per race. Repeat the red and green steps for each case. A missing export is a valid initial failure for a new operation. Verify behavioural failures separately when extending existing operations.

### Task 1: Preserve identity through interrupted allocation

**Files:** Retain the three package/configuration files, modify `src/identity.ts` and `test/identity.test.ts`, extract `test/service.ts`.

**Interfaces**
- Consumes the prototype’s `registry(store: IdentityStore, context: string, authorised: (d: Decision) => boolean)`, `Request`, `Revision` and `Appointment`.
- Produces `setup(): { service: TestService, worker: () => ReturnType<typeof registry> }` and exported fixture requests `request` (Secretariat) and `analyst` (Ledger). Preserve `appoint(input: Request): Promise<Appointment>` and `read(id: string): Promise<Appointment | undefined>`.

- [ ] **1. Verify the baseline.** Run `npm ci --ignore-scripts --no-audit && npm test`. Expect a clean type check and 11 passing tests. Review which existing assertions establish the six scenarios before retaining code. Replace the prototype’s panel appointer for standing roles with the platform fixture.
- [ ] **2. Add recovery cases.** Interrupt after allocation. In one test replace the graph owner and retry. In another, return a corrupted winner with a different graph when the activation write loses. In a third, supply the same class in a second revision with a contradictory lifetime.

```ts
// foreign graph survives a retry
await assert.rejects(worker().appoint(analyst), /owner/i)
assert.equal(service.graphs.get(pending.graph), 'foreign')
assert.equal((await worker().read(pending.id))?.state, 'pending')
// mismatched winner is never returned
await assert.rejects(worker().appoint(request), /conflict/i)
// lifetime cannot change between revisions
await assert.rejects(worker().appoint(changedLifetime), /lifetime/i)
assert.equal(service.agents.size, 1)
```

- [ ] **3. Run** `node --test test/identity.test.ts`. Expect the existing owner guard to pass and the altered winner or lifetime check to fail.
- [ ] **4. Implement** `verifyWinner(found: Appointment | undefined, reserved: Appointment): Appointment` in `src/identity.ts`. Check context, ID, original request, original persona and both graph IDs on either collision path. Permit legitimate later lifecycle changes. In `test/service.ts` key immutable revisions by context and revision ID, enforce one lifetime per canonical class and seed both contexts used by the original tests. Preserve the create-only reservation before either graph allocation.
- [ ] **5. Run** `npm test`. Expect all original scenarios and new recovery cases green, including one standing slot per context and distinct namespaces.
- [ ] **6. Commit** `git add -- package.json package-lock.json tsconfig.json src/identity.ts test/identity.test.ts test/service.ts && git commit -m "Preserve class identity and verify appointment recovery"`.

### Task 2: Authorise and order every registry write

**Files:** Create `src/authority.ts`, `test/policy.ts`, `test/authority.test.ts`. Modify `src/identity.ts`, `test/service.ts`, `test/identity.test.ts`.

**Interfaces**
- Consumes Task 1’s store and requests. Replace the boolean callback with `registry(store: IdentityStore, context: string, actor: string, policy: Policy)`. Extend `worker(actor?: string)` with an authenticated fixture actor, defaulting to the platform officer.
- Produces `Policy.check(query: Query): Permit | undefined`, `Permit = { version: number, evidence: Evidence }`, and `IdentityStore.write(record: Appointment, expected: number | undefined, version: number): Promise<'ok' | 'conflict' | 'stale'>`. Use a discriminated `Query` per operation with actor, context, exact target and inputs. `Evidence` carries immutable decision ID, actor, action, target, authority reference, rule revision, reason, effective time and order.
- Expose `service.beforeWrite` as a one-shot `((record: Appointment) => void) | undefined` hook. For the activation race, install it on an already interrupted pending request so reservation cannot consume it. `service.withdraw(id: string): void` updates a fact and advances its version.

- [ ] **1. Add constitutional and commit-order tests.** Try the same standing request as Orders, Procurement and the Secretariat itself. Permit only platform establishment, then exercise a specific delegation for a different standing office. For activation, withdraw the appointment grant in the write hook after policy approval. Repeat on suspension. Reverse the order in a separate case.

```ts
// a decision reference cannot impersonate the platform
await assert.rejects(worker('Orders').appoint(request), /authority/i)
assert.equal(service.agents.size, 0)
await assert.rejects(worker('Secretariat').appoint(selfAppointment), /authority/i)
await assert.rejects(worker('Orders').read(existingId), /authority/i)
assert.equal((await worker('Secretariat').appoint(delegatedOffice)).state, 'active')
// withdrawal before activation defeats the checked write
await assert.rejects(worker().appoint(analyst), /stale/i)
assert.equal((await worker().read(id))?.state, 'pending')
// changing policy alone defeats a stale suspension
await assert.rejects(worker().change(id, suspend), /stale/i)
assert.deepEqual(await worker().read(id), before)
// committed action remains attributable after withdrawal
assert.equal((await worker().read(id))?.appointmentEvidence.ruleRevision, 'constitution-r1')
```

- [ ] **2. Run** `node --test test/authority.test.ts`. Expect actor or stale-write assertions to fail under the boolean policy.
- [ ] **3. Implement** the above interfaces. Match actor, action, scope, approved revision, target, principal and decision contents against trusted fixture facts. Check the original binding at activation and any replacement on rotation. Authorise public lookup separately from internal store reads. Capture `appointmentEvidence` and immutable evidence per change. Preserve the request fields in each history entry and compare retries against those fields alone. Use distinct decision IDs for each fixture appointment. Only the authenticated principal can request eligibility for itself. Deny unavailable policy, invalid principal and unapproved class. Replace permissive callbacks in all tests with explicit grants, including authorised retries.
- [ ] **4. Order writes** in `TestService.write`. Use one monotonically increasing fixture policy version per context for simplicity. Advance it on changes to relevant external facts, including clock changes. Guard graph creation too with `ensureGraph(graph: string, owner: string, version: number): Promise<void>`. Apply the same version check before creating a graph, leaving already allocated graphs intact. In the appointment write, after the hook, compare version and generation and clone the record into storage synchronously in one operation. Only generation conflicts may trigger winner recovery. On stale authority require a fresh check. Keep the original reservation recoverable under renewed authority.
- [ ] **5. Run** `npm test`. Expect both race orders, denied reads, independent workers and earlier retry cases to pass.
- [ ] **6. Commit** `git add -- src/identity.ts src/authority.ts test/identity.test.ts test/service.ts test/authority.test.ts test/policy.ts && git commit -m "Bind registry writes to current constitutional authority"`.

### Task 3: Separate class definition, appointment and revision adoption

**Files:** Create `src/lifecycle.ts` and `test/lifecycle.test.ts`. Modify `src/identity.ts`, `src/authority.ts`, `test/policy.ts`, `test/authority.test.ts`.

**Interfaces**
- Consumes `Policy.check(query: Query): Permit | undefined` and the conditional write from Task 2.
- Produces `canDefine(proposal: Definition): Promise<boolean>` and `change(id: string, input: Change): Promise<Appointment>`. Extend `Change` with `{ action: 'adopt', actor: string, decision: string, revision: string }`. Keep original request and persona, adding `currentRevision` and `currentPersona` strings. Move `transition(current: Appointment, change: Change, permit: Permit, revision?: Revision): Appointment` into `src/lifecycle.ts`.

- [ ] **1. Test separate powers.** For an Orders analyst with appointment permission alone, then a definition grant, vary each limit independently. Test adoption using the same persona on another class, a valid same-class revision after a constitutional amendment and a repeated decision with altered content.

```ts
// definition needs its own bounded grant
assert.equal(await delegate.canDefine(proposal), false)
assert.equal((await delegate.appoint(analyst)).state, 'active')
// grant covers exactly the named bounds
assert.equal(await delegate.canDefine(proposal), true)
for (const excess of outsideLimits) assert.equal(await delegate.canDefine(excess), false)
// persona reuse cannot cross class boundaries
await assert.rejects(admin.change(a.id, foreignRevision), /class/i)
const updated = await admin.change(a.id, adopt)
assert.deepEqual([updated.id, updated.graph, updated.classGraph], [a.id, a.graph, a.classGraph])
assert.equal(updated.currentRevision, 'secretariat-r2')
assert.equal(updated.appointmentEvidence.ruleRevision, 'constitution-r1')
assert.equal(updated.history.at(-1)?.evidence.ruleRevision, 'constitution-r2')
assert.deepEqual(updated.request, a.request)
assert.deepEqual(await admin.change(a.id, adopt), updated)
await assert.rejects(admin.change(a.id, altered), /conflict/i)
```

- [ ] **2. Run** `node --test test/authority.test.ts test/lifecycle.test.ts`. Expect missing definition check and unsupported adoption.
- [ ] **3. Implement** `Definition` as proposed revision plus programme, goal revision, grant, inputs, tools, term, budget and delegation permission. Check every bound and deny standing definition through a programme grant. Publish nothing. Resolve adoption against the same context, canonical class and lifetime. Preserve original evidence and earlier principal bindings. Use decision ID and exact contents for idempotence, check authority on retries and append one ordered change per successful transition.
- [ ] **4. Run** `npm test`. Expect unchanged suspension, reinstatement and rotation behaviour, explicit adoption only and no extra graph allocations.
- [ ] **5. Commit** `git add -- src/lifecycle.ts src/identity.ts src/authority.ts test/lifecycle.test.ts test/policy.ts test/authority.test.ts && git commit -m "Distinguish class powers and preserve revision history"`.

### Task 4: Isolate Orders and Procurement within one Secretariat

**Files:** Create `test/programmes.test.ts`. Modify `src/identity.ts`, `src/authority.ts`, `test/policy.ts`, `test/service.ts`, `test/identity.test.ts`.

**Interfaces**
- Consumes the actor-bound registry and policy. Retain `eligible(id: string, principal: string, commission: string): Promise<boolean>` with immutable, context-unique commission references.
- Produce `review(id: string, programme: string, item: string): Promise<GraphItem>` for authorised single-record reads. `GraphItem` is a finding or duty with programme, mandate, owner, reference and original attribution. Add `IdentityStore.item(graph: string, programme: string, item: string): Promise<GraphItem | undefined>` and `Policy.commission(context: string, ref: string): Commission | undefined`.

- [ ] **1. Test two panels.** Issue Orders `C1`, its dependent commission `C2` and Procurement `C3` to the same standing agent. Give both programmes item `plan` with different contents. Verify all three starts initially, withdraw Orders, then under an otherwise valid Procurement mandate try a cyclic grant, mismatched goal, expired grant, exhausted budget and a request combining panels’ permissions.

```ts
// starts before withdrawal
for (const c of ['C1','C2','C3']) assert.equal(await office.eligible(a.id, a.principal, c), true)
service.withdraw('orders-mandate')
// revocation follows one chain only
assert.deepEqual(await Promise.all(['C1','C2','C3'].map(c => office.eligible(a.id, a.principal, c))), [false,false,true])
for (const ref of invalidChains) assert.equal(await office.eligible(a.id, a.principal, ref), false)
// same local ID does not leak evidence
assert.deepEqual(await procurement.review(a.id, 'Procurement', 'plan'), procurementPlan)
await assert.rejects(procurement.review(a.id, 'Orders', 'plan'), /authority/i)
assert.deepEqual(await overseer.review(a.id, 'Orders', 'plan'), ordersPlan)
await assert.rejects(procurement.change(a.id, retire), /authority/i)
await assert.rejects(orders.change(a.id, retire), /authority/i)
```

- [ ] **2. Run** `node --test test/programmes.test.ts`. Expect missing scoped reads or incorrect eligibility.
- [ ] **3. Implement** the keyed store and policy checks. Pin each commission’s issuer, recipient, programme, goal revision, mandate, permitted work, term and budget. Traverse one grant chain with cycle detection. Require consistent parent delegation and current limits at every link. Check actor against the bound principal for starts. Read only the specified programme’s authorised item, checking graph owner and scope. Deny class sharing by default. Replace the prototype’s external obligations map with the service fixture.
- [ ] **4. Run** `npm test`. Expect the same active Secretariat, two denied starts, one permitted start and no cross-programme read.
- [ ] **5. Commit** `git add -- src/identity.ts src/authority.ts test/programmes.test.ts test/service.ts test/policy.ts test/identity.test.ts && git commit -m "Isolate programme mandates and graph reads"`.

### Task 5: Bind a temporary appointment exactly once

**Files:** Create `test/assignment.test.ts`. Modify `src/identity.ts`, `src/lifecycle.ts`, `src/authority.ts`, `test/policy.ts`, `test/identity.test.ts`.

**Interfaces**
- Consumes `Policy.commission(context: string, ref: string): Commission | undefined` and `change(id: string, input: Change): Promise<Appointment>`.
- Extend `Change` with `{ action: 'assign', actor: string, decision: string, commission: string }`. Persist `Appointment.commission?: string` only on temporary instances. Scope temporary requests to a programme via the verified appointment decision.

- [ ] **1. Test binding.** Try unassigned, suspended, wrong recipient and wrong programme. Race distinct authorised assignments using `Promise.allSettled`, recover with a fresh client and repeat the winner. Repeat with two identical concurrent requests. After the race, withdraw the winning grant and recheck eligibility.

```ts
// an eligible grant alone cannot start an unassigned analyst
assert.equal(await analystClient.eligible(a.id, a.principal, 'C1'), false)
for (const bad of invalidAssignments) await assert.rejects(issuer.change(a.id, bad))
// exactly one distinct assignment survives
assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
assert.equal(await analystClient.eligible(a.id, a.principal, winner.commission), true)
assert.equal(await analystClient.eligible(a.id, a.principal, loser.commission), false)
assert.deepEqual(await restarted.change(a.id, winner), bound)
assert.equal(bound.history.filter(entry => entry.action === 'assign').length, 1)
assert.deepEqual(identical[0], identical[1])
// revocation after binding blocks a later session
service.withdraw(winningGrant)
assert.equal(await analystClient.eligible(a.id, a.principal, winner.commission), false)
```

- [ ] **2. Run** `node --test test/assignment.test.ts`. Expect unassigned eligibility or unsupported assignment to fail.
- [ ] **3. Implement** the assignment transition for active temporary recipients only. Verify the immutable commission, issuer, programme, current mandate chain and independent assignment permission. On generation conflict reread and return only an identical authorised decision. Reject all attempts to replace the binding. Gate temporary starts on the exact bound reference. Update existing rotation tests to assign first. Keep standing starts independent of this field.
- [ ] **4. Run** `npm test`. Expect both race forms to pass, the previous principal denied after rotation and repeated sessions allowed on the original commission.
- [ ] **5. Commit** `git add -- src/identity.ts src/lifecycle.ts src/authority.ts test/assignment.test.ts test/policy.ts test/identity.test.ts && git commit -m "Bind each temporary analyst to one immutable commission"`.

### Task 6: Account for duties and archive without losing provenance

**Files:** Create `test/continuity.test.ts`. Modify `src/identity.ts`, `src/authority.ts`, `src/lifecycle.ts`, `test/service.ts`, `test/policy.ts`, `test/identity.test.ts`.

**Interfaces**
- Consumes `change`, `review`, `read`, `eligible` and assignment from Tasks 1–5.
- Produce `IdentityStore.closure(id: string): Promise<Closure>`. `Closure` contains the version of the fixture facts, terminal outcome reference for temporary appointments, and the indexed outstanding duty IDs with their disposition records. Persist a verified closure snapshot on the retirement entry. Expose `canDispose(id: string, programme: string, duty: string): Promise<boolean>` separately from review.

- [ ] **1. Test archive and restart.** Appoint the Secretariat and two Orders analysts for Ledger and Billing. Assign both, suspend and reinstate Ledger, rotate Billing’s principal, retain findings under their original authors and seed the Secretariat’s plan check. Archive each specialist. Exercise completion, failure, cancellation and expiry in separate cases. Replace all clients. Use C1 for the Secretariat’s Orders commission and distinct references for the specialists. Verify C1 is eligible before withdrawal. Withdraw Orders and vary review-only, disposition-only and neither permission independently.

```ts
// three instances and two classes survive without event delivery
assert.equal(service.graphs.size, 5)
assert.deepEqual(await restarted.read(secretariat.id), secretariat)
assert.deepEqual(await overseer.review(secretariat.id, 'Orders', 'plan'), planDuty)
for (const [agent, finding] of findings) {
  assert.equal((await restarted.read(agent.id))?.state, 'archived')
  assert.deepEqual(await overseer.review(agent.id, 'Orders', finding.reference), finding)
  await assert.rejects(issuer.change(agent.id, replacement))
}
// oversight remains separate from work
assert.equal(await outsider.canDispose(secretariat.id, 'Orders', 'plan'), false)
await assert.rejects(outsider.review(secretariat.id, 'Orders', 'plan'), /authority/i)
assert.equal(await reviewer.canDispose(secretariat.id, 'Orders', 'plan'), false)
assert.equal(await disposer.canDispose(secretariat.id, 'Orders', 'plan'), true)
await assert.rejects(disposer.review(secretariat.id, 'Orders', 'plan'), /authority/i)
assert.equal(await office.eligible(secretariat.id, secretariat.principal, 'C1'), false)
// retirement needs an accounted duty and permanently occupies the office
await assert.rejects(admin.change(secretariat.id, retire), /duty/i)
// missing acceptance blocks transfer, then supply the authorised handover
await assert.rejects(admin.change(secretariat.id, incompleteTransfer), /duty/i)
const archived = await admin.change(secretariat.id, accountedRetirement)
assert.equal(archived.state, 'archived')
assert.deepEqual(archived.history.at(-1)?.closure, verifiedClosure)
await assert.rejects(admin.appoint(newStandingRequest), /conflict/i)
```

- [ ] **2. Run** `node --test test/continuity.test.ts`. Expect premature retirement or missing disposition checks.
- [ ] **3. Implement** closure validation against the same facts version used at commit. Require an approved terminal outcome for assigned analysts. For an unused temporary appointment require an explicit cancellation record from the fixture. Extend the retirement variant of the history entry with `closure: Closure` and pass the verified snapshot to the transition as a final optional parameter. Reject missing dispositions, invalid authority or transfers without a named accepting participant and original decision link. Permit authorised close, transfer or escalation. Deny both oversight operations by default. Retain the archive with its graph and attribution while ending active binding. Keep previous principal identifiers for history. Update older retirement fixtures accordingly.
- [ ] **4. Run** `npm test && git diff --check`. Expect zero failures, no whitespace errors and all six acceptance scenarios demonstrated. Confirm restart means a new client against retained test state. No claim of durable service recovery follows from this suite.
- [ ] **5. Commit** `git add -- src/identity.ts src/authority.ts src/lifecycle.ts test/continuity.test.ts test/service.ts test/policy.ts test/identity.test.ts && git commit -m "Account for open duties and preserve archived attribution"`.

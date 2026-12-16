# Phase 3.1 — Agent identity under the platform constitution

**Design record · 15 December 2026** · [Prototype guide to identity and lifecycle](../../identity-and-lifecycle.md)

Two expert panels commission work through the same Secretariat. One panel ends its programme while the other still needs a finding checked. After a restart, the platform must recover the same Secretariat, account for both panels’ decisions and allow work to continue only where authority still holds.

## The platform constitution

The constitution defines how the platform governs itself. It establishes its standing offices, who may decide what, how decisions are made and challenged, the rules of order, and how those rules themselves may change. The Secretariat is one such office. Its existence and its continuing duties survive a change in panels.

Expect experimentation while the platform’s standing roles are being identified and developed. Once established, those roles should change rarely and deliberately. A new panel, a successful experiment or a recurring workload carries no automatic power to create a standing office.

A **panel** governs its own programme. It sets goals, priorities, budgets and conditions for delegation within the constitution. A **mandate** records the authority it confers. A **commission** assigns a particular piece of work. The same standing agent can serve several panels under separate mandates. Ending one mandate leaves the office, its history and other valid mandates intact.

An **agent class** couples an exact persona version to a role, lifetime, capabilities and limits. A standing class has at most one instance over its entire lifetime in a server context. A temporary class is a prototype for many specialists. Each temporary instance has a narrow purpose and at most one finite commission. Keep responsibilities small and delegate explicitly.

## Approaches

| Approach | Benefit | Cost |
|---|---|---|
| Panel approves each standing appointment | Direct control for each programme | Makes the platform’s continuing offices depend on whichever panel acts first. Competing panels could claim the same office. |
| Delegated appointments under a platform constitution **(chosen)** | Stable offices serve many panels. Authorised delegates can organise work quickly. | Every decision must distinguish authority over an office from authority over a programme. |
| Standing agents freely appoint other standing agents within their own mandates | Fast expansion | Makes enduring changes possible through ordinary programme delegation and complicates oversight across panels. |

The chosen approach reserves the creation and material revision of standing classes to the constitutional process. An appointment can be delegated separately. Defining a reusable temporary class also requires stronger authority than appointing an instance of an approved one.

## What Phase 3.1 delivers

Build a TypeScript identity registry on Node.js LTS in this independent repository. Demonstrate the lifecycle with a shared, controlled test service, explicit policy decisions and fixture evidence. Workers must be replaceable. This phase establishes the identity and authority checks that later execution will depend on.

The following allocation of powers is a **design proposal** for the tests. It lets us exercise delegation without deciding the platform’s voting procedures or who holds ultimate constitutional authority.

| Decision | Required authority in the proposed model |
|---|---|
| Establish the Secretariat, change its standing rules or retire it | An effective constitutional decision supplied by the platform, independent of any programme. The Secretariat cannot authorise itself. |
| Appoint another approved standing class | A specific constitutional delegation to an appointer such as the Secretariat. A panel mandate alone is insufficient. |
| Suspend, reinstate, change the principal of, or approve a new revision for a standing agent | The platform authority designated for that action and office. Retirement also requires disposition of outstanding duties. |
| Grant or withdraw a programme mandate | The responsible panel within its powers. Withdrawal invalidates dependent authority for that programme. |
| Define a temporary class | An explicit grant covering definition, goal, permitted inputs and tools, term, budget and any further delegation. |
| Appoint, oversee or close a temporary instance | A separate permission for that operation, tied to the permitted class and programme. Oversight must remain possible when a work grant expires. |
| Start a particular commission | A current appointment and principal binding, an eligible recipient and a valid chain of authority for that work. |

Keep procedure separate from enforcement. A trusted policy provider supplies the result of applying the relevant rules of order. For each allowed change, preserve the decision ID, actor, action, target, authority and applicable rule revision, reason, effective time and order. Retain enough information to review a decision under the rules then in force. A later amendment cannot rewrite earlier decisions. Unknown, inconsistent or unavailable authority blocks action.

For this phase the provider uses explicit test fixtures. It separately checks platform decisions and panel grants. A caller’s decision identifier locates evidence and cannot prove its own validity. A persona, a subscription, an event and an earlier offline review confer no authority.

### Proposed boundary for the first implementation

The registry owns appointment, lookup, binding a temporary instance to its commission, eligibility checks, changes of state, principal rotation, adoption of a class revision and archive. It checks the authority to define a class separately from the authority to appoint one. Provide an operation that evaluates a proposed definition against its grant. Publishing the class remains outside this phase.

The test service supplies immutable approved classes, policy decisions, mandate changes, issued commissions, findings, duties and their dispositions. Tests can change the effective facts between operations. The registry checks these facts when authorising reads, binding a commission or recording a lifecycle decision. For example, it must refuse retirement if an open duty lacks a valid disposition. The test supplies the authorised handover record and the registry links it to retirement. The registry does not conduct the handover.

For the withdrawal scenario, give the programme’s named overseer two independent, narrowly scoped permissions under the platform rules. One permits review of specified evidence. The other permits disposition of that programme’s outstanding duties. Test each in isolation. Neither permits continuing the work. With neither permission, preserve the duty and deny access or disposition until a competent authority acts. Holding a standing office alone grants no access to a panel’s private material.

## Identity and storage contract

These are logical records. Chthonios will own durable resources and access control. Resolve live vocabulary and schemas through its service API. Resource references include `apiVersion`, namespace, kind and name. Use an immutable revision or retained content wherever a later review needs the exact facts used.

| Record | Stable identity and retained information |
|---|---|
| Server context | Proposed explicit, stable platform identifier shared by all its workers and replicas. Independent of URL, process, profile and panel. |
| Class | Context and canonical class reference, fixed lifetime, one class memory graph. Each immutable revision pins a persona version, operational limits and authorising decision. |
| Standing instance | Context and class alone. Its identity survives changes in panel, mandate, persona revision, principal, model, worker and lifecycle state. |
| Temporary instance | Context, class and unique appointment request ID. A new commission requires a fresh instance. |
| Appointment | Original request and decision, appointer, overseer, revision, instance graph, original and current principal bindings, lifecycle state and generation. |
| Mandate and commission | Panel, goal revision, issuer, recipient, authority chain, scope, validity and limits. A commission identifies its mandate and its exact recipient. |
| Obligation | Responsible instance, programme and mandate, evidence references, outstanding action and any later disposition. Keep earlier attribution after handover. |

A class owns experience across appointments. Each instance owns its own lifetime graph. The test service can allocate the class graph lazily on first appointment, with its identity fixed when the class is established. An existing graph must match its expected owner. Never replace its contents on retry.

Keep panel-specific obligations and evidence scoped to their programme, even within one instance graph. Resolve each work request against one mandate chain. Never combine one panel’s data access with another’s budget or borrow an unrelated grant to revive expired work. Separate permission is required to share a lesson through class memory. Use direct references and bounded reads so a decision does not require loading a lifetime of observations.

## Lifecycle and failure handling

1. **Reserve.** Resolve an approved class revision in the given context. Check appointment authority and reserve the deterministic identity with an atomic create-only write in state `pending`. Validate the immutable request on collision. Identical requests converge. Conflicting requests fail without changing the existing identity.
2. **Activate.** Ensure both graph owners, validate the principal binding and recheck current appointment authority. Conditionally advance the expected generation to `active`. An interrupted or denied activation stays pending and cannot act. Resume the original request after the cause is resolved. A competing worker must reread the winner and verify its identity and request.
3. **Check eligibility.** Require active state, the current authenticated principal and an exact commission for this recipient. Check the programme, goal revision, current grant chain and applicable limits through the policy provider. A temporary instance may resume the same commission across sessions. Reject a second commission even if the first ended. Eligibility is a point-in-time answer. The future executor must recheck permissions and reserve resources before action.
4. **Change.** Apply each authorised lifecycle decision once against the expected generation, preserving its evidence. Duplicate identical decisions leave history unchanged. Reject conflicting reuse or stale writes. Suspension blocks starts. Reinstatement requires fresh authority. Principal rotation and explicit adoption of an approved revision of the same class preserve identity and earlier attribution. Store no secrets.
5. **Close.** On completion, failure, cancellation or expiry, record the temporary commission’s outcome and archive the instance and its graph. Ending panel work leaves a standing appointment intact. Before retirement, require a recorded close, transfer or escalation for every open duty. A transfer names the accepting participant and retains links to the original decision. An archived instance cannot resume. Its standing slot remains occupied permanently. A successor office requires a distinct class and constitutional decision.

### Concurrency rules proposed for the test service

**Commission binding.** An active temporary appointment starts unassigned and ineligible. Once a commission is issued, an authorised assignment binds its immutable reference to the intended instance in a conditional write. Check the issuer, recipient, programme and mandate at that point. The first valid assignment wins. Repeating that assignment is harmless. A competing assignment fails permanently, including after terminal outcomes. Eligibility checks only read this binding. Standing agents can hold many assignments and have no such single-commission restriction.

**Revocation.** Order each registry write with the policy facts it depends on. In the shared test service, check the appointment generation and the version of those facts atomically at commit. If withdrawal wins, reject the stale write and require a fresh decision. If the write wins, preserve it and apply withdrawal to subsequent actions. Keep pending state recoverable if activation loses the race. A process lock or a generation check on the appointment alone cannot enforce this across workers.

The [test service](../../../test/service.ts) simulates conditional appointment writes against versioned policy facts. Replacing a client against that store demonstrates worker recovery only. Live persistence, atomicity, principal verification and access enforcement require separate service contract tests before deployment.

## Acceptance scenarios

Use the Secretariat as the standing coordinator in the orders example. Its responsibility for coordination continues across programmes. The particular order review belongs to one panel.

1. **One office.** Two independent workers race to appoint the Secretariat. Equal requests recover the same instance and graphs. Different requests cannot both win. Another context has its own identity. Neither a new panel nor a class revision creates a new slot.
2. **Two panels.** Give Orders and Procurement independent mandates to the same Secretariat. Withdraw Orders’ mandate while its plan check is outstanding. Deny further starts under Orders, including via a dependent grant. Preserve the obligation for authorised review. Procurement can continue its own work and cannot read Orders’ private evidence. Neither panel can retire the Secretariat.
3. **Separate powers.** Allow appointment of an approved temporary specialist and deny definition of a new class under the same permission. Exercise an explicit, bounded definition grant and reject a request beyond its limits. Deny self-authorisation by the Secretariat.
4. **Recovery.** Interrupt an analyst appointment after graph allocation. Withdraw authority between the final check and the activation write. Verify that activation fails. Under valid authority, retry the identical request and recover the same graph. Reject an owner mismatch or altered request. Race two commissions for the analyst and verify that only the winning assignment permits a start.
5. **Continuity.** For the Orders panel appoint separate Ledger and Billing system analysts from one class. Suspend and reinstate one, rotate the other’s principal, record findings and archive both. A new worker must recover two class graphs, three instance graphs, both original authors and the Secretariat’s obligation to check the architect’s plan. No notification is required for that obligation to exist.
6. **Accountability.** Race two lifecycle changes, retry a decision and attempt conflicting reuse. Verify that earlier bindings and rule revisions remain attributable. Reject standing retirement with an unaccounted duty. After authorised disposition and retirement, prove that the same standing class cannot be appointed again.

## Boundaries and builder choices

The existing registry and tests are exploratory. Check them against these scenarios before retaining any implementation. Use fixtures for class approvals, mandates, commissions, decisions, graph contents and principal verification. Exercise the registry through its public operations. Keep the real service untouched.

The builder can choose module boundaries, key encoding, typed errors, fixture layout and indexes. Preserve deterministic identities, explicit owner checks, scope isolation and the ability to reconstruct decisions. Verify canonical names and the actual write guarantees through Chthonios before implementing a live adapter.

Phase 3.1 does not implement a constitutional rule engine, voting, amendment procedures, automated appointments, model calls, scheduling, message delivery, general memory search or the Secretariat’s full coordination workflow. Later HTTP dispatch remains deterministic, immediately acknowledged and best effort. Dropped events must never delete obligations. Replay and windowing remain outside scope.

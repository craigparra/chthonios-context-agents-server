# Phase 3.3c — Bounded retrieval and attention

16 December 2026 · Proposed design for review · [Working decisions](../notes/2026-12-16-bounded-retrieval.md) · [Roadmap](../../architecture.md#memory-and-continuity) · [Formation](2026-12-16-memory-formation-design.md)

**Can the Secretariat responsibly approve the Orders plan after a month away from Ledger?** It owes a check against an earlier finding. Its recollections are incomplete, a relevant synopsis has aged and the evidence exceeds one context window. The Secretariat needs help from the Librarian. Even after both have finished reading, one new counterexample could change the answer.

Success means that we can explain what each participant saw, what each owed, why the decision was permitted or withheld and who paid for the work. Losing a notification must never make a stale approval valid.

## Approaches

| Rehearsal | What it proves | Trade-off |
| --- | --- | --- |
| A. Secretariat with prepared research | Exercises one supervised agent and a controlled handover. | Misses the researcher's authority, costs and actual evidence use. |
| **B. Secretariat and Librarian — chosen** | Two independently supervised agents investigate and exchange a bounded finding. The Secretariat resumes and revises its judgement. | Requires delegated work, separate accounts and recovery across attempts. |
| C. Full institutional rehearsal | Adds active reviewers, regeneration and curation. | Brings forward class and preservation work and makes the cause of a failed check harder to isolate. |

Use the [real supervisor](../../../src/execution/supervisor.ts), [scripted provider](../../../test/scripted-model.ts) and a single controlled service that outlives workers and clients, as in [the Ledger formation test](../../../test/memory-ledger.test.ts). The service supplies committed facts, authority, a clock, indexed fixtures and the [Chthonios scope contract](../../../../chthonios/docs/superpowers/notes/2026-12-16-resource-scope.md). Exercise real selection, delivery, accounting, delegation and conditional decisions. Script model choices and the timing of competing writes only. Keep HTTP dispatch unchanged.

## The Ledger rehearsal

The two roles, the missing notification and the revised determination are agreed. The following attempt boundaries and example outcomes are proposed for a reproducible test.

1. **Secretariat, first attempt.** Present the architect’s plan a month after the accepted duty. Withhold the personal recollection of acceptance in one run. The duty still appears. Follow the original finding to mapping revision 7, where Ledger reads the order number through an alias. Revision 8 describes today’s mapping. A dated synopsis says the change is harmless. Its basis has advanced. Show the qualification and request the relevant evidence.
2. **Seek help.** The Secretariat releases bulky material, saves a private note about the unresolved alias and requests a narrow historical comparison. Record an interim finding with its own citations. Settle the attempt and reap the child. The commission and duty stay open.
3. **Librarian.** Under a separate commission, investigate whether an earlier migration retained compatibility through the same alias. Inspect the authorised historical source and return an attributed finding with exact references and qualifications. Include a lookalike from Billing to test discrimination. The Librarian cannot read the Secretariat’s notes or decide the Orders plan.
4. **Secretariat, second attempt.** Replace the client and worker. Recover the note and authorised handover, reopen the sources required for this determination and account for the earlier exception. With the plan’s compatibility provision and the evidence then available, recommend approval. Record the determination and its checked basis. Pause immediately before the decision service commits approval.
5. **Competing write.** Commit a new refutation showing an uncovered Ledger consumer. Leave earlier resource revisions untouched and drop the notification. The conditional approval fails without approving or discharging the duty. Keep the earlier determination and the unsuccessful decision attempt in history.
6. **Secretariat, third attempt.** Reconcile the affected scope. Deliver the new counterexample, require inspection and an explicit disposition with reasons, then submit a revised determination requesting an amendment. The decision service records that outcome against the fresh basis. The check remains open pending amendment. In a separate run change only unrelated Billing data at step 5. The original approval succeeds exactly once.

Give the Secretariat allowance for at least three starts and the Librarian at least one. The [existing fixture](../../../test/execution-fixture.ts) defaults to two attempts. Override it for this scenario. Drive the [scripted model](../../../test/scripted-model.ts) by recorded turn sequence and check the actual prompts. Relying on the length of the retained history would replay earlier choices after compaction.

No silent worker restarts. Each new attempt needs a fresh authorised start, available allowance and an open commission. A finding, a determination, a decision and disposition of the duty are separate records.

## Responsibilities and authority

| Participant | Responsibility |
| --- | --- |
| Controlled service | Own committed duties, grants, retrieval policies, observations, notes, request receipts, funding, attention records, determinations and conditional writes. Supply recipient-specific views. |
| Agent-server supervisor | Resolve effective policy, assemble protected context, broker bounded queries, check each disclosure and journal actual delivery and cost. Keep service credentials and private state outside the child. |
| Supervised worker | Choose what to investigate, retain, release, delegate or cite. Give a reasoned disposition for material requiring consideration. |
| Decision authority | Check the proposal, criteria, applicable determinations, authority and knowledge basis together at the operation that relies on them. |

Use independently versioned retrieval policies bound to classes, mandates and commissions. Record the exact bindings and revisions for each attempt and check their applicability again before effects. For this rehearsal, the proposed rule combines all requirements, intersects permissions and takes the tightest compatible limits. Use the most specific authorised ranking profile, commission before mandate before class. Reject ambiguous or incompatible bindings. A new restriction takes effect before further disclosure. Reconcile changed obligations before relying on an earlier determination.

The existing [terms](../../../src/execution/terms.ts) restrict ordinary reads to pinned inputs. Keep that rule. Add separately authorised retrieval operations, enabled only by explicit terms, class and grant policies and a configured adapter. The service issues bounded offers for the particular recipient, appointment, commission, purpose and revision. Resolve a chosen offer under current authority. A reference, receipt or model-supplied identifier cannot widen the readable set. Bind exact resource identity including incarnation where available. An unavailable historical revision produces a gap. Never substitute today’s revision.

## What enters the window

**Mandatory context comes first.** Starting with the commission, trigger, accepted obligations and applicable constraints, follow explicit links to decisions, findings, evidence and known material corrections. Resolve obligations from committed records even when memory formation failed. Keep the task, constraints, outstanding requirements and a bounded account of unfinished work visible. If mandatory work cannot fit, page it over authorised windows or report a shortfall. A truncated or unavailable mandatory search cannot establish completeness.

**Discretionary recall uses the remaining allowance.** Each enabled source accepts an authorised purpose, starting references or query, bounded work and result limits, and an optional continuation scoped to the same query and basis. Return authorised candidate references, source revisions, provenance, reason for matching and ranking signals. Distinguish exhausted, partial and unavailable searches. Bound examined candidates, pages, relationship depth, fan-out and returned bytes. Use indexed fixture lookups and test counters. Pull full content only for selected candidates. Avoid a scan of every recollection.

Exercise graph, property, temporal and explicit association lookups. Supply controlled semantic matches and a disabled or unavailable case. Structural recall continues independently. Live semantic search over recollections is outside this increment. Record the route and policy behind each selection. No hidden branch may affect a recipient’s observable counts, ranking, continuation or explanation.

Combine duplicate hits by exact identity while preserving discovery routes. Trace repeated observations to common evidence. A proposed deterministic first selector scores authorised candidates by policy signals such as proximity, significance, time and similarity. Select iteratively with a policy bonus for uncovered perspectives or independent origins, penalise redundant coverage and break ties by canonical identity. Test different auditor and architect preferences with the same candidates. Keep material qualifications and contrary evidence attached. A score cannot waive an obligation or establish corroboration.

| Disclosure | What the worker can establish |
| --- | --- |
| Awareness | What exists, why it matters and how to request it. |
| Synopsis | What an identified author concluded, with status, material qualifications and permitted disputes. |
| Inspection | Which claims, links, evidence and determinations were examined at which revisions. |
| Source | Which original revision or verified preserved extract was supplied. |

Follow the [3.3b reader](../../../src/memory/read.ts) for verified completion, access, branch integrity and gaps. Policy sets the initial level. The worker can ask for more. A synopsis is a governed interpretation with its own status, evidence and scope basis. Preserve its dated meaning. Recheck changed dependencies, present authorised qualifications and prevent stale reliance. Withhold a misleading projection if it cannot safely be qualified. Exercise a prepared synopsis and correction. Later curation can commission regeneration according to use, importance and policy.

## Working memory and evidence

Use the existing [worker protocol](../../../src/execution/protocol.ts) with validated, sequenced requests for recall, deeper inspection, release, note management, research and attention dispositions. Rebuild a bounded prompt including the task, protected requirements, active material, selected notes, history and decision contract. Releasing a large item must also remove copies from prompt history. Retain audit facts separately. Recheck access, sensitivity, permitted processing locations, model eligibility and actual prompt size before generation. Do not silently relax restrictions on derived material when an input leaves the window.

Private notes belong to the instance within its server context. Organise them by investigation and commission, bind author, version, evidence dependencies and disclosure constraints, and check them again on recovery. A new worker for that instance may recover permitted notes. Cross-commission reuse requires explicit policy and current access. A shared class conveys no access. Support release from the window separately from discarding a note. Closing work makes notes eligible for housekeeping. At retirement, apply authorised disposal, preservation or handover and account separately for outstanding duties. Durable formation still requires [the existing process](../../memory.md).

Keep offered, acquired, confirmed delivered, cited and assessed records distinct. Record disclosure level, exact revision, digest, actor, attempt and purpose. Preserve the [next-turn acknowledgement](../../execution.md) and existing finding shape. Only confirmed deliveries in this attempt qualify for its finding. A synopsis or handover can be cited for what its author reported. Neither delivers its underlying sources. Fetch those separately when required. Releasing material retains the delivery record. Recheck authority before use and prevent stale or revoked evidence from satisfying a current requirement.

## Commissioning the Librarian

The proposed rehearsal uses two existing appointments and a controlled Orders authority empowered to issue the child commission. The Secretariat requests research through the supervisor. A valid request identifies the question, permitted scope, deliverable, deadline and proposed expenditure. The service checks delegation rights and the recipient’s mandate. It records the request and an authorised decision to issue narrowly bounded work. The service supplies authority and resolves the recipient. A worker cannot grant itself access or name a more powerful principal.

Key the request by context, originating appointment, commission and caller request ID. Bind its content and effective terms. An identical authorised retry recovers the same receipt. Conflicting reuse fails. Persist accepted work before replying. The harness advances it explicitly through ordinary admission after the first Secretariat attempt settles. Duplicate notifications or a lost acknowledgement cannot create another commission or charge. A failed launch consumes its authorised start. Further attempts need a separate decision. Do not relaunch an unresolved attempt.

The Librarian’s result binds the request, performer, finding revision, citations, limitations and completion status. Project it for the intended recipient under current rights. Transfer no private notes or unapproved evidence. Check the record even if its notification was lost. A declined, incomplete, unaffordable, expired or inaccessible handover leaves unmet requirements visible to the authorised custodian. The Secretariat can seek further authority or report a shortfall. It remains responsible for its determination.

**Proposed disclosure rule for the rehearsal.** Treat free text, including a research question, as dependent on all material available to the authoring attempt. Keep the union of restrictions even after release. Require current permission to disclose those dependencies to the recipient for this purpose. If that fails, withhold the text. A service can still deliver an independently authorised fixed result such as pending. Use a question and a finding with mutually readable dependencies for the successful handover. Test a restricted variant in each direction. No agent can remove a restriction by paraphrasing. General approval of redacted summaries can wait.

## Capacity and settlement

Keep context bytes, message and output bytes, actions, turns, monetary units and deadlines distinct. Cap unsolicited recall. Protect room and resources for mandatory work, reconciliation and a determination before admitting discretionary reads or research. Recompute available capacity before each action, including the next model call. An action can cost zero units and still use an action slot. Report a shortfall when a required step exceeds even the protected allowance. Asking for more cannot increase a grant.

In the proposed fixture, both commissions have separate ceilings under the same finite programme grant. Restrict the child ceiling to the Secretariat’s authorised discretionary research allocation. At acceptance commit that allocation once in the delegation record and protect capacity for remaining Secretariat attempts at the common ancestor. Use the existing attempt reservations on each grant chain when work starts. Convert earmarked capacity into the corresponding reservation atomically so the same units are never charged or promised twice. Settle measured use, keep uncertain amounts held and release unused allocations only on authorised settlement or cancellation. Test competing requests against the shared ceiling and reconcile each balance after worker exit.

For example, let the shared grant have 80 units, the Secretariat reserve 20 per start and the Librarian need 12. On accepting research during the first attempt, 20 are already held, 40 protect the two remaining starts, 12 cover research and 8 remain free. If the first attempt spends 14, 14 are now free. Starting the Librarian converts the 12 already set aside to an attempt hold. The free balance stays at 14. This example assumes no other expenditure.

## Attention and conditional decisions

For each requirement record its source duty or policy, responsible party, material and revision, temporal basis, required attention, proof required, operation governed and disposition. Carry open requirements across attempts and commissions until there is an authorised disposition. A delivery confirms receipt. Inspection needs the appropriate content and evidence of examination. Consideration requires an attributable disposition and, for the Ledger refutation, a justification citing the counterexample. Record assessment separately. A scripted independent assessor can supply a decision against an explicit criterion. Neither textual confidence nor an agent’s self-report establishes independent assurance.

### Proposed evidence rules for Ledger

| Requirement | Evidence needed | Reuse |
| --- | --- | --- |
| Awareness of the duty and outstanding conditions | Confirmed delivery of the protected account at the applicable revision. | Refresh on each start and material change. |
| Historical comparison | The Librarian inspects the historical precedent, identifies the relevant passage or field and cites its delivered revision. | The attributable finding can discharge that delegated comparison while its basis and mandate remain applicable. The Secretariat must receive it again to cite it. |
| Secretariat’s own inspection | For each recommendation, reopen the plan, original finding, mapping 7 and current mapping. Inspect the new refutation in the revised attempt. Record an attributable observation identifying the relevant field or passage and its significance against each delivered revision. | Keep prior observations for audit. A note, receipt or the Librarian’s report cannot discharge these personal checks. |
| Consideration | Record how each material exception affects the proposal, with a reason and current-attempt citations. The service verifies coverage and bindings. | Reassess for a changed proposal or affected basis. Preserve the earlier judgement. |
| Independent assurance for approval | A controlled reviewer supplies a separate assessment of the treatment of exceptions and a routine protected review, each covering the exact proposal, criterion and applicable evidence basis. | Approval requires current, satisfied assessments. Requesting amendment requires consideration but does not certify readiness for approval. |

A worker submits observations and dispositions as structured records through the parent. Validate that the cited material was delivered at the required level and the cited field or passage exists. This establishes accountable examination evidence. Judging the adequacy of the reasoning belongs to the assessor. Link any proposed determination to the committed finding and its recorded dispositions before the decision service can rely on it.

### Interruption and resumption

At commencement, on qualifying changes and before consequential operations, re-evaluate the applicable requirements against authoritative records. Honour policy responses from [the working decisions](../notes/2026-12-16-bounded-retrieval.md#when-knowledge-changes). Inform makes the change discoverable. Notify surfaces it at the next turn. Reconsider blocks further substantive work until examination. Suspend pauses pending resolution. Invalidate ends the attempt. Check the operation itself even when a worker goes straight from generation to a final answer.

For this rehearsal, suspension places the commission on hold. Stop the worker, settle the attempt through the existing unsuccessful finish path with a suspension reason and preserve open obligations and permitted notes. Lifting the hold requires authorised resolution and a fresh start. Invalidation disqualifies the affected basis and ends the attempt. Either path leaves uncertain charges held. An unresolved finish continues to block a new attempt until the service establishes its outcome. Reconsideration alone can proceed inside the current attempt if the work fits.

### Current approval

A provisional finding may survive an unresolved concern. Require consideration before recommendation and all applicable assurance before current approval. Bind each determination to the proposal revision, criterion, responsible actor, evidence, policy and checked basis. A historical reproduction uses its specified revisions under current access. For a current decision use the following service contract.

1. Obtain a consistent authorised view of all policy-required scopes. Bind the issuing context, scope incarnations, definition and collection revisions, proposal and temporal basis. Restart reconciliation if pages disagree. A missing, rebuilding or incomplete required scope cannot support approval.
2. Reconcile membership, claim statuses, refutations and other linked changes. Record exact evidence revisions and outstanding requirements. Separate qualification of an old synopsis from any judgement that its conclusion was false.
3. In one service operation check current authority, required policy and scope set, matching basis, attention and any protected assurances, then conditionally commit the decision. Bind the operation ID to the exact proposal and basis. Recover an identical committed outcome on authorised retry. A conflict or stale basis produces no partial approval. A revised determination requires a fresh operation. Never refresh a revision token and resubmit an old judgement without reconciliation.
4. Protect confidential assurance inside that operation. Require routine review even in the absence of an objection when its existence is private. Use controlled reviewer records for the same proposal, criterion and required basis. Distinguish disputed, insufficient and missing assurance internally. Return only the permitted result, such as pending, without disclosing restricted revisions, activity or reasons.

Keep the public and protected checks separate. Expose only a basis over independently visible Ledger facts to the Secretariat. Where a scope mixes visibility, keep its full revision, pagination and reconciliation entirely inside the decision authority. Supply a separate view over visible facts whose paging, qualifications and revisions cannot change solely because of a hidden write. Privately recheck the full basis, including the protected reviewer’s current assurance. If that check needs renewal, use the same pending response as any routine review in progress. Do not ask the Secretariat to retry a private check. Test paired histories with identical visible facts and permitted outcomes, comparing prompts, continuation behaviour, interruptions and decision responses. The public refutation in the main rehearsal remains visible and does require reconsideration.

The fixture must order mutations and decisions in the same controlled service. Chthonios owns transactional indexing, selection, sensitivity, composition and the eventual wire representation. Model the observable effects of named dependency, status and refutation scopes including newly relevant relationships. Do not implement a second general scope engine in the agent server. Atomicity covers the recorded service operation. External effects require separate authority. Repeat the contract against live Chthonios in 3.3f.

## Acceptance checks

Use scripted workers and a controlled clock. Assert what appears in prompts, authorised views, service records and balances, including these counterexamples.

| Exercise | Required observation |
| --- | --- |
| Permission or mandate changes between discovery, delivery and decision | No new unauthorised disclosure or approval. Compare recipient views with and without a private objection. |
| Duplicate sources, reordered query pages, disabled semantics and a large unrelated history | Stable selection for identical inputs, bounded reads, distinct provenance and visible authorised shortfalls. |
| Lost delivery, synopsis only, missing revision 7 and a replacement worker | No fabricated citation, inspection or substitution. Only the authorised instance recovers its notes. |
| Small window, failed delegation or exhausted discretionary allowance | Protected attention survives. Notes and releases make measurable room. Open work and charges reconcile after recovery. |
| Change during pagination, definition replacement, same-name recreation, membership removal or late status change | A stale basis cannot authorise a current decision. A valid earlier approval stays historical if a change commits afterwards. |
| Ledger refutation with publication disabled versus unrelated Billing change | The first prevents approval and triggers fresh consideration. The second permits exactly one approval. |

Keep existing execution, admission, memory formation, privacy and dispatch tests passing with retrieval disabled. Run the repository’s Node.js 24 suite and document an offline command for the new rehearsal. Report measured bounds of the fixture only.

## Delivery boundary and builder choices

This increment covers the two supervised participants and the controlled decision service. Independent reviewers are supplied records. Class learning, active curation and archival moves, automated synopsis regeneration, production persistence, live transport, live semantic indexing and million-observation performance measurements remain later work. No live credentials or external model are needed.

The attempt split, policy composition, selector, direct service scheduling, accounting example, Ledger proof requirements, suspension behaviour and disclosure rules above are proposals for review. The builder can choose internal modules, request names, indexes, scoring coefficients, fixture budgets and test organisation while preserving these observable behaviours. Keep source-of-truth decisions in the service and preserve existing callers that never opt into retrieval.

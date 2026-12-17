# Phase 3.3e — Preservation and curation

17 December 2026 · Approved design · [Implementation plan](../plans/2026-12-17-preservation-and-curation.md) · [Working decisions](../notes/2026-12-17-preservation-and-curation.md) · [Roadmap](../../architecture.md#memory-and-continuity) · [Custody](../../commitments-and-custody.md) · [Ledger rehearsal](../../class-memory.md)

An Orders analyst determines that an export reads a Ledger field. The analyst relies on mapping revision 7. Months later the analyst has retired, revision 8 is current and the Secretariat needs to check the original finding. An authorised reviewer must be able to follow the original citation, verify exactly what was available for that purpose, or identify a gap. The reviewer must also be able to tell who undertook to keep the evidence available and what happened if that undertaking failed.

## Approaches

| Approach | Consequence |
| --- | --- |
| A. Complete preservation inline | The decision waits for archival and consolidation even when the source already guarantees the required retention. |
| B. Delegate all preservation after commitment | A source can lose revision 7 between the decision and the custodian’s first successful action. |
| **C. Synchronous assurance with asynchronous fulfilment, chosen** | Establish sufficient protection before commitment. Record accepted custody with the decision. The custodian can then archive, consolidate and verify independently. This requires a recoverable record of outstanding work. |

## Scope of the rehearsal

The [working decisions](../notes/2026-12-17-preservation-and-curation.md) describe the agreed policy. The following implementation choices apply to the offline rehearsal.

Exercise one complete preservation lifecycle offline in the agent server. Use one controlled service with a replaceable client, clock, competing mutations and grants. Start with the existing [deliberate recollection and exact citation](../../../test/memory-read.test.ts#L300). Add an Orders determination about that recollection as the conditional write under test. Use real preservation logic to produce the copy, provenance, coverage and outstanding duties that the service supplies to the [memory reader](../../../src/memory/read.ts). Run [discovery](../../../src/retrieval/discovery.ts#L109) against a service index that excludes archived material before it constructs a page. Compare candidate counts and continuations with and without a hidden archive. Keep the original formation verdict distinct from each subsequent preservation assessment.

Use controlled, attributed inputs for the analyst’s judgement, Curator’s assessments, specialist reviews, governing decisions and standing undertakings. Exercise actual permission, evidence, policy, concurrency and retry checks on those inputs. Use the Ledger lesson’s independent and repeated sources as the impact example. Existing Billing certification, worker protocols and lesson adoption retain their own responsibilities. No new autonomous appointments are needed.

Live Chthonios transactions, permanent storage, service restarts and million-item measurements belong to 3.3f. Leave scheduling, general commissioning, new vocabulary, transport changes and physical erasure from backups outside this rehearsal. A controlled deletion establishes only what was removed from the specified service inventory. Never claim a live installation has been secured or erased on that basis.

## Responsibility and evidence

| Participant | Responsibility |
| --- | --- |
| Governing authority | Issue versioned rules for significance, selection, retention, access, verification and disposition. Resolve conflicts beyond delegation. |
| Contributor | Identify the determination, the evidence examined and any additional material that influenced it. |
| Deterministic service | Enforce mandatory selection, current permissions, limits and conditional writes. Identify and execute eligible routine actions. |
| Curator | Assess sufficiency and significant or ambiguous cases within its mandate. Coordinate impact reviews and propose consolidation or policy changes. |
| Designated custodian | Accept coverage within its mandate, maintain availability and integrity, and seek remediation or escalation. Custody confers no new disclosure rights. |
| Reviewer or commissioned Librarian | Follow a permitted citation or undertake explicitly authorised wider research for a particular recipient. Reading leaves archival status unchanged. |

Keep the individual, their enduring graph, the author, the current custodian and the deciding authority separately attributable. Retirement requires custody to be accounted for. A standing undertaking can cover many items. Each attachment must establish the applicable revision, period, conditions, authority and any required capacity reservation. In this example a qualifying Orders determination triggers inclusion under the standing undertaking at commitment. The notification and the receipt provide evidence of that act. Neither creates the duty. Apply the [acceptance and operational limits](../../commitments-and-custody.md#when-capacity-runs-out) separately.

### What must remain available

For each determination bind the purpose, policy and criterion revisions, required period, actor, authority, effective time and recording time. Identify resources by the full [pin](../../../src/memory/policy.ts), including server context, API version, kind, address, incarnation and revision. Bind the digest of the authorised representation. Keep original identity separate from retained location. For extracts also bind source digest and size, exact byte interval, extract digest and independently verified provenance. An extract containing “reads” may verify a quotation. It cannot establish which export reads which field.

Build a versioned preservation manifest for each required perspective. Link each item to the requirement and reason for selection. The dependency example requires a supporting Statement, mapping, field definition, namespace relationships and known material contrary evidence. Follow the policy’s bounded selectors deterministically, deduplicate cycles by exact identity and record discretionary additions separately. A missing mandatory branch, inaccessible required evidence or exhausted traversal budget leaves a shortfall. The Curator can assess sufficiency within the mandate. An intact digest alone cannot establish sufficiency.

| Perspective | Ledger example |
| --- | --- |
| Considered | Monday’s attributed account identifies what the analyst actually examined. Delivery alone cannot establish consideration. |
| Available | Monday’s authorised scope, effective access and membership establish what could have been discovered within the recorded bounds. |
| Subsequent | Tuesday’s discovery of a counterexample has its own author and time. It might already have been visible on Monday. |
| Current assessment | Wednesday’s reconsideration explains whether the determination still stands and cites its own basis. |

For this rehearsal, Monday’s policy requires the contents of a counterexample when the contributor identifies it or the service already records it as material to the proposal within the mandatory scope. A known refutation must be accounted for even if notification failed. For an unexamined member with no such designation, the historical availability record suffices. If Tuesday’s investigation then needs content that has disappeared, record the gap. A policy requiring later reconstruction of all visible content would need stronger protection up front.

Preserve earlier versions. Never backdate Tuesday’s discovery into Monday’s consideration. Record both a case where the counterexample was visible but unexamined and one where it arrived later.

Routine observations can retain scope references. Operational determinations also record criteria, limits and coverage. Consequential determinations require verifiable historical membership and effective access. Constitutional decisions require explicit assurance of required coverage before commitment. Model this with bounded historical records of scope identity, definition, generation, collection revision, authorised view, time, member pins and digests, and coverage status. Share a record only across matching scopes, revisions and effective access at the relevant time. An expired [ResourceScope handle](../../../../chthonios/docs/iac/resource-scope-contract.md) or fresh enumeration cannot reconstruct past permissions. Preserve unknown coverage as unknown. Block a decision that requires completeness until it is established.

## Commitment and recovery

1. **Prepare.** Verify the contributor’s authority and the applicable policy against service facts. Check every required item, the purpose-specific assessment, the historical basis and the custodian’s undertaking. A dependable arrangement must protect the exact revision for the full required period. A source keeping only the last hundred revisions cannot assure seven years. Where necessary, identify the exact bytes to secure and the permitted destination. The service must secure and verify the copy or sufficient extract before publishing the determination. Share one retained revision within a compatible access boundary. Each use keeps its own requirement, provenance and assessment.
2. **Commit conditionally.** In one service transaction recheck the exact proposal, policy, authority, evidence, scope and access, protection, acceptance and capacity against current state. Publish the determination, manifest references, obligation, accepted custody, reservation, outstanding work and receipt together. A relevant change invalidates preparation. A protected shortfall leaves the caller pending without revealing its cause. A failed write leaves no decision or accepted attachment. Keep any pre-existing protection intact. For this rehearsal stage new copies privately in the transaction and discard them on failure.
3. **Recover.** Follow the [conditional operation conventions](../../../src/lessons/operations.ts). A currently authorised exact retry recovers the original receipt even after the basis advances. Reject conflicting reuse of an operation identity. A lost reply, replacement client or simultaneous notification and reconciliation must produce one effect and one charge. Treat a notification as a hint. A bounded, authorised scan of outstanding records must recover work after complete notification loss. Record partial progress and resume without starving later items.
4. **Maintain.** Verify destination authority, retained bytes, provenance and continuing coverage before releasing any prior protection. A verified protected copy may already satisfy the requirement. Later consolidation must preserve every dependent citation. At policy checkpoints recheck availability and integrity and obtain renewed sufficiency judgements when required. Keep each assessment with its time, issuer, authority, reasons and basis. A later failure opens remediation or escalation under the original duty. Exhausted operating capacity or loss of authority leaves the duty outstanding.

## Reading, pruning and disposition

Routine selection excludes archive material before ranking, counts and paging. Current authority controls every read, including the retained location and provenance. A reviewer authorised for the original citation may see a gap when no permitted verified representation is available. A restricted archive and an absent archive must look alike to that reviewer. A caller denied the citation itself learns nothing about its existence. Expose disposition details only under a separate applicable grant. Never substitute revision 8 for 7. Wider archival research requires a Librarian commission. Restoration requires an explicit authorised Curator decision.

Exercise the boundary with controlled grants. A commissioned Librarian can search a permitted archive for the named task and return only results authorised for the intended recipient. Try again with the wrong recipient, then with an expired commission. Both attempts must fail to disclose protected results. In a separate branch, have the Curator explicitly restore an eligible archived item to operational search under its mandate. Check that the same request without that grant fails. Neither path requires a new worker or a general commissioning workflow.

For routine pruning, check all dependencies and remaining coverage again at the mutation boundary. An inconclusive check blocks the item. Escalate significant or ambiguous cases to the Curator. Removing an operational copy must leave all required retained evidence reachable. Prefer a verified copy in the rehearsal. Do not assume a namespace move repairs citations or that a namespace prefix enforces access.

For a shared copy with three-year and seven-year obligations, expire the first attachment independently. After seven years re-evaluate all holds, extensions and new uses. Expiry alone grants no power to destroy. Exercise both authorised permanent retention and separately authorised destruction in alternative histories. Conflicting instructions go to the governing authority. A concurrent new obligation must prevent a stale destruction decision from taking effect.

Trace a bounded, protected index of provenance before destruction. Apply the requirement to copies and affected extracts. Assess summaries for disclosure, derived Claims for remaining support and lessons for both independent support and permission. A report repeating revision 7 adds no independent origin. Record specialist and Curator judgements separately from authority to execute. Incomplete impact coverage or unresolved conflict leaves the action pending for escalation. Recheck the impact basis and execute authorised changes together in the controlled service. Keep only permitted history and evidence of disposition. A missing source alone proves nothing about destruction.

### Destruction exercise

In this branch the governing order covers the contents of Ledger mapping revision 7 throughout the controlled service. Inventory the original material store, any staging and retained stores, extracts, derived records, indexes and operation history. Give revision 7 a distinctive test passage. Remove its bytes from every in-scope store, including a report that quotes it. Marking the source missing in the [memory service](../../../test/memory-service.ts#L383) alone fails the exercise. Keep payloads out of receipts and retry records. Verify the inventory directly after the atomic change and again after an authorised retry. A delayed archival request must also be unable to restore the passage.

The example policy permits a protected original pin, digests, non-quoting historical determination, authority, reasons, time, disposition receipt and gap. The Claim depending solely on revision 7 loses current support. Allow a narrower lesson only where a separate assessment establishes sufficient independent support and permission. Leave unrelated revision 8 intact. These are choices for a synthetic order. Other policies can restrict even the surviving metadata.

## Acceptance checks

Run the following offline with fresh clients against the same controlled service. Retain the existing formation, retrieval and class-memory regressions.

| Exercise | Required observation |
| --- | --- |
| Source already guarantees retention, then count-only history with and without copy authority | First path reuses protection. Second secures a verified copy or blocks before commitment. |
| Missing branch, quotation-only extract, cyclic traversal, changed access with unchanged collection revision | No false completeness or unsupported determination. Share compatible coverage and isolate incompatible views. |
| Last capacity slot, changed evidence just before commit, lost reply and conflicting retry | One qualifying attachment wins. No partial publication or duplicate reservation. |
| Drop the notification, replace the client, reconcile two pages and race a duplicate notification | One completed archival action. Future checks remain due. Corruption produces a separate failed assessment and open remediation. |
| Retire the analyst, advance to revision 8 and prune eligible operational material | Routine retrieval returns 8. An authorised citation recovers 7 with verified provenance. A read leaves it archived. |
| Exercise commissioned research and explicit restoration | Recipient and purpose limit the results. Only authorised restoration changes eligibility for routine search. |
| Revoke archive access, corrupt a copy, remove it or replace the source at the same address | Compare visible results for hidden and absent copies. No leaked content, counts or replacement revision. |
| Compare Monday’s two histories and Wednesday’s reassessment | Distinguish available, considered, later discovered and currently assessed evidence. Unknown coverage never proves absence. |
| Expire shared obligations, add a hold during disposition and retry with a fresh basis | Protect outstanding uses. Require explicit authority even after the last expiry. |
| Destroy under a permitted policy and repeat the request | One disposition. Check the controlled inventory, dependent report, Claim, lesson, permitted history and citation gap. |

The builder chooses module boundaries, record encoding, indexing, page sizes, fixture construction and test organisation. Keep new behaviour behind typed service operations with bounded reads and deterministic tests. Publish a runnable Ledger walkthrough with the limits of the rehearsal and run the agent server’s full `npm test` before claiming implementation complete.

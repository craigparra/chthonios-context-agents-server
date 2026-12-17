# Phase 3.3e — Preservation and curation

Working notes · 17 December 2026 · [Roadmap](../../architecture.md#memory-and-continuity) · [Ledger rehearsal](../../class-memory.md) · [Selective retention](2026-12-16-memory-model.md#selective-retention)

An Orders analyst relied on Ledger mapping revision 7. Revision 8 is now current. Months after the analyst retires, the Secretariat needs to establish what the analyst saw. Can an authorised reviewer recover revision 7 and verify it against the original citation?

## Starting point

The [memory reader](../../../src/memory/read.ts#L75) can verify the exact source or a permitted retained copy or extract. The [recovery test](../../../test/memory-read.test.ts#L300) supplies the copy and provenance. We still need to establish who arranges preservation and how the custodian knows the evidence will remain available.

Keep the original identity, revision, provenance and citation. Share a retained revision within an authorised access boundary. A reader needs current permission. Report a gap to an authorised reviewer if revision 7 cannot be recovered. Revision 8 answers a different question.

[Routine searches exclude archives](2026-12-16-memory-model.md#agreed-archive-access). An authorised reader can follow a citation directly. The Librarian can undertake a wider commissioned investigation. The Curator can restore material to operational use under its mandate. The archive namespace prefix remains a proposal.

## Preservation at consequential boundaries

Chthonios [revision history](../../../../chthonios/docs/iac/how-to.md#keep-revision-history) supports [duration or count limits](../../../../chthonios/docs/iac/resource-reference.md#resourcelogpolicy). An example policy could require evidence for seven years while its source keeps only the latest hundred revisions. Revision 7 could disappear before the first scheduled archival review. A count limit alone cannot assure seven years of availability.

**Agreed.** Preservation is a commitment to continuing availability. Policy determines when it arises, what must remain available and for how long. Before committing a consequential decision, verify that the evidence it materially relies on has the required coverage. The [designated custodian](../../commitments-and-custody.md#standing-acceptance-and-custody) can meet the requirement through a dependable existing retention arrangement, a retained snapshot or an authorised verified extract. Archival is one way to fulfil that commitment.

| Occasion | Example policy requirement |
| --- | --- |
| Routine observation | Record the source reference and exact revision. |
| Deliberate recollection | Preserve evidence according to significance. |
| Contribution to class memory | Establish continuing availability for its intended use. |
| Endorsement of a lesson | Verify coverage of the material supporting evidence. |
| Consequential decision | Require sufficient assurance before commitment. |
| Operational pruning | Check outstanding requirements before removing the original. |

## Evidence sufficient for the purpose

The [extract test](../../../test/memory-read.test.ts#L355) recovers the word “reads” from a verified byte range. A reviewer can establish that the word appeared in the source. The word alone cannot establish which consumer read which field.

**Agreed.** Define the preservation requirement by what a future reviewer must be able to establish. The same extract can be sufficient for one purpose and inadequate for another.

| Purpose | Evidence a reviewer may need |
| --- | --- |
| Verify a quotation | Exact extract, source revision and provenance. |
| Verify a dependency | Relevant mapping, field definitions and namespace relationships. |
| Reconsider an interpretation | Supporting material, surrounding context and qualifications. |
| Reproduce an assessment | Evidence examined, criteria and applicable policy revisions. |
| Investigate a consequential decision | Material supporting and contrary evidence, determinations and authority for the decision. |

The evidence can form a subgraph of resources, Statements, definitions and relationships. A verified manifest can identify the exact revisions that belong together. Several manifests can share retained evidence within an authorised access boundary. Each use still needs its own [assessment of sufficiency](../../commitments-and-custody.md#what-memory-policy-governs).

The Curator assesses whether the evidence serves the stated purpose within its mandate. The designated custodian maintains its availability and integrity. A successful integrity check alone cannot establish that the retained context answers the reviewer’s question.

## Selecting the preserved subgraph

**Agreed.** Preservation policy defines the minimum evidence for a stated purpose. Deterministic traversal follows the required relationships. Rules can select resources by kind, RDF predicate, annotation, named graph or other supported selector. The contributor can identify additional material that influenced the work. The Curator assesses completeness and resolves exceptions within its mandate. The custodian verifies the resulting manifest and preserves the evidence it identifies.

For example, a dependency review might require the supporting Statements, cited evidence, mapping revision, field definitions and material counterexamples. The analyst can add a contractual qualification that explains why the alias applies only to one export. Preserve the distinction between what policy required and what the analyst added.

If a traversal or spending limit prevents completion, record the shortfall and the outstanding requirement. Exhausting the allowance cannot establish completeness.

## Distinct temporal perspectives

**Agreed.** A reviewer must be able to distinguish four perspectives on a determination. Each can have its own versioned manifest. Record whose work it describes, the time it concerns and when it was recorded. Manifests can share retained evidence within an authorised access boundary.

| Perspective | What a reviewer can establish |
| --- | --- |
| Evidence considered | What the analyst actually examined in reaching the determination. |
| Knowledge available | What the analyst could have discovered under its authority at the time. |
| Subsequent knowledge | What later investigations established and when. |
| Current assessment | Whether the determination remains defensible in light of what is known at the time of reassessment. |

Suppose an analyst makes a determination on Monday, another analyst discovers a material counterexample on Tuesday and the custodian completes preservation on Wednesday. Record Tuesday’s discovery as subsequent knowledge. The counterexample may also have been available on Monday. Establish that separately before including it in Monday’s available knowledge. Neither its availability nor its discovery on Tuesday establishes that the original analyst considered it.

## Shared historical coverage

**Agreed.** Policy sets the evidence of past availability required for each determination, proportionate to its significance. Several determinations can share a verifiable record of historical scope membership and effective access when the relevant scope, revisions and authorised views coincide. Each determination identifies which record applies to it.

| Significance | What policy requires |
| --- | --- |
| Routine observation | Scope and revision references. |
| Operational determination | Relevant coverage, retrieval criteria and limits. |
| Consequential determination | Verifiable historical membership and effective access. |
| Constitutional decision | Explicit assurance of required coverage before commitment. |

The [ResourceScope contract](../../../../chthonios/docs/iac/resource-scope-contract.md) rechecks current access on every page. Permissions can change without advancing the collection revision. Observation handles expire, and only a terminal page with the required coverage authority can establish complete or incomplete coverage. A fresh query cannot establish what Monday’s analyst could see. If historical coverage is unknown, record that uncertainty. Failure to recover a counterexample today cannot establish its absence on Monday.

Shared snapshots and incremental changes are one possible implementation. Preserve material content according to the [purpose of the review](#evidence-sufficient-for-the-purpose). A record of scope membership alone cannot recover the contents of Ledger revision 7.

## Policy-driven pruning

**Agreed.** The governing authority sets retention and disposition policy. A deterministic process identifies eligible material and executes authorised removal from operational memory. Routine cases can proceed without a model call.

The designated custodian verifies that each applicable preservation obligation will remain satisfied after removal. An unresolved obligation or inconclusive check blocks pruning of the affected item. Under [shared preservation](2026-12-16-memory-model.md#shared-preservation), retiring the Orders analyst must leave Ledger revision 7 available to other authorised holders who still depend on it.

The Curator judges ambiguous or significant cases within its mandate. It can initiate targeted reviews, identify obsolete knowledge, recommend consolidation and propose policy amendments. The governing authority resolves conflicts beyond the Curator’s delegated authority.

## Policy-governed disposition

**Agreed.** [Memory policy](../../commitments-and-custody.md#what-memory-policy-governs) governs retention and destruction independently. Expiry of the last retention obligation makes evidence eligible for disposition. Destruction requires its own authority.

Suppose two determinations share a retained copy of Ledger revision 7. One requires preservation for three years and the other for seven. The three-year obligation can end while the custodian continues to protect the shared copy. At seven years, check all applicable requirements again before acting.

| Condition | Disposition |
| --- | --- |
| Outstanding preservation obligation | Retain the evidence. |
| All preservation obligations expired | Evaluate the permitted dispositions. |
| Continuing historical significance | Refer to the Curator for assessment. Policy may provide for a permanent institutional archive. |
| Mandatory destruction requirement | Execute under the applicable authority. |
| Conflicting requirements | Escalate to the governing authority for resolution. |
| Authorised destruction completed | Keep only the evidence of disposition that policy permits. |

Where permitted, a reviewer can establish that evidence existed, why it was preserved and under whose authority it was destroyed. A gap in a citation alone cannot establish that destruction occurred.

## Destruction and derived knowledge

**Agreed.** Trace provenance to identify material affected by a destruction requirement. Assess each dependency under the governing policy. The Curator can coordinate the impact assessment and delegate specialist judgements within its mandate.

| Affected material | Treatment |
| --- | --- |
| Exact copy | Apply the destruction requirement to the copy. |
| Verbatim extract | Apply the requirement to the affected content. |
| Summary | Assess whether it discloses protected information. |
| Derived Claim | Reassess the evidential support that remains. |
| Generalised lesson | Retain where independently supported and permitted. |
| Historical determination | Preserve permitted history and record the evidence gap where authorised. |

In the [Ledger rehearsal](../../class-memory.md#follow-the-records), the report repeats mapping revision 7. If that revision must be destroyed, assess the report for disclosure. Repeating the mapping adds no independent support for the class lesson. The second analyst’s separate mapping remains a candidate source. A reviewer must still assess whether it supports the lesson’s full scope and whether policy permits retaining the lesson.

## Synchronous assurance with asynchronous fulfilment

**Agreed.** Before a consequential determination commits, establish coverage for every required item. If existing retention cannot guarantee availability, secure and verify the necessary authorised copy or extract first. At commitment, record the determination, obligation, evidence and accepted custody together.

The custodian can then archive, consolidate and periodically check integrity, availability and continuing sufficiency. Engage the Curator for judgements about sufficiency and exceptions. A missed notification must leave the obligation discoverable through reconciliation. Failures require remediation or escalation. Retention and destruction remain subject to their own disposition decisions.

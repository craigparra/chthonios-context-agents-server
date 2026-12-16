# Phase 3.3c — Bounded retrieval and attention

Working decisions · 16 December 2026 · [Approved design](../specs/2026-12-16-bounded-retrieval-design.md) · [Roadmap](../../architecture.md#memory-and-continuity) · [Formation and recovery](../../memory.md)

A month after the Ledger review, the architect’s plan arrives. The Secretariat owes a check against an earlier finding. A newly discovered exception could change the conclusion. What must reach the checker, what can it investigate for itself and what must it account for before acting?

## Three ways to recall

| Route | Responsibility |
| --- | --- |
| Mandatory context | The service deterministically identifies applicable obligations, constraints, directly relevant decisions and known material corrections. The committed duty remains discoverable even if a recollection is missing. |
| Deliberate recall | The agent uses its persona and skills to investigate within its mandate, access and remaining budget. |
| Delegated retrieval | The Librarian can be commissioned on demand for a substantial investigation. Its handover respects the recipient’s authority and context budget. The checker retains responsibility for its determination. |

Use independently versioned retrieval policies with bindings to classes, mandates or commissions. Follow explicit relationships from the commission, trigger and obligations to findings, evidence, challenges and revisions. Semantic search and ranking can enrich the remaining context. A low relevance score cannot waive a mandatory requirement. Preserve the applicable policy revisions so retrieval choices can be evaluated later.

## Discretionary recall

**Agreed.** Alongside mandatory context, retrieval policy lets the platform surface a small selection of potentially useful memories automatically (associative recall). The agent can investigate those leads or pursue its own questions through its skills (deliberate recall). It can commission the Librarian or another specialist for substantial research.

Each route has an explicit allowance. Record what the platform surfaced, what the agent pursued and what the agent identified as grounds for its judgement. These records let evaluators compare retrieval policies, including cases where a consequential memory came to light only later.

## Federated discovery

**Agreed.** Retrieval policy selects discovery sources and bounds each query and candidate set. Graph relationships, indexed properties, temporal relationships, semantic similarity and explicit associations can each supply candidates through a common contract. The agent server combines authorised candidates, reconciles duplicates and preserves their provenance before ranking. The same observation found by several routes remains one observation.

Structural recall continues when semantic discovery is disabled or unavailable. Chthonios currently offers [similar evidence for a Statement](../../../../chthonios-context-agents/docs/mcp.md) through the site's eval service. Semantic search over recollections themselves remains a separate capability to establish.

## Ranking associative recall

**Agreed.** Rank authorised discretionary candidates for relevance, then select a complementary set within the allowance. Retrieval policy can tune relevance and diversity independently. An auditor might seek counterexamples, an architect analogous designs and a historian continuity of provenance. Preserve the [reader’s safeguards](../../../src/memory/read.ts) for claims and their contrary evidence. Mandatory attention remains separate from ranking.

Use provenance to distinguish repeated accounts of one observation from independent corroboration. Fifty recollections tracing back to one Statement can offer different interpretations of that Statement. Their number alone supplies no additional independent observations.

## Progressive disclosure

**Agreed.** Retrieval policy selects the initial level. The agent can request more detail. An attention obligation can require it. Check current authority at each disclosure.

| Level | What the agent receives |
| --- | --- |
| Awareness | Subject, significance, reason for recall and a reference. |
| Synopsis | An attributed account with status, material qualifications and known disputes. |
| Inspection | Relevant claims, relationships, determinations and supporting evidence. |
| Source | Original material at the applicable revision, where available and authorised. |

A synopsis is a [governed interpretation](2026-12-16-memory-model.md) with its own attribution, provenance and curation status. Where reuse warrants the cost, prepare it during formation or later curation. Preserve which source revisions it describes. Record the level and revision actually [delivered](../../execution.md). Receiving a synopsis establishes no inspection of the underlying evidence.

## When a synopsis ages

**Agreed.** Preserve the original synopsis as a dated interpretation. Track the evidence revisions and [knowledge scopes](#keeping-a-decision-current) it depends on. A changed scope signals a need to check what changed. It does not establish that the interpretation was wrong.

For current retrieval, qualify the synopsis with authorised corrections, challenges and material changes. Prevent reliance on an outdated account where current assurance is required. For historical review, preserve what the original author could establish at the time. Apply the reader’s current access rights in either case.

Use significance, demand and curatorial policy to decide when to commission a fresh synopsis. A frequently recalled Ledger determination may warrant prompt revision. A rarely consulted historical account can wait until needed. Keep regeneration separate from the immediate check on whether the synopsis can support a decision.

## Recall allowances

**Agreed.** Retrieval policy protects capacity for mandatory attention, reconciliation and completing the determination. It caps automatic recall so unsolicited material cannot fill the working context. The agent can allocate the remaining discretionary capacity between its own investigation and commissioned research within its mandate. Account for context space, expenditure, time and actions separately.

The commissioning authority controls the overall limits. If the Secretariat discovers a dependency that needs more investigation than it can fund, it can report the shortfall as a finding, explain the additional work and request more resources or a revised commission. Further expenditure requires authority. The outstanding obligation remains visible.

## Cooperative working memory

**Agreed.** The platform enforces capacity and keeps the commission, applicable constraints and outstanding attention obligations visible across windows. The agent chooses which working material to retain and which to release. Releasing content frees space in the window. The agent can request it again by reference, subject to current authority and availability.

The agent can carry private working notes between windows, including provisional conclusions, uncertainties and references. It can discard an abandoned hypothesis. Recording a working note does not automatically create a durable memory. Material worth remembering can enter the [3.3b formation process](../../memory.md). Private notes stay with their owner.

## Ownership and continuity of working notes

**Agreed.** The agent instance owns its private notes and organises them by commission or investigation. An authorised replacement worker acting for the same instance can recover them when the investigation resumes. Related commissions can reuse relevant notes where policy and current access permit. A successor agent gains no access simply by belonging to the same class.

Closing an investigation makes its notes eligible for housekeeping. The same rules apply to temporary agents during their lifetime. At retirement, account for outstanding work through disposal, preservation or authorised handover as appropriate. Any open obligation still requires its own [disposition](../../commitments-and-custody.md).

## When the material exceeds the window

Retrieval policy establishes attention obligations under the [commitment framework](../../commitments-and-custody.md). It specifies both the attention required and the evidence needed to demonstrate fulfilment.

| Required attention | What the participant owes |
| --- | --- |
| Awareness | Know the material exists and why it matters. |
| Inspection | Examine the relevant content at the applicable revision. |
| Consideration | Account for the material in the resulting judgement or determination. |

Assurance can require confirmed delivery, an attributable acknowledgement and disposition, a justification with supporting references, or independent assessment. A delivery record alone establishes receipt. It cannot establish comprehension. Keep a contestable justification distinct from the assessment of whether it satisfies the requirement.

Progressive disclosure can span turns, windows, workers and authorised delegations. Outstanding obligations can outlive an attempt or commission. Report a shortfall if the required work cannot fit. Further work needs authority and resources. Keep the records of what was offered, delivered, cited and assessed separately.

## When knowledge changes

Establish requirements at commencement, re-evaluate them on qualifying material changes and reconcile them against authoritative records at consequential decision boundaries. Best-effort notifications can be lost. A historical reproduction uses its specified evidence revisions. A current approval can require reconciliation against newer knowledge. Preserve the temporal basis of each decision.

Assess significance separately from the response required for each commission. The same Billing alias exception could invalidate a cross-programme analysis yet only inform an Orders check.

| Policy response | Effect on execution |
| --- | --- |
| Inform | Make the change available for deliberate recall. |
| Notify | Bring it to the agent’s attention at the next supervised turn. |
| Reconsider | Require examination before further substantive work proceeds. |
| Suspend | Pause pending investigation, clarification or renewed authority. |
| Invalidate | End the attempt because its assumptions or authority no longer hold. |

## Decision boundaries

The [supervised executor](../../../src/execution/execute.ts) can receive an answer immediately after a model call. There may be no next turn. [Finishing an attempt](../../execution.md#run-ledger-offline) records a finding. A separate decision controls the commission outcome.

Policy identifies each consequential operation and the attention obligations that must be satisfied before it can take effect. For example, the Secretariat may retain a dated provisional finding while a counterexample remains unresolved. A recommendation could require consideration of that counterexample. Approval of the plan could require reconciliation and an independent assessment. The service committing each operation enforces the applicable conditions.

## Keeping a decision current

For a decision requiring current knowledge, policy identifies the knowledge scopes on which it depends. Reconciliation records the scope definitions and revisions against which the requirements were checked. The service must check those revisions atomically with the consequential operation. A relevant change committed after reconciliation must prevent stale approval even if the notification arrives late or never arrives. Reconcile the affected scope before trying again.

For Ledger, a new counterexample can matter without changing any resource already examined. An unrelated Billing change need not disturb the review. Record exact source revisions as evidence of what the checker examined. Scope revisions also cover changes in the collection, including new members.

**Implementation boundary.** Chthonios already has [resource selectors](../../../../chthonios/api-iac/src/main/java/org/chthonios/iac/model/core/ResourceSelectors.java) and [per-resource optimistic locking](../../../../chthonios/api-iac/src/main/java/org/chthonios/iac/service/repository/DatabaseResourceRepository.java). The proposed atomic scope check is additional main-server work. Publication and delivery remain best effort. The agent-server prototype can exercise the contract with a controlled service.

## Named resource scopes

**Agreed.** Chthonios IAC owns the general scope mechanism. Use `ResourceScope` as the working name. A scope has a reusable definition, indexed membership and a server-maintained revision. Many policies and commissions can depend on the same scope. Context-specific concepts such as a Ledger dependency enter through the selectors and data. The core mechanism needs no knowledge of the context ontology.

Match by API group and version, kind, namespace, labels, annotations and indexed fields. Consider both the previous and resulting state of a mutation. A move can affect two scopes. Removing a matching label can change a decision even when the resource no longer matches the selector. Look up candidate scopes through indexes so the write path can avoid scanning active commissions.

**Representation remains open.** A built-in kind or a core CustomResourceDefinition could carry the declaration. Keep the definition revision distinct from the revision of the collection it describes. Updating collection state needs to participate in the transaction that changes a member, including when publication is disabled. An asynchronous listener alone cannot protect a concurrent approval.

**Existing machinery.** The [resource registry](../../../../chthonios/api-iac/src/main/java/org/chthonios/iac/service/ResourceRegistry.java) supports registered controllers and dynamic chains for CRDs. [ResourceIndexPolicy](../../../../chthonios/docs/iac/resource-reference.md#resourceindexpolicy) makes selected values queryable in storage. The existing post-fetch selectors alone cannot establish complete membership from one query page.

## Selection and change sensitivity

**Agreed.** Selection determines which resources belong to a scope. Sensitivity determines which mutations to continuing members advance the scope revision. Membership changes always advance it. By default every mutation to a member advances it. A definition can explicitly narrow sensitivity to selected fields or annotations.

For example, a dependency scope might track the subject, predicate and object of member Statements. A quality scope might track evaluation scores. If an update removes the label that selected a Statement, the first scope advances even if the triple itself is unchanged.

**A change can arrive as a separate resource.** The [Ledger example](../../../../chthonios-context/memory/examples/README.md) gives a claim its own status Statement. In a refutation the claim is the object of a new Statement. The claim can stay byte-for-byte unchanged. Sensitivity on the claim alone cannot detect either case. The service must also cover the relevant relationships. Membership confers no authority to disclose a protected claim or link.

## Composing scopes

**Agreed.** A scope can select members directly, follow an indexed resource reference to a member of another scope, or combine named scopes by union, intersection and exclusion. Require acyclic dependencies and bounded evaluation. The server maintains the dependency indexes and propagates affected membership and revision changes in the transaction that commits the mutation.

| Example scope | Membership rule |
| --- | --- |
| `ledger-dependencies` | Select the Statements describing Ledger dependencies. |
| `ledger-refutations` | Select Statements with predicate `eval:refutes` whose object belongs to `ledger-dependencies`. |
| `ledger-statuses` | Select Statements with predicate `context:status` whose subject belongs to `ledger-dependencies`. |

If an existing claim enters the dependency scope, an earlier refutation of that claim can enter the refutation scope in the same transaction. The refutation itself need not be edited. The reference fields and predicate values come from the scope definition. IAC applies the same membership operations to any qualified resource reference.

## Delegated assurance across access boundaries

**Agreed.** Decision policy can require assurance about evidence the deciding agent may never see. In the [private challenge example](../../../../chthonios-context/memory/examples/README.md#3-private-responseyaml), the Secretariat assesses the Ledger plan using the knowledge it may access. A separately authorised reviewer assesses confidential objections under its own mandate. The decision authority requires both determinations before approval.

Where the existence of an objection is itself confidential, require the restricted review routinely, including when there is no objection. Protect the reviewer’s evidence, reasons and the revision of the restricted scope. Disclose only the result permitted for the recipient and purpose. An observable revision, a revealing rejection reason or a change in which review is requested can disclose private activity. The [retrieval tests](../../../test/memory-read.test.ts) already exercise related protections for links.

The [commitment vocabulary](../../../../chthonios-context/commitment/index.md#read-the-records) distinguishes a reviewer’s Determination from a Decision that relies on it. Keep the full determination in its authorised setting. The decision authority must establish that it covers the proposal and applicable criterion and is current for the required temporal basis. Missing assurance cannot establish satisfaction. The vocabulary distinguishes insufficient evidence from disputed findings. Preserve that distinction in the protected record even where the recipient may learn only that approval is pending.

## Rehearsal participants

**Agreed.** Exercise both the Secretariat and the Librarian through real supervised workers with scripted providers. The Secretariat commissions a bounded investigation, recovers its private notes and considers the Librarian’s attributed finding before making its own determination. Supply protected reviewer records through the controlled service. Defer active independent reviewers and automated curation.

## Parallel delivery

**Agreed.** Chthonios owns the [ResourceScope design](../../../../chthonios/docs/superpowers/notes/2026-12-16-resource-scope.md). For 3.3c, run real supervised workers against a controlled service that implements the agreed contract. Repeat the same scenario against live Chthonios when the capability is available.

While the Secretariat prepares to approve the Orders plan, commit a Ledger counterexample and deliberately drop its notification. The conditional approval must fail because the relevant scope advanced. The Secretariat then recalls the new evidence, reconsiders the plan and submits a revised determination. A change confined to Billing should leave the Ledger approval eligible to proceed.

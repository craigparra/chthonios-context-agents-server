# Phase 3.3c — Bounded retrieval and attention

Working decisions · 16 December 2026 · [Roadmap](../../architecture.md#memory-and-continuity) · [Formation and recovery](../../memory.md)

A month after the Ledger review, the architect’s plan arrives. The Secretariat owes a check against an earlier finding. A newly discovered exception could change the conclusion. What must reach the checker, what can it investigate for itself and what must it account for before acting?

## Three ways to recall

| Route | Responsibility |
| --- | --- |
| Mandatory context | The service deterministically identifies applicable obligations, constraints, directly relevant decisions and known material corrections. The committed duty remains discoverable even if a recollection is missing. |
| Deliberate recall | The agent uses its persona and skills to investigate within its mandate, access and remaining budget. |
| Delegated retrieval | The Librarian can be commissioned on demand for a substantial investigation. Its handover respects the recipient’s authority and context budget. The checker retains responsibility for its determination. |

Use independently versioned retrieval policies with bindings to classes, mandates or commissions. Follow explicit relationships from the commission, trigger and obligations to findings, evidence, challenges and revisions. Semantic search and ranking can enrich the remaining context. A low relevance score cannot waive a mandatory requirement. Preserve the applicable policy revisions so retrieval choices can be evaluated later.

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

## Boundary to resolve

The [supervised executor](../../../src/execution/execute.ts) can receive an answer immediately after a model call. There may be no next turn. [Finishing an attempt](../../execution.md#run-ledger-offline) records a finding. A separate decision controls the commission outcome.

If a counterexample arrives during that last call, which actions must wait for reconsideration? For example, can the system retain the returned analysis as a dated draft while withholding approval of the plan? The answer determines where the service must enforce attention obligations even after a missed notification.

# Phase 3.3d — Class memory

Working decisions · 17 December 2026 · [Roadmap](../../architecture.md#memory-and-continuity) · [Class and instance graphs](../../identity-and-lifecycle.md) · [Original sharing proposal](../../../../chthonios-context-agents/docs/superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#class-memory)

An Orders analyst traces an alias and finds an indirect Ledger reader. A second analyst succeeds with the same technique. A third finds a false match because two namespaces reuse the alias. After all three retire, what can a new analyst learn, and on whose authority?

## Contribution and endorsement

**Agreed.** An instance can deliberately contribute an observation. Policy can also authorise automatic contributions. Keep the contribution, the judgement about its significance and the authority to rely on it separately attributable. A class can accumulate experience while its approved behaviour stays the same.

| Record | What it establishes | Example |
| --- | --- | --- |
| Contribution | What an identified participant observed in particular circumstances. | Tracing an alias revealed a Ledger reader in mapping revision 7. |
| Candidate lesson | A proposed generalisation drawn from one or more observations. | Following aliases may reveal indirect dependencies. |
| Assessment | An evaluation of the lesson, its supporting evidence and its limits. | Check whether the two successes came from independent observations. |
| Endorsement | An authorised determination of suitability for specified uses. | Use alias matches to identify leads for investigation. |
| Challenge | A reason or evidence for questioning applicability. | Two namespaces reuse the alias for different fields. |

The examples illustrate distinct records. A challenge can arrive after endorsement. Preserve the earlier account, the counterexample and the evidence behind each. Repeating a contribution does not multiply its independent support.

The Curator can identify patterns, commission investigations and propose lessons within its mandate. Endorsement requires appropriate authority. A new instance can investigate permitted candidate or disputed lessons. Retrieval policy governs which endorsed lessons it routinely receives. Changes to skills, personas and class definitions require their own decisions.

## Sharing across programmes

The [3.3c disclosure rule](../specs/2026-12-16-bounded-retrieval-design.md#commissioning-the-librarian) retains restrictions on derived text. Membership of the same class grants no access to another instance’s private notes.

**Agreed.** Endorsement and disclosure are separate powers. Endorsement establishes which uses a lesson is suitable for. A disclosure decision authorises sharing a specific generalisation with a defined audience for a stated purpose. The Curator’s mandate may confer either power, both or neither.

For example, a Billing analyst could receive this lesson from a confidential Orders investigation.

> When tracing dependencies through aliases, check the originating and consuming namespaces before accepting a match.

| Record | Who can see it in this example |
| --- | --- |
| Original observation and evidence | Authorised Orders participants |
| Assessment, disclosure decision and links to the evidence | Authorised reviewers |
| Approved wording and conditions of use | Eligible members of the analyst class, including the Billing analyst |

The Billing analyst can rely on the lesson within its endorsed conditions. The protected links allow authorised reviewers to investigate a challenge or reassess the lesson later. Apply the [delegated assurance rules](2026-12-16-bounded-retrieval.md#delegated-assurance-across-access-boundaries) when even the existence of a challenge is confidential.

Paraphrasing alone cannot release restricted information. If disclosure cannot be authorised, the Curator can commission an independent investigation using evidence available to the intended audience. That investigation establishes its own evidential basis.

## Impact on completed work

**Agreed.** When a material challenge arises, follow indexed relationships from the exact lesson revision to the instances, findings and decisions that used it. Distinguish encountering a lesson, investigating it and relying on it. Assess the significance of the challenge for each use under the applicable policy. Preserve the original decision, its justification and the evidence available at the time.

For example, a Billing analyst may have used an alias match to locate a candidate dependency and then verified it against an independent contract. Another analyst may have accepted the match as decisive. An exception to the matching technique can have different consequences for these two findings.

Where policy requires reassessment, record a review obligation and route the work to the responsible party or an authorised successor. Apply the [standing acceptance and custody rules](../../commitments-and-custody.md#standing-acceptance-and-custody) if the original analyst has retired. Preserving evidence alone confers no authority to revise a decision. Keep protected reasons and evidence within their authorised scope.

## How a lesson influenced the work

**Agreed.** Attribute each account of use to its source. Keep the platform’s observations, the agent’s declarations and an independent reviewer’s assessments distinct, even when they disagree. Link each account to the exact lesson revision and the work it concerns. Policy can require an explicit account of reliance before a consequential decision.

| Relationship | What the account records |
| --- | --- |
| Encountered | The lesson entered the agent’s context. An offer alone leaves delivery unconfirmed. |
| Investigated | The agent examined the lesson or its evidence. |
| Applied | The agent used the lesson as a method or heuristic. |
| Relied upon | The agent identified the lesson as material to a conclusion or decision. |
| Rejected | The agent considered the lesson and explained why it did not apply. |
| Challenged | The agent identified evidence calling the lesson into question. |

An analyst can apply the alias technique to find a contract, cite the contract as evidence and reject the technique as a sufficient basis for confirming the dependency. Record these uses together where appropriate. Keep the [3.3c distinction between delivery and consideration](2026-12-16-bounded-retrieval.md#when-the-material-exceeds-the-window). A delivery record alone cannot establish reliance, and the absence of a citation leaves open whether the lesson guided the investigation.

## Conditional continuity across revisions and classes

**Agreed.** Keep the [class graph](../../identity-and-lifecycle.md) attached to the stable class identity. Preserve the class and persona revisions that produced each contribution. Describe the conditions for applying a lesson independently of its origin. An endorsement records the uses and conditions it covers.

When a class changes, compare the new operating conditions with the conditions of each affected endorsement. The platform can resolve straightforward cases deterministically. Ambiguous or consequential changes create review obligations for the Curator or another authorised assessor.

| Change | Effect on an existing lesson |
| --- | --- |
| Larger execution budget | A technique independent of the budget remains applicable. |
| Different default model | Reassess techniques that depend on the earlier model. |
| Revised research skill | Check lessons that depend on the skill’s previous behaviour. |
| Changed evidence requirements | Reassess whether the lesson still supports the affected conclusions. |
| Broader mandate | Keep the original scope until an authorised assessment covers the additional uses. |

A lesson can apply across class revisions, personas and agent classes. Check the proposed use against the endorsement and the recipient’s [disclosure authority](#sharing-across-programmes) separately. For example, an architect may be authorised to use an analyst’s alias technique to identify dependencies worth investigating. That use alone cannot establish a confirmed dependency.

## One lesson, several adoptions

**Agreed.** Give the lesson its own identity, revision history, provenance and stewardship. Use Statements to relate it to contributions, evidence, assessments, other lessons and the classes that use it. Each class records its own adoption in its memory graph, including the intended use, conditions, endorsement, assessments and subsequent experience. A class can both contribute to a lesson and adopt it.

| Adopting class | Use of the alias lesson |
| --- | --- |
| Dependency analyst | Find indirect readers of a field. |
| Architect | Identify changes that may affect downstream systems. |
| Auditor | Check a dependency report for omissions. |

A revision to the shared lesson can trigger reassessment across all adopting classes. A restriction specific to architectural impact analysis can affect the architect’s adoption alone. Preserve the exact lesson revision and applicable adoption behind each recorded use.

The lesson can outlive its originating class. Preserve attribution to the original contributors and account for continuing stewardship under the [custody arrangements](../../commitments-and-custody.md#standing-acceptance-and-custody). Adoption alone grants no access to the originating class’s private records.

## Distributed stewardship

**Agreed.** The Curator coordinates stewardship. Each responsibility can be delegated independently. One participant may hold several roles where expressly authorised.

| Role | Responsibility |
| --- | --- |
| Contributor | Provide an attributable account of the original observation and its supporting evidence. |
| Designated custodian | Preserve the lesson and its evidence, maintain their integrity and keep them available to authorised participants. |
| Curator | Coordinate quality review, reconcile duplicates, investigate challenges and arrange reassessment. |
| Domain specialist | Assess the substantive validity and limits of the lesson within a particular domain. |
| Adopting authority | Decide whether the lesson remains suitable for each intended use in its class or programme. |

For example, when two namespaces reuse an alias, the Curator can commission a specialist to investigate the false match, coordinate any revision and identify affected adoptions. The custodian preserves the original evidence throughout. Each adopting authority decides whether its use can continue and under what conditions. The [disclosure rules](#sharing-across-programmes) apply throughout the review.

## Lesson revisions and evolving evidence

**Agreed.** Create a new lesson revision when its meaning or conditions of applicability change. Evidence, challenges, endorsements and class adoptions can evolve independently. For each consequential use, preserve the exact lesson revision, applicable adoption and evidence revisions that informed the decision.

| Change | What to record |
| --- | --- |
| A second analyst independently confirms the alias technique. | Link the supporting observation to the existing lesson revision. |
| Two namespaces reuse an alias for different fields. | Record a challenge and assess its impact on current and previous uses. |
| The lesson now requires namespace verification. | Issue a new lesson revision with the narrower conditions. |
| An authority changes the uses it endorses. | Record a new endorsement decision. |
| The architect class changes how it uses the technique. | Revise that class’s adoption. |

A material challenge can suspend authorised reliance on revision 3 before anyone formulates revision 4. Apply the [3.3c reconciliation rules](2026-12-16-bounded-retrieval.md#keeping-a-decision-current) at consequential decision boundaries. A change to a relevant `ResourceScope` signals that the agent must check what changed. The outcome of that check determines whether the change matters for the proposed use.

## A general lesson vocabulary

**Agreed.** Give lessons an independent vocabulary in `chthonios-context`. A lesson can draw on the work of people, agents and automated processes. Its identity and revision history can survive the retirement of every contributing class. A recollection records who retained the lesson. An adoption records how a class or programme uses it.

## When a Statement needs a Claim

**Agreed.** A Claim is a conceptual extension of a Statement. Use a Statement directly for an ordinary assertion. Give the proposition its own identity as a Claim when it needs independent assessment, governance or a history across sources. The [memory vocabulary design](../../../../chthonios-context/docs/superpowers/specs/2026-12-16-memory-vocabulary-design.md#disagreement-and-correction) already supports attribution, evidence and curation status for individual Statements.

For example, Orders and Billing can each assert that Ledger consumes Orders data. Each Statement keeps its own graph, provenance, evidence and status. A reviewer can bring both together under one Claim to assess the proposition, trace challenges and record how the assessment changes over time. The reviewer still needs to check whether the two sources relied on the same evidence.

This distinction leaves the schema representation open. Ordinary Statements need no companion Claim.

## A lesson as a synthesis

**Agreed.** A Lesson brings together Claims, observations, interpretations and qualifications to express practical guidance. It has its own meaning and conditions of applicability. Each underlying Claim remains independently assessable and open to challenge. Use [Statements directly](#when-a-statement-needs-a-claim) where they suffice.

For example, tracing aliases can reveal indirect dependencies. Different namespaces can reuse an alias, and checking the namespaces can reduce false matches. Together these findings suggest a lesson.

> When tracing indirect dependencies through aliases, verify namespace compatibility before accepting a match.

A reviewer can challenge the effectiveness of the namespace check while accepting that aliases reveal useful leads. Assess what the challenge means for the guidance and each affected use under the [lesson revision rules](#lesson-revisions-and-evolving-evidence).

## How binding is an adoption?

**Agreed.** Each adoption specifies how strongly the lesson binds the adopting class or programme for a particular use. The same namespace check can be recommended for architects, presumptive for dependency analysts and mandatory for auditors conducting a particular certification.

| Level | Effect |
| --- | --- |
| Informative | Make the lesson available through ordinary recall. |
| Recommended | Give the lesson priority when surfacing relevant guidance. |
| Required consideration | Require the agent to consider the lesson and record its disposition. The agent can decide against applying it. |
| Presumptive | Apply the guidance by default. A departure requires justification. |
| Mandatory | Follow the governing policy. A departure requires an authorised exception. |

Only an authority empowered to impose the obligation can make compliance mandatory. Learning or endorsing a lesson alone grants no such power. Apply the [3.3c attention and evidence rules](../specs/2026-12-16-bounded-retrieval-design.md#attention-and-conditional-decisions) to the operation concerned. For example, an auditor can show that they considered the namespace check by recording their assessment. To show compliance, they must demonstrate that they performed the required check or obtained an authorised exception.

## Policy-governed succession

**Agreed.** The adopting authority sets the conditions under which a later lesson revision can replace the one adopted for a particular use. It can delegate specified succession decisions to the Curator within defined limits. Authority to improve a lesson alone confers no power to change an obligation.

| Change | Example response under an adoption policy |
| --- | --- |
| Clarification or additional examples within the existing conditions | Allow automatic succession if a new revision is issued. |
| Narrower applicability | Reassess the affected uses. |
| Additional mandatory procedure | Require explicit approval by the empowered authority. |
| Material challenge | Suspend affected reliance pending assessment. |
| Withdrawal | Initiate review and seek a replacement. |

For example, an auditor starts under revision 3. Revision 4 introduces an additional check that requires explicit approval under the certification policy. Publishing revision 4 alone leaves that check unapproved. Before certification, apply the [rules for work in progress](2026-12-16-bounded-retrieval.md#when-knowledge-changes) to establish which requirements now apply and whether reliance on revision 3 remains authorised. Preserve the exact adoption and lesson revision behind each earlier decision.

## Obligations and alternative methods

**Agreed.** Suspending reliance on a lesson leaves the underlying obligation in force. The governing policy determines whether an alternative method is already authorised, requires independent assessment or needs an explicit exception. If the policy also mandates a particular procedure, any departure must satisfy its exception rules.

For example, an auditor must establish dependency integrity before certification. A challenge shows that matching namespaces alone cannot establish it. The auditor can propose tracing the dependency through its authoritative contract. Check the authority to use that method and [assess whether the evidence satisfies the original requirement](../../commitments-and-custody.md#what-each-domain-answers). Permission to try the method alone cannot establish dependency integrity.

If no acceptable method establishes integrity, keep the obligation outstanding and block certification. Unrelated work can continue under its own [decision rules](2026-12-16-bounded-retrieval.md#decision-boundaries).

## Scope of the Ledger rehearsal

**Agreed.** Phase 3.3d follows one lesson from an analyst’s experience through institutional use and correction. Extend the [Ledger rehearsal](../../retrieval.md) with supervised workers and a controlled service. Develop the general lesson vocabulary alongside this work in `chthonios-context`.

1. An analyst traces an alias and discovers an indirect Ledger dependency.
2. The analyst contributes the observation and retires. Its private working notes stay in its instance graph.
3. A second analyst independently corroborates the technique. Repeating the first observation would supply no independent evidence.
4. The Curator synthesises a candidate lesson from the contributions.
5. Authorised participants assess and endorse the lesson and record its adoption for a specified use.
6. A newly appointed analyst retrieves the permitted lesson through class memory and applies it. Record the adoption and lesson revision that informed the work.
7. A counterexample shows that two namespaces can reuse the same alias.
8. Trace the affected reliance and reassess the relevant uses. Preserve the original findings and their basis.
9. The obligation to establish dependency integrity survives. An authorised alternative method supplies evidence that satisfies it.
10. A revised lesson becomes available under the adopting authority’s succession policy.

Keep comprehensive archival operations in [3.3e and live integration and scale testing in 3.3f](../../architecture.md#memory-and-continuity).

## Rehearsal participants

**Agreed.** Run the original, corroborating and subsequent analysts as three temporary appointments of the same class. Run the Curator as a standing agent. Each acts through supervised workers with scripted model providers. The Curator examines the contributions, proposes the lesson, identifies affected adoptions and coordinates revision after the challenge.

The controlled service supplies attributable specialist assessments and adoption decisions. Use the existing custody arrangements and Secretariat commitment and assurance mechanisms. General commissioning remains in 3.5.

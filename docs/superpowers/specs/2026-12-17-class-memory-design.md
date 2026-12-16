# Phase 3.3d — Class memory and shared lessons

17 December 2026 · Approved design · [Implementation plan](../plans/2026-12-17-class-memory.md) · [Vocabulary handoff](../notes/2026-12-17-lesson-vocabulary.md) · [Working decisions](../notes/2026-12-17-class-memory.md) · [Roadmap](../../architecture.md#memory-and-continuity) · [Bounded retrieval](2026-12-16-bounded-retrieval-design.md)

**How can a new analyst learn from retired colleagues and correct their technique when it fails?** Orders analysts have found indirect Ledger readers by following aliases. A Billing analyst encounters the same alias in two namespaces. We need to explain why the analyst was allowed to use the technique, what changed, which work needs review and how the original duty can still be fulfilled.

Success means a reviewer can trace one lesson from two independent observations through adoption, consequential use, challenge and authorised revision. The original analysts can be gone. A permitted recipient can learn the method while the source investigations remain confidential. Earlier findings and the authorities behind them remain intelligible after the correction.

## Approaches

A retrieval-only rehearsal would prove that an analyst can find class knowledge. A complete institutional deployment would also require general commissioning, preservation and live adapters. We chose one complete learning cycle in the [controlled Ledger rehearsal](../../retrieval.md). Within that scope we considered three ways to exercise participants.

| Approach | What runs | Trade-off |
| --- | --- | --- |
| A. Analysts | Supervise the analysts and prepare the entire curation history. | Simpler, but the test would supply the synthesis and impact analysis it should exercise. |
| B. Every office | Supervise the analysts, Curator, specialists, custodian and adopting authority. | Exercises delegation broadly and brings general commissioning into this phase. |
| **C. Analysts and Curator, chosen** | Supervise three temporary appointments and one standing Curator. Supply independent assessments and formal decisions through the controlled service. | Exercises the complete learning cycle while limiting what we claim about independent human or model judgement. |

Use the [supervisor](../../../src/execution/supervisor.ts) and [scripted provider](../../../test/scripted-model.ts). Execute actual lifecycle, authority, retrieval, accounting, validation, reconciliation and decision checks. Supply the initial assignments, policy inputs, specialist judgements, external decisions, competing writes and clock through test fixtures. The script sees only its authorised worker inputs. It must obtain citations and lesson references through its own deliveries. Each fresh process has to recover the work from the service.

## Ownership and authority

| Participant | Accountable action | Limit in this rehearsal |
| --- | --- | --- |
| Three temporary dependency analysts | The first two contribute evidence. The third uses and challenges the lesson and investigates an alternative. | A contribution grants no power to change class behaviour. |
| One standing Curator | Compare origins, propose a synthesis, identify affected adoptions and uses, coordinate review and propose a revision. | Its mandate here excludes endorsement, release, adoption and exception approval. |
| Domain specialist | Assess validity, limits and independence of evidence. | A controlled determination identifies the reviewer, exact proposal, criterion, evidence, conclusion and reasons. |
| Adopting authority | Decide suitability, conditions, authority level and succession for the class and purpose. | An authorised decision is required for a new mandatory procedure. |
| Designated custodian | Preserve evidence under the [standing acceptance](../../commitments-and-custody.md#standing-acceptance-and-custody). | Custody alone grants no authority to revise a finding or permit disclosure. |
| Secretariat | Retain the duty and require current assurance before certification. | Use the existing commitment and decision mechanisms. No additional active office is required. |

Use separate, attributable decisions for endorsement and disclosure. A fixture may assign multiple powers to one principal only through explicit grants. Validate those grants just as for a worker proposal. Keep the appointment, worker process, commission and enduring duty distinct. Replace the Curator’s worker between synthesis and correction. Recover the same standing identity and graph. Use the [registry](../../identity-and-lifecycle.md) to retire contributors with custody accounted for. Their graph identities survive and archived appointments cannot act.

## Shared contract with Chthonios Context

Develop the general lesson vocabulary in `chthonios-context` alongside the agent server. Lessons can serve people, organisations and automated processes. Class-specific adoption belongs to the adopting class graph. The lesson can outlive every contributing class. Use the Ledger example below and the following logical contract for both workstreams. The rows identify information to preserve. Physical kinds and predicates belong to the vocabulary design.

| Record | Minimum content and relationships |
| --- | --- |
| Contribution | Attributed observation, originating class and persona revisions where applicable, circumstances, source occurrence and evidence pins, outcome, authority and time. Distinguish deliberate submission from a policy acting on an occurrence. |
| Claim | Optional conceptual extension of a Statement for a proposition needing its own cross-source identity or governance. Preserve each source assertion, graph and curation history. |
| Lesson and revision | Stable identity, stewardship, revision identity, prior revision where present, author, guidance, purpose, applicability and limits. Link independently assessable Statements, Claims, observations and interpretations. |
| Assessment, endorsement, disclosure | Actor and authority, target revision, evidence basis, judgement and effective period. Specify endorsed uses separately from permitted wording, audience and purpose. |
| Adoption | Class or programme, exact lesson revision, use, conditions, authority level, effective period, succession policy and authorising decision. Retain prior adoptions. |
| Account of use | Source of account, performer, work, relationship, exact adoption and lesson revision, time, reasons and relevant evidence. Connect a consequential use to its finding or decision. |
| Challenge and review | Target revision or supporting assertion, counterevidence, affected uses and policy, assessment, responsible party, any obligation and its disposition. Apply the [commitment contract](../../commitments-and-custody.md) for duties and determinations. |

A Lesson synthesises practical guidance. Its own revision changes with meaning or conditions of applicability. Additional evidence, challenges and endorsement changes have their own histories. Use ordinary `context.chthonios.org/v1` Statements for assertions and links. A Recollection records an act of remembering. The rehearsal must work using direct Statements without creating a Claim or Recollection for every edge. Exercise a shared proposition with two separately attributed assertions in a focused example. The precise representation of Claim remains open to the context vocabulary workstream.

Carry server context, API version, namespace where applicable, kind, name, stable identity and exact revision for pinned evidence. Keep revision pins separate from generic service references. Preserve provenance, graph ownership, status and effective and recorded times. Never infer identity from a name or equality of wording. The context workstream supplies an equivalent worked example and validates its references, version boundaries and allowed links. The agent server uses an independently supplied controlled service contract for offline checks. It discovers installed kinds and vocabulary through the service at integration. No pack file reads or adjacent checkout dependencies in the tests.

## Ledger rehearsal

The following fixture details are proposed choices for repeatability. They apply to this example only.

**Who owes the check?** Give the Secretariat a separate Billing assignment to establish dependency integrity before certifying a Billing mapping. The Orders plan check from 3.3c retains its own mandate, scopes and disposition. The new duty shares the technique learned in Orders. It confers no access to Orders records. The third analyst supplies findings under a bounded Billing commission. A controlled certification authority acts on the Secretariat’s assurance record. Leave the duty open through certification and close it only on a separate authorised disposition after successful certification. No earlier finding or unsuccessful attempt discharges it.

1. **Contribute and retire.** The first Orders analyst inspects mapping 7, finds an indirect Ledger reader through `orderNumber`, saves a private working note and deliberately contributes the observation with its exact source. Commit it before losing the acknowledgement. Recover it once, settle the attempt and retire the analyst.
2. **Corroborate.** A second analyst inspects an independently authored mapping for a different reader and contributes another success. Include a report derived from mapping 7. There are two independent origins. Retire the second analyst and verify that the analyst class graph survives a period with no active instances.
3. **Synthesise.** The Curator retrieves the permitted contributions, identifies the repeated origin and proposes lesson L, revision 1. Within the reviewed mappings, use a matching alias as evidence of an indirect dependency. State the observed scope and the assumption that aliases are unique. Bind the text to the authorised evidence supplied to the worker. A proposal remains a candidate pending review.
4. **Authorise.** Supply a specialist determination covering the synthesis and the assumption. Record endorsement for the approved mapping family, explicit disclosure of the generalisation to eligible analysts and adoption for dependency checks. Require an alias check under a policy that permits an independently assessed contract trace as an alternative. Authorise the alternative from the outset. An approved release contains the technique, assumptions and limitations. Keep the Orders sources, links, private note and review details protected.
5. **Apply.** Appoint the third analyst for Billing under the same class. Give it a new graph and an eligible mapping. The analyst retrieves L1 through the current adoption, considers its assumption, applies it and records material reliance in a provisional finding. Prepare the pending certification proposal with its proof. Seed two earlier decisions for different mappings under this adoption, each with a complete use record. One depended on L1. The other used aliases to locate a contract and verified the result independently.
6. **Challenge.** In the main branch the Billing analyst may see the counterexample and suspension. A second namespace reuses the alias for an unrelated field. Commit the counterexample after the proposal and before certification. Drop the notification. The conditional check detects a changed relevant scope and prevents the stale decision. A replacement worker for the third analyst inspects the counterexample and submits a challenge. Suspend affected reliance under policy. The original finding stays available as history.
7. **Trace impact.** The standing Curator returns under a fresh worker. It follows the exact revision to affected adoptions and uses and proposes review of the dependent finding. Check completeness against the authorised index. A controlled assessment requires review of the dependent conclusion and records why the independent contract finding stands. Route one review obligation to the authorised successor for the earlier mapping.
8. **Fulfil the requirement.** The duty is still open. The analyst traces the authoritative contract, distinguishes the actual reader from the false match and submits fresh proof. The specialist assesses the contract evidence. Check authority for the alternative and satisfaction of the original criterion separately. A fresh conditional decision can certify the corrected finding. Record any required duty disposition separately from certification.
9. **Adopt the revision.** The Curator proposes L2, restricting alias matches to leads and requiring namespace and contract verification before confirmation. Collect fresh assessment, endorsement and disclosure. Show that publication alone leaves the mandatory adoption unchanged and L1 suspended. An explicit adoption decision authorises L2. A fresh retrieval for the third appointment now returns L2, with L1 available for authorised historical review.

**Earlier review.** The successor inspects the earlier mapping’s contract. The contract independently confirms the reader. Record the controlled reassessment, reaffirm the earlier conclusion on that basis and close the review by authorised disposition. Preserve both original decisions and subsequent assessments. In this fixture only further reliance on the earlier conclusion depends on the review. In a timing variant, leave that review open through the new certification and L2 adoption to verify their independence.

Run controls with an unrelated change outside the Billing decision scopes, and with the alternative unavailable or insufficient. The former leaves the eligible decision possible. In the latter the obligation remains open, certification is blocked and unrelated authorised work can proceed.

## Execution and recovery

**Proposed implementation boundary.** Keep policy evaluation, history and indexed reads behind a service interface, following the [formation](2026-12-16-memory-formation-design.md) and [retrieval](2026-12-16-bounded-retrieval-design.md) designs. Use one controlled service lifetime across all attempts in a branch. No product decision may depend on a test helper knowing which branch is running.

- **Workers propose.** Provide bounded, typed actions for contribution, synthesis or revision, accounts of use, challenge and impact review. Expose only the operations available under the current commission. Validate requests, source deliveries, exact revisions, graph, purpose, permissions, attempt and remaining budget at each effect. Derive actor and authority from the admitted handle. A worker cannot submit its own independent approval. Reject unknown actions, altered pins, unauthorised targets and references copied from another appointment.
- **The service commits.** Recheck current grants, required assessments, policy versions, relevant scopes and prior state in the operation that records each effect. Bind a stable operation identity to the actor or policy, intended act, target and exact input basis. An authorised identical retry recovers the original result after a lost response. Conflicting reuse fails. Concurrent writers cannot install two successors to the same adoption for the same use and period. Record the decision, evidence links, indexes and recoverable outcome together. Avoid duplicate charges and settle worker reservations under existing execution rules.
- **The service remembers pending work.** Store challenges, their basis and review progress independently of notifications. Reconcile outstanding work from authoritative records on restart and before a consequential effect. Block stale reliance as soon as the applicable policy requires it, including while impact traversal is incomplete. A stale attempt needs fresh examination and a new proposal. Preserve the earlier attempt. Routine policy contributions use deterministic occurrence and policy bindings with bounded reconciliation under current authority.
- **The Curator coordinates.** Query by lesson revision, adoption and use through bounded indexed pages. Include links from challenged supporting assertions. Preserve a continuation tied to the access scope, query and revision basis. Restart or reconcile when that basis changes. Count distinct origins, preserve contrary evidence and report uncertain provenance. Coalesce duplicate review obligations for the same trigger, use and requirement. A partial or unauthorised view cannot establish that all affected work has been reviewed. Use controlled reviewers for protected branches.

Reuse existing execution, memory and retrieval interfaces where their contracts fit. Follow the [worker protocol](../../../src/execution/recall-protocol.ts) for strict request and response validation, opt-in capabilities and bounded messages. Preserve existing callers with lesson actions disabled. The current [retrieval session](../../../src/retrieval/session.ts) supports evidence delivery and attention. The existing [decision module](../../../src/retrieval/decision.ts) specialises in recommendations and amendments. Keep lesson decisions distinct and share the checks for current evidence, authority and replay. Use [scope reconciliation](../../../src/retrieval/basis.ts) for visible and protected bases, including newly matching relationships. The service owns scope membership and revisions. The builder chooses module layout, command names, index structures and how to factor common checks. Keep policy decisions in the agent server source and fixture data in tests.

## What a later analyst receives

Resolve the class graph from the appointment, select the adoption for the task and verify conditions against the current class revision, persona, skills, mandate and policy. An unrelated budget increase can preserve applicability. A changed matching skill warrants reassessment where the lesson depends on its behaviour. A broader mandate leaves the original use boundaries intact. Route unresolved material changes for review.

| Adoption level | Required behaviour |
| --- | --- |
| Informative | Available for ordinary permitted recall. |
| Recommended | Prefer in relevant discretionary recall within the allowance. |
| Required consideration | Require attributable consideration and a disposition before the governed operation. |
| Presumptive | Apply by default and require justification for a departure. |
| Mandatory | Require proof under the applicable policy or an authorised exception to the prescribed procedure. Keep any underlying outcome requirement in force. |

Resolve mandatory requirements deterministically before ranking discretionary material. Preserve bounded disclosure, proof rules and shortfall reporting. Attribute **encountered, investigated, applied, relied upon, rejected and challenged** independently. They can coexist. An offer does not prove delivery. Delivery does not establish reliance. Retain platform observations, participant declarations and reviewer assessments separately, including disagreement.

Check audience, purpose, authority and effective period for each release and each delivery. Only an explicit release decision can authorise a specific generalisation across a protection boundary. Bind it to the approved wording and conditions. Reuse the [protected assurance rules](../notes/2026-12-16-bounded-retrieval.md#delegated-assurance-across-access-boundaries) for confidential challenges. Keep hidden sources out of visible counts, rankings, cursors, explanations, prompts and errors. Show the same permitted response when protected details must remain indistinguishable. A missing required assurance blocks the protected operation. Denial of a release leaves the original evidence protected.

**Confidential control.** In a separate pair of tests, the challenge and suspension are both confidential. Compare a routine pending protected review without a challenge to a pending protected review with a hidden suspension. In both, show the same previously released guidance as historical material, require fresh clearance before reliance and make the pre-authorised alternative available throughout. Keep offers, proof requests, notifications, review timing in the scripted clock, permitted responses and visible scope revisions identical. Check the full protected basis privately at commit. Withhold clearance where reliance is suspended. Only an independently authorised release may expose a change in guidance or its reasons.

Succession follows the adopting authority’s policy. Automatic succession is permitted only where explicit criteria cover the change, an authorised assessment establishes eligibility and the necessary disclosure and endorsement remain valid. Ambiguity or expanded obligations require review. A new lesson revision cannot silently revive suspended reliance or overwrite earlier uses.

## Verification and limits

The implementation plan should include one reproducible offline walkthrough, focused tests and a short operator guide linking each step to its records. Run the agent server’s full `npm test` on Node.js 24. Preserve the 3.3b and 3.3c rehearsals. Test the following failures as well as the main sequence.

| Check | Required observation |
| --- | --- |
| Identity and recovery | Contributors retire, a new appointment cannot read private notes, the same Curator resumes. Retry after loss and duplicate policy delivery yield one intended effect each. |
| Provenance | Two independent sources count twice. A derived copy adds no independent support. An unknown origin remains unverified. |
| Authority | Reject a self-endorsed proposal, wrong purpose, expired permission, changed wording and a stale review. Revocation after an offer prevents opening it. |
| Adoption | Exercise all five levels, two uses with different authority, continuity after an unrelated change, a material skill change, permitted succession, concurrent approval and a blocked automatic increase in obligations. |
| Impact | Compare mere delivery, declared reliance and independent evidence. Page over affected uses with unrelated records present. Lose a page, restart and repeat a challenge without losing work or duplicating obligations. |
| Assurance | Missing or disputed evidence cannot certify. Authorisation of an alternative alone cannot satisfy the duty. Loss of an unrelated notification changes no applicable condition. |
| Limits | Exhaust a protected allowance and report a shortfall. Bound result counts, bytes, pages and actions. Check examined candidates so unrelated history cannot force a full scan. |

Keep the existing HTTP dispatch contract and best-effort notifications. This rehearsal establishes behaviour against the controlled service. It makes no claim about live persistence, unrestricted natural-language synthesis, large-scale performance or automated changes to personas, skills and class definitions. Leave comprehensive preservation and archive operations to 3.3e, live integration and scale to 3.3f, and general commissioning to 3.5.

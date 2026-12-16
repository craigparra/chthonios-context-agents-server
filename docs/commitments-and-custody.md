# Commitments, custody and institutional memory

Architectural decisions · 16 December 2026 · [Ledger walkthrough](architecture.md) · [Formation notes](superpowers/notes/2026-12-16-memory-model.md)

A temporary analyst finishes a two-day commission. The evidence behind the finding must remain available for seven years. Who owes that care on day three? And if the notification went missing, how can an overseer establish who was responsible?

The answer depends on the standing undertaking and the facts when the evidence qualified. A later record of inclusion can establish that custody began on day one. It cannot make an unqualified assignment valid by backdating it.

## What each domain answers

| Question | Where to look |
| --- | --- |
| What ought to happen, under which conditions? | The applicable policy revision and its requirements. |
| Who was authorised to undertake the responsibility? | The mandate and acceptance decision effective at the time. |
| What does a participant owe now? | The commitment, coverage of the item and any subsequent close, transfer or escalation decisions. |
| Who is responsible for continuing care? | The designated custodian and the terms of custody. |
| What did someone retain, and what did they conclude? | An attributed recollection and its separately contestable interpretation Statements. |
| Was a requirement satisfied at a particular time? | An attributable assessment, the requirement and policy revision, the evidence examined and the result. |
| What can be done today? | Current authority, access, applicable restrictions and available resources. |
| What is missing? | Reconciliation compares independently established requirements with the records available to the authorised reviewer. |

These are questions the platform must answer. The commitment ontology work will determine which answers need their own resource kinds. A policy, a recorded assessment or knowledge of a reference alone grants no access.

## Standing acceptance and custody

A designated custodian can accept a category of responsibilities in advance under a mandate. The acceptance specifies its scope, effective period, conditions and limits. For a qualifying item, custody attaches **when those conditions are satisfied**. Determining routine inclusion requires no model call. Neither a delivered event nor a separately written receipt is a prerequisite for responsibility.

Keep the original author, the owner of the memory graph and the custodian distinct. A temporary analyst can remain the author after retirement. Its graph keeps its identity. The custodian acquires only the authority granted for its duties. The commissioning authority must account for custody before closing the temporary appointment. Where the historical facts cannot establish coverage, the originating authority remains accountable for resolving the exception. A missing record alone proves neither acceptance nor rejection.

One standing commitment can cover millions of items. Keep lightweight, individually traceable evidence of inclusion under the applicable acceptance and policy revision. A dispute, failed integrity check, extension or transfer can require a separately managed commitment. Preserve the relationship to the standing undertaking and the affected material.

### When capacity runs out

Policy distinguishes limits on **accepting** work from limits on **fulfilling** it.

- An acceptance limit must be satisfied at the time of attachment. If two concurrent items compete for the last allocation, the historical facts must establish which reservation succeeded. A later reading of free capacity cannot answer that question.
- An operational limit usually applies to institutional duties. A full archive leaves the obligation in force. Record the shortfall and seek resources, transfer or escalation. A failure to preserve evidence cannot count as a discharge.

An existing obligation can outlast authority to act on it. An authorised overseer can still account for the duty while a new action waits for permission.

## What memory policy governs

Policy can specify formation, retention, verification and disposition independently. A formation requirement can be satisfied once. A retention requirement can continue for years. January's successful assessment and June's failed verification can both stand. Preserve each assessment with its own time, assessor, reasoning, evidence and applicable rule. A later failure can require remediation without erasing earlier compliance.

**One recollection represents one act of remembering.** Suppose governance and continuity requirements are satisfied by one policy activity, while a risk reviewer forms an independent recollection later. There is one occurrence, two recollections and three requirements satisfied. Repeating the first activity's request must recover its result. Counting each requirement as a new memory would overstate the number of perspectives. Counting each perspective as independent source evidence would overstate the evidence.

A requirement can demand independent formation or permit assessment of an existing recollection. In the latter case, record the determination separately. The assessor does not become the author. The same source alone cannot establish sufficiency. Check the conditions the policy specifies, including attribution, completeness, evidence and preservation.

### The missed Monday notification

| When | What happened | What a later reader should find |
| --- | --- | --- |
| Monday | The Secretariat accepts the Orders plan check under policy revision 1. The notification is lost. | One committed acceptance, the open duty and the applicable requirement. The Secretariat can owe the check before a recollection exists. |
| Tuesday | Revision 2 recognises an additional risk and allows retrospective review of Orders. | The new eligibility rule and its limits. Activation alone commissions no search. |
| Wednesday | An authorised reconciliation finds the gap. Current permissions and retention rules still permit formation. | A policy entry formed on Wednesday about Monday's occurrence, citing the historical requirement and identifying the actual formation activity. |
| Friday | The Curator commissions a bounded review under revision 2. An assessor finds Wednesday's entry sufficient for the new requirement. | Friday's recognition and assessment, with reasons. The existing entry retains its original author and formation time. If independent formation is required, a new authorised act produces a separate recollection. |

Keep occurrence, formation and recognition times distinct even when some coincide. If current restrictions prevent repair, report the unresolved gap to an authorised party. Do not recreate prohibited material. A later revision can add an expressly retrospective requirement without changing Monday's rule.

Policy defines retrospective eligibility. The Curator or another authorised delegate decides when and how to commission the work within scope and budget. A Librarian can retrieve permitted history for the intended recipient. A specialist can interpret it. A routine check for missing records needs no general archive search.

## Shared contract for the two workstreams

The agent server and context pack can proceed independently if they agree on the following facts and outcomes. These are semantic requirements for the controlled examples. Storage layout, API names, atomic operations and evidence of inclusion remain design choices.

| Information supplied to formation and reconciliation | Minimum meaning |
| --- | --- |
| Committed occurrence | Issuing server context, stable occurrence identity, qualified source reference, exact revision and occurrence time. Include independent identity evidence wherever a name and revision may be reused. |
| Responsible scope | Programme, participant, graph and independently established owner, mandate and the applicable decision. Distinguish the subject of the duty from the actor recording it. |
| Requirement and coverage | Identify the requirement, governing policy revision, applicable period, acceptance or standing undertaking and any relevant conditions or reservations. Distinguish established coverage, established exclusion and insufficient evidence. |
| Current permissions | Check the actor, purpose, scope and access for each read, write or disclosure. Historical entitlement cannot authorise a current operation. |
| Existing evidence | Authorised references to formation activities, recollections and assessments, their exact revisions and the requirements each addresses. Restricted evidence must not be disclosed or treated as proof that no record exists. |

A resource reference carries `apiVersion`, namespace where applicable, kind and name. Preserve name spelling and compare resource names case-insensitively. Carry context, source identity and revision separately when the reference schema has no such fields. A publication ID identifies a publication within its source. Several publications can report the same committed occurrence.

An authorised caller must be able to distinguish recovery of an existing act, new formation, an assessment using an existing recollection, and an unresolved exception. An identical retry and a concurrent listener and reconciler handling the same intended act must converge. Conflicting reuse must fail. A new judgement has its own attribution. Compatible requirements can share a named, versioned [formation procedure](superpowers/notes/2026-12-16-memory-model.md#formation-procedures-and-verified-completion) for the same occurrence and authorised scope. Preserve the procedure revision and distinguish verified completion from satisfaction of each requirement. The [3.3b design](superpowers/specs/2026-12-16-memory-formation-design.md#which-retries-converge) proposes separate keys for deliberate requests and policy formation.

### How to compare the designs

Ask both workstreams to explain the Monday example and the following variations with the same observable results.

1. Replace the worker, drop the notification and then deliver it twice. The same acceptance remains discoverable. There is one required formation for the same intended act and no invented judgement by the Secretariat.
2. Let the Secretariat add its own interpretation. Count two recollections of one acceptance. A private challenge must not change the original claim or disclose a restricted target.
3. Reuse a resource name and revision for a different source. Reject the ambiguous match. Withhold protected details when the reader lacks access.
4. Lose the custody notification for an eligible item. Recover when custody attached from historical facts. Repeat with a failed hard reservation, an operational shortage and missing historical facts. The four outcomes must remain distinguishable.
5. Reassess a retained source after its integrity check fails. Preserve both assessments, trace the outstanding duty and identify who may handle the exception.

### Ownership and limits

- **Agent server.** The [formation rehearsal](memory.md) uses controlled facts for acceptance, policy, mandate and access. The [retrieval rehearsal](retrieval.md) keeps the duty open even after a successful approval. The [continuity fixture](../test/continuity.test.ts) supplies duties. The existing [accept action](../src/authority.ts) checks a transfer during disposition. Standing acceptance remains outside that action.
- **Context pack.** The [commitment reference](../../chthonios-context/commitment/index.md) and [Orders examples](../../chthonios-context/commitment/examples/README.md) describe how to trace a duty, its coverage and subsequent decisions. The [memory vocabulary](../../chthonios-context/memory/index.md) describes each participant’s recollections. The [original brief](../../chthonios-context/docs/superpowers/notes/2026-12-16-commitment-vocabulary.md) records the questions behind that separation.
- **Integration.** Compare the two designs against the scenarios before binding the client to generated schemas. The agent server obtains vocabulary through the service. The prototype needs no adjacent checkout at runtime. Tests of live persistence, concurrent writes, archive operations and scale remain separate.

Cross-repository links assume adjacent checkouts. This document records the agreed responsibilities and a proposed minimum exchange of facts. It grants no operational authority.

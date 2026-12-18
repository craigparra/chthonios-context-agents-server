# Phase 3.3 — Memory and continuity

Working notes · 16 December 2026 · [Ledger walkthrough and proposed sequence](../../architecture.md#memory-and-continuity)

The [approved vocabulary design](../../../../chthonios-context/docs/superpowers/specs/2026-12-16-memory-vocabulary-design.md) and [worked example](../../../../chthonios-context/memory/examples/README.md) cover 3.3a. These notes carry the remaining questions into 3.3b and later work. Cross-repository links assume adjacent checkouts.

## Agreed direction

**Delivery order.** The general memory ontology and generated schemas are now in `chthonios-context`. Next, exercise formation and reconciliation against that contract in `chthonios-context-agents-server` using a controlled service. The [commitment ontology work](../../../../chthonios-context/docs/superpowers/notes/2026-12-16-commitment-vocabulary.md) proceeds in parallel. Both designs use the [shared contract and comparison scenarios](../../commitments-and-custody.md#shared-contract-for-the-two-workstreams). Verify the live adapter separately.

Use a general memory vocabulary. Keep agent-specific semantics in a separate agent vocabulary where needed. Chthonios Context owns vocabulary, concept schemes and the schemas for new kinds. The agent server discovers them through the service. The vocabulary namespace defines terms. Class and instance memory graphs retain their own ownership and access scope.

**Agreed boundary.** Commitments have a distinct domain. An obligation can exist before any participant recalls it and remains in force until an authorised disposition. A prospective recollection references that obligation. Agent appointments and execution belong to the agent domain. Neither domain needs a new vocabulary installed for the first memory contract.

A **Recollection** is a first-class resource recording the act of retaining something. It links the remembering participant or class to what was retained, the circumstances and provenance, and its classification. A finding can inform several recollections without copying the original claim or counting those recollections as independent evidence.

Continue to use named graphs and Statements for claims and links. Use existing evidence and provenance terms where they fit. Introduce operational kinds where state, authority and a lifecycle require them. The [pack reference](../../../../chthonios-context/memory/index.md) defines `memory.chthonios.org/v1` and the `Recollection` kind. The five concepts in `MemoryTypeScheme` can overlap. A policy entry can be both `episodic` and `prospective`.

## Forming recollections

**3.3b starting point.** The [continuity test](../../../test/continuity.test.ts) supplies a duty and a finding. The [dispatch contract](../../agent-dispatch.md#authorise-each-effect) allows repeated observations. Neither demonstration forms a `Recollection`. The first scenario should preserve one acceptance through duplicate or lost delivery, replacement of a worker and a later interpretation by the Secretariat.

**Agreed.** The platform sets a minimum through deterministic policy. There are two ways to form a recollection, illustrated in the [Ledger walkthrough](../../architecture.md).

- **Asynchronous policy.** Chthonios commits the operational record first. A listener on the resource topic evaluates the policy independently of agent dispatch. Prefer a Chthonios RuleSession where practical. The agent can acquire the required memory while no worker is running. The operational record remains authoritative throughout. Reconciliation can find missing mandatory recollections from committed records after a dropped notification.
- **Agent judgement.** An executing agent may deliberately retain an observation within its mandate, guided by its persona and skills. It may record something that no policy anticipated.

An ordinary notification can remain an observation. The agent cannot waive a policy requirement. Creating a recollection does not itself authorise copying the source, sharing it with a class or starting work.

### One occurrence, several perspectives

**Agreed.** Preserve each recollection’s attribution independently. A policy can record acceptance on behalf of the Secretariat. The Secretariat can later record its own interpretation. An overseer can independently challenge that interpretation. Link the recollections to the same acceptance and, where permitted, to one another. A correction remains traceable to the earlier view. The policy’s record must never imply that the participant personally formed a judgement.

**Agreed interpretation model.** A recollection can have no interpretation. Each independently contestable interpretation is a separate Statement in the authorised graph, with its own evidence and curation status. Evidence refuting a prediction about a Ledger deployment leaves the dependency claim and the record of who made the prediction intact.

**Agreed unit of identity.** One distinct act of retention produces one recollection. A single act can meet several policy requirements. A later assessor can recognise an existing entry where a requirement permits reuse. Record the assessment separately. Independent formation creates another entry. Keep the historical rule revisions and distinguish occurrence, formation and recognition times.

**Retry semantics.** The listener and reconciliation must recognise the same intended act within its owning graph, authorised scope and exact occurrence. A requirement alone cannot identify an act shared by several requirements. A deliberate request could use an identifier scoped to its author. An authorised identical retry recovers the existing record. Conflicting reuse fails. A fresh interpretation gets its own Statement identity. The [dispatch tests](../../../test/dispatch.test.ts) allow repeated observations of the same event. Their number cannot establish how many things happened or how many people independently interpreted them.

### Formation procedures and verified completion

**Agreed.** Policy specifies what must be remembered. A named, versioned procedure specifies how to form the recollection. It declares its inputs, constraints, expected outputs, completion criteria and implementation. Rules in a RuleSession, a Route or a commissioned agent running a skill can implement that contract. Prefer deterministic execution where judgement adds nothing. A policy can require an investigation even though the decision to request it is deterministic.

The activity records the exact procedure revision used and who executed it. Requirements for the same occurrence and authorised scope can share a formation activity when they invoke the same procedure revision and permit shared formation. Preserve the separate policy revisions and assess each requirement independently. A requirement for independent formation still calls for a separate act.

One activity may progressively complete its own recollection. Subsequent independent acts of remembering produce linked recollections. Evidence, challenges and corrections can continue to accumulate against individual claims after the formation activity ends.

| Question | Decision |
| --- | --- |
| Did the activity produce the required outputs? | An authorised verifier checks the procedure’s completion criteria and records its determination. Reconciliation uses those same criteria after interruption. |
| Does the recollection satisfy a requirement? | An assessor checks the applicable policy revision. One activity may satisfy several requirements and leave another unmet. |
| Is a particular interpretation credible? | Evaluate its evidence. Later refutation can change confidence in the interpretation while the original completion determination remains valid. |

For example, a policy recording the Secretariat’s acceptance can finish with zero interpretations. An investigation that promised three claims and their evidence is unfinished after writing just two. If the worker exits after writing all three but before verification, the verifier can inspect the existing outputs. A missing completion record alone is insufficient reason to repeat the investigation.

### What completion certifies

**Agreed.** Each formation activity has a versioned output manifest. Identify the exact outputs by qualified reference, source identity, revision and integrity information. Bind the verification decision to the manifest version and the applicable completion criteria. Preserve content or verified extracts selectively under [the retention rules](#selective-retention). A manifest can establish which revision was checked even if the content is no longer available. Report that gap when a reader needs the original evidence.

For example, Monday’s manifest lists the three original interpretations and five evidence references. Friday’s correction can prompt reassessment. It leaves Monday’s manifest intact and acquires no verification from Monday’s decision.

**Assurance follows policy.** Define completion criteria independently of the execution being assessed. An authorised deterministic check can verify routine formation. A consequential activity may require an independent agent, specialist, panel or human reviewer. Record who or what verified the outputs and under which authority. Where independent review is required, the executor’s success report cannot satisfy it.

### Who may use incomplete material

| Question | Rule |
| --- | --- |
| May this participant see it? | Check current access to the graph, record and referenced material. |
| May they use it for this purpose? | Ordinary retrieval and reasoning require verified completion by default. Authorised formation, recovery, oversight and investigation can inspect work in progress. Other provisional use requires explicit policy permission for the purpose. |
| How credible is the claim? | Assess its evidence and contrary findings separately, even after completion. |

A resource mutation can prompt a check while formation is incomplete. Receiving that mutation grants no permission to act. For example, policy might allow an incident responder to investigate a provisional warning while an architectural review waits for verified findings.

### Remembering during an attempt

**Agreed.** A worker may deliberately request formation through a supervised `remember` operation while its commission is running. The service records an authorised acceptance before returning a request reference. The worker can continue without waiting for formation. An authorised reader can inspect progress by reference. Only verified completion establishes that the procedure produced its required outputs.

An accepted request survives worker loss, a failed attempt or a dropped notification. Reconciliation can find it from committed state. If the reply was lost, an authorised retry of the same request recovers the same acceptance without duplicating work or funding. The dispatcher’s HTTP 202 is a separate, best-effort delivery acknowledgement.

Policy can independently trigger formation on successful and unsuccessful outcomes. The analyst may remember a mapping ambiguity while the platform later records that an inadequate context budget prevented completion. Preserve their distinct authorship and purpose.

### Funding formation

**Agreed.** Policy selects the funding source. Routine discretionary work may use the originating commission. A responsible office can fund institutional requirements under its own mandate and standing acceptance. Exceptional requests may seek additional delegated funding. Asking another office to pay conveys no spending authority.

For example, an analyst with 20 cents left cannot fund a five-dollar investigation from that commission. A receiving office may accept the cost under an applicable mandate. Otherwise the investigation needs separate funding before spending can begin. An [operational shortfall](../../commitments-and-custody.md#when-capacity-runs-out) leaves a mandatory duty outstanding.

The [attempt journal](../../../src/execution/journal.ts) accounts for the worker’s actions. The prototype design must distinguish the cost of submitting a request from the cost of fulfilling it, and explain what happens to any reservation when the original attempt settles first.

### First prototype

We chose to exercise the service through the supervised worker. The [approved 3.3b design](../specs/2026-12-16-memory-formation-design.md) follows a deliberate request through budget exhaustion, worker exit and recovery of a missed policy notification. The [executor’s current result contract](../../../src/execution/terms.ts) is a finding with evidence. The [execution guide](../../execution.md#run-ledger-offline) shows what a completed attempt records. Returning a finding alone does not express an agent’s decision to remember it.

**Examples for the first policy.** Consider requiring recollections for accepted obligations and consequential decisions. Let an agent retain a surprising counterexample or useful technique. Repeated failures can become significant through a threshold or the agent’s judgement. The exact triggers and thresholds remain proposals.

**Continuity check.** The [executor](../../../src/execution/execute.ts) records an attempt’s result and evidence references through the service. A worker can exit immediately afterwards. The [identity design](../specs/2026-12-15-agent-identity-and-lifecycle-design.md) also requires an accepted duty to remain discoverable after losing a notification. Test loss of the notification and replacement of the worker between recording a duty and interpreting its significance.

## Selective retention

Retain the source reference, revision, provenance and circumstances. Distinguish what the participant encountered from its interpretation and assessment of significance. Preserve a verified extract or snapshot where the impact warrants it and retention is authorised. A later correction can challenge the interpretation while preserving the evidence used at the time.

Preservation can happen when the recollection is made or later, before pruning. Material evidence previously held by reference may be retained separately and linked from the recollection. The [pruning decision](2026-12-17-preservation-and-curation.md#policy-driven-pruning) delegates ambiguous or significant cases to the Curator and leaves routine execution to a deterministic process.

### Shared preservation

Preserve one independently addressable copy of the same evidence revision per authorised access boundary. Each recollection retains its own provenance and interpretation. A hundred recollections of one source still represent one source. Archiving an individual agent must leave the evidence available to other authorised holders.

**Namespace proposal.** Use `context-archive-*` for material that warrants preservation after routine operational use ends. For example, a Ledger recollection can still refer to mapping revision 7 in `context-archive-orders` after revision 8 becomes current. The archive holds the preserved evidence. The instance or class graph keeps its recollection and the link to the retained item.

The prefix is a naming convention. Chthonios inherits roles through explicit namespace parent links and global bindings. Check effective access independently before transferring evidence. A reference grants no permission to read the target.

### Agreed archive access

Routine memory selection excludes archives. A participant with current permission can follow a direct reference to the retained evidence. For wider historical research, explicitly commission the Librarian to search the permitted archives for a particular recipient and task. The Librarian may return only material that recipient may use. The Curator can restore relevant material to operational use under its own mandate. Reading an archived item leaves its archival status unchanged.

The toolkit currently treats readable namespaces containing named graphs as candidate corpora. It distinguishes benchmark namespaces, with no equivalent archive rule. If the proposed prefix is adopted, account for this in discovery and indexing so archived evidence stays out of ordinary research.

### What a move can preserve

The Chthonios IAC move operation accepts a target namespace and name. In the current server checkout, `DatabaseResourceRepository.moveResource` changes the existing row’s address. `ResourceServiceTransactions.move` records `iac.chthonios.org/moved-from` and updates parent and ancestor annotations for the children it finds. `ResourceService.listNamespaceChildren` requests at most 1,000 children in this path. The transaction does not generally rewrite Statement subjects, objects or graph contexts. Retention of historical revisions is separately governed. These are source observations, without a live move.

**Proposed preservation rule.** Keep the original source identity and revision alongside the retained location. Verify the exact content, authority, destination access and affected references before releasing the original. A move of the current resource cannot recover an older revision. If the evidence is shared or its dependants cannot be established, prefer an authorised retained copy or leave the original in place. An inconclusive preservation check must stop pruning of that item.

## Live service checks

- The eval vocabulary demonstrates both a specialised concept kind (Basis in BasisScheme) and ordinary SKOS concepts (the gates in GateScheme). A controlled list need not imply a new kind.
- On the inspected server, the context resource reference schema allows apiVersion, namespace, kind and name. A Statement carries its current revision in the iac.chthonios.org/revision annotation. A reference alone cannot pin that revision. No ResourceLogPolicyBinding was visible to the selected profile. Historical retention cannot be assumed.
- The [execution reference](../../../src/execution/terms.ts) already includes server context and revision. Preserve those when recording what informed an attempt. Recheck access before reading the source again. Never substitute the current value for missing historical evidence.
- The [dispatch design](../specs/2026-12-16-agent-http-dispatch-design.md) limits observation to authorised references and occurrence metadata. The [identity design](../specs/2026-12-15-agent-identity-and-lifecycle-design.md) requires separate authority to share a lesson with the class.

## Example to carry forward

The Ledger analyst relied on mapping revision 7. The mapping advances to revision 8 before the Secretariat checks the plan. An authorised reviewer can follow the original reference to archived revision 7. A routine search for the current mapping returns revision 8. If the archived evidence is unavailable, report the gap. A commissioned Librarian can investigate earlier exceptions. The Curator can then assess whether any exception still applies.

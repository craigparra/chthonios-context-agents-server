# Phase 3.3b — Memory formation and reconciliation

16 December 2026 · Approved design · [Implementation plan](../plans/2026-12-16-memory-formation.md) · [Architecture](../../architecture.md#memory-and-continuity) · [Working decisions](../notes/2026-12-16-memory-model.md)

**What can the platform learn from a failed attempt?** A Ledger analyst spots a dependency, requests a recollection and runs out of budget before returning a finding. The platform also requires an account of the failure. After the worker exits and a notification goes missing, an authorised replacement client should be able to recover both acts of remembering and explain who was responsible for each.

## Approaches

| Approach | What it proves | Trade-off |
| --- | --- | --- |
| A. Exercise the memory service in isolation | Controlled callers can test formation, verification, assessment, recovery and access cheaply. | Simulating the analyst leaves a gap at the point where a worker can die or lose authority. |
| **B. Include the supervised worker** | Keep A’s service tests and drive `remember` through the real parent and child, scripted model and attempt journal. | Requires changes to the protocol, accounting and fixtures. We can demonstrate exactly what survives failure. |

We chose **B**. The main test must cross the acceptance boundary during the attempt. Reconstructing the analyst’s intention from its transcript after the fact would defeat the purpose.

## The demonstration

Use the [Ledger fixture](../../../test/execution-fixture.ts), [scripted provider](../../../test/scripted-model.ts) and a real [supervised child](../../../src/execution/supervisor.ts). Keep the service alive across worker exit and replacement of every client. Advance formation explicitly in tests so the order is reproducible.

1. Give the analyst an Orders commission. Supply mapping revision 7 with the alias and its unexpected Ledger consumer. The model requests a read, receives the material and chooses to remember the dependency.
2. The service accepts the analyst’s request, reserves formation funds and returns an opaque reference. Pause formation. The next worker turn cannot afford a model. The attempt finishes as `failed` with `model-constraint`. Assert the balance and model eligibility so we know why. Observe the child exit and the absence of a successful finding.
3. The committed failure independently qualifies under an institutional rule. Drop its notification before the memory listener runs. At this point the service holds one accepted request and one qualifying outcome. Neither has produced a verified recollection.
4. Replace the client. Reconcile Orders from committed facts. Resume the analyst’s request and establish the missing institutional request. Run both procedures and verify each. Deliver the delayed notification twice and reconcile again.
5. Retrieve both entries by reference. The analyst’s instance graph has a semantic recollection of mapping 7 with one attributed candidate claim. The responsible office’s graph has an episodic recollection of the exact failed outcome, authored by the policy service, with zero interpretations. Each has its own activity, funding, manifest and verification. Only the second addresses this failure requirement. The attempt stays failed. No further worker or model call was needed.

## Boundaries and constraints

- Use the existing Node.js 24 TypeScript prototype, synthetic principals, controlled clock and shared in-memory service. Here “durable” means committed in that service across client and worker loss. Losing the service itself is outside the guarantee.
- Put the formation, recovery, verification and use decisions in production-facing TypeScript modules behind a service interface. Keep seeded facts, account storage, fault injection and simulated RuleSession, Route and reviewer implementations in tests. Exercise both deterministic fixture callers through the same contract. A commissioned investigation can supply staged outputs through a fixture. Only the initiating analyst needs a real execution loop.
- The service supplies vocabulary, permitted claim shapes, graph ownership, pins and authority. Tests supply a small self-contained service projection. No runtime dependency on adjacent checkouts, credentials, a live deployment or an installed commitment pack. Cross-repository documentation links assume adjacent checkouts.
- Preserve [HTTP dispatch](../../agent-dispatch.md) unchanged. Its empty 202 acknowledges best-effort delivery. The memory listener runs independently on the native resource topic. A publication suggests a lookup. Its body, transport identity and repetition confer no authority. Ordinary observations remain observations. No replay, window, broker, polling daemon or new HTTP endpoint.
- Deliver individual inspection and retrieval only. Defer ranked context selection, class promotion, autonomous curation, archive moves, deployed rules, general commitment machinery, live persistence and scale tests to their own workstreams. No changes to the successful `finding-with-evidence` contract.
- **Failure conditions** include treating worker success as the price of remembering, inventing a personal judgement from policy, counting deliveries as independent evidence, spending twice, leaking protected links or closing a duty because a recollection exists. A passing happy path with any of these behaviours fails this design.

## What the service must know

Use the [shared contract](../../commitments-and-custody.md#shared-contract-for-the-two-workstreams) and the [commitment design](../../../../chthonios-context/docs/superpowers/specs/2026-12-16-commitment-vocabulary-design.md) as semantic boundaries. The following are facts and operations in the prototype. Their names impose no new deployed resource kinds.

| Fact | Required information |
| --- | --- |
| Occurrence and subject | Issuing context, stable occurrence ID, effective and recorded times, qualified source and exact revision, independent identity where names can be reused. The trigger can differ from the subject of review. |
| Scope | Programme, mandate and decision revisions, appointment or office, graph and independently verified owner. Preserve the principal, author, executor, custodian and payer in their respective roles. |
| Requirement | Governing revision, applicable period, qualifying facts, unit of obligation, subject, procedure, sharing or independence rule, reuse conditions, assessment criteria and funding decision basis. |
| Responsibility | Obligation, commitment, coverage period and capacity, acceptance terms, relevant effects and reservations. Preserve both effective time and when facts became known. Keep disputes visible to authorised reviewers. |
| Authority now | Actor, operation, purpose, scope, recipient, applicable restrictions and current grants. Check at each read, effect and disclosure, including progress and retry lookups. |
| Formation history | Request, acceptance, funding, progress, outputs, verification and requirement determinations, all addressable with their own identities and times. Preserve the exact inputs behind each decision. |

A controlled outcome record is addressable from the committed attempt finish. Give it a stable reference and identity in the fixture and resolve it from the journal even when nobody observed the finish. Running or unresolved attempts supply no terminal occurrence. Configure explicit rules for failed and successful outcomes and accepted duties. No catch-all rule for resource mutations or formation’s own outputs.

Preserve [execution references](../../../src/execution/terms.ts) exactly at the worker boundary. Resolve them to service identities before forming memory. Compare service resource names case-insensitively while retaining spelling. Include context, API version, kind and namespace where applicable. Never collapse different identities at a reused address. Keep pins outside generic resource references where the schema requires it. Unknown identity, incomplete coverage, missing history or restricted visibility cannot establish absence.

## One service, two ways in

```text
worker → supervised remember ───────────────┐
                                           ├→ accept once → perform → verify → inspect
committed occurrence → policy listener ────┘                    ↑         │
        │                                                       │         ↓
        └→ scoped reconciliation → find gaps and accepted work ─┘      assess each requirement
```

### Deliberate retention

Extend the [model instructions](../../../src/execution/model.ts), [strict protocol](../../../src/execution/protocol.ts) and [parent dispatch](../../../src/execution/execute.ts). Offer the operation only under explicit terms and effective grants. Keep existing commissions disabled by default. Use a single bounded decision, illustrated with the fixture’s delivered reference in `ref`.

```ts
{ kind: 'remember', requestId: 'ledger-alias', ref: mapping7,
  interpretation: 'Ledger consumes the order number through this alias.' }
```

The prototype takes one source and one non-empty interpretation. Use a service-approved Statement template for this observation with the interpretation as a literal. A worker cannot supply arbitrary triples, policy, author, destination, payer or authority. The procedure assigns classification. Check exact fields, valid text, bounded request ID, duplicate JSON keys, message and model output byte limits, channel order and the parent’s independently derived next request. Treat the ID as opaque data. Never interpolate it into a resource name.

Require an acknowledged, delivered commission input at the exact pin. An offer, acquired but undelivered read, persona, skill or model assertion is insufficient. Check active handle, current chain, deadline, cancellation, action limit, sensitivity, source access, permission to retain this content in this graph and permission to submit. Revalidate at the service commit. Retain the protected decision and delivery evidence needed to execute independently. Keep private text out of general journal entries, logs and errors.

On success return a small receipt through the validated reply and permit another turn. Make the receipt available to the model in the bounded context without adding a fictitious model decision to history. Apply prompt byte and disclosure checks on later turns. A receipt permits no further read by itself. Reject malformed output through the existing invalid-output path. Denied submission fails the attempt with a generic operation failure. An interrupted reply may terminate the attempt. Neither failure reverses an acceptance. A later authorised client can recover by the original key without the worker handle.

### Policy formation

Resolve notifications back to committed facts. A deterministic rule checks the historical trigger, mandate, applicable policy revision, coverage and conditions. It can request a routine recording or require independent investigation. Preserve the trigger even when an investigation recalls a different subject. The policy service authors routine entries on behalf of the owner. Attribute a specialist’s independent judgement to the specialist. The listener never impersonates a participant.

The duty exists independently of the listener. A standing commitment attaches when its conditions hold. Keep individually traceable inclusion evidence under that commitment. Check the historical winner of a hard reservation. A lost race establishes exclusion, an operational shortage leaves established coverage in force, and missing facts or a dispute need resolution. The originating authority remains accountable for unresolved custody. Never reuse the [retirement transfer check](../../../src/authority.ts) as standing acceptance.

## Which retries converge?

Give each intended act a stable operation key and bind it to immutable inputs. The service owns the mapping from that key to an opaque request reference and one activity. Compare typed tuples or their unambiguous canonical encodings. A digest match alone cannot excuse conflicting inputs.

| Origin | Key within issuing context and programme | Binding checked on reuse |
| --- | --- | --- |
| Deliberate | Authenticated author, appointment generation, commission, attempt and request ID | Exact source pin and interpretation, original scope and terms. Recover the stored routing and funding decisions. A new judgement uses a fresh ID. |
| Policy | Trigger occurrence identity and revision, subject identity and revision, responsible scope including owner, graph, mandate and capacity, procedure identity and revision, and a stable formation slot | Pinned trigger and subject, accountable author, procedure inputs, sharing terms, constraints, assurance and funding basis. |

A **slot** identifies the act the historical policy intended. For shared formation use the common explicit sharing identifier. For independent formation use the requirement revision, obligation identity and required perspective or ordinal. Without explicit compatibility, use independent slots. For example, two Orders rules can both name the same Secretariat acceptance record. A Billing rule can use the same local identifier independently.

Check shared instructions **before reserving money**. Within the issuing context, programme, trigger and subject pins, responsible participant and capacity, look up the explicit sharing identifier across all applicable historical requirements. Require a complete authorised view. Agree on the owner, graph, mandate, procedure revision and the other bindings above before deriving the full key. A mismatch within this scope is a configuration conflict even if the full keys would differ. Require distinct identifiers for intentionally distinct procedures in that scope.

If later evidence reveals a conflict, freeze further work and positive assessments for the affected slot. Preserve the original acceptance, outputs, determinations and accounting. Record confirmed costs and retain outstanding reservations until authorised resolution. Leave completed settlements intact. Report the dispute and block ordinary use of disputed material pending resolution. An authorised decision can confirm the original terms or terminate the activity and explicitly commission a replacement. A second delivery cannot do either.

Attach each matching requirement and its historical revision separately. The set of matches can grow without changing the key. Reuse of an existing entry for a later requirement needs a separate assessment under that rule. A new policy revision alone cannot reroute an already accepted request. Delivery IDs, processing time, current balances and client identity play no role in deciding sameness.

Authorise inspection before revealing any prior outcome. Return the original receipt for identical authorised retries, including after reply loss. Conflicting reuse fails without overwriting anything. After attempt closure allow recovery only, with current read authority. No new request, submission charge or renewed spending authority follows from a lookup. Preserve uniqueness across competing clients, including a listener racing reconciliation.

## Acceptance and money

**Acceptance is the point of commitment.** In one controlled service transaction, resolve or create the operation, check current authority and input pins, secure the maximum authorised formation cost, persist the protected request and procedure revision, and link the receipt to the submission action where applicable. Commit before replying. Inject failure on either side of the commit. A failed transaction leaves no partial acceptance or orphaned hold. A reply failure leaves the acceptance discoverable.

- **Submitting** uses a guarded [journal action](../../../src/execution/journal.ts) with its own tariff, maximum and sequence. Begin at dispatch. Complete a successful submission with the acceptance in the same service transaction. A dispatched rejection can cost the submission tariff. Record a confirmed rejection or retain the existing conservative unknown-cost treatment if dispatch is uncertain. Resolve the original ticket before resubmitting. A duplicate lookup never issues a second ticket for the same accepted operation.
- **Fulfilling** uses a separate hold keyed by the service’s act identity, disjoint from attempt keys. Policy selects the originating commission, a responsible office under standing authority, or an explicit delegated allocation. Reserve against available balances at every level of that chain, excluding all existing holds. Never draw from the attempt’s reserved cap. An office must independently accept and authorise the cost. The request cannot redirect spending.
- **Settling** the attempt charges its own actions and releases only its unused reservation. The formation hold survives. For each procedure step, persist its identity and maximum before spending and its measured cost once known. Count pending exposure against the reserved maximum. On verified completion or authorised termination, settle actual charges once and release the unused remainder. Keep uncertain exposure held until resolved. Rechecking a recorded step or verification consumes no second allocation. For the controlled tariff, inspection, reconciliation and assessment are free.
- **Shortfall** prevents funded acceptance. Return no accepted receipt. Preserve a mandatory gap with its reason and responsible authority. Later authorised funding can permit a fresh check of the same unmet requirement. A discretionary worker cannot charge five dollars to a commission with twenty cents available. A fixture can supply a separate office decision covering that cost. No automatic overdraft, transfer or fallback.

For the Ledger test use ten integer units on the commission and its grant chain. Reserve five for the attempt. Two model calls cost two each, the read costs zero and submitting costs one. Reserve two separately for the analyst’s formation. The next model needs two and the attempt has zero. After failure each account shows five spent, two held and three available. Settle formation for one and the balance becomes six spent, zero held and four available. Pay for the institutional entry on a separate office chain. Assert both chains after duplicate delivery.

## Procedure, outputs and recovery

A versioned procedure declares its authorised executor, input pins, constraints, implementation, output roles and cardinalities, funding ceiling, completion criteria and verifier independence. Freeze the definition and criteria before execution. Resolve current authority separately. The first three fixtures exercise distinct completion conditions.

| Procedure | Required result |
| --- | --- |
| Record an occurrence | One policy entry with the pinned original and provenance. No interpretations. Use episodic for outcomes and add prospective for the open plan check. |
| Retain an observation | One analyst entry, its source link and one interpretation with delivery provenance. |
| Investigate | One entry with three separately identified claims and the specified evidence for each. Require an authorised reviewer independent of the executor. |

All three require valid graph, attribution, classification, links, status and manifest. Use the [memory profile](../../../../chthonios-context/memory/index.md) and [approved vocabulary design](../../../../chthonios-context/docs/superpowers/specs/2026-12-16-memory-vocabulary-design.md).

- Write one `memory.chthonios.org/v1` Recollection per act in the authorised data graph. Set `memory.inGraph`, `prov.wasAttributedTo`, actual `prov.generatedAtTime` at first formation, `prov.wasGeneratedBy`, source context, identity and revision, and one or more concepts from `MemoryTypeScheme`. Keep that time stable across recovery. The activity records executor and `prov.used` pins for inputs and procedure, including the applicable policy plan for rule capture. Distinguish offered, delivered and cited evidence.
- Use one named `context.chthonios.org/v1` Statement per relationship and claim. Require exactly one `memory:recalls` original. Each `memory:interpretation` points to its own contestable Statement in the same graph. Set `spec.context` and `iac.chthonios.org/parent-resource` consistently. Add separate initial `context:candidate` status Statements for claims and relationships. Stop there. Validate identities, target types, scheme membership, cardinality and graph ownership independently of schema checks.
- Keep responses, challenges and corrections distinct. A private `memory:challenges` targets the precise claim. A correction gets a new claim and authorised replacement link. Only eval Evidence can supply `eval:supports` or `eval:refutes`. A citation alone makes no assessment of credibility. A change of confidence cannot rewrite the original author’s input history.

### Recover by inspecting committed work

| Observed state | Next authorised operation |
| --- | --- |
| Qualifying fact without coverage proof or funding | Record the specific exception. Establish authority and funding before accepting work. |
| Requirement without an assigned act | Assess any designated reuse candidate first. Accept the original intended act once if the rule calls for formation and its conditions hold. |
| Accepted, with no outputs or partial outputs | Claim the next missing step under the existing activity. Recheck permissions and limits. Preserve good outputs. |
| Outputs present, verification missing | Inspect exact outputs, complete or recover the manifest and run the designated check. Avoid re-executing the procedure. |
| Verification failed or pending | Preserve the determination and reasons. Repair only permitted omissions or await independent review. A new output version needs fresh verification. |
| Verified | Recover any outstanding settlement and assess each linked requirement separately. Repeated checks return the recorded outcome for the same inputs. |

Use an atomic conditional write per activity step and output role, including claim ordinal. One client wins. Re-read on contention. Fence stale writers after takeover. A replacement can continue an interrupted deterministic step from authoritative output identities. Reject a different payload at an occupied role unless an authorised repair explicitly versions it. For an uncertain external effect, recover the result by stable invocation identity or report an unresolved exception. Never repeat an unconfirmed non-idempotent effect. Represent uncertainty with a fixture, without adding a distributed scheduler.

Preserve the activity on worker death or withdrawal of the initiating appointment. Recheck the executor’s independent continuing mandate, graph access, retention rules and funding before each effect. An expired worker handle cannot authorise one. Block prohibited work and report the gap under current access. An authorised disposition may terminate further spending. The outstanding duty and prior determinations remain traceable.

### Limits on repair

A negative reuse assessment permits the **first** formation only if the historical rule authorises that fallback. An indeterminate assessment leaves a gap. Once the assigned act has been accepted, an unmet requirement, failed verification or authorised termination cannot automatically commission another act. Continue permitted repairs on an open activity. Otherwise record the unmet requirement and await an explicit remedy with a new decision, distinct slot, funding authority and link to the earlier act. Repeat reconciliation after each case and prove that it creates no new charge.

### What a bounded check covers

Reconciliation takes an authorised programme, purpose, half-open interval and work limit. Page through two sets independently within the permitted scope.

1. Check qualifying committed occurrences by **effective time**, including those with no request. Use the governing revision at that time. A late record about Monday can be discovered by checking Monday again.
2. Check all known outstanding work regardless of age. Include open formation obligations supplied by the service, recorded gaps such as unresolved coverage or funding, accepted work, unfinished settlement and pending assessments. A new coverage fact can resolve an old recorded gap on this pass.

An older occurrence outside the interval with no known obligation, gap or request requires an explicitly scoped pass over that earlier period. Report the period and coverage achieved. Make no global completeness claim. This limit avoids an unbounded history scan on each run.

Use stable service ordering and continuation for both sets so one cannot starve the other. Repeated passes may overlap. Apply the same operation keys, procedures and checks as the listener. A partial or restricted view cannot justify a duplicate or a clean bill of compliance. Record gaps only for authorised recipients.

## What a reader may conclude

**Verification** binds the activity, procedure and criteria revisions to an immutable manifest version. For each output identify its role, issuing context, qualified reference, stable identity, revision and integrity digest over defined bytes. Pin evidence and input records separately. Verify completeness, graph and reference integrity and required evidence against the actual outputs. Record the verifier, authority, time, reasons and result. Routine checks can be deterministic. Reject self-certification where independence is required. A lost verification reply recovers the same decision. A manifest preserves what was checked even if content later disappears.

**Assessment** answers a different question for each requirement. Record the assessor and authority, policy and requirement revision, obligation, assessment time, time assessed, manifest and evidence examined, reasons and outcome. Preserve satisfied, unmet and indeterminate results. A verified procedure can satisfy one requirement and leave another unmet. Reuse needs explicit permission and checks of subject, attribution, evidence, assurance and preservation. A later assessment adds history. It cannot confer authorship or independently discharge the plan check.

**Use** starts with an individual reference. An authorised client can inspect a receipt for progress, a permitted exception or a completed reference. Ordinary reasoning requires verified completion for the precise version. Formation, recovery, oversight and investigation may inspect unfinished work under their own grants. Other provisional use requires explicit permission for that recipient and purpose and a visible incomplete status. Verification alone never promotes a candidate claim.

Check current access to the graph, entry, links, targets, manifest and evidence before disclosure, including references in explanations. Withhold a restricted branch and anything that would reveal it, including through counts or errors. Denied and unknown lookups must be indistinguishable to an unauthorised caller. Suppress the entire entry if its required source link would disclose a restricted target. An authorised reader needing missing historical evidence receives a gap. A qualified direct reference may resolve to a permitted, identity-checked preserved copy or extract with verified provenance, byte range and digest. Never substitute revision 8 for missing revision 7. Routine retrieval excludes archive search. Use fixtures for preserved evidence. Create no archive or duplicate source on formation.

## Comparison with the commitment workstream

Run the [shared scenarios](../../commitments-and-custody.md#how-to-compare-the-designs) with controlled historical facts. Keep policy, custody, judgement and the continuing duty independently observable.

| When | Expected result |
| --- | --- |
| Monday | The Secretariat accepts the Orders plan check under revision 1. Drop its notification. A replacement can find the open duty before any memory exists. |
| Tuesday | Revision 2 permits retrospective review. No automatic backfill or commission follows. |
| Wednesday | Reconciliation under current permission forms one policy entry about Monday against revision 1. Two late deliveries add nothing. Revoked access instead leaves a reportable gap within authority. |
| Friday | A bounded Curator commission triggers a new review under revision 2. Monday is its subject. Record Friday’s recognition of Wednesday’s entry if sufficient. Require a distinct act when independence applies. The plan check stays open. |

Exercise the Secretariat’s personal interpretation through the same deliberate acceptance and formation service. Supply a controlled authorised caller with an active attempt, delivery proof for the acceptance and its own mandate and funds. Use the single-interpretation shape. No second model loop is needed. Supply the private overseer challenge and subsequent correction as existing versioned fixture records with their own provenance and access rules. Test retrieval, target validation and preservation of earlier judgements. Authoring challenges and corrections through the worker is outside this increment. Show separate perspectives, one original source and no change to the challenged Statement.

Repeat the custody example with a lost notification, two contenders for the last hard allocation, a full archive, absent facts and a dispute. Preserve January’s successful retention assessment alongside June’s failed integrity check. Trace the continuing duty and the currently authorised remedy or escalation.

## Acceptance checks

In addition to the demonstration and comparison cases, require offline tests with independently observable service state.

| Exercise | Evidence to assert |
| --- | --- |
| Race a RuleSession, a Route and two reconciliation clients | Compatible requirements share one activity, receipt, hold and output set. Each has its own assessment. Independent slots produce distinct acts. A repeated ordinary observation produces none. Introduce a conflicting procedure before and after acceptance and verify no competing hold or further disputed output. |
| Fail immediately before and after acceptance, lose the reply, retry and change the payload | No orphan hold before commit. One recoverable receipt after commit. No duplicate charge. Conflicting reuse fails. A closed attempt cannot create another request. |
| Vary authority and context | Deny forged fields, undelivered references, wrong revision, reused identity, other programme, expired authority, oversized message, private target and unauthorised payer. No protected content escapes. |
| Interrupt investigation after two claims and again after three | Exclude partial work from ordinary retrieval. Explicit provisional permission is purpose-specific. Resume missing work only. Require the independent verifier. Recover a lost verdict without repeating the investigation. |
| Change evidence or correct a claim | Preserve earlier manifest, verification and assessments. Expose missing or corrupt originals appropriately. Refutation affects the targeted claim only. |
| Exhaust funds, lose a worker, revoke a grant, interrupt settlement | Reconcile exact balances through all ancestors. Retain uncertain exposure. Block new unauthorised effects. A funded independent mandate survives its initiator. |
| Replace the client and page through mixed history | Recover accepted work and mandatory gaps for successes and failures without replay, including older known gaps. An unknown late record appears on a second pass over its effective period. Keep unrelated programmes isolated. |

Run `npm test` including type checks, existing worker, identity and dispatch regressions. Document the offline run, the two entries and how to interpret their receipts, separate assessments and account balances. Keep the live integration and scale claims explicit about what remains untested.

## Approved design choices

Use the scoped keys and explicit shared slot above, a single interpretation per supervised request, and separate formation reservations from uncommitted funds. The five-unit attempt and free routine checks are test tariffs. These choices make convergence, authority and accounting observable with the existing prototype.

Check known gaps across periods. Require a scoped revisit for undiscovered older occurrences. Pause disputed shared work and require a new decision before spending on a replacement act. The Secretariat exercises deliberate formation directly. The private challenge and correction exercise reading existing records.

The builder chooses module boundaries, interface names, tuple encoding, opaque ID generation, canonical byte representation, transaction and fencing mechanics, continuation format and fixture layout. Preserve the observable results above. This design leaves production storage, remotely exposed APIs and vocabulary bindings to later integration.

# How the Secretariat remembers a Ledger review

**Live demonstration** — A [triggered analyst](triggered-analyst.md) has run through native event delivery and supervised model execution. The workflow below describes the wider system and its offline rehearsals.

## The contract

- **In:** `POST /events`, from Chthonios only. The reply is an empty `202` and carries no result.
- **Out:** resources written to Chthonios.
- **Clients never connect to this server.** They read and write through Chthonios.

`GET /health` exists for the container runtime's own probe. A test fails if any other route is added.

## How the secretary represents the office

You talk to [the secretary](secretary.md) in your own CLI session. It is a persona, skill and hook from the kit, and reaches the rest of the system through Chthonios.

The **Secretariat** is the office the secretary represents. The office can keep a duty open while an analyst investigates and the person who requested the work is offline. When the secretary reports the outcome, it gives the evidence and any decision still owed. The service retains attribution. The rehearsals below use one standing coordinator called Secretariat to exercise the office’s responsibilities.

## The Ledger review

An analyst finds that Ledger reads an order number through an alias in mapping revision 7. The Secretariat accepts a duty to check the architect’s eventual plan against that finding. The analyst finishes, the worker exits and the plan arrives a month later. **How does the Secretariat know what it still owes?**

The answer starts with the accepted duty in Chthonios. Even if every notification is lost, the duty remains open until an authorised decision closes it, transfers it or escalates it.

The [commitments and custody decisions](commitments-and-custody.md) explain when responsibility attaches and how a reviewer can establish it after a missed notification.

## Follow one commitment

This is the intended workflow. The [demonstrations below](#what-can-i-run-today) exercise parts of it separately.

```text
Chthonios records the Secretariat’s duty and the finding it refers to
    │
    └── Native resource topic
          ├── Memory rule → record a recollection in the Secretariat’s graph
          └── Publication policy → if selected, send to the agent server
                                      └── Dispatcher checks subscriptions
```

The two branches run independently. The rule can record the acceptance while the Secretariat has no worker. The dispatcher can receive a publication before the recollection exists. Neither branch needs to wait for the other.

| Question | Where to look in this example |
| --- | --- |
| What does the Secretariat owe? | The open duty, its owner, the Orders mandate and any later disposition. |
| What did the analyst find? | The recorded result of the analyst’s attempt and its citation of mapping revision 7. |
| Why did it matter to the Secretariat? | Its recollection of accepting the plan check, linked to that duty and finding. |
| Can a worker act now? | The active appointment, current grants, commission, applicable wait and remaining budget. |

## Two ways to remember

**By policy.** Suppose the platform requires a recollection whenever the Secretariat accepts a duty. A Chthonios RuleSession can create it from the recorded acceptance. If that notification is lost, reconciliation can compare the accepted duties with the required recollections and fill the gap. The original acceptance supplies the evidence. No event replay or model call is needed.

**By judgement.** While investigating Ledger, the analyst notices that two namespaces reuse an alias. Within its mandate it can choose to remember why this made a simple name match unreliable. That interpretation belongs to the analyst’s instance graph. Sharing a lesson with the analyst class requires separate authority. The class can retain the lesson after the analyst retires.

## One acceptance, three perspectives

Suppose the Secretariat accepts the plan check once. Three records can help a later reviewer understand the same commitment.

| Who recorded it | What they retained |
| --- | --- |
| A policy acting for the Secretariat | The Secretariat accepted the duty to check the plan against the Ledger finding. |
| The Secretariat | “I took the check to include every use of this alias.” |
| The Orders overseer | “The mandate covers the Orders namespace. Billing needs a separate review.” |

The overseer can challenge the Secretariat’s interpretation without erasing it. To settle the question, consult the mandate revision that governed the acceptance. If the notification arrives twice, there is still only one acceptance.

## A month later

The plan arrives. A matching publication can resume a commission that is already authorised and waiting for that plan. If the notification is lost, an authorised review of outstanding duties can still find the Ledger check. If the mandate has expired, the duty remains visible to an authorised overseer and a new attempt must wait for authority.

The mapping has advanced to revision 8. To explain the original finding, follow the citation to revision 7. If that revision was preserved in an archive, check access before reading it. Report a gap if it is unavailable. Revision 8 answers a different question about Ledger today.

An ordinary check can finish with these direct references. For a wider historical search the checker can commission the Librarian. The Curator can assess whether a past exception should return to operational use. Several recollections citing the same preserved source still provide one source of evidence.

## What can I run today?

| Prototype | What it demonstrates |
| --- | --- |
| [Identity and lifecycle](identity-and-lifecycle.md) | A replacement client recovers the same Secretariat and a duty supplied by the test fixture. |
| [Supervised execution](execution.md) | A worker reads mapping revision 7 and returns an evidence-backed finding. |
| [Memory formation and reconciliation](memory.md) | After a failed attempt and a lost notification, a replacement client recovers two independently funded recollections. |
| [Bounded retrieval and attention](retrieval.md) | A replacement Secretariat worker uses the Librarian’s comparison and reopens the evidence before recommending an amendment. |
| [Class memory](class-memory.md) | A Billing analyst challenges an alias check and verifies the dependency against the contract. |
| [Preservation and curation](preservation.md) | The Secretariat follows a retired analyst’s citation and checks who undertook to preserve the evidence. |
| [HTTP dispatch](agent-dispatch.md) | A publication can record an observation without a model call or resume an eligible wait. |

These demonstrations use an in-memory test service. The context pack and Chthonios exercise related behaviour independently.

- The [context pack example](../../chthonios-context/memory/examples/README.md) loads three perspectives on an acceptance. It then follows two claims about Ledger, a private challenge, a correction and a shared preserved source. Its offline reader models permissions. The disposable service checks storage and queries.
- The [Orders commitment examples](../../chthonios-context/commitment/examples/README.md) trace responsibility through a handover. Compare their historical evidence with the [coverage and authority checks](commitments-and-custody.md#shared-contract-for-the-two-workstreams) before connecting the agent server to the installed vocabulary.
- The [Chthonios publication rehearsal](../../chthonios/docs/iac/knative.md#run-the-review-rehearsal) uses a RuleSession, direct HTTP capture and a broker stand-in. It deliberately drops a completion. A pending review is still discoverable. The next transport check is to send a publication to this server’s real `POST /events` listener and verify one authorised observation with zero model calls.
- The [ResourceScope service contract](../../chthonios/docs/iac/resource-scope-contract.md) defines how to observe collections and commit a conditional mutation. The 3.3c rehearsal models that behaviour locally. The live check must repeat both the missed refutation and the unrelated Billing change. The agent server remains responsible for the attention and assurance checks behind the recommendation.

## Memory and continuity

The [Phase 3 roadmap](../../chthonios-context-agents/docs/chthonios-vision.md#the-agent-server) groups this work under 3.3. The offline rehearsals now cover 3.3e. The [identity service](identity-and-lifecycle.md) keeps a stable class graph across revisions. Explicit disclosure and adoption govern which lessons reach a later analyst.

| Increment | What the Ledger review should demonstrate |
| --- | --- |
| [3.3a · Vocabulary](../../chthonios-context/memory/index.md) | One acceptance supports several attributed recollections. Each disputed interpretation can have its own evidence and correction. |
| [3.3b · Formation and reconciliation](memory.md) · [Design](superpowers/specs/2026-12-16-memory-formation-design.md) | Recover the analyst’s deliberate request and the policy record of a failed attempt after worker exit and a lost notification. Recover the Secretariat’s open duty independently of its recollections. |
| [3.3c · Retrieval](retrieval.md) · [Approved design](superpowers/specs/2026-12-16-bounded-retrieval-design.md) · [Plan](superpowers/plans/2026-12-16-bounded-retrieval.md) · [Working decisions](superpowers/notes/2026-12-16-bounded-retrieval.md) | The Secretariat commissions the Librarian, recovers its notes and reconsiders a Ledger counterexample even when its notification is lost. |
| [3.3d · Class memory](class-memory.md) · [Approved design](superpowers/specs/2026-12-17-class-memory-design.md) · [Plan](superpowers/plans/2026-12-17-class-memory.md) · [Working decisions](superpowers/notes/2026-12-17-class-memory.md) | A new analyst can learn an authorised lesson about aliases after both original analysts retire. Private working notes stay with their owner. |
| [3.3e · Preservation and curation](preservation.md) · [Approved design](superpowers/specs/2026-12-17-preservation-and-curation-design.md) · [Plan](superpowers/plans/2026-12-17-preservation-and-curation.md) · [Working decisions](superpowers/notes/2026-12-17-preservation-and-curation.md) | Follow an authorised citation to the retained revision or report a gap. Routine searches stay out of the archive. |
| [3.3f · Live agents and the secretary](live-agents.md) | First get a real response through the AI SDK. Deploy a service that runs an analyst on a real Event. Give the [secretary](secretary.md) a home in the CLI session, working through Chthonios. |
| 3.3f · Follow-through | Verify the wider workflow across Chthonios restarts and measure retrieval quality and cost as history grows to millions of observations. |

The Ledger rehearsal also exercises a narrow part of 3.5. The Librarian’s finding informs the Secretariat’s determination. General commissioning and scheduling remain open.

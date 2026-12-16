# Can the Secretariat still approve Orders?

A month after accepting a Ledger check, the Secretariat receives the architect’s plan. Its personal recollection of accepting the check is missing. The service still holds the duty. The [offline rehearsal](../test/retrieval-ledger.test.ts) asks what happens when new evidence arrives just before approval and nobody receives a notification.

From the repository root with Node.js 24 and the dependencies installed, run

```sh
node --test test/retrieval-ledger.test.ts
```

One test runs both branches. Each branch starts a fresh in-memory service. The supervisor launches a new child for every attempt, waits for it to exit and replaces the executor and scripted provider. No credentials, network service or neighbouring checkout are needed.

## Follow the records

1. **Interim finding.** The protected account identifies the outstanding duty. The plan and original finding arrive as pinned inputs. An offer gives the worker a way to request mapping 7. The dated synopsis calls the migration harmless but warns that its evidence basis has advanced. The Secretariat opens the source, saves a private note, releases the bulky mapping and requests a historical comparison. Its interim finding cites the confirmed delivery even after the text leaves the prompt.
2. **Research receipt and handover.** The receipt identifies one accepted request, `alias-history`. The Librarian works under its own commission, distinguishes the Billing lookalike and cites the earlier Ledger migration. Its inspection identifies the `orderNumber` field. The Secretariat recovers the attributed finding through the receipt without a completion notice. The handover carries citations and scope limits. The Secretariat still owes its own inspections.
3. **Recommendation and determination.** A replacement worker recovers the private note, receives the comparison and opens mappings 7 and 8. Its proof batch accounts for the duty, the comparison, the plan, the original finding and both mappings. The plan preserves the alias. The service links the successful recommendation to its assessed observations, disposition and checked revisions. Controlled reviewers separately assess the exception and the protected basis.
4. **Conditional decision.** Only now does a competing write commit. No publication reaches either worker. The decision authority checks the current scopes and permissions as it acts.

| Competing write | Recorded outcome | What survives |
| --- | --- | --- |
| Ledger adds a consumer whose bulk export bypasses the alias | `stale`, then `amendment` | The earlier determination and unsuccessful approval attempt remain in history. A third Secretariat worker receives the comparison again, inspects the original inputs, both mappings and the new counterexample, and explains why bulk export needs explicit coverage. |
| Only Billing changes | `approved` | Replaying the same operation returns the one committed approval. The programme separately authorises cancellation of the unused final start. |

The Secretariat’s duty remains open in both branches. Neither a finding nor a decision supplies a duty disposition. The [rehearsal helper](../test/retrieval-rehearsal.ts) checks the instance’s duty record separately after settlement.

## What the worker can request

The packet lists authorised proof requirements with the material, revision, level and kind of examination. The comparison keeps revision `r9` while the personal checks change from `r12` to `r37` after the Ledger write. The worker copies these values, the research terms and the private note address from its current prompt. The service checks the request again before acting. A required quote from a disclosure is visible only while that delivery is confirmed and still in the window.

A research question or handover can repeat anything its author saw. The service therefore keeps the permissions needed for earlier packets, including mandatory facts, unopened offers and released inspections. It checks the recipient's access to the combined dependencies and verifies the same disclosure under that recipient's permissions. The successful rehearsal gives each participant explicit access for the relevant purpose. Private note recovery also requires the current author's instance, permission and version.

The supervised search uses an index filtered for the appointment when the fixture is configured or relevant permissions change. Each search allows four pages, 24 examined candidates, eight links per node, depth three and 4,096 bytes of returned hits. A partial route keeps its usable prefix.

## Observed bounds

These measurements come from the scripted fixture on Node.js 24.14.0. Peak prompt bytes include the system instructions, context and retained history as sent to the provider. Output bytes measure the largest scripted decision. All byte counts use UTF-8.

| Attempt | Offers | Actions | Turns | Peak prompt bytes | Peak output bytes | Charged / reserved units | Shared units held after exit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Secretariat 1 | 2 | 19 | 7 | 25,644 | 528 | 14 / 20 | 52 |
| Librarian | 1 | 8 | 2 | 27,804 | 540 | 4 / 12 | 40 |
| Secretariat 2 | 2 | 17 | 6 | 28,721 | 3,110 | 12 / 20 | 20 |
| Secretariat 3, Ledger branch only | 3 | 17 | 6 | 29,882 | 3,756 | 12 / 20 | 0 |

The first release reduces the next prompt from 25,644 to 9,894 bytes. Each attempt allows 32,768 context bytes, 65,536 bytes per protocol message, 4,096 output bytes and 48 actions. The Secretariat has ten turns per start and the Librarian six. Model calls cost two units each. Retrieval actions consume slots even when free. The fixture clock advances one millisecond per provider turn against deadlines of 10,000 ms for review and 9,000 ms for research. These timings describe the test clock only.

The shared grant starts at 80 units. After the first settlement the service protects 40 for two more review starts and 12 for research. The Ledger branch spends 42 and leaves 38 available. Billing spends 30 and leaves 50 available after cancellation releases 20. Both end with zero held.

## Limits

The [formation rehearsal](memory.md) covers how verified recollections survive failure. This [3.3c design](superpowers/specs/2026-12-16-bounded-retrieval-design.md) exercises their use under bounded attention. Model choices and the timing of the competing write are scripted. Reviewer records are supplied by the controlled service. The fixture models a missed publication by withholding it entirely. [HTTP delivery](agent-dispatch.md) has separate tests.

[Live verification](architecture.md#memory-and-continuity) still needs to establish persistence across service restarts, transactional scope updates, transport behaviour and performance at scale. This rehearsal measures neither real model judgement nor production latency.

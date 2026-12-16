# What survives a failed Ledger attempt?

Use Node.js 24 from the repository root. With the locked packages cached locally, run the [offline rehearsal](../test/memory-ledger.test.ts).

```sh
npm ci --offline --ignore-scripts --no-audit
node --test test/memory-ledger.test.ts
```

A supervised worker reads mapping revision 7. Ledger consumes the order number through the `orderNumber` alias. The scripted provider asks to remember that dependency under request ID `ledger-alias`. The service accepts the request before the child exits. The next model needs two units and the attempt has zero. The journal records `failed` with cause `model-constraint` and no finding.

## Follow the money

Two model calls cost two units each. The read is free and submission costs one. The five-unit attempt has spent its entire reservation. The service also holds two units from the commission for formation. Each formation settles for one.

| Account and moment | Ceiling | Spent | Held | Available |
| --- | ---: | ---: | ---: | ---: |
| C1 and each ancestor at exit | 10 | 5 | 2 | 3 |
| C1 and each ancestor after recovery | 10 | 6 | 0 | 4 |
| Independent office grant after recovery | 10 | 1 | 0 | 9 |

Grant expiry stops new spending. An executor with current settlement authority can still charge measured costs against the original formation hold and release its remainder. An authorised termination can stop unfinished work. Each account in the original chain must still hold the exact reservation. Explicit withdrawal freezes disposition, and an uncertain charge stays held until the service can verify its outcome.

## Inspect both receipts

At exit the service holds one accepted request and one committed failure. Neither has a verified entry. The test drops the failure notification. An authorised replacement client calls `reconcile` for Orders over the fixture interval `[0, 100)` and checks outstanding work across all ages. It repeats bounded passes until the queue clears. The independent failure rule supplies the missing office request.

In the test’s `completed` helper, `inspect(store, access, receipt)` returns progress. On verification, pass `progress.completed` to `retrieve(store, access, progress.completed)`. Both calls require current authority. The receipt itself grants no access.

The controlled adapter’s internal `inspect` grant lets trusted service code examine a policy activity, including its source pins. This grant alone does not authorise reading source contents or disclosing those pins to a recipient. Use the projected `inspect` and `retrieve` functions in [the read interface](../src/memory/read.ts) for recipient-facing views. They check current access to the graph, source and visible branches. A reader with permission can see a gap if evidence disappears after verification. The original verdict remains in history.

| Graph owner | Author | Verified entry |
| --- | --- | --- |
| Analyst appointment | Analyst appointment | A semantic entry recalls mapping 7. Its one interpretation remains a candidate, linked to the delivered revision and digest. |
| Secretariat | Policy service | An episodic entry recalls the exact failed outcome without interpreting it. Only this entry satisfies the failure recording requirement. |

Each activity has its own manifest and verification. Verification checks the named outputs and evidence. Assessment records whether an entry meets a particular requirement. Delivering the delayed notification twice and checking again leaves the entries, charges and failed attempt unchanged. Recovery uses no further worker or model calls.

A separate test gives the Secretariat its own active handle and delivers the plan check acceptance. The Secretariat’s interpretation and the policy account cite one acceptance. The duty stays open. Omitting permission from the class policy blocks the personal request.

## Limits

The same in-memory service survives client and worker replacement. The test uses synthetic principals, a controlled clock and simulated listeners. It leaves [HTTP dispatch](agent-dispatch.md) unchanged. Discovery covers the requested period and known outstanding work. An undiscovered older occurrence needs a check over its own period.

The [3.3c rehearsal](retrieval.md) follows the Secretariat through a delegated review and a missed refutation notice. [Later increments](architecture.md#memory-and-continuity) cover class memory, preservation and curation. Live service persistence across restarts, deployed rules and performance at scale remain untested.

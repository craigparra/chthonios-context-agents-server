# Preservation and curation

The Orders analyst who checked a Ledger export has retired. Routine search finds mapping revision 8. Can the Secretariat still verify the analyst’s citation to revision 7? If the evidence is missing, who undertook to keep it available?

## Run the rehearsal

Use Node.js 24 from the agent server root. Run `npm ci` once if dependencies are missing. The [Ledger test](../test/preservation-ledger.test.ts) runs all four histories offline.

```sh
node --test test/preservation-ledger.test.ts
node --input-type=module <<'NODE'
import { rehearse } from './test/preservation-rehearsal.ts'
for (const branch of ['archive', 'late', 'gap', 'destroy']) {
  console.log(branch, await rehearse(branch))
}
NODE
```

Each call starts one [controlled service](../test/preservation-service.ts). The [rehearsal](../test/preservation-rehearsal.ts) returns a summary across several roles, with no source text. The clock, grants, standing undertaking, analyst’s judgement, specialist reviews and governing decisions are synthetic inputs. The service checks evidence and permissions as the history unfolds.

| Branch | Counterexample available on Monday | Citation after pruning | Custodian’s next action | Inspector’s disposition history |
| --- | --- | --- | --- | --- |
| `archive` | Yes | Revision 7 | Check again | Empty |
| `late` | No | Revision 7 | Check again | Empty |
| `gap` | Yes | Gap at 7 | Remediate and recheck | Empty |
| `destroy` | Yes | Gap at 7 | No work outstanding | `destroy` |

## Follow the citation

1. **Commit the finding.** The temporary analyst reads revision 7 and records a deliberate recollection. [Formation](memory.md) verifies the entry. Orders needs seven years of evidence. Keeping the last hundred revisions gives no minimum duration, so the service secures a verified copy. One conditional operation records the determination, accepted custody under the Orders custodian’s standing undertaking, capacity reservation and outstanding work.
2. **Lose the reply and notification.** A fresh client retries the exact request and recovers the receipt. A replacement custodian client starts a bounded scan without a notification, receipt or cursor. It verifies placement and leaves a periodic check due. The `archiveEffects` count stays at one.
3. **Retire the analyst.** The attempt ends with a finding and its exact reference. The rehearsal settles formation and checks balances throughout the funding chain. The Secretariat accepts a separate review of the next export. Even with that transfer, the programme cannot trace accepted custody until it can inspect the attachment. The rehearsal withholds the registry call while `beforeClearance` is `active`. Once the programme verifies the undertaking and reservation, the registry archives the appointment.
4. **Compare the accounts.** On Monday the counterexample was outside the analyst’s examination in both histories. In `archive` it was visible within the authorised scope. In `late` it enters that scope on Tuesday. The Investigator examines it on Tuesday. The Curator checks the qualification on Wednesday and upholds the finding for the named export only. The next preservation check records that renewed assessment. Monday’s recorded scope, examination and original assessment stay intact.
5. **Prune the original.** Revision 8 becomes current. The custodian rechecks protection before removing the operational revision 7. Routine [discovery](retrieval.md) returns only 8. Following the original citation requires access to the entry, source, retained location and provenance. A verified read leaves 7 in the archive.

## Inspect the gap

In `gap` the fixture makes the retained copy unavailable during the seven-year term. The next check fails and opens remediation under the existing duty. In `destroy` the clock advances to the end of the term. A separate governing order and impact reviews authorise destruction. Expiry alone gives no such permission.

The ordinary reviewer sees the same gap and empty `reviewerHistory` in both cases. The inspector needs disposition grants on the source and the individual record. Only the destruction branch shows a decision in `inspectorHistory`. The [archive tests](../test/preservation-archive.test.ts) also compare hidden and missing copies, commissioned research and explicit restoration.

## What deletion covers

The [disposition tests](../test/preservation-disposition.test.ts) inspect the service inventory directly. This privileged check covers original material, staging, retained copies, extracts, derived records, memory and execution records, indexes and operation history. The order removes quoting material and leaves the dependent Claim unsupported. The fixture permits a narrower lesson with independent support, the historical determination, digests and disposition metadata. An authorised retry and delayed archival work leave the deleted passage absent.

These checks cover only the bounded in-memory inventory. They establish no erasure guarantee for backups, external copies or process memory. Recovery replaces clients while the service remains available. Live transactions, restart durability and scale belong to [3.3f](architecture.md#memory-and-continuity).

See the [approved design](superpowers/specs/2026-12-17-preservation-and-curation-design.md) and [implementation plan](superpowers/plans/2026-12-17-preservation-and-curation.md).

# Class memory and shared lessons

Can a new Billing analyst use what two retired Orders analysts learned about Ledger? Follow the released alias check from its first use to a correction, then compare what Billing can see when the challenge is confidential.

## Run the rehearsal

Use Node.js 24 from the agent server root. Run `npm ci` once if dependencies are missing. With dependencies installed, the following checks run offline.

```sh
node --test test/lesson-privacy.test.ts test/lesson-ledger.test.ts test/memory-ledger.test.ts test/retrieval-ledger.test.ts
npm test
```

Expect zero failures. The first command includes the [formation](memory.md) and [retrieval](retrieval.md) rehearsals. The second type-checks the project and runs the full suite.

To inspect one run, print the main branch’s summary.

```sh
node --input-type=module <<'NODE'
import { rehearse } from './test/lesson-rehearsal.ts'
const run = await rehearse('namespace')
const { adoptions, certifications, dutyStates, earlierState, outstandingHolds } = run
console.log({ adoptions, certifications, dutyStates, earlierState, outstandingHolds })
NODE
```

Each branch keeps one in-memory service while supervised child processes exit and new workers start. Four performers use a scripted AI SDK provider. The test supplies independent decisions under separate mandates. No credentials, adjacent checkout or live service are needed.

## Follow the records

1. **Recover the contributions.** In the [rehearsal](../test/lesson-rehearsal.ts), the first analyst saves a private note and records `first-reader`. The broker loses the reply. Retrying returns the same receipt for one effect. The second analyst records `second-reader` and `derived-reader`. The report repeats the first source and occurrence, leaving two independent origins. Both analysts retire before Billing starts.
2. **Check the release.** The standing Curator proposes L1 on the shared class graph. Specialist assessment, endorsement, disclosure and adoption are separate decisions. Billing receives the approved alias check and its assumption that aliases are unique. The original mappings and private note stay with Orders. The policy also permits an independently assessed contract trace.
3. **Watch certification fail.** Billing cites the alias, records reliance and proposes `provisional-billing-alias-match`. Tax uses the same alias for another field. The scope changes without a notification. The certifier checks the current evidence and returns `stale`. The provisional finding stays under review.
4. **Trace the impact.** A fresh Billing worker challenges L1. The Curator follows two pages. A protected assessor checks the full index. One earlier decision stands. A successor checks the dependent decision against its own contract and obtains a separate reaffirmation and disposition. In the main branch, `earlierState` is `closed`. The [history fixture](../test/lesson-history.ts) preserves both original decisions.
5. **Close Billing’s duty.** The new finding rejects alias reliance and cites the contract and counterexample. Independent assessment and certification yield `certifications` of `['stale', 'committed']`. Only the Secretariat’s disposition closes the duty, so `dutyStates` is `['open', 'open', 'closed']`. The Orders plan review stays open under its own authority. Zero `outstandingHolds` means no financial reservations remain. The stale provisional finding still awaits review.
6. **Check succession.** The Curator proposes checking namespaces and contracts before confirming a reader. An explicit adoption decision changes `adoptions` from L1 to L2. A new worker retrieves L2. L1 remains suspended and accessible as authorised history.

The [Ledger test](../test/lesson-ledger.test.ts) also runs four controls. An unrelated Orders change allows the original Billing certification. An unavailable alternative or insufficient evidence leaves Billing open. Leaving the earlier review open still allows Billing’s own disposition and L2 adoption.

## Compare the confidential histories

The [privacy test](../test/lesson-privacy.test.ts) runs Billing twice. Routine review awaits renewed clearance. The other history contains a protected challenge and suspension. Both return `pending` and leave the duty open. A replacement worker reads the same historical L1 release with clearance required. The alternative remains available in both histories.

The test compares prompts, scripted replies including proof requests, ordered guidance, packets, notifications, visible scope pages and revisions, journal entries and scripted timing. It maps receipt UUIDs by first appearance and recomputes the corresponding card hashes. This checks the controlled fixture’s observable behaviour. It does not measure real network or process timing.

## Limits

The [approved design](superpowers/specs/2026-12-17-class-memory-design.md) covers the offline rehearsal. The [preservation rehearsal](preservation.md) covers archive retrieval in 3.3e. [Phase 3.3f](live-agents.md) starts with live model execution and an interactive Secretary. Service restart recovery and scale testing follow. General commissioning remains in 3.5.

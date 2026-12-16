# Executing a commission

The internal operation in [execute.ts](../src/execution/execute.ts) runs one attempt for an existing appointment. A trusted caller passes an authenticated actor, server context, appointment, commission reference and caller-generated attempt ID to `executor(deps).run(request, signal?)`. It returns one of three results.

| Kind | Meaning |
| --- | --- |
| `denied` | Admission or inspection failed. Only a reason is returned. |
| `existing` | The authorised caller receives the recorded snapshot. Running and unresolved starts retain their holds. |
| `finished` | The new attempt has settled. Check `snapshot.finish.status` before using its result. |

For [event-driven resumption](agent-dispatch.md#authorise-each-effect), the service supplies a stable attempt ID and an opaque activation for one wait. The dispatcher passes the activation as the third argument to `run`. The service rechecks the wait and dispatch authority at claim, before disclosing any prior result or reserving funds. Once admitted, execution continues under the commission’s authority.

An authorised retry through the same admission path with the same ID retrieves the same attempt. An intentional retry requires a new ID, authority, budget and a remaining attempt. A launch failure consumes the start. Only one attempt may be open for a commission. Independent commissions can run concurrently for one standing appointment. A terminal outcome stops the matching commission and blocks fresh starts for it. Other commissions continue.

## Run Ledger offline

Use Node.js 24 from the repository root. With the locked packages cached locally, run the following commands.

```sh
npm ci --offline --ignore-scripts --no-audit
node --test test/execution.test.ts
npm test
```

This example uses a real child process and a scripted AI SDK provider. The fixture assigns commission C1 to the Ledger analyst in Orders. The provider first requests the pinned research skill, then reads the permitted mapping and cites revision 7 in the finding.

```sh
node --input-type=module <<'NODE'
import { executor } from './src/execution/execute.ts';
import { modelAdapter } from './src/execution/model.ts';
import { scenario } from './test/execution-fixture.ts';
import { decisions } from './test/scripted-model.ts';

const { service, request, skill, mapping7 } = await scenario();
const standard = decisions([
  { kind: 'loadSkill', ref: skill },
  { kind: 'read', tool: 'readMapping', ref: mapping7 },
  { kind: 'answer', answer: 'Ledger reads the order number.', evidence: [mapping7] },
]);
const agent = executor({
  service,
  model: modelAdapter(() => standard),
  now: () => service.policy.now(),
});
const result = await agent.run(request);
if (result.kind !== 'finished' || result.snapshot.finish?.status !== 'succeeded') {
  throw Error('Expected a finished Ledger finding');
}
console.log(result.snapshot.finish.result);
NODE
```

The example needs no credentials, network access or live model. The service is an in-memory test implementation. It holds the result in the authorised attempt record under a reference scoped by context, programme and attempt. A SHA-256 digest covers the UTF-8 JSON encoding of the answer and evidence. A finding neither writes to shared memory nor closes the commission. A separate lifecycle decision controls the commission outcome.

## Remembering a delivered input

The [failed Ledger rehearsal](memory.md) enables `remember` in the terms, class policy and every grant policy. The parent also needs a memory adapter and current service permission. The worker can request one interpretation of an acknowledged input at the delivered revision. The parent returns an opaque receipt and includes it in the next authorised prompt if a model is affordable.

Submitting costs the attempt one unit. Formation has a separate reservation that survives failure. The 3.3b rehearsal retrieves each completed entry by reference. Selecting context for later workers belongs to 3.3c.

## Authority and limits

The service atomically claims the start and reserves the cap against the commission and each ancestor. The parent uses the handle's remaining balance for model selection. Model charges are bounded at dispatch. Every protected action, including a free context read or a recorded selection, consumes one action. Only actual generation calls consume turns. Unknown costs retain their maximum charge. Late measurements append evidence without changing settlement.

The injected clock and absolute deadline use milliseconds in the service's time domain. A separate elapsed-time timer bounds the attempt even if the clock stalls. The service measures `finish.elapsed` in monotonic milliseconds from admission. The parent checks authority at actual dispatch, before sending protected data to the child and before committing success. A withdrawal remains effective for that attempt even if immediately restored. Cancellation can withhold an in-flight response but cannot recall a request already sent.

Inject a controlled `reader` for persona and input access and optionally `skills` for descriptions and guidance. Both default to the service when neither is supplied. Each reader calls the supplied dispatch function synchronously at the actual read. The commission pins the persona and input reader through `terms.readerRevision`. The parent checks the adapter’s `revision` before calling it and at dispatch. The journal records `toolRevision` separately from the material’s revision.

The model adapter dispatches at provider invocation. The parent counts the full UTF-8 prompt, including the decision contract and validated history. The selected settings record the processing location and selection policy revision. Newly restricted material can force a model change before the next generation. Fixed trial settings remain binding. Only delivered input revisions qualify as evidence.

The journal records a validated parent read as `acquired`. The next valid turn request confirms that the worker received its initial context or the preceding resource reply. Only then does the journal record `delivered`. A failed launch, oversized reply or lost connection can leave acquisition on record without confirmed delivery.

## Process and recovery boundaries

The default launcher forks a fixed trusted worker with an empty environment and private IPC. It validates one sequenced request at a time. Skills and resources supply data. The parent retains model connections, service access and authority checks. Process separation limits failures and requires trusted worker code. The injectable launcher supports fault testing.

If a finish write throws, the original owner checks the recorded status using its handle. If the attempt is still running, the owner repeats the identical finish proposal once. No worker or action runs again. An open attempt keeps its reservation. Reading the result still requires inspection rights.

An observed child failure ends the attempt and the supervisor reaps the child. If the supervising client disappears without establishing the outcome, the service keeps the start unresolved and the reservation held. A replacement client with inspection rights can read that record. It cannot release the hold, relaunch the worker or start another attempt for that commission. The fixture demonstrates replacement clients sharing one service in memory. Recovery after service loss and resolution of abandoned starts remain outside this implementation.

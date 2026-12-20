# 3.3f.5 — Ask the secretary in ordinary language

> **Withdrawn 20 December 2026.** This put the conversation inside the agents server. See [the secretary](../../secretary.md).

A person can commission the configured Ledger check in the existing conversation. The secretary remains the only public voice.

> **You** › After the next Orders ingest, check which field Ledger reads.
>
> **the secretary** › I’ll check when the ingest finishes. The result will be here when you return.

> **You** › Keep an eye on Ledger.
>
> **the secretary** › Shall I check which field Ledger reads after the next Orders ingest?

## Approaches

Craig chose to act on clear instructions and ask one short question when the request is ambiguous. Confirming every request adds an unnecessary turn. Requiring fully explicit wording every time leaves the person guessing what to say. Questions about status, examples, quoted instructions, hypotheticals and refusals leave work unchanged.

## Proposed implementation

Use the existing supervised model turn to interpret the current message against the one available task. The server validates the decision against the person's wording and the recorded assignment. The model cannot choose a destination, supply a task, or arm the listener. When unsure, ask or stay read-only. Unrecognised responses and model failures create no duty.

Remember a clarification with its original request in the conversation. A direct affirmative answers only the immediately preceding open question for this speaker, conversation and assignment, including after reconnection. A refusal or change of subject retires it. Keep the existing explicit command for compatibility.

Use the existing single-writer check and verified LedgerRequested record. Acknowledge only after saving and arming. Repeating a request reports its current state. Never silently repurpose a completed or stale assignment. The context skill can pass an intentionally addressed follow-up to the conversation. A bare greeting remains free of commissioning and provider calls.

## Evidence

Test clear, ambiguous, declined, unrelated, repeated and stale messages, including a misleading model answer. Demonstrate the complete path on public data with a fresh assignment, close the CLI, deliver a native ingest Event and reconnect to the finding. Keep simultaneous assignments and cancellation of accepted work for a later phase.

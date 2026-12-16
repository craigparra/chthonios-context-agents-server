# Asynchronous HTTP dispatch

This summary covers the event portion of Phase 3.4. See the [running listener and HTTP contract](agent-dispatch.md) for the offline example, headers, limits and response permissions. The [Chthonios sender rehearsal](../../chthonios/docs/iac/knative.md#run-the-review-rehearsal) tests publication separately.

**Delivery is best effort.** Chthonios currently provides no event windowing or replay. An acknowledged event can be lost on restart or under load. Chthonios owns agent identities, memory and recorded work. The prototype uses a shared in-memory service for those records.

## Delivery contract

1. Check the sender and event envelope. Respond immediately to a valid POST with [HTTP 202 Accepted](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.3) and an empty body.
2. In the same process, match the event against the locally cached subscriptions. Group matches by recipient for this POST. Collapse equivalent effects on the same target within a scope and keep separate mandates and commissions distinct.
3. Check each recipient’s authority and available resources before starting work. Limit concurrency and count dropped events when capacity is exhausted.

The request waits for neither subscription matching nor model execution. Use in-memory dispatch only. Skip durable queues, receipts, retries and replay.

## Chosen stack

The prototype uses TypeScript on [Node.js 24](https://nodejs.org/en/about/previous-releases). It uses [Fastify](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/) to validate the HTTP envelope. For assignments that need a model, the [AI SDK](https://ai-sdk.dev/docs/agents/loop-control) supports varying models and tools between steps and [using MCP tools](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools). Keep those choices independent of the main service’s implementation.

## Checks

Run `node --test test/dispatch-http.test.ts test/dispatcher.test.ts test/dispatch.test.ts` from the repository root after installing dependencies.

- Block agent execution and verify the sender still receives an immediate 202.
- Match two equivalent subscriptions for one recipient and scope. Verify one effect for that POST.
- Send an unmatched event and verify zero model calls.

# HTTP dispatch and agent subscriptions

**Design record · 16 December 2026 · Event dispatch from Phase 3.4** · [Prototype guide to HTTP dispatch](../../agent-dispatch.md)

The Orders team finishes an ingest. Its skill writes an ordinary Chthonios Event. A specialist can record the occurrence without starting a model. A waiting analyst can resume an existing commission. If a prescribed review is required, a rule can announce that the review is ready. The Secretariat can then request commissioning under a separate grant.

The publisher knows what happened. Chthonios holds workflow state, subscriptions and authority. The agent server determines whom to notify and which responses may proceed. A worker needs to understand only its own commission.

This design brings dispatch forward. The roadmap still assigns memory and continuity to 3.3, scheduling to 3.4 and general commissioning to 3.5. Build on [identity and lifecycle](2026-12-15-agent-identity-and-lifecycle-design.md) and [supervised execution](2026-12-15-agent-execution-design.md).

## Approaches and decisions

| Decision | Options considered | Choice and trade-off |
| --- | --- | --- |
| Coordination | Independent reactions, a prescribed workflow for every change, or a combination | Default to choreography. Use explicit orchestration when a constitution, mandate or commission prescribes a process. Rules and Routes in Chthonios own those transitions. Both publication paths can describe the same work. |
| Publication | Forward selected fields, wrap data in a JSON envelope, or send the native resource with HTTP metadata | Preserve the complete native resource. This permits precise local matching and costs more bandwidth. Publishers must limit the feed to resources the receiving service is entitled to process. |
| Configuration | Embed interests in each class revision or select independent resources by label | Use independent, versioned AgentSubscription resources. This permits changes without redefining a class and requires independent control over both labels and content. |
| Response | Activate a model for every match or delegate a declared response outside the agent | The server delegates observe, resume or initiate. This avoids inference for routine observations and requires separate authority checks. |
| Matching | General expressions, rules in the dispatcher, or bounded structural matching | Use exact declarative matches. Complex conditions, history and joins stay in the existing rules machinery. |

The examples use proposed names and defaults. The prototype tests the contract against a controlled service. The separate [Chthonios rehearsal](../../../../chthonios/docs/iac/knative.md#run-the-review-rehearsal) exercises publication. Connecting the two remains an integration check.

## One HTTP interface

Use TypeScript, Node.js 24 and Fastify. Accept one publication per `POST /events`. Use [CloudEvents 1.0 binary HTTP mode](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/bindings/http-protocol-binding.md#31-binary-content-mode). The body is the native Chthonios JSON resource, including its metadata and spec as published. Keep the envelope entirely in HTTP headers. The example omits authentication and connection framing.

```http
POST /events HTTP/1.1
Content-Type: application/json
ce-specversion: 1.0
ce-source: urn:chthonios:orders
ce-id: 7f45dd62-6854-4c4a-9247-79df9894bc91
ce-type: org.chthonios.iac.v1.Event
ce-verb: create
ce-cid: 43df9687-aca3-4c1a-b699-4a49ba74dc34
x-chth-correlation-id: 43df9687-aca3-4c1a-b699-4a49ba74dc34
x-chth-iac-event-id: 7f45dd62-6854-4c4a-9247-79df9894bc91
x-chth-iac-event-timestamp: 1797379200000
x-chth-iac-event-api-version: iac.chthonios.org/v1
x-chth-iac-event-kind: Event
x-chth-iac-event-namespace: orders
x-chth-iac-event-name: ingest-completed-7fa291
x-chth-iac-event-verb: create

{
  "apiVersion": "iac.chthonios.org/v1",
  "kind": "Event",
  "metadata": {
    "namespace": "orders",
    "name": "ingest-completed-7fa291",
    "annotations": {
      "iac.chthonios.org/parent-resource": "prov.chthonios.org/v1/orders/Entity/corpus",
      "iac.chthonios.org/revision": "1",
      "context.chthonios.org/protocol": "1",
      "context.chthonios.org/process": "ingest",
      "context.chthonios.org/transition": "completed",
      "context.chthonios.org/workflow": "ingest-7fa291"
    }
  },
  "spec": {
    "type": "Normal",
    "reason": "IngestCompleted",
    "action": "ingest",
    "reporter": "chthonios-context-agents",
    "time": 1797379200000,
    "note": "Completed ingestion of the Orders corpus.",
    "context": { "statementsCreated": 1247 }
  }
}
```

### Publication identity

- Require `ce-specversion: 1.0`, a configured `ce-source`, nonempty `ce-id`, `ce-type` and `ce-verb`. Keep the original adapter's `ce-cid` for correlation when available. Map the authenticated sender and allowed source to exactly one server context. A source or subject header alone confers no authority.
- For native publications preserve the topic publication ID as `ce-id`. Use the fully qualified resource type, for example `context.chthonios.org/v1` and `Statement` become `org.chthonios.context.v1.Statement`. Reverse the API group labels, then append version and kind. Match API version and kind independently from the body. A native Event is an ordinary resource publication.
- Rules and Routes can also publish an explicit type such as `org.chthonios.context.evidence.review` with a native resource as its body. Give each new publication a fresh ID. Retain the original correlation and use `x-chth-causation-id` for the causing publication under the same source. Use the triggering verb in `ce-verb`. A configured source has an explicit list of allowed workflow types and body kinds. Keep that list disjoint from native types.
- The direct adapter preserves available `x-chth-iac-event-*` identity fields shown above, plus `resource-id` when present, and `x-chth-correlation-id`. For an explicit publication, any event ID supplied there identifies the new publication. Keep the triggering ID separately. The timestamp is publication time in epoch milliseconds. Event `spec.time` is occurrence time. The resource database ID is opaque and can be absent from JSON.
- Permit delivery with only the required CE headers and resource. Treat extra Chthonios headers as optional across a broker. Compare duplicated IDs, correlation, verb and resource identity when present. Reject conflicts and duplicate contract headers case-insensitively. Preserve the publication ID across forwarding. Never use a correlation ID as a work identifier.
- Allowlist outbound metadata. Omit caller credentials, passphrases, groups, execution context and execution results. Do not propagate request headers into a worker. Keep arbitrary transport metadata under `x-chth-*`. A publisher must use the resource payload overload and avoid double-encoding the JSON.

### Admission and delivery

Authenticate locally through an injected sender verifier. The offline fixture maps test credentials to allowed sources and publication types. Check content type, size, JSON shape, header agreement and resource identity before acknowledging. Require a JSON object with nonempty apiVersion, kind and metadata.name. Preserve the distinction between global and namespaced resources. Require a namespace for namespaced kinds. Use a source-bound kind catalogue, including scope, supplied locally. Reject ambiguous or duplicate JSON members.

Respond with an empty **202 Accepted** immediately after validation. Use 401 for missing or invalid credentials, 403 for an unauthorised source or publication, 400 for a malformed contract, 413 for excessive size and 415 for unsupported content. The request never waits for route matching, service lookups, agent work or model calls.

Schedule accepted work asynchronously in memory. Bound body size, pending publications, concurrent dispatch and concurrent agent attempts. Drop excess work and count it. No durable queue, delivery receipts, retries, windowing, cross-POST deduplication or replay. An acknowledged publication can be lost. An unmatched publication costs no model call.

## Meaning in the resource

Ordinary resources and Documents can carry current state. A native `iac.chthonios.org/v1` Event records a meaningful occurrence. Keep the existing parent-resource reference, Event reason, severity, note, reporter, time and optional context. Use these proposed string annotations on protocol-aware records.

| Key under `context.chthonios.org/` | Meaning |
| --- | --- |
| `protocol` | Version of this annotation convention, initially `1` |
| `process` | Stable activity name, for example `ingest` |
| `transition` | Occurrence within the process, for example `started`, `completed` or `failed` |
| `workflow` | Stable identifier shared by related occurrences within their graph and server context |

Keep the values extensible. Use the existing graph reference for scope. A plain resource or a legacy Event remains eligible for explicit native matches. A protocol-dependent subscription must match the supported version. Avoid guessing semantics from prose or supplying missing annotations.

An ingest start, ingest completion and scoring completion each create a distinct Event. Repeated observations of exactly the same failure can update that Event's `spec.series.count` and `lastObservedTime`. Subscribe to creation for first occurrences. Updates require explicit interest. A snapshot alone cannot establish that a counter increased. A rule that needs to detect an increase must establish that transition upstream.

The toolkit's existing `record_graph_event` identifies one outcome by graph, session and workflow. Supporting multiple milestones in that workflow will require a separate producer change. Preserve existing outcome identities and give additional occurrences stable distinct identities. A repeated write of the same occurrence must not manufacture a recurrence.

## Subscription resources and routing

Chthonios stores configuration. The agent server loads and interprets it. The following fragments show an AgentClass selector and a separate resource, following the RuleSession and RuleSet pattern.

```yaml
# In the approved AgentClass spec
subscriptionSelector:
  matchLabels:
    role: evidence-analyst
    status: active
---
apiVersion: agent.chthonios.org/v1
kind: AgentSubscription
metadata:
  namespace: agent-system
  name: observe-ingest-completion
  labels:
    role: evidence-analyst
    status: active
spec:
  match:
    apiVersion: iac.chthonios.org/v1
    kind: Event
    verbs: [create]
    annotations:
      context.chthonios.org/protocol: "1"
      context.chthonios.org/process: ingest
      context.chthonios.org/transition: completed
  response:
    type: observe
```

For precise Statement matching, replace the match block with a structural predicate. The references below are illustrative. Resolve vocabulary through the authorised service when preparing configuration.

```yaml
match:
  apiVersion: context.chthonios.org/v1
  kind: Statement
  verbs: [create, update]
  fields:
    spec.subject.apiVersion: foaf.chthonios.org/v1
    spec.subject.kind: Person
    spec.object.apiVersion: foaf.chthonios.org/v1
    spec.object.kind: Organization
```

**Proposed matching rules**

1. Select approved subscription revisions in the class's configuration namespace and server context. Require exact agreement on every selector label. Missing or empty selectors select nothing. Authority to activate a revision covers its labels, response and content. A label alone grants no admission.
2. Require exact apiVersion, kind and a nonempty verb list. Omitted `ceType` means the native type only. An explicit workflow subscription supplies its exact `ceType`. Optional namespace, name, labels, annotations and fields further narrow the match. All conditions must hold. Each verb in the list is an alternative.
3. Label and annotation keys are literal, including dots and slashes. Field paths descend through own object properties under `spec` by simple dotted identifiers. Compare string, Boolean and safe integer values exactly. Missing paths fail. Reject unknown operators, empty segments, prototype keys, wildcards, arrays as operands, regular expressions, scripts and unbounded searches. Compare complete references when targeting an individual RDF term. A name alone cannot identify it.
4. Bind subscriptions to active appointments using authoritative scope bindings. Each binding identifies the server context, appointment generation, class revision, programme, mandate, allowed subject scope and response grant. Include the exact commission for temporary agents and for resumption, or the commissioning policy for initiation. Derive graph scope from the qualified graph or a permitted resource relationship. Require positive scope agreement. A namespace alone cannot establish a programme.
5. Index candidates by source context, publication type, apiVersion, kind and verb. Narrow by namespace and frequently selected keys as useful. Match only candidates. Never scan instance memory or invoke a model to route a Statement.

Load one complete, immutable, revisioned snapshot per context through a replaceable service interface. Configuration, adoption, appointment and grant changes trigger refresh. Refresh periodically as well because notifications can be lost. Swap only after validating the whole snapshot. Ignore older refresh results. Capture one snapshot per accepted POST. If missing or expired, drop and count. On refresh failure use the last good snapshot only until its configured expiry. Recheck the current binding, selected revision and authority before any effect, including an observation. A stale match can be denied, never redirected into a new scope.

## Response delegation

Group matches once per recipient per POST. The recipient is an appointment within a server context. Keep separate programme, mandate and commission scopes inside that delegation. Never pass a combined payload to the agent. Within each scope collapse equivalent responses to one effect per target. Preserve all matching subscription references for attribution. Different permitted responses can coexist. No precedence or automatic escalation.

| Response | Controlled effect in this increment |
| --- | --- |
| `observe` | Record a scoped observation in the instance's authorised memory through a service port. Store publication and subscription references, the resource identity and revision when available, occurrence metadata and scope. Keep the body out of permanent memory. Zero model calls. |
| `resume` | Resolve a waiting responsibility to one existing commission and a service-issued attempt ID for that activation. Use [the executor](../../execution.md) under the current principal. Validate admission, grant chain, limits and any pinned trigger again. A new worker may run. The previous worker has exited. |
| `initiate` | Submit a scoped request to a commissioning policy under explicit delegation. The fixture records an authorised request for review. Creating classes, appointments, commissions or launching a worker from that request belongs to later work. |

The controlled service supplies explicit grants for observation, resumption and initiation. Authorising a subscription change requires delegated configuration authority for observation, authority over the operational responsibility for resumption or commissioning policy authority for initiation. Independently check the executing principal's current permissions at the point of each effect.

### Which work may this publication wake?

The following are proposed defaults for the controlled service.

**Verify scope.** The published parent annotation or Statement context is a routing hint. Before an effect, the service must confirm the qualified resource and its association with the permitted graph or other authorised subject. Use a trusted record for the exact revision or a trusted publication record binding the source and publication ID to that occurrence and scope. Check current access as well. A resource that moved or was deleted needs an independently verifiable record of its earlier scope. Where neither proof exists, including an unversioned resource with no such record, count a denied response. Never infer historical membership from a same-named current resource. The fixture supplies these facts explicitly and needs no replay store.

**Resolve one activation.** A waiting responsibility or commissioning opportunity has a service-owned identity and an expected occurrence. The service binds it to the authorised scope, target commission or policy and a specific resource revision or recorded occurrence. For example, the Orders analyst is waiting for revision 7 of the Ledger mapping. Both a native update and an explicit review notification carrying that revision can satisfy the same wait. A delayed publication of revision 7 cannot wake a later wait for revision 8. Distinct occurrences sharing a workflow ID remain separate. If several waits could satisfy one target ambiguously, decline that response. The dispatcher cannot choose the newest wait by arrival time.

**Claim once.** Each waiting activation resolves to one stable attempt ID. Reuse Phase 3.2 atomic admission to prevent a second launch or charge. A fresh intentional attempt requires a new authorised activation. Two requests for the same commissioning opportunity likewise identify the same scoped request. This protects work across publications without tracking delivery history.

**End dispatch authority at handoff.** Check the binding and response grant in the same conditional operation that commits an observation, accepts a commissioning request or admits an attempt. For resume, carry the binding revision and activation identity through to the service's claim operation. An earlier asynchronous check alone leaves a race. Preserve the existing admission path for independent callers. Disabling a subscription blocks subsequent handoffs. An admitted attempt continues under its own commission. Withdrawing the applicable mandate or closing the commission still stops that work through the existing execution guard.

Treat the body as a historical snapshot for matching. Resolve current work and authorised inputs from the service. A trigger supplied as evidence must match the exact permitted revision in the commission terms. Never substitute the latest resource for a missing revision. Never forward the incoming document, note or annotations directly to the model. Knowledge access, graph writes and protected actions require their own permission. Withdrawal, closure or reassignment can prevent a response even after a valid POST.

## Integration boundaries and acceptance

The first implementation uses a real local HTTP listener and the existing supervised worker with the scripted SDK provider. Use a controlled service for configuration, identity, permits, observations, waiting work and commissioning requests. Keep the existing 210 tests offline. Use no live model, running Chthonios installation, Kubernetes or broker.

Separately migrate the main server's publisher, RuleSession integration and trigger receiver from the Launch 2 design. Preserve the original CE ID instead of minting a second one in the HTTP route. Keep direct delivery and broker delivery interchangeable. Rule-driven changes must publish the intended committed resource revision. Avoid loops by making each transition invalidate its own precondition. Leave state-machine logic, transforms, parallel joins and compensation in Chthonios. Pending work remains discoverable if a notification is dropped.

Verify these scenarios before integration.

1. POST the sample Event and a Statement through a real socket. Block the matcher and the worker separately. The sender receives an empty 202 in both cases. A malformed, oversized, unauthorised or contradictory message never dispatches.
2. Deliver the same native resource with and without optional transport headers. Verify equivalent routing. Exercise an explicit workflow publication with a separate ID, a custom verb and an unwrapped resource. Test an Event update separately from a creation.
3. Match a high-volume Statement fixture against many unrelated subscriptions. Count candidate evaluations and model calls. Unrelated type buckets must remain untouched. Prove exact API group, RDF field, graph, annotation and label matching. Reject executable and malformed configuration.
4. Match two interests for the same target and one interest for a different response. Verify one recipient delegation, one effect per distinct authorised target and independent denials. An observation and a commissioning request each require zero generations.
5. Exercise two programmes under the standing Secretariat and two temporary instances of one class. Withdraw Orders between matching and response. Procurement continues. No private payload, authority or budget crosses scopes.
6. Resume Ledger against authorised mapping revision 7 through the real executor. Race native and explicit notifications for the same activation. Expect one start, one worker, one charge settlement and an evidence-backed result. Reject delayed revision 7 against a new wait for revision 8, a forged graph parent, an unverifiable move, an expired grant and a closed commission. Disable the subscription before claim and again in a separate test after claim. Only the admitted attempt can continue, subject to live commission checks.
7. Replace subscriptions during a dispatch. Test old refresh completion, failed refresh, expiry and disabled labels. Verify one snapshot per POST and current authority at each effect. Exhaust capacity, restart and confirm no automatic replay.
8. Keep bounded counters for accepted, invalid, unmatched, denied, dispatched, failed and dropped work. Distinguish capacity and expired configuration. Exclude credentials, raw bodies and private selector values from diagnostics.

The builder chooses module boundaries, index layout, fixture identifiers, deterministic test barriers and configurable finite limits for payload size, matching depth, fan-out, concurrency and refresh intervals. Production authentication, durable adapters, general memory retrieval, scheduling, additional workflow vocabulary and changes to the other repositories remain separate tasks.

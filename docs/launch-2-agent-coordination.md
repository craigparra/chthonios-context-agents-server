Having looked through Launch 2, I think there's a much more powerful architectural pattern here than simply using Chthonios as the event source for the agent server.

**Chthonios itself can be the distributed workflow engine, with agents participating as specialised, asynchronous workers.**

That has significant implications for how much machinery we actually need to build.

## 1. What Launch 2 demonstrates

I traced the LRS and LVM lifecycle through the two RuleSessions, seven RuleSets and 37 rules, including the corresponding Knative consumer test implementation in the original ESB.

The essential pattern is remarkably consistent.

```text
Resource created or changed
          │
          ▼
    Resource event
          │
          ▼
      RuleSession
          │
     Matching rules
          │
          ├── Mutate resource locally
          ├── Record an Event
          └── Publish a CloudEvent
                      │
                      ▼
               Remote worker
                      │
               Annotate / transform
                      │
                      ▼
                Resource event
                      │
                      └── Repeat
```

The resource carries the state machine. The rules recognise when transitions become possible. The remote workers understand their particular responsibilities.

Nobody needs to hold the entire workflow in process memory.

### Sequential delegation

In [LaunchVMProvisioning.yaml](../../bus/launch2_system_resources/rulesets/LaunchVMProvisioning.yaml), the rules establish a progression through individual operations.

```text
Set properties
      ↓
Set VM name
      ↓
Allocate IP
      ↓
Create VM
      ↓
Configure dependencies
      ↓
Bootstrap
      ↓
Finalise
```

Each step establishes its own `Pending` annotation before publishing the CloudEvent. The remote worker records completion, triggering the next evaluation.

The same mechanism could coordinate an ingest, evidence assessment, ontological review and reconciliation.

### Parallel delegation and convergence

The most interesting example for our purposes is [LaunchVMDeprovisioning.yaml](../../bus/launch2_system_resources/rulesets/LaunchVMDeprovisioning.yaml#L53).

One rule establishes seven pending operations in a single annotation mutation, then publishes seven CloudEvents. Separate rules recognise successful completion or failure.

Translated into our domain, that might look like this.

```text
                 IngestCompleted
                        │
               Establish review work
                        │
       ┌────────┬───────┴───────┬────────┐
       ▼        ▼               ▼        ▼
    Evidence  Ontology      Consistency  Coverage
    analyst   analyst       analyst      analyst
       │        │               │        │
       └────────┴───────┬───────┴────────┘
                        ▼
                Evaluate completion
                        │
                 ReviewCompleted
```

This is particularly well suited to your preference for many narrowly scoped agents working in concert.

### Local and remote mutation

[LaunchResourceSetActions.yaml](../../bus/launch2_system_resources/rulesets/LaunchResourceSetActions.yaml) demonstrates another important distinction.

A rename can be handled entirely within a rule using a transformation, annotation and Event creation. Other operations are delegated remotely.

We should preserve that freedom. A model should only become involved when the work genuinely benefits from judgement.

## 2. How this changes the responsibility of the agent server

I would draw the boundaries as follows.

| Component | Responsibility |
|---|---|
| Chthonios resources | Durable state, knowledge, identity and obligations |
| Annotations | Machine-readable state and transition information |
| Events | History of meaningful occurrences |
| RuleSets and RuleSessions | Deterministic recognition and advancement of workflows |
| Routes | Integration, transformation and delivery |
| CloudEvents | Transport between independently executing components |
| Agent server | Subscription matching, execution, supervision and accounting |
| Agents | Judgement, reasoning, investigation, delegation and authorised mutation |

This also gives us a useful architectural principle.

**An agent need only understand its own part of a workflow.**

An evidence analyst needn't know that an ontologist will subsequently review its findings. It fulfils its commission, records the result and announces what happened. The rules and interested agents determine what follows.

## 3. Revisiting the CloudEvent protocol

I've changed my view slightly on `ce-type` after seeing the rules.

There are actually two useful publication paths.

| Publication | Example `ce-type` | Origin |
|---|---|---|
| Native resource change | `org.chthonios.context.v1.Statement` | Resource topic |
| Native Event creation | `org.chthonios.iac.v1.Event` | Resource topic |
| Explicit workflow notification | `org.chthonios.context.evidence.review` | Rule or Route |
| Explicit workflow notification | `org.chthonios.context.ontology.review` | Rule or Route |

I'd support **both native and explicitly typed publications through the same HTTP interface**.

The native path allows agents to subscribe independently to anything happening in the service. The explicit path allows a workflow rule to announce a particular opportunity for work, much as Launch 2 already does.

Both retain the raw resource body, CE headers and appropriate `x-chth-*` headers. An explicit publication would have its own event ID and retain the originating correlation and causation information.

Neither path grants execution authority.

## 4. What I'd simplify from Launch 2

The complexity is most visible in the exhaustive annotation conditions in the provisioning rules. As the number of steps grows, each rule has to understand more of the surrounding workflow.

There are several lessons worth carrying forward.

- **Make transitions invalidate their own triggering conditions.** This prevents recursive event cascades.
- **Keep workflow state independent of the transport.** Prefer domain annotations over `knative/<step>` annotations.
- **Give concurrent commissions independent progress records.** Avoid making one heavily contested resource carry the state of hundreds of workers.
- **Check current state before acting.** A delivered event is a historical observation and may already be stale.
- **Make completion conditional on the expected commission and state.** A late worker must never overwrite a subsequent decision.
- **Keep deterministic mutations under controlled operations.** Agents should have narrowly authorised tools for annotations and transformations, with executable transformation logic maintained by the platform.

The existing Chthonios [Launch V2 architecture notes](../../chthonios/docs/iac/launch-v2.md#known-hazards) also document the operational consequences of recursive rule firing and synchronous callbacks.

One consequence of our best-effort delivery decision is that a `Pending` operation can remain outstanding if its notification is dropped. That's acceptable for the first implementation, provided the obligation remains discoverable.

## 5. Implications for the roadmap

I think we have identified an independent foundation task in the main Chthonios repository.

- Restore the CloudEvent publisher and receiver.
- Restore the `ResourceKnativeEvent` integration with the rules engine.
- Verify annotation and transformation behaviour through the complete event cycle.
- Establish the common HTTP header contract.
- Exercise a small asynchronous workflow with both local and remote mutations.

The current server already has much of the underlying machinery. The rule session implementation still references the missing Knative publisher, and the annotation and transformation operations exist under their current API names.

The agent server can develop against that contract independently.

## The important architectural question

I see two complementary ways of coordinating agents.

**Choreography** — agents subscribe to occurrences, fulfil their responsibilities independently and publish further occurrences. The progression emerges from their interactions.

**Orchestration** — an explicit workflow, expressed through rules and resource state, determines which responsibilities become actionable, when they can proceed and when the overall work is complete.

Launch 2 is predominantly the latter. Our agent model lends itself naturally to both.

My inclination is that **choreography should be the default for knowledge activity, with explicit orchestration wherever the constitution, a mandate or a commission requires a prescribed process**.

For example, discovering a contradiction might attract several interested agents independently. Accepting a change to a platform policy might require a strictly prescribed sequence of independent reviews and approvals.

Does that distinction fit your thinking?

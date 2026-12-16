# Recover an agent after a client restart

**Prototype scenario for Phase 3.1** · See the [identity design](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md) for constitutional authority, panel mandates and the full acceptance scenarios.

The Secretariat coordinates an orders review for one panel. It commissions two analysts to check whether Ledger and Billing read an order number. The analysts finish and their instances are archived. The Secretariat still owes a check of the architect’s plan. Can a fresh worker recover that obligation and identify who made each finding?

## Graph ownership

| Class | Instances in the scenario | Memory graphs |
|---|---|---|
| Secretariat, standing | One coordinator across panels within the server context | One class graph and one coordinator graph |
| Dependency analyst, temporary | One analyst for Ledger and one for Billing | One class graph and two distinct analyst graphs |

The two classes and three appointments give us five distinct graph identities. A class owns experience shared across its appointments. Each instance owns its own working history. The Secretariat remains responsible for its duty. It needs a reference to the returned evidence and can leave the analyst’s private working context in the analyst’s graph. The [Ledger walkthrough](architecture.md) explains how the duty and the Secretariat’s recollection of it relate.

## Checks for the first implementation

The [continuity tests](../test/continuity.test.ts) supply the findings and outstanding duty as fixture data. A restart replaces a registry client while the same in-memory service holds the records. The [execution guide](execution.md) shows how a worker produces a finding.

1. Establish both classes. Bind each class revision to an exact persona profile version. Keep the class memory graph stable through revisions.
2. Request the standing appointment concurrently from two workers. Verify that only one identity and one instance graph exist. A new request for a different standing instance must fail.
3. Interrupt a temporary appointment after graph allocation. Retry the same request and account for the original graph. Verify that an incomplete appointment cannot act. A separate appointment for the other analyst must yield a distinct identity.
4. Suspend one analyst. Verify that it cannot start work. Reinstate it under current authority. Rotate the other analyst’s credential and verify that earlier records still identify the original actor.
5. Record both findings and the coordinator’s outstanding obligation. Archive both analysts. Verify that each finding retains its provenance and that neither analyst can resume work.
6. Discard all local caches and restart on another worker in the same server context. Recover the same coordinator, five graph identities and outstanding obligation. An expired grant must prevent new work while leaving the obligation visible.

## Registry behaviour

Given the same authorised standing appointment request, two workers recover the same participant and memory graph. A conflicting request for a different occupant fails.

### Prototype boundary

The [registry](../src/identity.ts) uses a service interface for revision lookup, atomic conditional writes and graph allocation. Its [test service](../test/service.ts) simulates those operations in memory. The test policy supplies decisions and principal identifiers. It does not authenticate callers or implement a grant service.

The prototype accepts a fully qualified class reference and opaque revision and persona version IDs. It assumes the store has verified those IDs and the class lifetime. A real adapter must resolve them against the service before use. The toolkit’s [logical resource model](../../chthonios-context-agents/docs/superpowers/specs/2026-12-15-agent-resource-model.md#current-contracts) describes what already has an API representation.

An appointment reserves a pending identity, ensures both graphs have the expected owners and rechecks authority before activation. The prototype creates the class graph lazily on first appointment. A temporary request ID is unique within its class and server context. Retrying with changed contents is a conflict. A suspended or archived appointment remains in its original slot.

The eligibility check answers whether a named principal could start a commission at that instant. The [executor](execution.md#authority-and-limits) checks authority again at admission, reserves budget and checks each protected action. Durable graph contents, live principal binding and conditional writes against Chthonios remain unverified.

### Service contract to verify

These are logical records for review with the context pack maintainers. A row need not become a new resource kind. Check the service API for existing representations and use fully qualified references including `apiVersion`. Define missing vocabulary and schemas in `chthonios-context`.

| Record | Minimum information | Check |
|---|---|---|
| Class | Stable server context and class identity, standing or temporary lifetime, class graph | Revising a class preserves its graph and standing slot. |
| Class revision | Class reference, exact kit persona version, capability limits and authorising decision | Changing the persona’s default release leaves existing revisions intact. |
| Appointment | Request identity, appointer, decision, class revision, instance identity and graph, oversight and state | The same request can resume after interruption. Conflicting reuse fails. |
| Principal binding | Instance, authenticated service principal, effective period and authorising decision | Rotation preserves prior attribution. Store no credential secrets. |
| Lifecycle decision | Instance, actor, authority, action, reason and effective order | An authorised reviewer can reconstruct the state at each decision. |

### Standing appointments

The [identity tests](../test/identity.test.ts) use independent clients sharing one test service. The standing slot derives from the stable server context and class identity. Changing the class revision, model, worker or credential leaves the slot unchanged.

Exercise concurrent requests and interrupt the operation after graph allocation. Verify that a retry recovers the original allocation and that incomplete appointments cannot act. Repeat against a controlled Chthonios deployment once its write guarantees are known. A lock held by one worker cannot establish uniqueness across workers.

### Lifecycle and recovery

Run the [six checks](#checks-for-the-first-implementation) with the two temporary appointments and inspect the five graph identities after restart. Verify that a retired standing instance still occupies its lifetime slot. Retain the coordinator’s obligation even when the event that would have triggered it was dropped.

From the repository root with dependencies installed, run the focused checks.

```sh
node --test test/identity.test.ts test/lifecycle.test.ts test/assignment.test.ts test/continuity.test.ts
```

## Decisions needed before live integration

- What identifies a server context across workers, replicas and restarts?
- Who may appoint, suspend, reinstate and retire each kind of agent?
- How can the service enforce one standing identity and recover a partial appointment?
- How does an appointment bind an authenticated principal to an instance across credential rotation?

Confirm the service contracts through its API. Keep credential material out of the graphs. A historical review, persona profile or incoming event confers no live authority.

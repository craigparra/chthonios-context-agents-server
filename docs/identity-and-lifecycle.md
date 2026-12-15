# First milestone — Recover an agent after restart

**Proposed acceptance scenario for Phase 3.1**

An orders coordinator commissions two analysts to check whether Ledger and Billing read an order number. The analysts finish and their instances are archived. The coordinator still owes a check of the architect’s plan. Can a fresh worker recover that obligation and identify who made each finding?

## Durable state

| Class | Instances in the scenario | Memory graphs |
|---|---|---|
| Order change coordinator, standing | One coordinator within the server context | One class graph and one coordinator graph |
| Dependency analyst, temporary | One analyst for Ledger and one for Billing | One class graph and two distinct analyst graphs |

The two classes and three appointments give us five distinct graph identities. A class owns experience shared across its appointments. Each instance owns its own working history. The coordinator records its obligation and references the returned evidence. It needs no copy of an analyst’s private working context.

## Checks for the first implementation

Use controlled appointment decisions and a test service. Supply the findings as fixture data. This scenario exercises the identity and lifecycle operations before the server can run a real commission.

1. Establish both classes. Bind each class revision to an exact persona profile version. Keep the class memory graph stable through revisions.
2. Request the standing appointment concurrently from two workers. Verify that only one identity and one instance graph exist. A new request for a different standing instance must fail.
3. Interrupt a temporary appointment after graph allocation. Retry the same request and account for the original graph. Verify that an incomplete appointment cannot act. A separate appointment for the other analyst must yield a distinct identity.
4. Suspend one analyst. Verify that it cannot start work. Reinstate it under current authority. Rotate the other analyst’s credential and verify that earlier records still identify the original actor.
5. Record both findings and the coordinator’s outstanding obligation. Archive both analysts. Verify that each finding retains its provenance and that neither analyst can resume work.
6. Discard all local caches and restart on another worker in the same server context. Recover the same coordinator, five graph identities and outstanding obligation. An expired grant must prevent new work while leaving the obligation visible.

## Decisions needed before implementation

- What identifies a server context across workers, replicas and restarts?
- Who may appoint, suspend, reinstate and retire each kind of agent?
- How can the service enforce one standing identity and recover a partial appointment?
- How does an appointment bind an authenticated principal to an instance across credential rotation?

Confirm the service contracts through its API. Keep credential material out of the graphs. A historical review, persona profile or incoming event confers no live authority.

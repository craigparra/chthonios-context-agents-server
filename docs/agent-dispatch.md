# Dispatching agent subscriptions over HTTP

[dispatchServer](../src/dispatch/server.ts) listens on an ephemeral IPv4 loopback port. It accepts one Chthonios publication per `POST /events`. An empty **202 Accepted** means the sender and publication passed local checks. Matching, service checks and any supervised worker run asynchronously. Even an accepted publication can be lost.

## Observe an Orders Event offline

Run this from the repository root on Node.js 24 with the locked dependencies cached. The [fixture](../test/dispatch-fixture.ts) supplies a synthetic sender, an approved observation route and independent proof that the Event belongs to the Orders corpus. The example checks the HTTP reply and the service record separately.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { dispatchServer } from './src/dispatch/server.ts';
import { modelAdapter } from './src/execution/model.ts';
import { observationFixture, sample } from './test/dispatch-fixture.ts';
import { decisions } from './test/scripted-model.ts';

const { service, store, actor } = await observationFixture();
const { rawHeaders, body, verify } = sample();
const headers = new Headers();
for (let i = 0; i < rawHeaders.length; i += 2) headers.append(rawHeaders[i], rawHeaders[i + 1]);
const model = decisions([]);
const server = dispatchServer({
  verify, contexts: ['orders'], source: store, store,
  clock: {
    now: () => performance.now(),
    every(ms, tick) {
      const timer = setInterval(tick, ms);
      return () => clearInterval(timer);
    },
  },
  execution: { service, now: () => service.policy.now(), model: modelAdapter(() => model) },
  limits: { depth: 5, predicates: 10, candidates: 20, pending: 8, dispatches: 2, attempts: 2, maxEffects: 10 },
  bodyBytes: 4096, refreshMs: 30000, ttlMs: 60000,
});
try {
  const url = await server.start();
  const reply = await fetch(url + '/events', { method: 'POST', headers, body });
  assert.equal(reply.status, 202);
  assert.equal(await reply.text(), '');
  await server.idle();
  assert.deepEqual(store.observations.map(o => [o.programme, o.principal, o.notice.id]),
    [['Orders', actor, headers.get('ce-id')]]);
  assert.equal(server.counts().dispatched, 1);
  assert.equal(model.doGenerateCalls.length, 0);
  console.log('Empty 202, one Orders observation, zero model calls');
} finally {
  await server.close();
  assert.equal(server.app.server.listening, false);
}
NODE
```

Run `node --test test/dispatch.test.ts` for the complete handoff. The Ledger test holds a scripted provider while two publications reach the same waiting commission. One real child loads the pinned research skill, reads mapping revision 7 through the service, cites it and exits. See [Executing a commission](execution.md) for admission, charging and the worker lifecycle.

## Send a publication

Use CloudEvents 1.0 binary HTTP mode. Send the complete native resource as a UTF-8 JSON object, encoded once. Include nonempty `apiVersion`, `kind` and `metadata.name`. Include `metadata.namespace` only for namespaced kinds. Duplicate JSON members and repeated contract headers, even with different casing, fail validation.

| Required header | Value |
| --- | --- |
| `Authorization` | Sender credential for the local verifier |
| `Content-Type` | `application/json`, optionally with `charset=utf-8` |
| `ce-specversion` | `1.0` |
| `ce-source` | Exact allowed source, such as `urn:chthonios:orders` |
| `ce-id` | Publication ID, preserved through forwarding |
| `ce-type` | Native type or an allowed explicit workflow type |
| `ce-verb` | Triggering verb, such as `create` or `update` |

Inject a synchronous `verify(credential)` that returns `undefined` for invalid credentials or a list of allowed [sources](../src/dispatch/publication.ts). Exactly one entry must match `ce-source`. Each entry binds a server context to a local `catalogue` of API version, kind and `namespaced` flag, a `native` type allowlist and a `workflows` map from explicit types to allowed API version and kind pairs. Supply corresponding sources in the routing configuration. The sender cannot choose a context via a subject header.

For a native publication, reverse the API group labels and append the version and kind. For example, `iac.chthonios.org/v1` and `Event` give `org.chthonios.iac.v1.Event`. Preserve the topic ID. For a new workflow publication, use a distinct type such as `org.chthonios.context.evidence.review`, a fresh ID and the committed resource. Preserve correlation and put the causing publication's ID under the same source in `x-chth-causation-id`.

Direct publishers should allowlist these optional fields. Broker delivery can omit them.

- `ce-cid` and `x-chth-correlation-id` must agree. Correlation never identifies an activation.
- Under `x-chth-iac-event-`, `id` and `verb` must agree with the publication. `api-version`, `kind`, `namespace`, `name` and any shared `resource-id` must agree with the resource. A top-level JSON `id` must be a nonempty string. It identifies the resource even when a broker omits the header. For global resources **omit** `x-chth-iac-event-namespace` entirely, just as JSON omits the namespace. An empty header is invalid.
- `x-chth-iac-event-timestamp` is publication time in epoch milliseconds. Event `spec.time` is occurrence time.

Use the publisher's own authentication. Never inherit caller credentials, IAM headers, passphrases, groups, execution context or results. Publish only resources the receiver may process. Rejections return 400 for malformed or conflicting data, 401 for missing or invalid credentials, 403 for unauthorised sources or types, 413 for excess body bytes or 415 for unsupported media.

## Select a response

The class selector in the example is `subscriptionSelector: { matchLabels: { role: evidence-analyst, status: active } }`. Both labels must match a subscription in the class's configuration namespace and context. An empty or absent selector selects nothing. The service must approve the complete revision, including labels and response.

The observation subscription has this `spec`.

```yaml
match:
  apiVersion: iac.chthonios.org/v1
  kind: Event
  verbs: [create]
  annotations:
    context.chthonios.org/protocol: "1"
    context.chthonios.org/process: ingest
    context.chthonios.org/transition: completed
response: { type: observe }
```

For an explicit workflow about a Statement, a separate subscription could use this `spec`.

```yaml
match:
  ceType: org.chthonios.context.evidence.review
  apiVersion: context.chthonios.org/v1
  kind: Statement
  verbs: [create, update]
  fields:
    spec.subject.apiVersion: foaf.chthonios.org/v1
    spec.subject.kind: Person
response: { type: initiate }
```

Omitting `ceType` selects only the native type. Any listed verb qualifies and all other conditions must match exactly. Label and annotation keys are literal. Field paths traverse own object properties under `spec` and compare strings, booleans or safe integers. To identify one RDF term, include its API version, kind, namespace and name. Missing fields fail. Use upstream rules for joins or changes over time.

## Authorise each effect

Use a shared controlled service for `source`, `store` and execution authority, as in the [test service](../test/dispatch-service.ts). Matching groups interests by context and appointment. Equivalent responses to one scoped target collapse within the POST and retain subscription references. Different programmes, mandates, subjects and commissions remain separate.

The service checks the active appointment generation, class revision, current subscription and binding, principal access, mandate and response grant at commit or atomic claim. A parent annotation, Statement context or namespace alone cannot prove scope. Require independent evidence for that qualified resource revision or a trusted source and publication record tying the occurrence to its subject. Missing or ambiguous proof prevents the effect.

When registering a wait or commissioning opportunity, pin any known resource ID alongside the expected revision. A sender-supplied ID must agree with independent evidence. If multiple resources have reused that revision at the same qualified name, require a verified ID matching the pin or a specific trusted occurrence.

| Response | Revision approval | Effect under its own grant |
| --- | --- | --- |
| `observe` | Configuration authority | Record scoped references and occurrence metadata in the appointment's graph. Repeating a POST can record another observation. |
| `initiate` | Commissioning policy authority | Record one request for an eligible opportunity under the specified policy. No commission or worker is created. |
| `resume` | Responsibility authority | Resolve one matching wait for an existing commission. Carry the service-issued activation into atomic admission. A duplicate can retrieve the same attempt without another start or charge. |

Only resumption can invoke a model. After admission, commission and mandate checks continue independently of subscription changes. The worker obtains permitted inputs through controlled reads. The incoming snapshot, arbitrary headers and private matching values stay out of the worker, stored observations and counters.

## Configure and monitor the listener

Use positive safe integers for all limits. `bodyBytes` caps the body. `limits.depth` counts field path segments including `spec`, `predicates` caps additional conditions per match and `candidates` caps subscription and binding pairs per context, source, type, API version, kind and verb bucket. `pending` bounds queued publications, `dispatches` bounds concurrent publications, `attempts` bounds concurrent executor calls and `maxEffects` caps distinct effects per POST.

`start()` loads configuration for each listed context before listening. Supply a change watcher and a clock with monotonic millisecond `now()` and cancellable `every()`. Set `refreshMs` below `ttlMs` and at most 2,147,483,647. Only complete, validated snapshots replace the current configuration. Older revisions and failed refreshes cannot extend its lifetime. Expiry runs from the start of a load. Each POST captures one snapshot and dispatch checks expiry again before matching.

`counts()` returns a local snapshot of counters saturating at `Number.MAX_SAFE_INTEGER`.

| Counter | Unit |
| --- | --- |
| `accepted`, `invalid` | Locally accepted publications, including subsequent drops, or rejected requests handled by the route |
| `unmatched`, `dispatchFailures` | Publications with no hits or an error during capture, matching or delegation |
| `dropped.missing`, `dropped.expired` | Publications without a usable configuration |
| `dropped.capacity`, `dropped.fanout`, `dropped.shutdown` | Whole publications lost to queue capacity, excess effects or shutdown |
| `denied`, `dispatched`, `failed` | Individual effect outcomes. An authorised existing attempt counts as dispatched, even after a newly failed run counted as failed. |
| `attemptsDropped` | Resumptions dropped at the executor concurrency limit |

`idle()` waits for queued and active dispatches. Always call `close()` to stop refresh and listening, discard pending notifications and drain active work. Start a new instance to restart. There is no durable queue, retry, delivery receipt, windowing, cross-POST deduplication or replay. Service-owned waits and outcomes can survive replacement of a listener sharing the same service.

This controlled implementation follows the [approved dispatch design](superpowers/specs/2026-12-16-agent-http-dispatch-design.md). Production authentication and deployment, migration of the Knative publisher and receiver, distinct producer milestone identities, scheduling and general commissioning remain separate work.

import { readFile } from 'node:fs/promises';
// Prepares a new Chthonios server for named tasks: the namespaces, the publication to the agents server, a demo Statement
// and the routes. Safe to run again. It creates only what is missing, except the routes, which it always applies.
const base = process.argv[2] ?? 'http://localhost:18080/iac';
const core = 'iac.chthonios.org/v1';
const prov = 'prov.chthonios.org/v1';
const requests = 'context-requests';
const corpus = 'ledger-demo';
const graph = { apiVersion: prov, kind: 'Entity', namespace: corpus, name: 'g-ledger' };
const destination = { namespace: requests, name: 'agents' };
const rules = [{ apiGroups: ['iac.chthonios.org'], resources: ['Event'], verbs: ['create'] }];
const evidence = 'const ledgerId = order.orderNumber';

const namespace = (name) => ({ apiVersion: core, kind: 'Namespace', metadata: { name }, spec: {} });
const statement = (name, value, evidence) => ({
  apiVersion: 'context.chthonios.org/v1',
  kind: 'Statement',
  metadata: {
    namespace: corpus,
    name,
    annotations: {
      'context.chthonios.org/evidence': evidence,
      'context.chthonios.org/claim': name,
      'iac.chthonios.org/parent-resource': [prov, corpus, 'Entity', graph.name].join('/'),
    },
  },
  spec: {
    subject: graph,
    predicate: { apiVersion: 'rdf.chthonios.org/v1', kind: 'Property', namespace: 'dcterms', name: 'description' },
    object: { value },
    context: graph,
  },
});
const resources = [
  namespace(requests),
  namespace(corpus),
  {
    apiVersion: core,
    kind: 'CloudEventDestination',
    metadata: destination,
    spec: { connectionRef: 'agents' },
  },
  {
    apiVersion: core,
    kind: 'ResourcePublicationPolicy',
    metadata: { name: requests },
    spec: { destinations: [destination], namespaces: [requests], rules },
  },
  {
    apiVersion: core,
    kind: 'ResourcePublicationPolicyBinding',
    metadata: { namespace: requests, name: 'agents' },
    spec: {
      policyRef: { apiGroup: 'iac.chthonios.org', kind: 'ResourcePublicationPolicy', name: requests },
      rules,
    },
  },
  {
    apiVersion: prov,
    kind: 'Entity',
    metadata: { namespace: corpus, name: graph.name },
    spec: { dcterms: { title: { value: 'Ledger mapping demonstration', language: 'en' } } },
  },
  statement('ledger-mapping', evidence, evidence),
  // Claims more than its evidence shows, for the evidence check.
  statement('ledger-fields', 'Ledger reads the order number and the invoice date', evidence),
];

for (const body of resources) {
  const { namespace: ns, name } = body.metadata;
  const list = await fetch(
    base + (ns ? '/namespaces/' + ns + '/' : '/kinds/') + body.kind +
      '?' + new URLSearchParams({ apiVersion: body.apiVersion, w: 'name = ' + name })
  );
  if (!list.ok) throw Error('Listing ' + body.kind + ' failed, HTTP ' + list.status);
  if ((await list.json()).spec.items.some((item) => item.metadata.name === name)) {
    console.log('exists ', body.kind, name);
    continue;
  }
  const res = await fetch(base + '/resources', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw Error('Creating ' + body.kind + ' ' + name + ' failed, HTTP ' + res.status + ' ' + (await res.text()).slice(0, 350));
  console.log('created', body.kind, name);
}

// The routes, applied each time so that a changed route replaces the old one.
const routes = await fetch(base + '/resources', {
  method: 'POST',
  headers: { 'content-type': 'application/yaml' },
  body: await readFile(new URL('routes.yaml', import.meta.url), 'utf8'),
});
if (!routes.ok) throw Error('Applying the routes failed, HTTP ' + routes.status + ' ' + (await routes.text()).slice(0, 350));
console.log('applied', 'AgentRoute', 'deploy/routes.yaml');

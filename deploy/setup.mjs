import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// Prepares a new Chthonios server for named tasks: the namespace for requests and the policy that sends its new Events
// to the agent server. Then it installs each praxis folder it is given. Safe to run again: it creates what is missing,
// and installing a praxis again updates it.
//   node deploy/setup.mjs [--base URL] [praxis folder ...]
const args = process.argv.slice(2);
const at = args.indexOf('--base');
const base = at < 0 ? 'http://localhost:18080/iac' : args.splice(at, 2)[1];
if (!base || args.some((a) => a.startsWith('-') || /^https?:/.test(a))) throw Error('Usage: node deploy/setup.mjs [--base URL] [praxis folder ...]');
const core = 'iac.chthonios.org/v1';
const requests = 'context-requests';
const destination = { namespace: requests, name: 'agents' };
const rules = [{ apiGroups: ['iac.chthonios.org'], resources: ['Event'], verbs: ['create'] }];

const namespace = (name) => ({ apiVersion: core, kind: 'Namespace', metadata: { name }, spec: {} });
const resources = [
  namespace(requests),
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

// A praxis whose kit items aren't released is refused, with the commands that release them.
const cli = fileURLToPath(new URL('../node_modules/@chthonios/context-agents/bin/cli.js', import.meta.url));
for (const folder of args) {
  const { status } = spawnSync(process.execPath, [cli, 'praxis', 'install', folder, '--base', base], { stdio: 'inherit' });
  if (status) process.exitCode = 1;
}

import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { connect, core, readStatement } from '../../src/live/chthonios.ts';
import { settings } from '../../src/live/triggered.ts';

const [task, file, field] = process.argv.slice(2);
const c = settings.parse(JSON.parse(await readFile(new URL('agent.json', import.meta.url), 'utf8')));
if (process.argv.includes('--secretary')) {
  c.namespace = 'ledger-secretary-demo';
  c.secretary = {
    speaker: process.env.LEDGER_SPEAKER || 'operator',
    persona: 'ledger-demo-secretary',
    skill: 'ledger-demo-briefing',
  };
  settings.parse(c);
}
const { namespace, statement, base, publisher } = c;
const data = connect(base),
  events = connect(publisher);
const ctx = 'context.chthonios.org/v1';
const graph = { apiVersion: 'prov.chthonios.org/v1', kind: 'Entity', name: 'g-ledger', namespace };
const post = async (url, body) => {
  const res = await fetch(url + '/resources', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
  });
  if (!res.ok)
    throw Error('Creating ' + body.kind + ' failed, HTTP ' + res.status + ' ' + (await res.text()).slice(0, 350));
};
if (task === 'setup') {
  // Only the separate, disposable publisher receives a global publication policy.
  if (publisher !== 'http://127.0.0.1:18080/iac' || publisher === base) throw Error('Use a dedicated publisher');
  for (const url of [base, publisher]) {
    const list = await fetch(url + '/kinds/Namespace?apiVersion=' + core + '&w=name%20%3D%20' + namespace);
    if (!(await list.json()).spec.items.some((x) => x.metadata.name === namespace))
      await post(url, { apiVersion: core, kind: 'Namespace', metadata: { name: namespace }, spec: {} });
  }
  const dest = { namespace, name: 'analyst' };
  const rules = [{ apiGroups: ['iac.chthonios.org'], resources: ['Event'], verbs: ['create'] }];
  await post(publisher, {
    apiVersion: core,
    kind: 'CloudEventDestination',
    metadata: dest,
    spec: { connectionRef: 'analyst' },
  });
  await post(publisher, {
    apiVersion: core,
    kind: 'ResourcePublicationPolicy',
    metadata: { name: namespace },
    spec: { destinations: [dest], namespaces: [namespace], rules },
  });
  await post(publisher, {
    apiVersion: core,
    kind: 'ResourcePublicationPolicyBinding',
    metadata: { namespace, name: 'ledger' },
    spec: {
      policyRef: { apiGroup: 'iac.chthonios.org', kind: 'ResourcePublicationPolicy', name: namespace },
      rules,
    },
  });
  await post(base, {
    apiVersion: graph.apiVersion,
    kind: graph.kind,
    metadata: { namespace, name: graph.name },
    spec: { dcterms: { title: { value: 'Public Ledger mapping demonstration', language: 'en' } } },
  });
  console.log('Ready', namespace);
} else if (task === 'prepare') {
  if (!['orderNumber', 'invoiceReference'].includes(field)) throw Error('Choose orderNumber or invoiceReference');
  const evidence = 'const ledgerId = order.' + field;
  const annotations = {
    'context.chthonios.org/evidence': evidence,
    'context.chthonios.org/claim': 'ledger-field',
    'iac.chthonios.org/parent-resource': [graph.apiVersion, namespace, graph.kind, graph.name].join('/'),
  };
  await post(base, {
    apiVersion: ctx,
    kind: 'Statement',
    metadata: { namespace, name: statement, annotations },
    spec: {
      subject: graph,
      predicate: {
        namespace: 'dcterms',
        apiVersion: 'rdf.chthonios.org/v1',
        kind: 'Property',
        name: 'description',
      },
      object: { value: evidence },
      context: graph,
    },
  });
  const resource = await data.get(namespace, 'Statement', statement);
  const revision = String(resource.metadata.annotations['iac.chthonios.org/revision']);
  if ((await readStatement(data, namespace, statement, revision)).text !== evidence)
    throw Error('Mapping verification failed');
  const event = 'ingest-' + randomUUID();
  await writeFile(file, JSON.stringify({ ...c, event, revision }, null, 2), { flag: 'wx', mode: 0o600 });
  console.log({ event, revision, field });
} else {
  const { event, revision } = settings.parse(JSON.parse(await readFile(file, 'utf8')));
  const annotations = {
    'context.chthonios.org/protocol': '1',
    'context.chthonios.org/process': 'ingest',
    'context.chthonios.org/transition': 'completed',
  };
  const payload = {
    apiVersion: core,
    kind: 'Event',
    metadata: { namespace, name: event, annotations },
    spec: {
      type: 'Normal',
      reason: 'IngestCompleted',
      time: Date.now(),
      note: 'Public Ledger mapping ingested',
      context: { statement, revision },
    },
  };
  if (task === 'complete') {
    await readStatement(data, namespace, statement, revision);
    if (await events.get(namespace, 'Event', event)) throw Error('Occurrence already exists');
    await post(publisher, payload);
    console.log('Committed', event);
  } else if (task === 'unrelated' || task === 'direct') {
    const body = task === 'direct' ? await events.get(namespace, 'Event', event) : payload;
    if (task === 'unrelated') body.metadata.annotations['context.chthonios.org/transition'] = 'started';
    const r = await fetch('http://127.0.0.1:' + c.port + '/events', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + process.env.AGENT_SENDER_TOKEN,
        'ce-id': randomUUID(),
        'ce-source': c.source,
        'ce-specversion': '1.0',
        'ce-type': 'org.chthonios.iac.v1.Event',
        'ce-verb': 'create',
      },
      body: JSON.stringify(body),
    });
    console.log(r.status, await r.text());
    if (r.status !== 202) process.exitCode = 1;
  } else if (task === 'result') {
    const result = await data.get(namespace, 'Event', 'result-' + event);
    if (!result) throw Error('No stored result');
    console.log(JSON.stringify(result.spec.context, null, 2));
  } else throw Error('Choose setup, prepare, unrelated, complete, direct or result');
}

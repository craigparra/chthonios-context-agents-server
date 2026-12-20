import { createHash, randomUUID } from 'node:crypto';
import { settings } from '../src/live/triggered.ts';
import type { Store } from '../src/live/chthonios.ts';
import type { CorpusReader } from '../src/live/claims.ts';
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const kit = 'kit.chthonios.org/v1';
const apiVersion = 'iac.chthonios.org/v1';
const namespace = 'ledger-demo';
const name = 'ingest-one';
const config = settings.parse({
  namespace,
  event: name,
  statement: 'mapping',
  revision: '7',
  persona: 'analyst',
  skill: 'research',
  source: 'urn:ledger-demo',
  profile: 'routine',
});
const token = 'sender-credential';
const headers = {
  authorization: 'Bearer ' + token,
  'ce-specversion': '1.0',
  'ce-id': 'one',
  'ce-source': config.source,
  'ce-type': 'org.chthonios.iac.v1.Event',
  'ce-verb': 'create',
  'content-type': 'application/json',
};
const annotations = {
  'context.chthonios.org/protocol': '1',
  'context.chthonios.org/process': 'ingest',
  'context.chthonios.org/transition': 'completed',
  'iac.chthonios.org/revision': 1,
};
const payload = {
  apiVersion,
  kind: 'Event',
  metadata: { namespace, name, annotations },
  spec: { reason: 'IngestCompleted', context: { statement: 'mapping', revision: '7' } },
};

const requests = 'context-requests';
function request(task = 'ledger-field', statement: object = { namespace, name: 'mapping' }) {
  return {
    apiVersion,
    kind: 'Event',
    metadata: {
      namespace: requests,
      name: 'request-' + randomUUID(),
      annotations: {
        'context.chthonios.org/protocol': '1',
        'context.chthonios.org/process': 'task',
        'context.chthonios.org/transition': 'requested',
        'iac.chthonios.org/revision': 1,
      },
    },
    spec: { reason: 'TaskRequested', note: 'SECRET WORDING', context: { task, statement } },
  };
}

// Releases one kit item. requires is one '<kind>/<name>', as the toolkit stores it.
function add(records: Map<string, unknown>, item: string, kind: string, main: string, requires?: string, front = '') {
  const text = front + 'Hosted ' + item;
  const files = [{ path: main, sha256: sha(text) }];
  const contentHash = sha(JSON.stringify({ description: item, files, main, ...(requires && { requires: [requires] }) }));
  const version = item + '-' + contentHash.slice(0, 12);
  const document = version + '--' + main;
  const ref = (kind: string, name: string) => ({ apiVersion: kit, namespace: 'context-kit', kind, name });
  const put = (kind: string, name: string, spec: object) =>
    records.set('context-kit/' + kind + '/' + name, {
      apiVersion: kit,
      kind,
      metadata: { name, namespace: 'context-kit' },
      spec,
    });
  const [requiredKind, requiredName] = requires?.split('/') ?? [];
  put(kind, item, {});
  put('Release', item, { kit: { releases: ref('Version', version) } });
  put('Version', version, {
    dcterms: { description: { value: item }, isVersionOf: ref(kind, item) },
    kit: {
      main,
      contentHash,
      manifest: JSON.stringify({ files: [{ ...files[0], document }] }),
      ...(requires && { requires: ref(requiredKind!, requiredName!) }),
    },
  });
  records.set(document, text);
  return document;
}

function fixture() {
  const records = new Map<string, unknown>();
  const saved: unknown[] = [];
  const store: Store & CorpusReader = {
    async get(ns, kind, key) {
      return records.get([ns, kind, key].join('/'));
    },
    async document(key) {
      return String(records.get(key));
    },
    async read(_api, ns, kind, key) {
      return records.get([ns, kind, key].join('/'));
    },
    async list() {
      return [];
    },
    async file() {
      return undefined;
    },
    async create(record) {
      const { metadata } = record as { metadata: { namespace: string; name: string } };
      saved.push(record);
      records.set(metadata.namespace + '/Event/' + metadata.name, record);
    },
  };
  const doc = add(records, 'analyst', 'PersonaProfile', 'PERSONA.md');
  add(records, 'research', 'Skill', 'SKILL.md');
  records.set(namespace + '/Event/' + name, payload);
  records.set(namespace + '/Statement/mapping', {
    apiVersion: 'context.chthonios.org/v1',
    kind: 'Statement',
    metadata: {
      namespace,
      name: 'mapping',
      annotations: {
        'iac.chthonios.org/revision': 7,
        'context.chthonios.org/evidence': 'const ledgerId = order.orderNumber',
      },
    },
    spec: { object: { value: 'mapping' } },
  });
  return { records, store, saved, doc };
}

export { add, request, requests, config, token, headers, payload, fixture, namespace, name };

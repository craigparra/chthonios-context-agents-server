import { createHash, randomUUID } from 'node:crypto';
import { settings } from '../src/live/triggered.ts';
import type { Store } from '../src/live/chthonios.ts';
import type { ResourceReader } from '../src/live/chthonios.ts';
import { ToolError, type Kit } from '../src/live/kit.ts';
import { writeStatement } from '@chthonios/context-agents/src/checks/statement.js';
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
    spec: { reason: 'TaskRequested', time: Date.now(), note: 'SECRET WORDING',
      context: { task, refs: [{ apiVersion: 'context.chthonios.org/v1', kind: 'Statement', ...statement }] } },
  };
}

// Releases one kit item. requires is '<kind>/<name>', or a list of them, as the toolkit stores it.
function add(records: Map<string, unknown>, item: string, kind: string, main: string, requires?: string | string[], front = '') {
  const text = front + 'Hosted ' + item;
  const files = [{ path: main, sha256: sha(text) }];
  const needs = [requires ?? []].flat().sort();
  const contentHash = sha(JSON.stringify({ description: item, files, main, ...(needs.length && { requires: needs }) }));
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
  const refs = needs.map((n) => ref(n.split('/')[0]!, n.split('/')[1]!));
  put(kind, item, {});
  put('Release', item, { kit: { releases: ref('Version', version) } });
  put('Version', version, {
    dcterms: { description: { value: item }, isVersionOf: ref(kind, item) },
    kit: {
      main,
      contentHash,
      manifest: JSON.stringify({ files: [{ ...files[0], document }] }),
      ...(refs.length && { requires: refs.length === 1 ? refs[0] : refs }),
    },
  });
  records.set(document, text);
  return document;
}

function fixture() {
  const records = new Map<string, unknown>();
  const saved: unknown[] = [];
  const store: Store & ResourceReader = {
    async get(ns, kind, key) {
      return records.get([ns, kind, key].join('/'));
    },
    async document(key) {
      return String(records.get(key));
    },
    async read(_api, ns, kind, key) {
      // As the Chthonios server does, a kind it doesn't know is refused with 400.
      if (kind === 'Unknown') throw Error('Chthonios /namespaces/' + ns + '/' + kind + ' HTTP 400');
      return records.get([ns, kind, key].join('/'));
    },
    // Filters on time only, as the agent server asks for it: 'time > <ms>', sorted by time.
    async list(_api: string, ns: string, kind: string, query?: { where?: string[]; sort?: string }) {
      let found = [...records].filter(([key]) => key.startsWith(ns + '/' + kind + '/')).map(([, value]) => value as any);
      for (const w of query?.where ?? []) {
        const after = /^time > (\d+)$/.exec(w);
        if (!after) throw Error('Unsupported filter ' + w);
        found = found.filter((r) => Number(r.spec?.time) > Number(after[1]));
      }
      if (query?.sort === 'time') found.sort((a, b) => Number(a.spec?.time) - Number(b.spec?.time));
      return found;
    },
    async file() {
      return undefined;
    },
    async create(record) {
      // As the Chthonios server does, each write raises the stored revision.
      const { kind, metadata } = record as { kind: string; metadata: { namespace: string; name: string } };
      // As the Chthonios server does, a name longer than 63 characters is refused.
      if (metadata.name.length > 63) throw Error('HTTP 400: name longer than 63 characters');
      saved.push(record);
      const key = metadata.namespace + '/' + kind + '/' + metadata.name;
      const before = (records.get(key) as { metadata?: { annotations?: Record<string, unknown> } } | undefined)?.metadata?.annotations;
      const stored = structuredClone(record) as { metadata: { annotations?: Record<string, unknown> } };
      stored.metadata.annotations = { ...stored.metadata.annotations, 'iac.chthonios.org/revision': Number(before?.['iac.chthonios.org/revision'] ?? 0) + 1 };
      records.set(key, stored);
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
  route(records, 'ledger-field', { takes: 'refs', tool: 'write_statement', skill: 'task-ledger-field', args: refArgs });
  return { records, store, saved, doc };
}

// The arguments of a tool that reads the resource a request's first ref names.
const refArgs = { namespace: 'context.refs.0.namespace', name: 'context.refs.0.name' };

// Puts an AgentRoute in the requests namespace. The route is named after its task unless a name is given.
function route(records: Map<string, unknown>, task: string, agent: {
  takes?: string | string[]; tool?: string; args?: Record<string, string>; skill?: string; persona?: string;
  profile?: string; emit?: string; record?: string; name?: string; refKinds?: string[]; labels?: Record<string, string>;
  timeout?: number | string;
}) {
  const { name = task, args, skill, persona, emit = 'result', labels, ...rest } = agent;
  const kitRef = (kind: string, item: string) => ({ namespace: 'context-kit', apiVersion: kit, kind, name: item });
  records.set(requests + '/AgentRoute/' + name, {
    apiVersion: 'agent.chthonios.org/v1',
    kind: 'AgentRoute',
    metadata: { namespace: requests, name, ...(labels && { labels }) },
    spec: { agent: { task, ...rest, emit, ...(args && { args: JSON.stringify(args) }),
      ...(skill && { skill: kitRef('Skill', skill) }), ...(persona && { persona: kitRef('PersonaProfile', persona) }) } },
  });
}

// A kit that answers write_statement from the fixture's Statements, as the toolkit does, and anything else from
// the answers given.
function fakeKit(records: Map<string, unknown>, answers: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  const calls: [string, Record<string, unknown>][] = [];
  const timeouts: (number | undefined)[] = [];
  const kit: Kit & { calls: typeof calls; answers: typeof answers; timeouts: typeof timeouts } = {
    calls,
    answers,
    timeouts,
    async call(tool, args, _signal, timeout) {
      calls.push([tool, args]);
      timeouts.push(timeout);
      if (answers[tool]) return answers[tool](args);
      if (tool !== 'write_statement') throw new ToolError('Unknown tool ' + tool);
      const found = records.get(args.namespace + '/Statement/' + args.name);
      if (!found) throw new ToolError(`HTTP 404 for Statement ${args.name}`);
      try {
        const written = writeStatement(found);
        return { ...written, revision: written.statements[0]!.revision };
      } catch (e) {
        throw new ToolError((e as Error).message);
      }
    },
    async close() {},
  };
  return kit;
}

// The demo praxis: draft takes text, review takes refs to results and optional text. Its task skill requires a persona
// and a craft skill.
function poetryRoutes(records: Map<string, unknown>) {
  add(records, 'craft', 'Skill', 'SKILL.md');
  add(records, 'task-demo', 'Skill', 'SKILL.md', ['PersonaProfile/analyst', 'Skill/craft']);
  const labels = { praxis: 'demo' };
  route(records, 'draft', { takes: 'text', skill: 'task-demo', labels });
  route(records, 'review', { takes: ['refs', 'text?'], refKinds: ['iac.chthonios.org/v1/Event'], skill: 'task-demo', labels });
}

// A request that carries text, refs or both.
function asking(task: string, context: { text?: string; refs?: object[] }) {
  const body = request(task);
  body.spec.context = { task, ...context } as any;
  return body;
}

export { add, refArgs, route, poetryRoutes, asking, fakeKit, request, requests, config, token, headers, payload, fixture, namespace, name };

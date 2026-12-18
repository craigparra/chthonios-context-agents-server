import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { eventApp } from '../dispatch/http.ts';
import { nativeType, type Publication, type Source } from '../dispatch/publication.ts';
import { compile, type Subscription } from '../dispatch/subscriptions.ts';
import { core, identifier, loadItem, readStatement, resource, type Store } from './chthonios.ts';
import type { LanguageModelV4 } from './provider.ts';
import { runOnce } from './run.ts';

import { attachSecretary, secretarySettings, type Access } from './secretary.ts';

export const settings = z.strictObject({
  secretary: secretarySettings.optional(),
  namespace: identifier,
  event: identifier,
  statement: identifier,
  revision: z.string().regex(/^[1-9][0-9]*$/),
  persona: identifier,
  skill: identifier,
  source: z.string().min(1),
  profile: identifier,
  base: z.string().default('http://127.0.0.1:8080/iac'),
  publisher: z.string().optional(),
  port: z.int().min(1).max(65535).default(19101),
});
type Settings = z.infer<typeof settings>;
const kind = 'Event';
const native = nativeType(core, kind);
const context = 'ledger';
const protocol = {
  'context.chthonios.org/protocol': '1',
  'context.chthonios.org/process': 'ingest',
  'context.chthonios.org/transition': 'completed',
};

// One operator-configured temporary appointment and one waiting assignment per process.
function subscription(c: Settings, sender: Source) {
  const { namespace, event: commission } = c;
  const labels = { role: 'analyst' };
  const sub: Subscription = {
    revision: '1',
    resource: {
      apiVersion: 'agent.chthonios.org/v1',
      kind: 'AgentSubscription',
      metadata: { namespace, name: 'ledger-completed', labels },
      spec: {
        response: { type: 'resume' },
        match: {
          apiVersion: core,
          kind,
          verbs: ['create'],
          namespace,
          name: commission,
          annotations: protocol,
          fields: {
            'spec.reason': 'IngestCompleted',
            'spec.context.statement': c.statement,
            'spec.context.revision': c.revision,
          },
        },
      },
    },
  };
  const appointment = 'ledger-analyst';
  const classRevision = 'ledger-1';
  const programme = 'ledger';
  return compile(
    {
      context,
      revision: 1,
      sources: [sender],
      subscriptions: [sub],
      classes: [
        {
          revision: classRevision,
          namespace,
          lifetime: 'temporary',
          subscriptionSelector: { matchLabels: labels },
        },
      ],
      approvals: [{ context, classRevision, subscription: sub, level: 'responsibility' }],
      appointments: [
        {
          id: appointment,
          context,
          currentRevision: classRevision,
          generation: 1,
          state: 'active',
          programme,
          commission,
        },
      ],
      bindings: [
        {
          id: 'waiting',
          revision: '1',
          context,
          appointment,
          generation: 1,
          classRevision,
          programme,
          mandate: 'ledger',
          subject: {
            apiVersion: 'context.chthonios.org/v1',
            namespace,
            kind: 'Statement',
            name: c.statement,
          },
          response: 'resume',
          grant: 'read-pinned',
          commission,
        },
      ],
    },
    { depth: 4, predicates: 8, candidates: 1 }
  );
}

export async function triggered(
  c: Settings,
  token: string,
  store: Store,
  publisher: Store,
  resolve: (id: string) => LanguageModelV4,
  access?: Access
) {
  if (!token.trim()) throw Error('Missing sender credential');
  const auth = Buffer.from('Bearer ' + token);
  const sender: Source = {
    source: c.source,
    context,
    catalogue: [{ apiVersion: core, kind, namespaced: true }],
    native: [native],
    workflows: {},
  };
  const index = subscription(c, sender);
  const persona = await loadItem(store, 'PersonaProfile', c.persona).catch(() => {
    throw Error('Missing or invalid persona release');
  });
  const skill = await loadItem(store, 'Skill', c.skill).catch(() => {
    throw Error('Missing or invalid skill release');
  });
  const versions = { persona: persona.ref.revision, skill: skill.ref.revision };
  const result = 'result-' + c.event;
  const previous = await store.get(c.namespace, kind, result);
  let state = previous ? 'recorded' : c.secretary ? 'unassigned' : 'waiting';
  let pending = Promise.resolve();
  const counts = { invalid: 0, unmatched: 0, duplicates: 0, attempts: 0 };
  const stop = new AbortController();

  async function resume(event: Publication) {
    const attemptId = randomUUID();
    let stage = 'event verification';
    let outcome: object;
    let success = false;
    try {
      const original = resource(c.namespace, core, kind, c.event)
        .extend({
          spec: z.object({
            reason: z.literal('IngestCompleted'),
            context: z.object({ statement: z.literal(c.statement), revision: z.literal(c.revision) }),
          }),
        })
        .parse(await publisher.get(c.namespace, kind, c.event));
      const labels = original.metadata.annotations;
      const incoming = resource(c.namespace, core, kind, c.event).parse(event.resource);
      const revision = labels?.['iac.chthonios.org/revision'];
      if (
        !revision ||
        revision !== incoming.metadata.annotations?.['iac.chthonios.org/revision'] ||
        !Object.entries(protocol).every(([key, value]) => labels?.[key] === value)
      )
        throw Error();
      stage = 'statement evidence or revision';
      const source = await readStatement(store, c.namespace, c.statement, c.revision);
      stage = 'model or citation';
      const model = resolve(attemptId);
      counts.attempts++;
      outcome = await runOnce(
        model,
        {
          attemptId,
          persona,
          skill,
          source,
          question:
            'Follow the supplied skill. Which property is assigned to ledgerId? Cite only the Statement.',
        },
        stop.signal
      );
      success = true;
    } catch {
      outcome = { failure: stage };
    }
    const reason = success ? 'AnalystCompleted' : 'AnalystFailed';
    const record = {
      apiVersion: core,
      kind,
      metadata: { namespace: c.namespace, name: result, labels: { attempt: attemptId, occurrence: c.event } },
      spec: {
        type: success ? 'Normal' : 'Warning',
        reason,
        time: Date.now(),
        note: 'Ledger mapping assessment',
        context: { event: c.event, publication: event.id, attemptId, versions, ...outcome },
      },
    };
    await store.create(record);
    const stored = await store.get(c.namespace, kind, result);
    resource(c.namespace, core, kind, result)
      .extend({
        spec: z.object({
          reason: z.literal(reason),
          context: z.object({ event: z.literal(c.event), attemptId: z.literal(attemptId) }),
        }),
      })
      .parse(stored);
    state = reason;
  }

  const app = eventApp(
    (credential) => {
      const received = Buffer.from(credential);
      return auth.length === received.length && timingSafeEqual(auth, received) ? [sender] : undefined;
    },
    {
      invalid() {
        counts.invalid++;
      },
      accept(event) {
        const hit = index.match(event).hits[0];
        if (!hit || hit.response !== 'resume' || hit.binding.commission !== c.event) {
          counts.unmatched++;
          return;
        }
        if (state !== 'waiting') {
          counts.duplicates++;
          return;
        }
        state = 'running';
        pending = new Promise<void>((done) => setImmediate(done))
          .then(() => resume(event))
          .catch(() => {
            state = 'write-failed';
          });
      },
    },
    65536
  );
  if (c.secretary) {
    if (!access || (!c.secretary.directory && (!access.token.trim() || access.token === token)))
      throw Error('Separate Secretary credential required');
    await attachSecretary(
      app,
      c,
      access,
      resolve,
      stop.signal,
      () => {
        if (state === 'unassigned') state = 'waiting';
      },
      token
    );
  }
  app.get('/health', async () => ({ state, versions, counts, event: c.event, result }));
  app.addHook('onClose', async () => {
    stop.abort();
    await pending;
  });
  return { app, versions, idle: () => pending };
}

import { DispatchService } from './dispatch-service.ts';
import { panels } from './execution-fixture.ts';
import type { Configuration } from '../src/dispatch/subscriptions.ts';
import { readPublication, type Publication, type Source, type Verify } from '../src/dispatch/publication.ts';

export function source(): Source {
  const event = { apiVersion: 'iac.chthonios.org/v1', kind: 'Event' };
  const statement = { apiVersion: 'context.chthonios.org/v1', kind: 'Statement' };
  const mapping = { apiVersion: 'context.chthonios.org/v1', kind: 'Mapping' };
  return {
    context: 'orders', source: 'urn:chthonios:orders',
    catalogue: [
      ...[event, statement, mapping].map(pair => ({ ...pair, namespaced: true })),
      { apiVersion: 'iac.chthonios.org/v1', kind: 'Namespace', namespaced: false },
    ],
    native: ['org.chthonios.iac.v1.Event', 'org.chthonios.context.v1.Statement',
      'org.chthonios.context.v1.Mapping', 'org.chthonios.iac.v1.Namespace'],
    workflows: { 'org.chthonios.context.evidence.review': [event, statement, mapping] },
  };
}

export function sample(): { rawHeaders: string[]; body: Buffer; verify: Verify } {
  return {
    verify: credential => credential === 'Bearer synthetic' ? [source()] : undefined,
    rawHeaders: [
      'Authorization', 'Bearer synthetic',
      'Content-Type', 'application/json',
      'ce-specversion', '1.0',
      'ce-source', 'urn:chthonios:orders',
      'ce-id', '7f45dd62-6854-4c4a-9247-79df9894bc91',
      'ce-type', 'org.chthonios.iac.v1.Event',
      'ce-verb', 'create',
      'ce-cid', '43df9687-aca3-4c1a-b699-4a49ba74dc34',
      'x-chth-correlation-id', '43df9687-aca3-4c1a-b699-4a49ba74dc34',
      'x-chth-iac-event-id', '7f45dd62-6854-4c4a-9247-79df9894bc91',
      'x-chth-iac-event-timestamp', '1797379200000',
      'x-chth-iac-event-api-version', 'iac.chthonios.org/v1',
      'x-chth-iac-event-kind', 'Event',
      'x-chth-iac-event-namespace', 'orders',
      'x-chth-iac-event-name', 'ingest-completed-7fa291',
      'x-chth-iac-event-verb', 'create',
    ],
    body: Buffer.from(JSON.stringify({
      apiVersion: 'iac.chthonios.org/v1',
      kind: 'Event',
      metadata: {
        namespace: 'orders',
        name: 'ingest-completed-7fa291',
        annotations: {
          'iac.chthonios.org/parent-resource': 'prov.chthonios.org/v1/orders/Entity/corpus',
          'iac.chthonios.org/revision': '1',
          'context.chthonios.org/protocol': '1',
          'context.chthonios.org/process': 'ingest',
          'context.chthonios.org/transition': 'completed',
          'context.chthonios.org/workflow': 'ingest-7fa291'
        }
      },
      spec: {
        type: 'Normal',
        reason: 'IngestCompleted',
        action: 'ingest',
        reporter: 'chthonios-context-agents',
        time: 1797379200000,
        note: 'Completed ingestion of the Orders corpus.',
        context: { statementsCreated: 1247 }
      }
    })),
  };
}

export function publication(): Publication {
  const { rawHeaders, body, verify } = sample();
  return readPublication(rawHeaders, body, verify);
}

export function configuration(): Configuration {
  const labels = { role: 'evidence-analyst', status: 'active' };
  const subscription: Configuration['subscriptions'][number] = {
    revision: 'sub-r1',
    resource: {
      apiVersion: 'agent.chthonios.org/v1', kind: 'AgentSubscription',
      metadata: { namespace: 'agent-system', name: 'observe-ingest-completion', labels: { ...labels } },
      spec: {
        match: {
          apiVersion: 'iac.chthonios.org/v1', kind: 'Event', verbs: ['create'],
          annotations: {
            'context.chthonios.org/protocol': '1',
            'context.chthonios.org/process': 'ingest',
            'context.chthonios.org/transition': 'completed',
          },
        },
        response: { type: 'observe' },
      },
    },
  };
  return {
    context: 'orders', revision: 1, sources: [source()],
    classes: [{
      revision: 'analyst-r1', namespace: 'agent-system', lifetime: 'standing',
      subscriptionSelector: { matchLabels: labels },
    }],
    subscriptions: [subscription],
    approvals: [{
      context: 'orders', classRevision: 'analyst-r1', level: 'configuration',
      subscription: structuredClone(subscription),
    }],
    appointments: [{
      context: 'orders', id: 'analyst', currentRevision: 'analyst-r1', state: 'active', generation: 1,
    }],
    bindings: [{
      context: 'orders', id: 'binding', revision: 'binding-r1', appointment: 'analyst', generation: 1,
      classRevision: 'analyst-r1', programme: 'Orders', mandate: 'orders-mandate',
      subject: { apiVersion: 'prov.chthonios.org/v1', namespace: 'orders', kind: 'Entity', name: 'corpus' },
      response: 'observe', grant: 'observation-grant',
    }],
  };
}

// Independent scope evidence for the example Event, supplied before any POST.
export async function observationFixture() {
  const { service, orders } = await panels();
  const { appointment, actor, context } = orders.request;
  const { generation, currentRevision, state } = service.identity.agents.get(appointment)!;
  const config = configuration();
  config.appointments = [{ id: appointment, context, generation, currentRevision, state }];
  config.classes[0]!.revision = currentRevision;
  config.approvals[0]!.classRevision = currentRevision;
  const binding = config.bindings[0]!;
  Object.assign(binding, { appointment, classRevision: currentRevision, mandate: 'root', generation });
  const store = new DispatchService(service);
  store.replace(config);
  store.access(binding, actor, true);
  store.grant(binding, actor);
  store.trustRevision({
    context, source: 'urn:chthonios:orders', id: '7f45dd62-6854-4c4a-9247-79df9894bc91',
    type: 'org.chthonios.iac.v1.Event', verb: 'create', occurrenceTime: 1797379200000,
    resource: { apiVersion: 'iac.chthonios.org/v1', kind: 'Event', namespace: 'orders',
      name: 'ingest-completed-7fa291', revision: '1' },
  }, binding.subject);
  return { service, store, config, binding, actor };
}

import type { Run } from '../src/execution/admission.ts';
import { pinKey, type Pin } from '../src/memory/policy.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import type { Hit, Source } from '../src/retrieval/discovery.ts';
import { levels, type Review } from '../src/retrieval/disclosure.ts';
import type { Plan } from '../src/retrieval/session.ts';
import { orders } from './retrieval-fixture.ts';
import { ScopeStore } from './retrieval-scopes.ts';
import type { RetrievalService } from './retrieval-service.ts';

type Recollection = { entry: Pin; target: Pin; reason: string; synopsis?: Review['synopsis'] };
type Options = Partial<Pick<Plan, 'reserve' | 'nextCall' | 'expires' | 'operations'>> &
  { basis?: Basis; revision?: string; withoutAcceptanceMemory?: boolean };

export function configure(
  service: RetrievalService, run: Run, trigger: Pin, rows: Recollection[] = [], options: Options = {},
) {
  const { facts, bindings } = orders();
  const { acceptanceMemory, ...committed } = facts;
  const basis = options.basis ?? new ScopeStore().snapshot('visible');
  const purpose = 'review';
  const reader = { actor: run.actor, recipient: run.appointment, programme: facts.programme, context: run.context, purpose };
  const links = new Map(facts.links).set(pinKey(trigger), [facts.acceptance[0]!.duty]);
  const hits: Hit[] = rows.map(({ entry, target, reason }) => ({
    entry, origins: [target], reason, routes: ['graph'], perspective: 'migration',
    signals: { proximity: 1, significance: 1, recency: 0, similarity: 0 },
  }));
  const graph: Source = {
    route: 'graph',
    authorised: query => query.access.actor === reader.actor && query.access.recipient === reader.recipient &&
      query.access.context === reader.context && query.access.programme === reader.programme && query.purpose === purpose,
    page(query) {
      const eligible = typeof query.seed === 'string'
        ? query.seed.toLowerCase() === 'ledger' : pinKey(query.seed) === pinKey(trigger);
      const page = eligible && graph.authorised(query) ? hits.filter(hit =>
        [hit.entry, ...hit.origins].every(p => service.permitted(reader, p, 'read'))) : [];
      return { route: 'graph', hits: page, state: 'exhausted', examined: page.length };
    },
  };
  const prepared = new WeakSet();
  service.seedRetrieval(run, (start, handle) => {
    const current = bindings.map(b => ({
      ...b, pin: { ...b.pin, revision: options.revision ?? b.pin.revision },
      owner: { class: start.classRevision, mandate: start.evidence.authority, commission: start.commission }[b.level],
      ownerRevision: b.level === 'commission' ? start.termsRevision :
        b.level === 'class' ? start.policyRevisions[0]! : start.policyRevisions.at(-1)!,
    }));
    if (!prepared.has(handle)) {
      for (const [i, { entry, target, synopsis }] of rows.entries()) {
        service.seedRecall(handle, { entry, target, purpose, hit: hits[i]!, levels, basis, bindings: current,
          ...(synopsis && { synopsis }), locations: ['AU'], sensitivity: 'public' });
      }
      prepared.add(handle);
    }
    return {
      bindings: current, facts: { ...(options.withoutAcceptanceMemory ? committed : facts),
        trigger, links, commission: start.commission },
      basis, purpose, authority: 'r1', sources: [graph], expires: options.expires ?? start.limits.deadline,
      operations: options.operations ?? ['search', 'open', 'note', 'release', 'research', 'handover', 'proof'],
      reserve: options.reserve ?? { turns: 0, money: 0, bytes: 0, milliseconds: 1, actions: 1 },
      nextCall: options.nextCall ?? { turns: 1, money: 2, bytes: 0, milliseconds: 1, actions: 1 },
    };
  });
}

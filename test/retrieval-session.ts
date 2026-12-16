import { isDeepStrictEqual } from 'node:util';
import type { Run } from '../src/execution/admission.ts';
import { pinKey, type Pin } from '../src/memory/policy.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import type { Hit, Source } from '../src/retrieval/discovery.ts';
import { levels, type Review } from '../src/retrieval/disclosure.ts';
import type { Plan } from '../src/retrieval/session.ts';
import { paged } from './retrieval-index.ts';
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
  const entries = new Map(rows.map((row, i) => [pinKey(row.entry), { ...row, hit: hits[i]! }]));
  const watched = new Set(hits.flatMap(hit => [hit.entry, ...hit.origins].map(pinKey)));
  const root = pinKey(trigger);
  function build(): Source {
    const visible = hits.filter(hit => [hit.entry, ...hit.origins].every(p => service.permitted(reader, p, 'read')))
      .map(hit => hit.entry);
    const adjacency = new Map([[root, visible], ['ledger', visible]]);
    const source = paged('graph', adjacency, query => source === graph && query.authority === 'r1' &&
      isDeepStrictEqual(query.access, reader) && query.purpose === purpose && query.profile.commission === run.commission &&
      query.profile.context === run.context && query.profile.programme === reader.programme &&
      query.profile.goalRevision === facts.goalRevision && isDeepStrictEqual(query.basis, basis),
    key => key === root, id => entries.get(id)!.hit);
    return source;
  }
  let graph = build();
  service.indexReads(run, (access, pin) => {
    if (isDeepStrictEqual(access, reader) && watched.has(pinKey(pin))) graph = build();
  });
  service.seedRetrieval(run, (start, handle) => {
    const current = bindings.map(b => ({
      ...b, pin: { ...b.pin, revision: options.revision ?? b.pin.revision },
      owner: { class: start.classRevision, mandate: start.evidence.authority, commission: start.commission }[b.level],
      ownerRevision: b.level === 'commission' ? start.termsRevision :
        b.level === 'class' ? start.policyRevisions[0]! : start.policyRevisions.at(-1)!,
    }));
    if (handle) service.indexRecalls(handle, candidate => {
      const row = entries.get(pinKey(candidate.entry));
      if (!row) return;
      const { entry, target, synopsis, hit } = row;
      return { entry, target, purpose, hit, levels, basis, bindings: current,
        ...(synopsis && { synopsis }), locations: ['AU'], sensitivity: 'public' };
    });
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

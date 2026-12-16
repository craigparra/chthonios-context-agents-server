import { resourceKey } from '../src/execution/terms.ts';
import type { Attempt, DecisionStore, Determination, Review } from '../src/retrieval/decision.ts';
import { orders } from './retrieval-fixture.ts';
import type { ScopeStore } from './retrieval-scopes.ts';
import type { RetrievalService } from './retrieval-service.ts';

type Controlled = DecisionStore & {
  review(d: Determination, role: Review['role'], verdict: Review['verdict']): void;
  audit(): {
    determinations: Determination[]; attempts: Attempt[]; reviews: Review[];
    decisions: Extract<Attempt['outcome'], { id: string }>[];
  };
};

// Reconnecting to the service must recover the same history, with the
// original indexes. Only the controlled harness can issue reviewer records.
const stores = new WeakMap<RetrievalService, { scopes: ScopeStore; store: Controlled }>();

export function decisions(service: RetrievalService, scopes: ScopeStore): Controlled {
  const prior = stores.get(service);
  if (prior) {
    if (prior.scopes !== scopes) throw Error('Unavailable');
    return prior.store;
  }
  const determinations = new Map<string, Determination>();
  const reviews: Review[] = [];
  const attempts = new Map<string, Attempt>();
  const commits = new Map<string, Extract<Attempt['outcome'], { id: string }>>();
  const { facts, pins, bindings } = orders();
  const criterion = facts.acceptance[0]!.id;
  const store: Controlled = {
    facts(access, run, action) {
      if (!service.permitted(access, pins.plan, action)) return;
      const current = service.decisionFacts(run);
      if (!current) return;
      return structuredClone({ ...current, criterion, duty: pins.duty, exceptions: [scopes.refutation],
        bindings: bindings.map(b => b.level === 'class' ? { ...b, owner: 'secretariat-review-r1' } : b) });
    },
    snapshot: view => scopes.snapshot(view),
    page: (view, cursor) => scopes.page(view, cursor),
    determination: finding => structuredClone(determinations.get(resourceKey(finding))),
    save: d => { determinations.set(resourceKey(d.finding), structuredClone(d)); },
    review(d, role, verdict) {
      const basis = scopes.snapshot(role === 'protected' ? 'full' : 'visible');
      const requirements = service.decisionFacts(d.run)!.requirements;
      reviews.push(structuredClone({ requirements, role, reviewer: role + '-reviewer', determination: d, basis, verdict }));
    },
    reviews: id => structuredClone(reviews.filter(r => r.determination.id === id)),
    prior: id => structuredClone(attempts.get(id)),
    committed: id => commits.has(id),
    record(attempt) {
      const row = structuredClone(attempt);
      attempts.set(row.operation.id, row);
      if ('id' in row.outcome) commits.set(row.operation.determination.id, row.outcome);
    },
    audit: () => structuredClone({ determinations: [...determinations.values()], reviews,
      attempts: [...attempts.values()], decisions: [...commits.values()] }),
  };
  stores.set(service, { scopes, store });
  return store;
}

import type { Pin } from '../src/memory/policy.ts';
import type { Basis, ScopePage } from '../src/retrieval/basis.ts';
import { orders } from './retrieval-fixture.ts';

type View = 'visible' | 'full';
export type Change = 'private' | 'refutation' | 'definition' | 'recreate' | 'label' | 'status' |
  'move' | 'linked' | 'billing' | 'rebuild' | 'ready';

function pin(base: Pin, kind: string, name: string): Pin {
  return { ...base, kind, name, identity: kind + '-' + name, revision: '1' };
}

function indexes(view: View, finding: Pin, mapping: Pin) {
  function index(name: string, ...members: Pin[]) {
    const scope = pin(finding, 'ResourceScope', 'ledger-' + name);
    scope.identity += '-' + view;
    return { scope, collection: 1, members: new Map(members.map(m => [m.name, m])) };
  }
  return {
    dependencies: index('dependencies', finding, mapping),
    refutations: index('refutations'),
    statuses: index('statuses', pin(finding, 'Statement', 'alias-status')),
  };
}

export class ScopeStore {
  #orders = orders();
  #pins = this.#orders.pins;
  #views = {
    visible: indexes('visible', this.#pins.finding, this.#pins.mapping8),
    full: indexes('full', this.#pins.finding, this.#pins.mapping8),
  };
  #ready = true;

  get refutation(): Pin {
    return pin(this.#pins.finding, 'Statement', 'uncovered-consumer');
  }

  visibleRefutations(): Pin[] {
    return structuredClone([...this.#views.visible.refutations.members.values()]);
  }

  snapshot(view: View): Basis {
    const { start, bindings, pins } = this.#orders;
    return structuredClone({
      context: start.context, proposal: pins.plan, policies: bindings.map(b => b.pin), temporal: 'current',
      stamps: Object.values(this.#views[view]).map(({ scope, collection }) => ({ scope, collection })),
    });
  }

  page(view: View, cursor?: string): ScopePage {
    const members = Object.values(this.#views[view]).flatMap(index => [...index.members.values()]);
    const at = cursor === undefined ? 0 : Number(cursor);
    const ready = this.#ready && (cursor === undefined ||
      (String(at) === cursor && Number.isSafeInteger(at) && at > 0 && at < members.length));
    const next = ready && at + 1 < members.length ? String(at + 1) : undefined;
    return { basis: this.snapshot(view), cursor, next, ready,
      members: ready ? structuredClone(members.slice(at, at + 1)) : [] };
  }

  // Apply the fixture's indexed deltas synchronously. A private write never
  // touches public ordering, readiness or collection revisions.
  mutate(change: Change): void {
    if (change === 'billing') return;
    if (change === 'rebuild' || change === 'ready') {
      if (this.#ready === (change === 'ready')) return;
      this.#ready = change === 'ready';
    }
    const views = change === 'private' ? [this.#views.full] : Object.values(this.#views);
    const { finding, mapping8 } = this.#pins;
    for (const { dependencies, refutations, statuses } of views) {
      function add(index: typeof dependencies, member: Pin) {
        if (index.members.has(member.name)) return;
        index.members.set(member.name, member);
        index.collection++;
      }
      switch (change) {
        case 'private':
          add(refutations, pin(finding, 'Statement', 'private-objection'));
          break;
        case 'refutation':
          add(refutations, this.refutation);
          break;
        case 'definition':
          dependencies.scope.revision = String(Number(dependencies.scope.revision) + 1);
          break;
        case 'recreate':
          dependencies.scope.identity += '-recreated';
          break;
        case 'label':
          if (dependencies.members.delete(mapping8.name)) dependencies.collection++;
          break;
        case 'status':
          for (const status of statuses.members.values()) {
            status.revision = String(Number(status.revision) + 1);
            statuses.collection++;
          }
          break;
        case 'move':
          if (dependencies.members.delete(finding.name)) dependencies.collection++;
          if (statuses.members.delete('alias-status')) statuses.collection++;
          break;
        case 'linked':
          // An existing refutation enters with its newly selected target.
          add(dependencies, pin(finding, 'Statement', 'linked-consumer'));
          add(refutations, pin(finding, 'Statement', 'earlier-refutation'));
          break;
        case 'rebuild':
        case 'ready':
          dependencies.collection++;
          break;
      }
    }
  }
}

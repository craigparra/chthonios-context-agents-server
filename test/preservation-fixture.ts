import { createHash } from 'node:crypto';
import type { Pin } from '../src/memory/policy.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import type { Frame, Member } from '../src/preservation/manifest.ts';

export const ledgerText = 'Ledger reads order number → orderNumber.';

export function ordersPin(kind: string, name: string, revision = '1'): Pin {
  return { context: 'orders', apiVersion: 'context.chthonios.org/v1', namespace: 'orders',
    kind, name, identity: `orders:${kind}:${name}`, revision };
}

function member(pin: Pin, text: string, edges: Member['edges'] = []): Member {
  return { pin, digest: createHash('sha256').update(text).digest('hex'), edges };
}

export function monday(mapping = ordersPin('Mapping', 'ledger', '7')): Frame {
  const proposal = ordersPin('Proposal', 'export');
  const policy = ordersPin('Policy', 'preserve');
  const criterion = ordersPin('Criterion', 'dependency');
  const basis: Basis = {
    context: 'orders', proposal, policies: [policy, criterion], temporal: 'historical',
    stamps: [{ scope: ordersPin('ResourceScope', 'orders'), collection: 14 }],
  };
  const statement = ordersPin('Statement', 'reads');
  const field = ordersPin('Field', 'orderNumber');
  const namespace = ordersPin('Namespace', 'orders');
  const members = [
    member(statement, 'Ledger reads this field.', [{ label: 'mapping', pin: mapping }]),
    member(mapping, ledgerText, [{ label: 'field', pin: field }]),
    member(field, 'Order number', [{ label: 'namespace', pin: namespace }]),
    member(namespace, 'Orders'),
    member(ordersPin('Statement', 'counterexample'), 'A different export omits it.'),
    member(ordersPin('Contract', 'qualification'), 'Applies to the named export.'),
  ];
  const actor = 'Orders analyst';
  const purpose = 'verify dependency';
  const view = { actor, purpose, context: basis.context, programme: 'Orders', recipient: 'Secretariat', revision: 'v1' };
  const effectiveAt = 10;
  const generation = 3;
  const page = (rows: Member[]) => ({
    basis, ready: true, view, generation, effectiveAt, granted: true,
    members: rows.map(m => m.pin), digests: rows.map(m => m.digest),
  });
  return {
    basis, view, generation, members, seeds: [statement], examined: [statement, mapping], additional: [],
    version: 1, perspective: 'available', actor, authority: ordersPin('Mandate', 'analyst'),
    effectiveAt, recordedAt: 11, purpose, criterion, policy, significance: 'consequential',
    limits: { pages: 2, members: 10, edges: 10 },
    pages: [
      { ...page(members.slice(0, 3)), next: 'more' },
      { ...page(members.slice(3)), cursor: 'more', coverageGrant: true, status: 'complete' },
    ],
  };
}

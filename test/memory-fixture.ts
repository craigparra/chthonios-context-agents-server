import type { Facts, Pin } from '../src/memory/policy.ts';

export function pin(kind: string, name: string, revision = '1'): Pin {
  return {
    context: 'orders', apiVersion: 'fixture.chthonios.org/v1', namespace: 'orders',
    kind, name, revision, identity: kind + '-' + name + '-original',
  };
}

export function monday(): Facts {
  const source = pin('Acceptance', 'OrdersPlan');
  return {
    complete: true, authority: 'Orders', subject: { ...source },
    occurrence: {
      id: 'monday', source, programme: 'Orders', trigger: 'duty-accepted',
      effectiveAt: 10, recordedAt: 12,
    },
    requirements: [{
      id: 'continuity', revision: '1', policy: pin('Policy', 'Orders'), from: 1, until: 20,
      trigger: 'duty-accepted', obligation: 'plan-check', perspective: 'office', share: 'plan-record',
      reuse: false, criteria: pin('Criteria', 'continuity'),
      acceptance: {
        commitment: pin('Commitment', 'plan'), from: 5, until: 20, recordedAt: 11,
        conditions: true, mandate: true, reservation: { winner: 'plan-check' },
        operational: true, disputed: false,
      },
      scope: {
        participant: 'Secretariat', capacity: 'office', owner: 'Secretariat',
        graph: pin('Graph', 'Secretariat'), mandate: pin('Mandate', 'Orders'),
        decision: pin('Decision', 'appoint'), principal: 'secretariat',
        author: 'policy-service', custodian: 'Secretariat',
      },
      procedure: {
        kind: 'record', pin: pin('Procedure', 'record'), executor: 'policy-service',
        criteria: pin('Criteria', 'record'), constraints: 'internal', assurance: 'routine',
        inputs: [], ceiling: 2,
      },
      funding: { payer: 'office', decision: pin('Decision', 'office-funds') },
    }],
  };
}

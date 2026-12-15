import type { Permit } from './authority.ts';
import type { Appointment, Change, Revision } from './identity.ts';

export function transition(
  current: Appointment,
  change: Change,
  permit: Permit,
  revision?: Revision,
): Appointment {
  if (current.state === 'pending' || current.state === 'archived')
    throw Error('Inactive appointment');
  const next: Appointment = {
    ...current,
    generation: current.generation + 1,
    history: [...current.history, { ...change, evidence: permit.evidence }],
  };
  switch (change.action) {
    case 'suspend':
      if (current.state !== 'active') throw Error('Expected active appointment');
      next.state = 'suspended';
      break;
    case 'reinstate':
      if (current.state !== 'suspended') throw Error('Expected suspended appointment');
      next.state = 'active';
      break;
    case 'bind':
      next.principal = change.principal;
      break;
    case 'adopt':
      if (!revision) throw Error('Unknown class revision');
      next.currentRevision = change.revision;
      next.currentPersona = revision.personaVersion;
      break;
    case 'assign':
      if (current.state !== 'active') throw Error('Expected active appointment');
      if (current.commission !== undefined) throw Error('Appointment already assigned');
      next.commission = change.commission;
      break;
    case 'retire':
      next.state = 'archived';
      break;
    default:
      throw Error('Unknown lifecycle action');
  }
  return next;
}

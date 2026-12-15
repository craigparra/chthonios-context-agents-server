import type { Permit } from './authority.ts';
import type { Appointment, Change, Closure, Revision } from './identity.ts';

export function transition(
  current: Appointment,
  change: Change,
  permit: Permit,
  revision?: Revision,
  closure?: Closure,
): Appointment {
  if (current.state === 'pending' || current.state === 'archived')
    throw Error('Inactive appointment');
  const generation = current.generation + 1;
  const evidence = permit.evidence;
  if (change.action === 'retire') {
    if (!closure) throw Error('Missing verified closure');
    return {
      ...current,
      state: 'archived',
      generation,
      history: [...current.history, { ...change, evidence, closure }],
    };
  }
  const next: Appointment = {
    ...current,
    generation,
    history: [...current.history, { ...change, evidence }],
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
    default:
      throw Error('Unknown lifecycle action');
  }
  return next;
}

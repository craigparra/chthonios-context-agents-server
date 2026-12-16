import type { AttemptKey, Handle, Start } from './admission.ts';
import type { ResourceRef } from './terms.ts';

export type Ticket = Readonly<AttemptKey & { sequence: number }>;
type Settings = { model?: string; reasoning?: string; provider?: string };
export type Action = {
  kind: 'model' | 'read' | 'loadSkill' | 'select' | 'context' | 'remember' | 'retrieval';
  maximum: number;
  requested?: Settings;
  selected?: Settings & { location: string; revision: string };
  reason?: string;
  resource?: ResourceRef;
  tool?: string;
  toolRevision?: string;
  offered?: readonly ResourceRef[];
};
export type Report = {
  cost: number | 'unknown';
  reported?: Settings;
  offered?: readonly ResourceRef[];
  acquired?: readonly ResourceRef[];
  delivered?: readonly ResourceRef[];
  claimed?: readonly ResourceRef[];
  usage?: { input?: number; output?: number };
  digests?: readonly string[];
  failure?: string;
};
export type Measurement = { id: string; cost: number };
export type ActionRecord = Action & Report & {
  sequence: number;
  pending: boolean;
  measurements: readonly Measurement[];
};

export type Finish = { reporter: string } & (
  | { status: 'failed'; failure: string }
  | { status: 'succeeded'; result: { answer: string; evidence: readonly ResourceRef[] };
      outputs?: readonly { reference: string; digest: string }[] }
);
export type Snapshot = {
  start: Start;
  invalidated: boolean;
  invalidationReason?: string;
  actions: readonly ActionRecord[];
  status: 'running' | 'unresolved' | Finish['status'];
  finish?: Finish & {
    performer: string; elapsed: number;
    charged: number; released: number; measured: number; unresolved: readonly number[];
  };
};

export interface Journal {
  // Call only at dispatch. Work that never left the parent has no charge.
  begin(handle: Handle, action: Action): Ticket;
  complete(ticket: Ticket, report: Report): void;
  acknowledgeDelivery(handle: Handle): void;
  // The original owner can reconcile a write without access to its result.
  status(handle: Handle): Snapshot['status'];
  finish(handle: Handle, finish: Finish): Snapshot;
  inspect(actor: string, key: AttemptKey): Snapshot;
  appendMeasurement(ticket: Ticket, measurement: Measurement): void;
}

export function units(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid charge');
  return value;
}

export function totals(actions: readonly ActionRecord[]) {
  let charged = 0;
  let measured = 0;
  const unresolved: number[] = [];
  for (const { sequence, maximum, cost } of actions) {
    if (cost === 'unknown') {
      unresolved.push(sequence);
      charged += maximum;
    } else {
      measured = units(measured + cost);
      charged += Math.min(maximum, cost);
    }
  }
  return { charged, measured, unresolved };
}

// Project adapter data onto the audit fields. Extra properties can contain private inputs.
function settings(value?: Settings) {
  if (!value) return undefined;
  const { model, reasoning, provider } = value;
  return { model, reasoning, provider };
}

function reference({ context, apiVersion, namespace, kind, name, revision }: ResourceRef) {
  return { context, apiVersion, namespace, kind, name, revision };
}

export function actionRecord(action: Action, sequence: number): ActionRecord {
  const { kind, maximum, requested, selected, reason, resource, tool, toolRevision, offered } = action;
  return {
    kind, maximum, requested: settings(requested), reason,
    selected: selected && { ...settings(selected), location: selected.location, revision: selected.revision },
    resource: resource && reference(resource), tool, toolRevision, offered: offered?.map(reference),
    sequence, pending: true, cost: 'unknown', measurements: [],
  };
}

export function reportRecord(report: Report, maximum: number): Report {
  const { cost, reported, acquired, delivered, claimed, usage, digests, failure } = report;
  return {
    ...(report.offered && { offered: report.offered.map(reference) }),
    cost, reported: settings(reported), acquired: acquired?.map(reference),
    delivered: delivered?.map(reference), claimed: claimed?.map(reference),
    usage: usage && { input: usage.input, output: usage.output }, digests: digests?.slice(),
    failure: cost !== 'unknown' && units(cost) > maximum ? 'overrun' : failure,
  };
}

export function finishRecord(finish: Finish): Finish {
  const { status, reporter } = finish;
  if (status === 'failed') return { status, reporter, failure: finish.failure };
  return {
    status, reporter, result: { answer: finish.result.answer, evidence: finish.result.evidence.map(reference) },
    outputs: finish.outputs?.map(({ reference, digest }) => ({ reference, digest })),
  };
}

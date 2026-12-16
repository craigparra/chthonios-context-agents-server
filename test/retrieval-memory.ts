import assert from 'node:assert/strict';
import { admit } from '../src/execution/admission.ts';
import { contextOps } from '../src/execution/context.ts';
import { resourceKey } from '../src/execution/terms.ts';
import { registry } from '../src/identity.ts';
import { advance } from '../src/memory/formation.ts';
import type { Pin } from '../src/memory/policy.ts';
import { submitMemory } from '../src/memory/submission.ts';
import { verify } from '../src/memory/verification.ts';
import { orders } from './retrieval-fixture.ts';
import type { RetrievalService } from './retrieval-service.ts';
import { request } from './service.ts';

// A historical author, funded separately from the live Orders review.
// A caller must still grant each reader access for its own purpose.
export async function recollection(
  service: RetrievalService, target: Pin, text: string, interpretation: string, reason: string,
) {
  const { policy, identity } = service;
  const { identity: incarnation, ...resource } = target;
  const ref = { ...resource, namespace: resource.namespace! };
  const { context } = ref;
  const actor = 'author-' + incarnation + '-' + ref.revision;
  const revision = actor + '-r1';
  const original = identity.currentRevision(context, 'secretariat-r1')!;
  const agentClass = { ...original.agentClass, name: actor };
  const limits = { inputs: [resourceKey(ref)], tools: [], term: 20000, budget: 10, delegation: false };
  identity.seedRevision(context, revision, {
    ...original, approval: 'approve-' + actor, agentClass, personaVersion: revision, limits,
  });
  const seat = { ...request, revision, principal: actor, requestId: 'appoint-' + actor, decision: 'seat-' + actor };
  const appointment = identity.approveAppointment(context, seat, 'constitution');
  policy.bind(context, appointment, actor);
  await registry(identity, context, 'platform', policy).appoint(seat);
  const commission = actor + '-observation';
  const run = { context, actor, appointment, commission, attempt: actor + '-attempt' };
  const mandate = actor + '-grant';
  const programme = 'Orders';
  const bounds = { ...limits, programme, goalRevision: 'orders-goal-r1', mandate, issuer: programme };
  policy.seedProgrammeGrant(context, { ...bounds, ref: mandate, recipient: programme, delegation: true });
  policy.seedCommission(context, { ...bounds, ref: commission, grant: mandate, recipient: appointment });
  const common = { sensitivity: 'public', locations: ['AU'] } as const;
  const execution = { ...common, revision, models: ['standard'], providers: ['scripted'], skills: [], remember: true } as const;
  service.seedPolicy(context, 'grant', mandate, execution);
  service.seedPolicy(context, 'class', revision, execution);
  service.seedCatalogue(context, revision, { preferred: 'standard', catalogue: [] });
  service.seedTerms(run, {
    ...orders().terms, revision, retrieval: undefined, remember: true, inputs: [ref], trigger: ref,
    attempts: 1, cap: 5, contextBytes: 131072, messageBytes: 131072,
  });
  service.seedMaterial({ ...common, text: 'Record the historical observation.',
    ref: { ...agentClass, context, kind: 'Persona', revision } });
  service.seedMaterial({ ...common, ref, text }, false, incarnation);
  service.allowRead(actor, programme, run, true);
  const { access } = service.authoriseObservation(run, ref);
  const admission = await admit(service, run);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const signal = new AbortController().signal;
  await contextOps(service, signal, service, service).assemble(handle);
  service.acknowledgeDelivery(handle);
  const receipt = submitMemory(service, handle, { kind: 'remember', requestId: actor, ref, interpretation }, signal);
  const { intent } = service.activity(access, receipt);
  const writer = { ...access, actor: 'specialist', purpose: 'formation' };
  service.authoriseFormation(writer, intent);
  while (advance(service, writer, receipt) === 'progress') {}
  assert.equal(verify(service, writer, receipt)?.result, 'verified');
  const outputs = service.outputs(writer, receipt);
  const entry = outputs.find(o => o.role === 'entry')!.pin;
  const dependencies = outputs.filter(o => o.role === 'claim').map(o => o.pin);
  service.finish(handle, { status: 'failed', reporter: 'agent-server', failure: 'stopped' });
  return { entry, target, reason, receipt, dependencies };
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit } from '../src/execution/admission.ts';
import { contextOps, type Content, type Context } from '../src/execution/context.ts';
import { executor } from '../src/execution/execute.ts';
import { modelAdapter, promptBytes } from '../src/execution/model.ts';
import { selectModel } from '../src/execution/selection.ts';
import { launchWorker } from '../src/execution/supervisor.ts';
import { resourceKey } from '../src/execution/terms.ts';
import { registry } from '../src/identity.ts';
import type { Receipt } from '../src/memory/acceptance.ts';
import { deliberateKey, pinKey, type Pin } from '../src/memory/policy.ts';
import { inspect, retrieve } from '../src/memory/read.ts';
import { reconcile } from '../src/memory/reconcile.ts';
import { submitMemory } from '../src/memory/submission.ts';
import { scenario } from './execution-fixture.ts';
import { configureMemory, monday, outcomeId, registerMemory, route, ruleSession } from './memory-fixture.ts';
import { MemoryService } from './memory-service.ts';
import { decisions } from './scripted-model.ts';

const access = { actor: 'replacement', context: 'orders', programme: 'Orders', purpose: 'recovery', recipient: 'Orders' };
const interval = { from: 0, until: 100, limit: 10 };

function recover(store: MemoryService) {
  const receipts = new Map<string, Receipt>();
  for (let pass = 0; pass < 12; pass++) {
    const page = reconcile(store, access, interval);
    assert.equal(page.partial, false);
    for (const receipt of page.results) receipts.set(receipt.request, receipt);
    if (!store.scan(access, interval).candidates.some(c => 'work' in c)) return [...receipts.values()];
  }
  assert.fail('Orders still has outstanding work');
}

function reference({ apiVersion, kind, namespace, name }: Pin) {
  return { apiVersion, kind, namespace, name };
}

function completed(store: MemoryService, receipt: Receipt) {
  const activity = store.activity(access, receipt);
  const { intent } = activity;
  store.authoriseRead(access, receipt);
  if (intent.origin === 'policy') store.authoriseAssessment(access, intent);
  const progress = inspect(store, access, receipt);
  assert.equal(progress?.state, 'verified');
  assert.ok(progress.completed);
  const view = retrieve(store, access, progress.completed);
  assert.ok(view && !view.provisional);
  const entry = view.outputs.find(o => o.role === 'entry')!;
  const formation = view.outputs.find(o => o.role === 'activity')!;
  const recalls = view.outputs.filter(o => o.role === 'recalls');
  const claims = view.outputs.filter(o => o.role === 'claim');
  assert.deepEqual(entry.pin, progress.completed);
  assert.deepEqual(entry.resource.spec.prov.wasGeneratedBy, reference(formation.pin));
  assert.deepEqual(entry.resource.spec.memory.inGraph, reference(intent.scope.graph));
  assert.deepEqual(store.profile(access, receipt).graphs, [{ pin: intent.scope.graph, owner: intent.scope.owner }]);
  assert.deepEqual(recalls.map(r => r.resource.spec.object), [reference(intent.subject)]);
  assert.deepEqual(view.sources.map(s => s.pin), [intent.subject]);
  const { sourceContext, sourceIdentity, sourceRevision } = entry.resource.spec.memory;
  assert.deepEqual([sourceContext, sourceIdentity, sourceRevision],
    [intent.subject.context, intent.subject.identity, intent.subject.revision]);
  const links = view.outputs.filter(o => o.role === 'interpretation');
  assert.deepEqual(links.map(l => l.resource.spec.object), claims.map(c => reference(c.pin)));
  const history = store.verification(access, receipt);
  assert.deepEqual([history.manifests.length, history.verdicts.length, history.settlement?.charged], [1, 1, 1]);
  const manifest = history.manifests[0]!;
  const verdict = history.verdicts[0]!;
  assert.deepEqual([manifest.activity, verdict.activity, verdict.manifest, verdict.result, verdict.verifier],
    [receipt, receipt, manifest.version, 'verified', 'memory-verifier']);
  assert.deepEqual(manifest.outputs.map(o => o.pin), store.outputs(access, receipt).map(o => o.pin));
  return { activity, view, entry, formation, claims, history, manifest, verdict };
}

const mapping = 'Orders publishes the order number as orderNumber. Ledger also consumes the orderNumber alias.';
const interpretation = 'Ledger consumes the order number through this alias.';

class Ledger extends MemoryService {
  override seedMaterial(content: Content, description = false, identity?: string) {
    super.seedMaterial(content.ref.kind === 'Mapping' ? { ...content, text: mapping } : content, description, identity);
  }
}

test('Ledger learns twice after its analyst runs out of budget', async () => {
  const service = new Ledger();
  const { request, mapping7 } = await scenario({ service, remember: true, terms: { cap: 5, remember: true } });
  configureMemory(service, [access]);
  assert.equal(mapping7.revision, '7');
  const { facts, access: analyst } = service.authoriseObservation(request, mapping7);
  const read = { kind: 'read', tool: 'readMapping', ref: mapping7 };
  const remember = { kind: 'remember', requestId: 'ledger-alias', ref: mapping7, interpretation };
  const provider = decisions([read, remember]);
  const adapter = modelAdapter(() => provider);
  let lastContext: Context | undefined;
  let launches = 0;
  let exits = 0;
  const run = await executor({
    service, memory: service, now: () => service.policy.now(),
    model: { ...adapter, generate(turn, signal, dispatch) {
      lastContext = structuredClone(turn.context);
      return adapter.generate(turn, signal, dispatch);
    } },
    launcher() {
      launches++;
      return launchWorker().once('exit', () => { exits++; });
    },
  }).run(request);
  assert.equal(run.kind, 'finished');
  const { start, actions, finish } = run.snapshot;
  assert.ok(finish);
  const failure = 'failure' in finish ? finish.failure : undefined;
  const result = 'result' in finish ? finish.result : undefined;
  const providerCalls = provider.doGenerateCalls.length;
  assert.deepEqual([launches, exits, providerCalls], [1, 1, 2]);
  assert.deepEqual([finish.status, failure, result], ['failed', 'model-constraint', undefined]);
  assert.ok(JSON.stringify(provider.doGenerateCalls[1]?.prompt).includes(mapping));
  assert.deepEqual(actions.filter(a => ['read', 'model', 'remember'].includes(a.kind)).map(a => [a.kind, a.cost]),
    [['model', 2], ['read', 0], ['model', 2], ['remember', 1]]);

  // Reconstruct the next turn with the receipt and vary only its available budget.
  const receipt = service.recover(analyst, deliberateKey(start, remember.requestId));
  const context = lastContext;
  assert.ok(receipt && context);
  context.projection.receipts = [receipt];
  context.bytes = promptBytes(context, [JSON.stringify(read), JSON.stringify(remember)]);
  const remaining = start.reserved - finish.charged;
  const eligible = context.policy.catalogue.map(({ model }) =>
    selectModel(context.policy, context, start.reserved, service.policy.now(), model));
  const cheapestEligibleMaximum = Math.min(...eligible.flatMap(s => s.kind === 'selected' ? [s.maximum] : []));
  assert.deepEqual([remaining, cheapestEligibleMaximum], [0, 2]);
  assert.equal(selectModel(context.policy, context, remaining, service.policy.now()).kind, 'constraint');

  // No listener or formation until the child has exited.
  const acceptedAtExit = service.acceptanceCounts().requests;
  const verifiedAtExit = service.verification(access, receipt).verdicts.length;
  assert.deepEqual([acceptedAtExit, verifiedAtExit], [1, 0]);
  assert.equal(service.activity(analyst, receipt).state, 'accepted');
  const id = outcomeId(request);
  const failed = service.occurrence(access, id);
  assert.ok(failed);
  assert.equal(failed.occurrence.trigger, 'failed');
  assert.equal(failed.subject.identity, id);
  assert.deepEqual(start.chain, ['C1', 'delegate', 'root']);
  const balance = (ref: string) => service.policy.balance('orders', ref);
  const before = balance(request.commission);
  assert.deepEqual(before, { ceiling: 10, spent: 5, held: 2, available: 3 });
  for (const ref of start.chain) assert.deepEqual(balance(ref), before);

  // The replacement starts from its own grants and scope, with no worker receipt or cursor.
  const receipts = recover(service);
  const records = receipts.map(r => completed(service, r));
  const entries = records.map(r => r.entry);
  const authors = new Set(entries.map(e => e.resource.spec.prov.wasAttributedTo.name));
  const manifests = new Set(records.map(r => r.manifest.activity.request));
  const verified = new Set(records.map(r => r.verdict.activity.request));
  assert.deepEqual([entries.length, authors.size, manifests.size, verified.size], [2, 2, 2, 2]);
  const personal = records.find(r => r.activity.intent.origin === 'deliberate')!;
  const office = records.find(r => r.activity.intent.origin === 'policy')!;
  const pair = [personal, office];
  const claimCounts = pair.map(r => r.claims.length);
  assert.deepEqual(claimCounts, [1, 0]);
  assert.deepEqual(personal.activity.receipt, receipt);
  assert.deepEqual(pair.map(r => r.entry.resource.spec.prov.wasAttributedTo.name), [request.appointment, 'policy-service']);
  assert.deepEqual(pair.map(r => r.activity.intent.scope.owner), [request.appointment, 'Secretariat']);
  assert.deepEqual(pair.map(r => r.formation.resource.spec.prov.wasAssociatedWith.name), ['memory-service', 'policy-service']);
  assert.deepEqual(pair.map(r => r.activity.intent.funding.payer), [request.commission, 'office']);
  assert.deepEqual(pair.map(r => r.activity.chain), [start.chain, ['office']]);
  assert.deepEqual(pair.map(r => r.activity.requirements), [[], failed.requirements]);
  assert.deepEqual(pair.map(r => r.entry.resource.spec.memory.memoryType.map(t => t.name)), [['semantic'], ['episodic']]);
  assert.notEqual(personal.formation.pin.identity, office.formation.pin.identity);
  assert.notEqual(personal.entry.resource.spec.memory.inGraph.name, office.entry.resource.spec.memory.inGraph.name);
  assert.deepEqual(personal.view.sources, [{ pin: facts.subject, text: mapping }]);
  assert.deepEqual(office.view.sources, [{ pin: failed.occurrence.source }]);
  assert.deepEqual(office.activity.intent.occurrence, failed.occurrence);
  const evidence = actions.find(a => a.kind === 'read')!;
  assert.deepEqual(evidence.delivered, [mapping7]);
  assert.deepEqual(personal.formation.resource.spec.delivered,
    [{ input: facts.subject, sequence: evidence.sequence, digest: evidence.digests![0] }]);
  assert.equal(personal.claims[0]!.resource.spec.object.literal, interpretation);
  const status = personal.view.statuses.find(s => s.role === 'claim-status')!;
  assert.deepEqual(status.resource.spec.subject, reference(personal.claims[0]!.pin));
  assert.equal(status.resource.spec.object.name, 'candidate');
  assert.deepEqual(pair.map(r => r.view.determinations.map(d => [d.id, d.result])), [[], [['failed-account', 'satisfied']]]);
  assert.deepEqual(service.acceptanceCounts(), { requests: 2, formationHolds: 0 });
  const after = balance(request.commission);
  const officeAfter = balance('office');
  assert.deepEqual(after, { ceiling: 10, spent: 6, held: 0, available: 4 });
  assert.deepEqual(officeAfter, { ceiling: 10, spent: 1, held: 0, available: 9 });
  for (const ref of start.chain) assert.deepEqual(balance(ref), after);

  function state() {
    return { counts: service.acceptanceCounts(), records: receipts.map(r => completed(service, r)),
      balances: [...start.chain, 'office'].map(balance), invocations: [...service.invocations],
      launches, exits, calls: provider.doGenerateCalls.length };
  }
  const recoveredState = state();
  assert.deepEqual(ruleSession(service, access, id), [office.activity.receipt]);
  assert.deepEqual(route(service, access, id), [office.activity.receipt]);
  recover(service);
  const afterLateDeliveries = state();
  assert.deepEqual(afterLateDeliveries, recoveredState);
  assert.deepEqual([launches, exits, provider.doGenerateCalls.length], [1, 1, 2]);
  assert.deepEqual(service.inspect(request.actor, request), run.snapshot);
});

async function secretariat(classAllows: boolean) {
  const service = new MemoryService();
  const { identity, policy } = service;
  const { context, programme } = access;
  const acceptance = monday();
  const { identity: incarnation, ...source } = acceptance.subject;
  const ref = { ...source, namespace: source.namespace! };
  const actor = 'secretariat';
  const revision = 'secretariat-review-r1';
  const limits = { inputs: [resourceKey(ref)], tools: [], term: 20000, budget: 10, delegation: false };
  const original = identity.currentRevision(context, 'secretariat-r1')!;
  identity.seedRevision(context, revision, { ...original, approval: 'review-approval', limits });
  const appointmentRequest = { revision, appointer: 'platform', principal: actor, overseer: 'board',
    requestId: 'appoint-secretariat', decision: 'approve-secretariat' };
  const appointment = identity.approveAppointment(context, appointmentRequest, 'constitution');
  policy.bind(context, appointment, actor);
  await registry(identity, context, 'platform', policy).appoint(appointmentRequest);
  const commission = 'personal-review';
  const request = { context, actor, appointment, commission, attempt: 'review-1' };
  const mandate = 'plan-review';
  const bounds = { ...limits, programme, goalRevision: 'goal', mandate, issuer: programme };
  policy.seedProgrammeGrant(context, { ...bounds, ref: mandate, recipient: programme, delegation: true });
  policy.seedCommission(context, { ...bounds, ref: commission, grant: mandate, recipient: appointment });
  const common = { sensitivity: 'public', locations: ['AU'] } as const;
  const execution = { ...common, revision, models: ['standard'], providers: ['scripted'], skills: [] };
  service.seedPolicy(context, 'grant', mandate, { ...execution, remember: true });
  service.seedPolicy(context, 'class', revision, classAllows ? { ...execution, remember: true } : execution);
  service.seedCatalogue(context, revision, { preferred: 'standard', catalogue: [] });
  service.seedTerms(request, {
    revision: 'review-r1', readerRevision: service.revision, task: 'Review the plan check.',
    result: 'finding-with-evidence', remember: true, inputs: [ref], initial: [ref], skills: [], models: ['standard'],
    attempts: 1, cap: 5, deadline: 10000, turns: 8, actions: 16, messageBytes: 65536, contextBytes: 32768, outputBytes: 4096,
  });
  service.seedMaterial({ ...common, text: 'You are the Secretariat.',
    ref: { ...original.agentClass, context, kind: 'Persona', revision: original.personaVersion } });
  service.seedMaterial({ ...common, ref, text: 'The Secretariat accepted the Orders plan check.' }, false, incarnation);
  service.allowRead(actor, programme, request, true);
  configureMemory(service, [access]);
  policy.setTime(15);
  registerMemory(service, [access], acceptance);
  service.authoriseObservation(request, ref);
  const admission = await admit(service, request);
  assert.equal(admission.kind, 'created');
  const { handle } = admission;
  const signal = new AbortController().signal;
  const { projection } = await contextOps(service, signal, service, service).assemble(handle);
  service.acknowledgeDelivery(handle);
  const interpretation = 'I took the check to include every use of this alias.';
  const submit = () => submitMemory(service, handle, { kind: 'remember', requestId: 'scope', ref, interpretation }, signal);
  return { service, appointment, acceptance, projection, interpretation, submit, commission };
}

test('the Secretariat records a personal interpretation alongside the policy account of one acceptance', async () => {
  const { service, appointment, acceptance, interpretation, submit, commission } = await secretariat(true);
  const receipt = submit();
  const records = recover(service).map(r => completed(service, r));
  const secretariatPerspectives = new Set(records.map(r => r.entry.resource.spec.prov.wasAttributedTo.name)).size;
  const acceptanceSources = new Set(records.flatMap(r => r.view.sources.map(s => pinKey(s.pin)))).size;
  assert.deepEqual([secretariatPerspectives, acceptanceSources], [2, 1]);
  assert.equal(records.length, 2);
  const personal = records.find(r => r.activity.intent.origin === 'deliberate')!;
  const policy = records.find(r => r.activity.intent.origin === 'policy')!;
  assert.deepEqual(personal.activity.receipt, receipt);
  assert.equal(personal.activity.intent.scope.author, appointment);
  assert.equal(personal.activity.intent.funding.payer, commission);
  assert.deepEqual(personal.formation.resource.spec.delivered.map(d => d.input), [acceptance.subject]);
  assert.deepEqual(personal.claims.map(c => c.resource.spec.object.literal), [interpretation]);
  assert.equal(policy.entry.resource.spec.prov.wasAttributedTo.name, 'policy-service');
  assert.deepEqual(policy.claims, []);
  assert.equal(service.facts(access, acceptance.requirements[0]!).duty?.open, true);
});

test('a class that omits remember blocks an otherwise authorised personal interpretation', async () => {
  const { service, projection, submit } = await secretariat(false);
  assert.equal(projection.remember, undefined);
  assert.throws(submit, { message: 'Memory operation denied' });
  assert.equal(service.acceptanceCounts().requests, 0);
});

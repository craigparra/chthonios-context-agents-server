import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validText } from '../execution/terms.ts';
import type { Activity } from './acceptance.ts';
import { pinKey, type Intent, type Occurrence, type Pin } from './policy.ts';
import type { Observation } from './submission.ts';

type Ref = Pick<Pin, 'apiVersion' | 'namespace' | 'kind' | 'name'>;
type Evidence = { evidence: Pin; role: 'supports' | 'refutes' };
type Claim = { literal: string } & Partial<Evidence>;
export type Profile = {
  graphs: { pin: Pin; owner: string }[];
  targets: Pin[];
  subjectRecord?: Occurrence;
  types: { concept: Ref; scheme: Ref }[];
  properties: Record<'recalls' | 'interpretation' | 'status' | Evidence['role'], Ref>;
  candidate: Ref;
  claim: { predicate: Ref; object: 'literal' };
  investigation: ({ literal: string } & Evidence)[];
};

type Formation = {
  prov: { wasAssociatedWith: Ref; startedAtTime: number; used: Pin[] };
  offered: Pin[]; delivered: { input: Pin; sequence: number; digest: string }[]; cited: Pin[];
};
type Entry = {
  memory: { inGraph: Ref; memoryType: Ref[]; sourceContext: string; sourceIdentity: string; sourceRevision: string };
  prov: { wasAttributedTo: Ref; generatedAtTime: number; wasGeneratedBy: Ref };
};
type Statement<T> = { context: Ref; subject: Ref; predicate: Ref; object: T };
type Resource<Role, Spec> = {
  role: Role; ordinal: number; pin: Pin;
  resource: {
    apiVersion: string; kind: string;
    metadata: { name: string; namespace: string; annotations: Record<string, string> };
    spec: Spec;
  };
};
type Link = 'recalls' | 'interpretation' | 'evidence';
type Status = `${Link | 'claim'}-status`;
type Specs = {
  activity: Formation;
  entry: Entry;
  claim: Statement<{ literal: string }>;
} & Record<Link | Status, Statement<Ref>>;
export type Output = { [R in keyof Specs]: Resource<R, Specs[R]> }[keyof Specs];

const prov = 'prov.chthonios.org/v1';
function invalid(): never {
  throw Error('Invalid memory output');
}

function ref({ apiVersion, kind, namespace, name }: Ref): Ref {
  return { apiVersion, kind, ...(namespace && { namespace }), name };
}

function term(value: Ref, group: string, namespace: string, kind: string, name: string) {
  if (value.apiVersion !== group + '.chthonios.org/v1' || value.namespace !== namespace ||
      value.kind !== kind || value.name.toLowerCase() !== name.toLowerCase()) invalid();
  return ref(value);
}

function classify(profile: Profile, intent: Intent) {
  const names = intent.procedure.kind !== 'record' ? ['semantic'] :
    intent.occurrence.trigger === 'duty-accepted' ? ['episodic', 'prospective'] : ['episodic'];
  return names.map(name => {
    const type = profile.types.find(t => t.concept.name.toLowerCase() === name) ?? invalid();
    term(type.scheme, 'skos', 'memory', 'ConceptScheme', 'MemoryTypeScheme');
    return term(type.concept, 'skos', 'memory', 'Concept', name);
  });
}

function claims(intent: Intent, profile: Profile, formation: Formation): Claim[] {
  const { procedure, origin, subject } = intent;
  const { inputs } = procedure;
  if (origin === 'deliberate') {
    const { observation } = intent as Observation;
    if (procedure.kind !== 'retain' || inputs.length !== 1 || pinKey(inputs[0]!) !== pinKey(subject) ||
        !observation || !validText(observation.interpretation) || !/^[a-f0-9]{64}$/.test(observation.digest) ||
        !Number.isSafeInteger(observation.sequence) || observation.sequence < 1) invalid();
    const { interpretation, sequence, digest } = observation;
    formation.delivered.push({ input: subject, sequence, digest });
    formation.cited.push(subject);
    return [{ literal: interpretation }];
  }
  if (procedure.kind === 'record') return [];
  if (procedure.kind !== 'investigate' || procedure.assurance !== 'independent' ||
      inputs.length !== 3 || profile.investigation.length !== 3) invalid();
  return profile.investigation.map(({ literal, evidence, role }, index) => {
    if (!validText(literal) || !['supports', 'refutes'].includes(role) ||
        evidence.apiVersion !== 'eval.chthonios.org/v1' || evidence.kind !== 'Evidence' ||
        pinKey(inputs[index]!) !== pinKey(evidence)) invalid();
    return { literal, evidence: inputs[index]!, role };
  });
}

export function availableInputs({ intent }: Activity, profile: Profile) {
  const { subject, occurrence, procedure } = intent;
  const available = new Set(profile.targets.map(pinKey));
  return [occurrence.source, subject, ...procedure.inputs].every(pin => available.has(pinKey(pin))) &&
    (pinKey(subject) === pinKey(occurrence.source) ||
      (!!profile.subjectRecord && pinKey(profile.subjectRecord.source) === pinKey(subject)));
}

export function buildOutputs(activity: Activity, profile: Profile, formedAt: number): readonly Output[] {
  const { intent, receipt, acceptedAt } = activity;
  const { scope, occurrence, subject, procedure } = intent;
  const { graph, author, owner } = scope;
  const { namespace, context } = graph;
  const owners = profile.graphs.filter(g => pinKey(g.pin) === pinKey(graph));
  if (owners.length !== 1 || owners[0]!.owner !== owner || graph.apiVersion !== prov || graph.kind !== 'Entity' ||
      !validText(namespace) || !validText(author) || !validText(receipt.request) ||
      !Number.isSafeInteger(formedAt) || formedAt < acceptedAt ||
      ('formedAt' in activity && activity.formedAt !== formedAt)) invalid();

  const inputs = [occurrence.source, subject, ...procedure.inputs];
  if (!availableInputs(activity, profile) || inputs.some(input => input.context !== context)) invalid();
  // Attachments after acceptance do not change the plan that generated this act.
  const plans = intent.requirements.map(rule => rule.policy);
  const used = [...new Map([...inputs, procedure.pin, ...plans].map(p => [pinKey(p), p])).values()];
  const agent = (name: string) => ({ apiVersion: prov, kind: 'Agent', namespace, name });
  const formation: Formation = {
    prov: { wasAssociatedWith: agent(procedure.executor), startedAtTime: formedAt, used },
    offered: procedure.inputs, delivered: [], cited: [],
  };
  const interpretations = claims(intent, profile, formation);
  const parent = [graph.apiVersion, namespace, graph.kind, graph.name].join('/');
  const outputs: Output[] = [];

  function write<R extends keyof Specs>(role: R, ordinal: number, apiVersion: string, kind: string, spec: Specs[R]) {
    const identity = createHash('sha256').update(JSON.stringify([receipt.request, role, ordinal])).digest('hex');
    const name = role + '-' + identity;
    const revision = activity.outputRevisions?.[ordinal] ?? '1';
    const pin = { context, apiVersion, namespace, kind, name, identity, revision };
    const metadata = { namespace: namespace!, name, annotations: { 'iac.chthonios.org/parent-resource': parent } };
    outputs.push({ role, ordinal, pin, resource: { apiVersion, kind, metadata, spec } } as Output);
    return ref(pin);
  }

  const activityRef = write('activity', 0, prov, 'Activity', formation);
  const entry = write('entry', 0, 'memory.chthonios.org/v1', 'Recollection', {
    memory: {
      inGraph: ref(graph), memoryType: classify(profile, intent), sourceContext: subject.context,
      sourceIdentity: subject.identity, sourceRevision: subject.revision,
    },
    prov: { wasAttributedTo: agent(author), generatedAtTime: formedAt, wasGeneratedBy: activityRef },
  });

  function property(name: keyof Profile['properties']) {
    const ns = name === 'status' ? 'context' : name === 'supports' || name === 'refutes' ? 'eval' : 'memory';
    return term(profile.properties[name], 'owl', ns, 'ObjectProperty', name);
  }

  function statement<R extends Link | 'claim'>(role: R, ordinal: number, spec: Specs[R]) {
    const api = 'context.chthonios.org/v1';
    const result = write(role, ordinal, api, 'Statement', spec);
    write(`${role}-status`, ordinal, api, 'Statement', {
      context: ref(graph), subject: result, predicate: property('status'),
      object: term(profile.candidate, 'skos', 'context', 'Concept', 'candidate'),
    });
    return result;
  }

  const graphRef = ref(graph);
  statement('recalls', 0, { context: graphRef, subject: entry, predicate: property('recalls'), object: ref(subject) });
  interpretations.forEach(({ literal, evidence, role }, index) => {
    const ordinal = index + 1;
    if (profile.claim.object !== 'literal') invalid();
    const predicate = term(profile.claim.predicate, 'owl', 'dcterms', 'DatatypeProperty', 'description');
    const claim = statement('claim', ordinal, {
      context: graphRef, subject: ref(subject), predicate, object: { literal },
    });
    statement('interpretation', ordinal, {
      context: graphRef, subject: entry, predicate: property('interpretation'), object: claim,
    });
    if (role && evidence) statement('evidence', ordinal, {
      context: graphRef, subject: ref(evidence), predicate: property(role), object: claim,
    });
  });
  return structuredClone(outputs);
}

// The controlled procedures are deterministic. Compare every slot against
// the frozen contract, regardless of the order in which it was recovered.
export function validateOutputs(activity: Activity, profile: Profile, outputs: readonly Output[]): void {
  const entry = outputs.find(o => o.role === 'entry') ?? invalid();
  const expected = buildOutputs(activity, profile, entry.resource.spec.prov.generatedAtTime);
  if (expected.length !== outputs.length || !expected.every(item => outputs.some(o =>
    o.role === item.role && o.ordinal === item.ordinal && isDeepStrictEqual(o, item)))) invalid();
}

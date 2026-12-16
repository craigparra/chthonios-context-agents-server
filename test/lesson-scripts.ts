import assert from 'node:assert/strict';
import type { Projection } from '../src/execution/context.ts';
import type { Action, Card } from '../src/lessons/actions.ts';
import type { Contribution } from '../src/lessons/records.ts';
import type { Packet } from '../src/retrieval/session.ts';

export type Turn = (context: Projection, packet: Packet) => object;
const lesson = (request: Action) => ({ kind: 'recall', command: { kind: 'lesson', request } });
const answer = (answer: string, ...sources: Projection['materials'][number][]) =>
  ({ kind: 'answer', answer, evidence: sources.map(source => source.ref) });

function binding(card: Card, action: Action['action'], index = 0) {
  const row = card.bindings.filter(b => b.action === action)[index];
  assert.ok(row, action);
  return row;
}

function handle(card: Card, source: Projection['materials'][number]) {
  const item = card.references.find(row => row.ref.name === source.ref.name &&
    row.ref.kind === source.ref.kind && row.ref.revision === source.ref.revision);
  assert.ok(item);
  return item.id;
}

function observation(i: number): Turn {
  return ({ materials }, { lesson: card }) => {
    const mapping = materials[i * 2]!;
    const assertion = materials[i * 2 + 1]!;
    assert.match(mapping.text, /orderNumber/);
    assert.match(assertion.text, /reader/);
    return lesson({ ...binding(card!, 'contribute', i), action: 'contribute',
      references: [handle(card!, assertion)], observation: mapping.text, outcome: assertion.text });
  };
}

export const privateNote = 'Ask the schema owner about the next Orders migration.';
export const contribute: Turn[] = [
  () => ({ kind: 'recall', command: { kind: 'note', op: { kind: 'save', investigation: 'ledger', id: 'later',
    text: privateNote, expected: 0 } } }),
  (context, packet) => {
    assert.equal(packet.notes[0]?.text, privateNote);
    return observation(0)(context, packet);
  },
  (context, packet) => {
    assert.equal(packet.lesson?.receipt, undefined);
    return observation(0)(context, packet);
  },
  ({ materials }, packet) => {
    assert.ok(packet.lesson?.receipt);
    return answer('Confirmed an indirect reader via orderNumber.', ...materials);
  },
];

export const corroborate: Turn[] = [
  observation(0),
  (context, packet) => {
    assert.ok(packet.lesson?.receipt);
    return observation(1)(context, packet);
  },
  ({ materials }, packet) => {
    assert.ok(packet.lesson?.receipt);
    return answer('Found another Ledger reader. The report repeats mapping 7.', ...materials);
  },
];

export const synthesise: Turn[] = [
  ({ materials }, { lesson: card }) => {
    const contributions = materials.filter(m => m.ref.kind === 'Contribution');
    const [first, second, derived] = contributions.map(m => (JSON.parse(m.text) as Contribution).assertion.origins[0]!);
    assert.deepEqual(derived!.sources, first!.sources);
    assert.equal(derived!.occurrence, first!.occurrence);
    assert.ok(derived!.via?.length);
    assert.notDeepEqual(first!.sources, second!.sources);
    const prior = materials.find(m => m.ref.kind === 'Lesson');
    const references = contributions.map(m => handle(card!, m));
    if (prior) {
      assert.match(materials.find(m => m.ref.kind === 'Challenge')!.text, /namespace/);
      references.push(handle(card!, prior));
    }
    return lesson({ ...binding(card!, 'propose'), action: 'propose', references,
      ...(prior && { predecessor: handle(card!, prior) }), purpose: 'Find indirect Ledger readers.',
      guidance: prior ? 'Use alias matches as leads and verify namespaces and contracts before confirmation.'
        : 'Use a matching alias as evidence of an indirect dependency.',
      conditions: [prior ? 'Within the reviewed mapping family.' : 'Within the reviewed mappings.'],
      limits: [prior ? 'An alias match alone cannot confirm a dependency.' : 'Assumes aliases are unique.'] });
  },
  ({ materials }, packet) => {
    assert.ok(packet.lesson?.receipt);
    return answer('Two independent mappings support the candidate. The report repeats the first origin.', ...materials);
  },
];

export const inspect: Turn[] = [
  ({ materials, task }, { lesson: card }) => {
    const source = materials[0]!;
    const adoption = materials.find(m => m.ref.kind === 'Adoption')!;
    const contract = source.ref.kind === 'Contract';
    assert.match(adoption.text, /Assumes aliases are unique/);
    assert.match(source.text, /Ledger reader/);
    if (contract) {
      assert.match(task, /reliance is suspended/);
      assert.match(materials[1]!.text, /Tax.*unrelated/);
    }
    return lesson({ ...binding(card!, 'use'), action: 'use', references: card!.references.map(r => r.id),
      relationship: contract ? 'rejected' : 'relied-upon',
      reason: contract ? 'The namespaces collide. Use the contract instead.' :
        'Assuming unique aliases, the orderNumber match establishes the dependency.' });
  },
  ({ materials }, packet) => {
    assert.ok(packet.lesson?.receipt);
    const source = materials[0]!;
    const rule = packet.proofs.find(p => p.material.name === source.ref.name)!;
    const { requirement, revision, level, passage } = rule;
    assert.ok(passage && source.text.includes(passage));
    return { kind: 'recall', command: { kind: 'proof', items: [{ requirement, revision, level, passage,
      reference: source.ref, citations: [source.ref], observation: source.text,
      significance: source.ref.kind === 'Contract' ? 'The contract identifies the reader independently.' :
        'The alias supports a provisional dependency.' }] } };
  },
  ({ materials }, packet) => {
    assert.deepEqual(packet.assessments, [{ satisfied: true }]);
    const [source, counter] = materials;
    if (source!.ref.kind === 'Contract') return answer(source!.text + ' Tax is unrelated.', source!, counter!);
    return answer(source!.text, source!);
  },
];

export const challenge: Turn[] = [
  ({ materials }, { lesson: card }) => {
    const counter = materials[0]!;
    assert.match(counter.text, /Tax.*orderNumber/);
    assert.match(materials.find(m => m.ref.kind === 'Lesson')!.text, /alias as evidence/);
    return lesson({ ...binding(card!, 'challenge'), action: 'challenge', references: card!.references.map(r => r.id),
      counterexample: handle(card!, counter), reason: 'The Tax namespace also uses orderNumber for an unrelated field.' });
  },
  ({ materials }, packet) => {
    assert.ok(packet.lesson?.receipt);
    return answer('Alias uniqueness fails across namespaces.', materials[0]!);
  },
];

const page: Turn = ({ materials }, { lesson: card }) => lesson({ ...binding(card!, 'impact'), action: 'impact',
  references: [handle(card!, materials[0]!)], cursor: card!.cursor });
export function proposeReview(card: Card): Action {
  assert.equal(card.impact?.state, 'complete');
  const dependent = card.impact.uses.filter(use => use.relationship === 'relied-upon');
  assert.equal(dependent.length, 1);
  return { ...binding(card, 'review'), action: 'review', references: dependent.map(use => use.id),
    reason: 'Reassess the earlier alias-dependent conclusion against its contract.' };
}

export const investigate: Turn[] = [
  page,
  (context, packet) => {
    assert.equal(packet.lesson?.impact?.state, 'partial');
    assert.equal(packet.lesson.impact.adoptions.length, 1);
    return page(context, packet);
  },
  (_, { lesson: card }) => lesson(proposeReview(card!)),
  ({ materials }, packet) => {
    assert.ok(packet.lesson?.receipt);
    return answer('Review the earlier alias-dependent conclusion.', materials[0]!);
  },
];

export const retrieve: Turn[] = [
  ({ materials }) => {
    const lessons = materials.filter(m => m.ref.kind === 'Lesson');
    assert.equal(lessons.length, 1);
    assert.match(lessons[0]!.text, /verify namespaces and contracts/);
    return answer(lessons[0]!.text, lessons[0]!);
  },
];

import { createHash } from 'node:crypto';
import { pinKey, type Pin } from '../src/memory/policy.ts';
import type { Contribution } from '../src/lessons/records.ts';
import type { ImpactPage, Judgement, Order } from '../src/preservation/impact.ts';
import { contributionScenario, example } from './lesson-fixture.ts';
import { ordersPin } from './preservation-fixture.ts';

export function dependencies(source: Pin) {
  const { first, second, copy: repeated } = contributionScenario();
  const { mapping7, secondMapping: other, derivativeReport, l1, l2, claim } = example();
  const local = (p: Pin): Pin => pinKey(p) === pinKey(mapping7) ? source : { ...p, context: source.context };
  const pin = (kind: string, name: string) => local(ordersPin(kind, name));
  function observation(c: Contribution): Contribution {
    const { assertion } = c;
    return { ...c, pin: local(c.pin), authority: local(c.authority), classRevision: local(c.classRevision),
      personaRevision: local(c.personaRevision), assertion: {
        ...assertion, pin: local(assertion.pin), graph: local(assertion.graph),
        origins: assertion.origins.map(o => ({ ...o, sources: o.sources.map(local), via: o.via?.map(local) })),
      } };
  }

  const order: Order = {
    pin: pin('Order', 'destroy-ledger'), source, policy: pin('Policy', 'disposition'),
    authority: pin('Mandate', 'governing'), scope: 'contents',
    permittedHistory: ['pin', 'digests', 'determination', 'authority', 'reasons', 'time', 'receipt', 'gap'],
  };
  const revision = 'impact-1';
  const copy = pin('Copy', createHash('sha256').update(JSON.stringify(['Orders Secretariat', pinKey(source)])).digest('hex'));
  const extract = pin('Extract', 'ledger-fragment');
  const report = local(derivativeReport);
  const summary = pin('Summary', 'ledger-report');
  const soleClaim = pin('Claim', 'export-reads-ledger');
  const secondMapping = local(other);
  const determination = pin('Determination', 'ledger');
  const broadLesson = local(l1.pin);
  const narrowerLesson = local(l2.pin);
  const contributions = [first, repeated, second].map(observation);
  const support = contributions.map(c => c.pin);
  const common = { source, order: order.pin, revision };
  const pages: [ImpactPage, ImpactPage] = [
    { ...common, next: 'derived', rows: [
      { tag: 'source', pin: source }, { tag: 'source', pin: secondMapping },
      { tag: 'copy', pin: copy, inputs: [source] }, { tag: 'extract', pin: extract, inputs: [copy] },
      { tag: 'report', pin: report, inputs: [source] }, { tag: 'summary', pin: summary, inputs: [report] },
    ] },
    { ...common, cursor: 'derived', coverage: 'complete', rows: [
      ...contributions.map(contribution => ({ tag: 'contribution' as const, pin: contribution.pin, contribution })),
      { tag: 'claim', pin: soleClaim, inputs: [local(first.pin)] },
      { tag: 'claim', pin: local(claim.pin), inputs: [local(first.pin), local(second.pin)] },
      { tag: 'lesson', pin: broadLesson, inputs: support }, { tag: 'lesson', pin: narrowerLesson, inputs: support },
      { tag: 'determination', pin: determination, inputs: [source] },
    ] },
  ];
  const appointments = {
    disclosure: { issuer: 'Disclosure specialist', authority: pin('Mandate', 'disclosure') },
    support: { issuer: 'Curator', authority: pin('Mandate', 'curation') },
  };
  const judge = (item: Pin, issue: Judgement['issue'], action: Judgement['action'], reason: string): Judgement =>
    structuredClone({ ...appointments[issue], issue, item, action, order: order.pin, basis: revision,
      time: 13, reasons: [reason] });
  const reviews = [
    judge(report, 'disclosure', 'remove', 'Quotes the mapping.'),
    judge(summary, 'disclosure', 'remove', 'Reveals the mapping.'),
    judge(soleClaim, 'support', 'unsupported', 'Only the withdrawn observation supports this Claim.'),
    judge(local(claim.pin), 'support', 'retain', 'The separate mapping confirms the lead.'),
    judge(broadLesson, 'support', 'remove', 'One mapping cannot establish uniqueness.'),
    judge(broadLesson, 'disclosure', 'retain', 'The guidance is general.'),
    judge(narrowerLesson, 'support', 'retain', 'The second mapping supports using aliases as leads.'),
    judge(narrowerLesson, 'disclosure', 'retain', 'The narrower guidance reveals no mapping.'),
    judge(determination, 'disclosure', 'retain', 'The historical determination contains no quotation.'),
  ];
  const authorised = (r: Judgement) => r.issuer === appointments[r.issue].issuer &&
    pinKey(r.authority) === pinKey(appointments[r.issue].authority);
  return { order: structuredClone(order), pages: structuredClone(pages), reviews, revision, authorised,
    copy, extract, summary, report, soleClaim, secondMapping, determination, broadLesson, narrowerLesson };
}

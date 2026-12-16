import { isDeepStrictEqual } from 'node:util';
import { denied, inScope, matches, type Activity } from '../src/memory/acceptance.ts';
import {
  assessmentFacts, confirmedBasis, conflicting, sameRequirement,
  type AssessmentAccess, type AssessmentScope, type Basis, type Determination, type Facts,
} from '../src/memory/assessment.ts';
import { pinKey, type Access, type Intent, type Requirement } from '../src/memory/policy.ts';

function historyKey({ occurrence, subject }: Basis | Intent) {
  return JSON.stringify([occurrence.programme, occurrence.id, pinKey(occurrence.source), pinKey(subject)]);
}

type Dispute = { facts: Basis; at: number; resolution?: { authority: Access; at: number; action: 'confirm' | 'terminate' } };

export class AssessmentLedger {
  private records = new Map<string, Basis>();
  private conflicts = new Map<string, Dispute[]>();
  private decisions: Determination[] = [];

  seed(facts: Basis, activities: Iterable<Activity>, at: number) {
    const key = historyKey(facts);
    this.records.set(key, structuredClone(facts));
    for (const row of activities) {
      if (row.intent.origin !== 'policy' || row.state === 'terminated' || historyKey(row.intent) !== key ||
          !conflicting(row.intent, facts)) continue;
      const history = this.conflicts.get(row.receipt.request) ?? [];
      if (matches(history.at(-1)?.facts, facts)) continue;
      history.push({ facts: structuredClone(facts), at });
      row.version++;
      this.conflicts.set(row.receipt.request, history);
    }
  }

  subjectRecord({ subject, occurrence }: Intent) {
    const originals = [...this.records.values()].filter(facts =>
      facts.occurrence.programme === occurrence.programme && matches(facts.occurrence.source, subject));
    if (originals.length === 1) return structuredClone(originals[0]!.occurrence);
  }

  disputed(row: Activity) {
    const latest = this.conflicts.get(row.receipt.request)?.at(-1);
    return !!latest && !latest.resolution;
  }

  resolve(row: Activity, authority: Access, at: number, action: 'confirm' | 'terminate') {
    const dispute = this.conflicts.get(row.receipt.request)?.at(-1);
    if (!dispute || dispute.resolution) denied();
    if (action === 'confirm') confirmedBasis(row, this.get(row.intent));
    dispute.resolution = { authority: structuredClone(authority), at, action };
  }

  get(intent: Intent, row?: Activity) {
    const facts = this.records.get(historyKey(intent)) ?? denied();
    if (row) {
      if (this.disputed(row)) denied();
      const resolution = this.conflicts.get(row.receipt.request)?.at(-1)?.resolution;
      if (resolution?.action === 'confirm' && conflicting(intent, facts)) return confirmedBasis(row, facts);
    }
    return facts;
  }

  lookup(access: Access, rule: Requirement, activities: Iterable<Activity>, grants: AssessmentAccess,
      scope?: AssessmentScope): Facts {
    const matchesRule = [...this.records.values()].filter(facts =>
      inScope(access, facts.occurrence) &&
      (!scope || (matches(scope.occurrence, facts.occurrence) && matches(scope.subject, facts.subject))) &&
      facts.requirements.some(r => matches(r, rule)));
    if (matchesRule.length !== 1) denied();
    return assessmentFacts(matchesRule[0]!, rule, activities, {
      ...grants, disputed: row => this.disputed(row), resolved: row => this.get(row.intent, row),
    });
  }

  assessed(request: string) {
    const cases: Pick<Determination, 'occurrence' | 'subject' | 'requirement'>[] = [];
    for (const { activity, occurrence, subject, requirement } of this.decisions) {
      if (activity.request !== request) continue;
      if (!cases.some(c => matches(c.occurrence, occurrence) && matches(c.subject, subject) &&
          sameRequirement(c.requirement, requirement))) cases.push({ occurrence, subject, requirement });
    }
    return structuredClone(cases);
  }

  history(rule: Requirement, facts: Facts) {
    return structuredClone(this.decisions.filter(d => sameRequirement(d.requirement, rule) &&
      matches(d.subject, facts.subject) && matches(d.occurrence, facts.occurrence)));
  }

  record(proposed: Determination, expected: Determination) {
    if (!isDeepStrictEqual(proposed, expected)) denied();
    if (!this.decisions.some(d => isDeepStrictEqual(d, expected))) this.decisions.push(structuredClone(expected));
    return structuredClone(expected);
  }
}

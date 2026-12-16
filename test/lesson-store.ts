import { randomUUID } from 'node:crypto';
import { pinKey, type Access, type Pin } from '../src/memory/policy.ts';
import type { Basis } from '../src/retrieval/basis.ts';
import type { Committed, Entry, Operation, Result, Store, Transaction } from '../src/lessons/operations.ts';
import { adoptionScopeKey, type Adoption, type AdoptionScope, type DecisionAuthority } from '../src/lessons/adoption.ts';
import type { DisclosureAuthority, GuidanceAccess } from '../src/lessons/disclosure.ts';
import type { ChallengeAdmission, ImpactAccess, ReviewAssignment, UseAdmission } from '../src/lessons/impact.ts';
import type { CertificationAccess, CertificationTransaction, DecisionGrant, Disposition } from '../src/lessons/certification.ts';
import type { ReviewObligation } from '../src/lessons/impact.ts';
import { LessonIndex } from './lesson-index.ts';
import { contributionBinding, type ContributionWork, type LessonAdmission } from '../src/lessons/contributions.ts';

function grantKey({ context, programme, actor, recipient, purpose }: Access, owner: string, target: Pin) {
  return JSON.stringify([context, programme, actor, recipient, purpose, owner, pinKey(target)]);
}

export class LessonStore implements Store {
  readonly #clock?: () => number;

  constructor(clock?: () => number) {
    this.#clock = clock;
  }

  // Standalone fixtures supply the time explicitly. The supervised service
  // resolves it anew for every grant, even during a long-running attempt.
  #current<T extends { now: number }>(grant: T | undefined): T | undefined {
    if (!grant) return;
    return structuredClone(this.#clock ? { ...grant, now: this.#clock() } : grant);
  }

  #bases = new Map<string, Basis>();
  #entries = new Map<string, Entry>();
  #adoptions = new Map<string, Pin>();
  #adoptionHeads = new Map<string, Adoption>();
  #adoptionScopes = new Map<string, AdoptionScope>();
  #decisionAuthorities = new Map<string, DecisionAuthority>();
  #disclosureAuthorities = new Map<string, DisclosureAuthority>();
  #guidanceAccess = new Map<string, GuidanceAccess>();
  #suspended = new Set<string>();
  #operations = new Map<string, Committed>();
  #grants = new Set<string>();
  #effectGrants = new Set<string>();
  #admissions = new Map<string, LessonAdmission>();
  #heads = new Map<string, Entry>();
  #pending = new Map<string, Map<string, ContributionWork>>();
  #completed = new Set<string>();
  #inTransaction = false;
  #failAppend = false;
  #lessonIndex = new LessonIndex();
  #useAdmissions = new Map<string, UseAdmission>();
  #challengeAdmissions = new Map<string, ChallengeAdmission>();
  #impactAccess = new Map<string, ImpactAccess>();
  #reviewAssignments = new Map<string, ReviewAssignment>();
  #impactVersion = 0;
  #certificationAdmissions = new Map<string, CertificationAccess>();
  #certificationGrants = new Map<string, DecisionGrant>();
  #certificationScopes = new Map<string, NonNullable<ReturnType<CertificationTransaction['scope']>>>();
  #protectedWorkGraphs = new Map<string, readonly Pin[]>();
  #dispositions = new Map<string, Pin>();
  #reviewsByWork = new Map<string, Map<string, Entry<ReviewObligation>>>();
  #certificationAssignments = new Map<string, Pin>();
  #onCertificationScope?: () => void;

  setCertificationAccess(access: Access, target: Pin, admission: CertificationAccess): void {
    this.#certificationAdmissions.set(grantKey(access, '', target), structuredClone(admission));
  }

  setCertificationGrant(authority: Pin, grant?: DecisionGrant): void {
    if (grant) this.#certificationGrants.set(pinKey(authority), structuredClone(grant));
    else this.#certificationGrants.delete(pinKey(authority));
  }

  setCertificationScope(target: Pin, view: 'visible' | 'protected',
    scope: NonNullable<ReturnType<CertificationTransaction['scope']>>): void {
    this.#certificationScopes.set(JSON.stringify([pinKey(target), view]), structuredClone(scope));
  }

  setCertificationAssignment(duty: Pin, assignment: Pin): void {
    this.#certificationAssignments.set(pinKey(duty), structuredClone(assignment));
  }

  disposition(duty: Pin): Pin | undefined {
    return structuredClone(this.#dispositions.get(pinKey(duty)));
  }

  onCertificationScope(read: () => void): void {
    this.#onCertificationScope = read;
  }

  #indexCertification(entry: Entry): void {
    if (entry.tag === 'certification-assurance' && entry.protected) {
      const { certification, workGraphs } = entry.payload as { certification: Pin; workGraphs: readonly Pin[] };
      this.#protectedWorkGraphs.set(pinKey(certification), workGraphs);
    }
    if (entry.tag === 'impact-review-obligation') {
      const review = entry as Entry<ReviewObligation>;
      const work = pinKey(review.payload.work);
      const reviews = this.#reviewsByWork.get(work) ?? new Map<string, Entry<ReviewObligation>>();
      reviews.set(pinKey(review.pin), review);
      this.#reviewsByWork.set(work, reviews);
    }
    if (entry.tag === 'duty-disposition') {
      const { duty } = entry.payload as Disposition;
      this.#dispositions.set(pinKey(duty), entry.pin);
      const original = this.#entries.get(pinKey(duty));
      if (original?.tag === 'impact-review-obligation') {
        const { work, trigger } = original.payload as ReviewObligation;
        this.#reviewsByWork.get(pinKey(work))?.delete(pinKey(duty));
        this.#lessonIndex.resolved(trigger, duty);
      }
    }
  }

  setBasis(target: Pin, basis: Basis): void {
    this.#bases.set(pinKey(target), structuredClone(basis));
  }

  grant(access: Access, owner: string, target: Pin): void {
    this.#grants.add(grantKey(access, owner, target));
  }

  revoke(access: Access, owner: string, target: Pin): void {
    this.#grants.delete(grantKey(access, owner, target));
  }

  grantEffect(access: Access, owner: string, effect: Pin): void {
    this.#effectGrants.add(grantKey(access, owner, effect));
  }

  revokeEffect(access: Access, owner: string, effect: Pin): void {
    this.#effectGrants.delete(grantKey(access, owner, effect));
  }

  admit(access: Access, target: Pin, admission: LessonAdmission): void {
    this.#admissions.set(grantKey(access, '', target), structuredClone(admission));
  }

  retire(access: Access, target: Pin): void {
    this.#admissions.delete(grantKey(access, '', target));
  }

  seed(entry: Entry): void {
    const copy = structuredClone(entry);
    const key = pinKey(copy.pin);
    this.#entries.set(key, copy);
    this.#indexCertification(copy);
    this.#lessonIndex.append(copy, pin => this.#entries.get(pinKey(pin)));
  }

  setUseAdmission(access: Access, target: Pin, grant: UseAdmission): void {
    this.#useAdmissions.set(grantKey(access, '', target), structuredClone(grant));
  }

  setChallengeAdmission(access: Access, target: Pin, grant: ChallengeAdmission): void {
    this.#challengeAdmissions.set(grantKey(access, '', target), structuredClone(grant));
  }

  setImpactAccess(access: Access, target: Pin, grant: ImpactAccess | undefined): void {
    const key = grantKey(access, '', target);
    if (grant) this.#impactAccess.set(key, structuredClone({ ...grant, version: String(++this.#impactVersion) }));
    else this.#impactAccess.delete(key);
  }

  setReviewAssignment(challenge: Pin, use: Pin, assignment: ReviewAssignment): void {
    this.#reviewAssignments.set(JSON.stringify([pinKey(challenge), pinKey(use)]), structuredClone(assignment));
  }

  unresolvedReviews(challenge: Pin) {
    return this.#lessonIndex.unresolved(challenge);
  }

  resolveReview(challenge: Pin, duty: Pin): void {
    this.#lessonIndex.resolved(challenge, duty);
  }

  enqueueContribution(work: ContributionWork): void {
    const policy = pinKey(work.policy);
    const binding = contributionBinding(work.policy, work.occurrence);
    if (this.#completed.has(binding)) return;
    const queue = this.#pending.get(policy) ?? new Map<string, ContributionWork>();
    if (!queue.has(binding)) queue.set(binding, structuredClone(work));
    this.#pending.set(policy, queue);
  }

  read(pin: Pin): Entry | undefined {
    return structuredClone(this.#entries.get(pinKey(pin)));
  }

  effectCount(): number {
    return this.#operations.size;
  }

  setAdoptionScope(adoption: Adoption, scope: AdoptionScope): void {
    this.#adoptionScopes.set(adoptionScopeKey(adoption), structuredClone(scope));
  }

  setDecisionAuthority(pin: Pin, authority: DecisionAuthority): void {
    this.#decisionAuthorities.set(pinKey(pin), structuredClone(authority));
  }

  setDisclosureAuthority(pin: Pin, authority: DisclosureAuthority | undefined): void {
    if (authority) this.#disclosureAuthorities.set(pinKey(pin), structuredClone(authority));
    else this.#disclosureAuthorities.delete(pinKey(pin));
  }

  setGuidanceAccess(access: Access, adoption: Pin, scope: GuidanceAccess | undefined): void {
    const key = grantKey(access, '', adoption);
    if (scope) this.#guidanceAccess.set(key, structuredClone(scope));
    else this.#guidanceAccess.delete(key);
  }

  suspendAdoption(pin: Pin): void {
    this.#suspended.add(pinKey(pin));
  }

  activeAdoptions(): readonly Pin[] {
    return structuredClone([...this.#adoptions.values()]);
  }

  failNextAppend(): void {
    this.#failAppend = true;
  }

  atomic<T>(run: (transaction: Transaction) => T): T {
    if (this.#inTransaction) throw Error('Nested lesson transaction');
    this.#inTransaction = true;
    try {
      return run({
        authorised: (access, { owner, target }, receipt) =>
          this.#grants.has(grantKey(access, owner, target)) &&
          (receipt === undefined || this.#effectGrants.has(grantKey(access, owner, receipt.effect))),
        prior: key => structuredClone(this.#operations.get(key)),
        snapshot: target => structuredClone(this.#bases.get(pinKey(target))),
        read: pin => this.read(pin),
        lessonAdmission: (access, target) => structuredClone(this.#admissions.get(grantKey(access, '', target))),
        currentLesson: pin => structuredClone(this.#heads.get(pinKey({ ...pin, revision: 'head' }))),
        rotatePendingContributions: (policy, limit) => this.#rotatePending(policy, limit),
        adoptionScope: row => this.#current(this.#adoptionScopes.get(adoptionScopeKey(row))),
        adoptionHead: row => {
          const adoption = this.#adoptionHeads.get(adoptionScopeKey(row));
          if (adoption) return { adoption: structuredClone(adoption), suspended: this.#suspended.has(pinKey(adoption.pin)) || this.#lessonIndex.suspended(adoption) };
        },
        decisionAuthority: pin => structuredClone(this.#decisionAuthorities.get(pinKey(pin))),
        disclosureAuthority: pin => this.#current(this.#disclosureAuthorities.get(pinKey(pin))),
        guidanceAccess: (access, adoption) => this.#current(this.#guidanceAccess.get(grantKey(access, '', adoption))),
        adoptionSuspended: (adoption, graph, evidence) =>
          this.#suspended.has(pinKey(adoption.pin)) ||
          this.#lessonIndex.suspended(adoption, graph, evidence, pin => this.#entries.get(pinKey(pin))),
        certification: {
          admission: (access, target) => this.#current(this.#certificationAdmissions.get(grantKey(access, '', target))),
          grant: authority => structuredClone(this.#certificationGrants.get(pinKey(authority))),
          scope: (target, view) => {
            const current = structuredClone(this.#certificationScopes.get(JSON.stringify([pinKey(target), view])));
            const onRead = this.#onCertificationScope;
            this.#onCertificationScope = undefined;
            onRead?.();
            return current;
          },
          scopeBasis: (target, view) =>
            structuredClone(this.#certificationScopes.get(JSON.stringify([pinKey(target), view]))?.basis),
          protectedWorkGraphs: decision => structuredClone(this.#protectedWorkGraphs.get(pinKey(decision))),
          disposition: duty => this.disposition(duty),
          reviewFor: work => structuredClone(this.#reviewsByWork.get(pinKey(work))?.values().next().value),
          reviewAssignment: duty => structuredClone(this.#certificationAssignments.get(pinKey(duty))),
        },
        impact: {
          useAdmission: (access, target) => this.#current(this.#useAdmissions.get(grantKey(access, '', target))),
          challengeAdmission: (access, target) => this.#current(this.#challengeAdmissions.get(grantKey(access, '', target))),
          impactAccess: (access, target) => this.#current(this.#impactAccess.get(grantKey(access, '', target))),
          impactIndex: (subject, graphs, purpose) => this.#lessonIndex.page(subject, graphs, purpose),
          impactKey: () => Uint8Array.from(this.#lessonIndex.key),
          reviewProgress: challenge => this.#lessonIndex.progress(challenge),
          reviewAssignment: (challenge, use) => structuredClone(
            this.#reviewAssignments.get(JSON.stringify([pinKey(challenge), pinKey(use)])),
          ),
        },
        append: (key, operation, entries) => this.#append(key, operation, entries),
      });
    } finally {
      this.#inTransaction = false;
    }
  }

  #rotatePending(policy: Pin, limit: number): readonly ContributionWork[] {
    const queue = this.#pending.get(pinKey(policy));
    if (!queue || limit <= 0) return [];
    const visited: [string, ContributionWork][] = [];
    for (const pair of queue) {
      visited.push(pair);
      if (visited.length === limit) break;
    }
    for (const [key, work] of visited) {
      queue.delete(key);
      queue.set(key, work);
    }
    return structuredClone(visited.map(([, work]) => work));
  }

  #append(key: string, operation: Operation<unknown>, entries: readonly Entry[]): Result {
    if (this.#operations.has(key)) return { kind: 'conflict' };
    const batch = new Map<string, Entry>();
    for (const entry of structuredClone(entries)) {
      const id = pinKey(entry.pin);
      if (entry.pin.context !== operation.target.context || this.#entries.has(id) || batch.has(id)) {
        return { kind: entry.protected ? 'pending' : 'conflict' };
      }
      batch.set(id, entry);
    }
    const [first] = batch.values();
    if (!first) return { kind: 'pending' };
    const read = (pin: Pin) => batch.get(pinKey(pin)) ?? this.#entries.get(pinKey(pin));
    if (![...batch.values()].every(entry => this.#lessonIndex.accepts(entry, read))) return { kind: 'pending' };

    if (first.tag === 'duty-disposition' && this.#dispositions.has(pinKey((first.payload as Disposition).duty))) {
      return { kind: 'stale' };
    }
    const adoption = first.tag === 'adoption' ? first.payload as Adoption : undefined;
    if (adoption?.conditions) {
      const previous = this.#adoptionHeads.get(adoptionScopeKey(adoption));
      const expected = adoption.prior && pinKey(adoption.prior);
      if (expected !== (previous && pinKey(previous.pin))) return { kind: 'stale' };
    }

    const receipt = { id: randomUUID(), effect: first.pin };
    const saved = { operation: structuredClone(operation), receipt };
    const result = { kind: 'committed', receipt: structuredClone(receipt) } as const;
    if (this.#failAppend) {
      this.#failAppend = false;
      return { kind: 'pending' };
    }

    for (const [id, entry] of batch) {
      this.#entries.set(id, entry);
      this.#indexCertification(entry);
      this.#lessonIndex.append(entry, read);
      if (entry.tag === 'adoption') {
        const adoption = entry.payload as Adoption;
        // Generic operation tests exercise the index with an opaque payload.
        const scope = adoption.conditions ? adoptionScopeKey(adoption) : id;
        if (adoption.conditions) this.#adoptionHeads.set(scope, adoption);
        this.#adoptions.set(scope, entry.pin);
      }
      if (entry.tag === 'lesson') this.#heads.set(pinKey({ ...entry.pin, revision: 'head' }), entry);
    }
    const pending = this.#pending.get(pinKey(first.authority));
    if (first.tag === 'contribution' && pending?.delete(operation.id)) {
      this.#completed.add(operation.id);
    }
    this.#operations.set(key, saved);
    return result;
  }
}

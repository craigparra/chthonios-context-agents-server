import type { Commission } from '../authority.ts';

export type ResourceRef = Readonly<{
  context: string; apiVersion: string; namespace: string; kind: string; name: string; revision: string;
}>;

export function resourceKey(ref: ResourceRef) {
  return JSON.stringify([ref.context, ref.apiVersion, ref.namespace, ref.kind, ref.name, ref.revision]);
}

export type ExecutionPolicy = Readonly<{
  remember?: true;
  retrieval?: true;
  lessons?: true;
  revision: string;
  models: readonly string[];
  providers: readonly string[];
  locations: readonly string[];
  skills: readonly ResourceRef[];
  sensitivity: 'public' | 'restricted';
}>;

export type Limits = Readonly<{
  attempts: number;
  cap: number;
  deadline: number;
  turns: number;
  actions: number;
  messageBytes: number;
  contextBytes: number;
  outputBytes: number;
}>;

export type Terms = Limits & Readonly<{
  remember?: true;
  retrieval?: true;
  lessons?: true;
  revision: string;
  readerRevision: string;
  task: string;
  result: 'finding-with-evidence';
  inputs: readonly ResourceRef[];
  initial: readonly ResourceRef[];
  trigger?: ResourceRef;
  skills: readonly ResourceRef[];
  models: readonly string[];
  trial?: { model?: string; reasoning?: string };
}>;

export function validText(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.isWellFormed();
}

export function allowsRemember(terms: Terms, policies: readonly ExecutionPolicy[]) {
  return terms.remember === true && policies.length >= 2 && policies.every(policy => policy.remember === true);
}

export function allowsLessons(terms: Terms, policies: readonly ExecutionPolicy[]): boolean {
  return terms.retrieval === true && terms.lessons === true && policies.length >= 2 &&
    policies.every(policy => policy.retrieval === true && policy.lessons === true);
}

export function validTerms(
  context: string, issued: Commission, terms: Terms, policies: readonly ExecutionPolicy[], now: number,
) {
  const pinned = (ref: ResourceRef) => ref?.context === context &&
    [ref.apiVersion, ref.namespace, ref.kind, ref.name, ref.revision].every(validText);
  const list = (values: readonly string[]) => Array.isArray(values) && values.every(validText);
  const { attempts, cap, deadline, turns, actions, messageBytes, contextBytes, outputBytes } = terms;
  return [attempts, deadline, turns, actions, messageBytes, contextBytes, outputBytes]
    .every(n => Number.isSafeInteger(n) && n > 0) &&
    Number.isSafeInteger(cap) && cap >= 0 && cap <= issued.budget &&
    deadline > now && deadline <= issued.term &&
    (terms.remember === undefined || terms.remember === true) &&
    (terms.retrieval === undefined || terms.retrieval === true) &&
    (terms.lessons === undefined || terms.lessons === true) &&
    validText(terms.task) && validText(terms.revision) && validText(terms.readerRevision) &&
    terms.result === 'finding-with-evidence' && list(terms.models) && Array.isArray(terms.inputs) && Array.isArray(terms.initial) &&
    terms.inputs.every(ref => pinned(ref) && issued.inputs.includes(resourceKey(ref))) &&
    [...terms.initial, ...(terms.trigger === undefined ? [] : [terms.trigger])].every(ref =>
      pinned(ref) && terms.inputs.some(input => resourceKey(input) === resourceKey(ref))) &&
    Array.isArray(terms.skills) && terms.skills.every(pinned) &&
    (terms.trial === undefined || (terms.trial != null &&
      typeof terms.trial === 'object' && Object.getPrototypeOf(terms.trial) === Object.prototype &&
      Object.keys(terms.trial).every(key => key === 'model' || key === 'reasoning') &&
      (terms.trial.model === undefined || validText(terms.trial.model)) &&
      (terms.trial.reasoning === undefined || validText(terms.trial.reasoning)))) &&
    policies.length >= 2 && policies.every(policy =>
      (policy.remember === undefined || policy.remember === true) &&
      (policy.retrieval === undefined || policy.retrieval === true) &&
      (policy.lessons === undefined || policy.lessons === true) &&
      validText(policy.revision) && list(policy.models) && list(policy.providers) && list(policy.locations) &&
      ['public', 'restricted'].includes(policy.sensitivity) &&
      Array.isArray(policy.skills) && policy.skills.every(pinned));
}

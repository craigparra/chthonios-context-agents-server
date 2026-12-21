// The Verdict a route with emit: verdict stores, in the corpus's namespace. A claim's question is whether it is
// faithful to its passage, and a unit's whether its claims leave nothing out. A newer Verdict on the same claim or unit
// replaces the older one, because the name is the same.

type Part = { namespace: string; member: string; id: string };
type Prepared = { text?: string; statements?: { name: string; revision: string }[]; sourceDigest?: string; source?: object };
type Judgement = {
  verdict?: string; votes?: Record<string, number>; answer: string; correction?: string; omissions?: object[];
  model: string; provider: string;
};

export function verdictFor(
  input: { claim?: Part; unit?: Part }, prepared: Prepared, judgement: Judgement,
  versions: { skill: string; persona: string }, now: Date
): object {
  const part = input.claim ?? input.unit;
  if (!part) throw Error('A Verdict is for a claim or a unit');
  if (!judgement.verdict) throw Error('The task gave no verdict');
  const question = input.claim ? 'faithful' : 'complete';
  return {
    apiVersion: 'eval.chthonios.org/v1',
    kind: 'Verdict',
    metadata: { namespace: part.namespace, name: `${question}-${part.member}-${part.id}` },
    spec: {
      rdfs: { comment: { value: judgement.answer, language: 'en' } },
      eval: {
        question,
        ...(input.claim ? { claim: part.id } : { unit: part.id }),
        ...(prepared.source && { inSource: prepared.source }),
        ...(prepared.sourceDigest && { sourceDigest: prepared.sourceDigest }),
        revisions: JSON.stringify(prepared.statements ?? []),
        ...(prepared.text && { judgedText: prepared.text }),
        answer: judgement.verdict,
        votes: JSON.stringify(judgement.votes ?? {}),
        ...(judgement.correction && { correction: judgement.correction }),
        ...(judgement.omissions && { omissions: JSON.stringify(judgement.omissions) }),
        judgedBy: 'agents-server',
        judgeModel: judgement.model,
        judgeProvider: judgement.provider,
        skillVersion: versions.skill,
        personaVersion: versions.persona,
      },
      prov: { generatedAtTime: now.toISOString() },
    },
  };
}

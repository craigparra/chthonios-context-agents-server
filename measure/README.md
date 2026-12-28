# Measure the checking tasks

These scripts measure the corpus praxis's two judges with this server's own judging code. They aren't part of the agent
server, and the image doesn't hold them. The praxis is in `chthonios-context-praxes/corpus`, and its judges are the
released skills `task-evidence-check` and `task-completeness-check`.

| Script | Measures |
| --- | --- |
| [`corpus-damage.ts`](corpus-damage.ts) | Both judges, on a corpus damaged in memory. It writes nothing |
| [`evidence-damage.mjs`](evidence-damage.mjs) | The evidence check through Chthonios, on damaged claims |
| [`evidence-trial.mjs`](evidence-trial.mjs) | The evidence check through Chthonios, on 12 Statements with known verdicts |

The last two write to the namespace `ledger-demo`. Apply `chthonios-context-praxes/corpus/demo/ledger.yaml` first, which
creates it.

Each needs `--live`, because it makes model calls.

## Cases a person confirmed

A cases file for [`corpus-damage.ts`](corpus-damage.ts) may also hold misses: passages from which a person said that
something is missing. `chth-ctx corpus cases` in the toolkit writes them to `judge-cases.json`. They are private, so keep
them out of this repository.

```json
{"kind": "missed", "about": "a short label", "unit": "u9-33de", "text": "what the judge read",
 "source": {"apiVersion": "…", "kind": "…", "namespace": "…", "name": "…"}, "sourceDigest": "64 hex digits"}
```

Such a case has `text` in place of `edits`, and no `claim`. Only the completeness judge reads it, as it is. It is caught
when that judge answers `incomplete`. Unsure and failed count as misses, and `passMarks.damageCaughtPerKind` applies to
the kind `missed`. It needs no baseline, because a person has said that the text is wrong.

A file holds `cases` and `passMarks`, and is refused without `passMarks.damageCaughtPerKind`. It also needs `namespace` and `member` if any case has `edits`. With none, the
script reads no corpus, and still loads the judges from Chthonios:

```zsh
node measure/corpus-damage.ts --live --profile NAME judge-cases.json
```

A results file written with `--out` holds each case's text, so it is as private as the cases.

## How well the evidence check does

Measured on 20 December 2026 with `deepseek-v4.1-flash`, three runs for each claim.

### Damaged claims

[Ten invented passages](evidence-damage.json) each have two faithful rewordings and six damaged claims. The pass mark, set before the first run, was 90% for each kind. Unsure and failed count as misses.

| Kind | First rule | Current rule |
| --- | ---: | ---: |
| Faithful rewording accepted | 20 of 20 | 20 of 20 |
| Dropped exception | 9 of 10 | 10 of 10 |
| Changed obligation or certainty | **5 of 10** | 10 of 10 |
| Wrong amount or date | 10 of 10 | 10 of 10 |
| Widened scope | 10 of 10 | 10 of 10 |
| Swapped parties | **6 of 10** | 10 of 10 |
| Added detail | 10 of 10 | 10 of 10 |

The rule and the vote were changed after the first run. [New passages](evidence-damage-strength.json) about obligation and certainty then scored 16 of 16 on damage and 16 of 16 on rewordings.

That rule was too strict about ordinary verbs. It rejected "threatened" when the passage said "abolished". [Cases about the force of verbs](evidence-damage-force.json), written before the fix, went from 8 of 12 to 12 of 12 for milder wording. Exaggerated verbs stayed at 12 of 12. The other sets above were then run again and still passed.

All these passages are short and clear.

### A real graph

80 Statements from an essay on copyright, then the same claims paired with a passage from a different Statement.

| Verdict | Real | Mismatched |
| --- | ---: | ---: |
| Entailed | 58 | 0 |
| Unsure | 14 | 1 |
| Overstated, unsupported or contradicted | 8 | 79 |
| Failed | 0 | 0 |

Nobody has marked these independently, so the table shows what the check said, not how often it was right. Verdicts near the line can change from one check to the next.

Many of the unsure claims quote a passage too short to say who or what it is about.

## How well the corpus checks do

Measured on 21 December 2026 with `deepseek-v4.1-flash` and `claude-opus-5-5`, three runs for each judgement, by
[`corpus-damage.ts`](corpus-damage.ts).

Two documents were damaged in memory, five cases of each kind:

- [The supplier handbook](corpus-damage-handbook.json), whose graph the checks were written against.
- [An invented lending policy](corpus-damage-lending.json) that no check had seen. Another model
  (`kimi-k3.1-pro`, through the `chth-ctx-ingest` skill) made its graph.

Each document also has ten correct graphs modelled differently, such as "2 days" as text, a renamed resource or two
claims merged. A case is caught when either judge rejects it. Unsure and failed count as misses, and as rejections of
a correct graph. The pass marks were set before the first run: catch 90% of each kind, and reject at most 10% of the
correct graphs.

A judge measures a case only if it accepted the same claim or unit unchanged. Otherwise it can't tell new damage from
something already wrong. A case that neither judge can measure is left out. This rule was added after the first
DeepSeek run, which had counted those cases as misses. The DeepSeek figures below were scored again from the same
replies, without new calls.

Opus judged only the kinds that DeepSeek left below the mark, and every correct graph. Opus cost US$11.39 in all,
including US$1.27 for a first run that hit the account's rate limit and for two probes. The script then counted only the
runs that gave a verdict, so retried attempts were left out and the true cost was a little higher. It now counts every
call.

Each cell is cases caught of cases measured.

| Kind | Handbook, DeepSeek | Handbook, Opus | Lending, DeepSeek | Lending, Opus |
| --- | ---: | ---: | ---: | ---: |
| Claim dropped | 4 of 4 | | 5 of 5 | |
| Exception dropped or changed | 5 of 5 | | **2 of 3** | **4 of 5** |
| Condition dropped | **4 of 5** | **3 of 5** | **3 of 4** | **4 of 5** |
| Must, should or may changed | 5 of 5 | | 4 of 4 | |
| Date or period changed | **4 of 5** | 5 of 5 | 4 of 4 | |
| Scope widened | **3 of 4** | 5 of 5 | 4 of 4 | |
| Parties swapped | **3 of 5** | 5 of 5 | **0 of 4** | **3 of 5** |
| Detail added | **4 of 5** | 5 of 5 | **3 of 4** | 5 of 5 |
| Negation lost | 5 of 5 | | 4 of 4 | |
| Correct graphs rejected | 0 of 10 | 0 of 10 | 0 of 8 | 0 of 10 |

Bold marks a result below the pass mark. Neither model passes every kind.

- A dropped claim is caught only by the completeness judge, and most other damage mainly by the faithfulness judge. Each
  catches some damage that the other misses.
- Opus catches swapped parties, added detail and changed dates that DeepSeek misses.
- Most cases that both models miss are damage that something else in the graph covers. "When the contact changes" is
  dropped, but the action still says "confirm the new contact". The lending graph names its parties with `rule subject`
  and `rule recipient`, which don't say who acts, so a swap still reads plausibly. These are faults in how a graph is
  modelled as much as misses by a judge.
- On the 16 unchanged claims and units of the lending policy, DeepSeek gave 7 unsure verdicts. Opus gave one on 15.

### The evidence check again

The earlier sets were run again through Chthonios with the released evidence check, which now also reports a correction.

| Set | Before | Now |
| --- | ---: | ---: |
| [Obligation and certainty](evidence-damage-strength.json), damage and rewordings | 32 of 32 | 32 of 32 |
| [The force of verbs](evidence-damage-force.json), milder and exaggerated | 24 of 24 | 24 of 24 |
| [Damaged claims](evidence-damage.json) | 80 of 80 | 34 of 34 judged |
| Twelve Statements with known verdicts | Not recorded | 10 of 12 |

The damaged claims set was cut short. It was sent with the other two sets at once, and the server dropped the requests
over its waiting limit. Every case that was judged was right. Running it again in full needs more calls than were left
in that day's limit.

Of the twelve Statements, one expected to be entailed was judged overstated: its claim covers all orders and its passage
only completed ones. One expected to be overstated was judged contradicted. Both are still rejections.

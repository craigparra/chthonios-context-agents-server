// The model can propose only the configured check. Its prose is never an instruction.
export const clarification = 'Shall I check which field Ledger reads after the next Orders ingest?';
export const interpret = [
  'Classify the current message only. In the answer string put exactly one code.',
  'LEDGER_CHECK for a direct request to check the Ledger field after the next Orders ingest,',
  'or direct acceptance of the open clarification in the snapshot.',
  'LEDGER_CLARIFY for a plausible request about checking Ledger missing scope or timing.',
  'READ_ONLY for everything else, including examples, refusals, status or information requests.',
  'Keep the required evidence. Do not include any prose in the answer string.',
].join(' ');

type Decision = { kind: 'commit'; request: string } | { kind: 'clarify' } | { kind: 'reply'; text: string };

const yes = /^(?:yes|yep|sure|ok(?:ay)?|go ahead|do it|please do)(?:,? (?:please|go ahead|do it))?[.!]?$/i;
const no = /^(?:no|nope|never mind|cancel|not now)(?:,? (?:please|thanks|thank you))?[.!]?$/i;

// Agreement with the model is necessary but insufficient. Match a whole affirmative
// instruction, so quotes, extra conditions and changes of scope cannot arm a duty.
const when =
  '(?:(?:after|on|when|once) (?:the )?(?:next )?orders ingest(?: (?:finishes|completes|is complete|is done))?)';
const check =
  '(?:check|verify|confirm|find out|tell me|let me know) (?:which|what) (?:field|property) ledger (?:reads|uses)';
const direct = new RegExp(
  '^(?:(?:could|would|can|will) you )?(?:please )?(?:' +
    when +
    ',? (?:please )?' +
    check +
    '|' +
    check +
    ' ' +
    when +
    '|(?:tell me|let me know) ' +
    when +
    ' and ' +
    check +
    ')(?:,? please)?[.!?]?$',
  'i'
);

export function decide(message: string, answer: string, proposed?: string): Decision {
  const text = message.trim().replace(/ +/g, ' ');
  const choice = answer.trim();
  if (proposed && no.test(text)) return { kind: 'reply', text: 'I’ll leave it there.' };
  if (choice === 'LEDGER_CHECK') {
    if (proposed && yes.test(text)) return { kind: 'commit', request: proposed };
    if (direct.test(text)) return { kind: 'commit', request: message };
  }
  if (
    (choice === 'LEDGER_CLARIFY' || choice === 'LEDGER_CHECK') &&
    /\bledger\b/i.test(text) &&
    /^(?:(?:can|will|could|would) you )?(?:please )?(?:keep|watch|check|verify|monitor|look|find|tell|confirm|let|review|after|once|when)\b/i.test(
      text
    ) &&
    !/["“”‘’'`\r\n;:]|\b(?:no|not|never|unless|if|cancel|example|suppose|hypothetical|status|previous|last|already|instead|before)\b/i.test(
      text
    )
  )
    return { kind: 'clarify' };
  return { kind: 'reply', text: 'There’s no Ledger check scheduled.' };
}

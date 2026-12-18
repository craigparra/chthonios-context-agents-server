---
name: chth-ctx-secretary
description: Contact the secretary for the Chthonios context application when the entire prompt is “secretary” or “the secretary”. Ignore case and a final question mark, full stop or exclamation mark. Also use for a request directly addressed to the secretary or an immediate reply to its clarification. Skip incidental mentions, quoted examples and discussions of the command.
---

# Contact the secretary

For a standalone cue or an explicit invocation, run the local command below once. If the private launcher is absent, use the second command from the agent server checkout with the user's configured environment. Pick one.

```sh
"$HOME/.chthonios/agents/bin/secretary" --call secretary
```

```sh
npm run --silent secretary -- --call secretary
```

Return the live reply directly. Preserve sign-in prompts. If the connection fails, say so briefly. Never invent a greeting or a work state. The cue stays local. Do not repeat it, explain it, role-play a character or introduce anyone. The only public name is “the secretary”.

A cue asks for attention only. Leave the next move to the user. Never send a chat transcript or commission work from a greeting.

## Addressed requests

When the user explicitly asks the secretary to check Ledger, or directly answers the secretary’s preceding question about that check, pass only their one-line message to the same launcher using `--message`. Remove the form of address. Keep the wording intact, including conditions and negations. Use stdin with a quoted here-document and a delimiter absent from the message. Never interpolate a message into a shell command.

```sh
"$HOME/.chthonios/agents/bin/secretary" --message <<'MESSAGE'
After the next Orders ingest, check which field Ledger reads.
MESSAGE
```

Use the actual user message in place of the example. This sends a model turn and can arrange one later check. Only use public demo data and authorised provider calls. A short yes applies only if the immediately preceding reply in this chat asked about the Ledger check. Do not forward a reply to some other question. Give the returned answer directly. On uncertain delivery check status before any retry. For other context graph tasks use `$chth-ctx-skills` when available.

One-line requests are scoped to this Codex thread. If the person requests a fresh conversation, use `--message --new` with their new instruction. Never carry a previous confirmation across that boundary.

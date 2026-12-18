---
name: chth-secretary
description: Contact the secretary on Chthonios when the entire prompt is “secretary”, “the secretary”, “doll”, “lee”, “dream”, “Ms. Holloway” or “Mr. Holloway”. Allow Ms and Mr without the period. Ignore case and a final question mark, full stop or exclamation mark. Skip incidental mentions, quoted examples, names in ordinary prose and discussions of these shortcuts.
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

A cue asks for attention only. Leave the next move to the user. Do not send the chat transcript, initiate a paid turn or commission work on the strength of a cue. If the next request concerns a Chthonios context graph, use `$chth-ctx-skills` when available.

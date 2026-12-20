# Natural commissioning implementation plan

> **Withdrawn 20 December 2026.** This put the conversation inside the agents server. See [the secretary](../../secretary.md).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal** Let the speaker request one Ledger check conversationally and recover the resulting commitment after leaving the terminal.

**Architecture** The hosted briefing returns a restricted choice inside the existing evidence-checked answer. The listener compares that choice with the actual user turn. Only its existing verified duty write can arm the Event subscription.

**Tech stack** Node.js 24, TypeScript, Fastify, Zod, AI SDK and native Chthonios Events.

**Spec** [Approved interaction design](../specs/2026-12-19-natural-commissioning-design.md)

## Global constraints

One configured assignment, one conversation owner and one public voice. Keep the existing explicit command and old turns readable. No new transport or ontology. Four paid calls maximum for this demonstration.

## Review focus

1. A quoted command with a misleading model choice leaves the listener idle.
2. A refusal followed by yes cannot resurrect a proposal.
3. An old conversation never commissions a replacement assignment.
4. A reconnection between question and answer preserves the original request.
5. A repeated request leaves exactly one duty and one execution.

## Task 1 — Interpret and commit one request

- [ ] Add `test/commission.test.ts` using the live fixture and provider endpoint. Check `reply.work.state` for pending and unassigned, `assert.equal(duties.length, 1)` after repetition and `assert.equal(calls.length, before)` for an unarmed Event. Cover all five review cases, a status query, malformed output, a failed write and a wrong speaker.
- [ ] Run `node --test test/commission.test.ts` and observe the missing commitment.
- [ ] In `src/live/commission.ts` implement `decide(message: string, answer: string, proposed?: string)`. Interpret the fixed Ledger choices and the current user's own instruction. Keep the original request through clarification.
- [ ] In `src/live/secretary.ts` record an optional proposal on a verified turn. Reuse the checked write for both paths. Verify the pinned assignment, save once, arm, refresh work and acknowledge the recorded state. Keep the provider response outside the write error handler.
- [ ] Run `node --test test/commission.test.ts test/secretary.test.ts` and require all green. Commit the listener and tests.

## Task 2 — Use conversation end to end

- [ ] Add a failing CLI check for one addressed message, no history replay or command injection, and a plain request in the interactive path. Run the focused tests.
- [ ] Update `src/live/secretary-cli.ts`, the context skill and the Ledger briefing. Forward only a deliberately addressed follow-up, using a single bounded stdin message. Keep greetings free. Preserve manual compatibility.
- [ ] Run `npm test` and require zero failures. Commit CLI, briefing and skill.
- [ ] Release only the revised local briefing, use an isolated public assignment, check a real request, deliver the ingest Event with the CLI closed and reconnect. Verify the result, document actual usage and limitations in `docs/secretary.md`, `docs/live-agents.md` and `README.md`, then commit.

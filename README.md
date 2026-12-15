# Chthonios Agent Server

The agent server coordinates persistent agents that work with Chthonios. An agent can accept a responsibility today, finish its session and return to the same obligation when evidence arrives next month.

**Status** — Phase 3.1 design. This repository has its own [development version](VERSION). There is no executable or published release yet. The language, runtime and deployment model remain open.

## Start with identity and memory

The [first milestone](docs/identity-and-lifecycle.md) follows one standing coordinator and two temporary analysts through appointment, restart and retirement. It gives us a way to test continuity before introducing a model, scheduler or event transport.

## Responsibilities

| Component | Responsibility |
|---|---|
| Chthonios service | Persist resources and memory graphs, identify principals, enforce access and publish knowledge events. |
| `chthonios-context` | Define the vocabulary, kinds and schemas that the service exposes. |
| `chthonios-context-agents` | Provide the kit, skills, MCP tools and portable offline measurement workflows. |
| `chthonios-agent-server` | Manage appointments and execution, check live mandates and budgets, dispatch events and coordinate delegated work. |

The agent server can rebuild local state from Chthonios. Its dispatcher matches events to active subscriptions deterministically. Agents can choose models for work that needs judgement, within their authority and available resources.

## Related design work

The shared design currently lives in the adjacent toolkit checkout. These links are for local navigation. The server can have its own release cycle without requiring adjacent source trees at runtime.

- [Chthonios vision and Phase 3 roadmap](../chthonios-context-agents/docs/chthonios-vision.md#the-agent-server)
- [Agent identity and lifecycle](../chthonios-context-agents/docs/superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md)
- [Logical resource model and review example](../chthonios-context-agents/docs/superpowers/specs/2026-12-15-agent-resource-model.md)

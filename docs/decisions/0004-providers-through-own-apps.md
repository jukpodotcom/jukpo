# 0004. Models are reached through the person's own apps

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Jukpo needs a language model to draft, teach and grade. Most people who would use it already pay for a plan (Claude,
ChatGPT, Google AI) and have that plan's command line app installed. Asking for an API key means a second bill, and
holding sign-in tokens makes Jukpo responsible for them.

## Decision

The three plans are reached through the person's own installed app, signed in to their own plan: Claude Code
(`claude`), the Codex CLI (`codex`) and the Antigravity CLI (`agy`). Each has one module in `src/desktop/models/`,
which hides that app's protocol (Claude Code's stream-json, Codex's app-server, Antigravity's ACP) behind one
`Provider` interface. Jukpo:

- starts the app itself, with no shell, in an empty folder of its own, and never reads or stores its credentials;
- turns off what the app can turn off (Claude Code: tools, MCP servers, skills, saved session; Codex: its shell, web
  and plugin tools and the person's MCP servers). Where an app offers no way to turn tools off (Antigravity, and part
  of Codex), only the rule in the prompt keeps the model to text, and the module's comment says so;
- reads the plan's limits without sending a prompt, so a status check costs nothing;
- gives every call one deadline and one stop, so a process always ends the same way, and ends every process at quit.

A fourth provider is the one HTTP exception: any OpenAI-compatible server (OpenAI, Gemini API, OpenRouter, a local
one) at an address and key the person gave, kept only in the device folder and never sent back to the window.

## Consequences

- Usage counts against the person's plan, and Jukpo can show how much is left only as far as each app says.
- Each reply starts the app, which takes seconds.
- An app update can change its protocol. Each provider's tests run against a fake, and every reply is checked as it is
  read, so a change is refused with a message rather than read wrongly.
- Antigravity and part of Codex are not confined by Jukpo, only asked to write text. That is a known gap, written down
  in their modules.

## Alternatives considered

- **API keys only.** Simpler and fully controllable, but a second bill and a secret to hold. Kept as the optional
  fourth provider for people without a plan.
- **Calling a provider's service with the app's sign-in token.** Rejected: it means reading another app's credentials.

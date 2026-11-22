# AGENTS.md

Binding for every agent and person working in this repository. Details are in
[CONTRIBUTING.md](CONTRIBUTING.md); the plan is in `jukpo-docs`
(`desktop/phase-e.md`, `decisions/decisions.md`).

## Design rules (Ousterhout, *A Philosophy of Software Design*)

- **Deep modules.** A module hides a decision behind a small interface. Each
  file opens with what it is responsible for and what it hides.
- **One decision, one place.** If one change edits two modules for one reason,
  fix the leak first.
- **Define errors out of existence.** Prefer a design where the bad case cannot
  happen (a missing file reads as `null`) over code that handles it.
- **Pull complexity downward.** The module takes the complication, not its callers.
- **Design it twice.** For a new interface, sketch a second, different design
  before choosing. Put the rejected one, and why, in the pull request.
- **Comments say what code cannot:** why, what must stay true, what a caller
  may rely on. Write a module's opening comment before its code.
- **Strategic, not tactical.** No special case, flag or second way to do
  something when a better change exists.

## The core has no platform code

`src/core/` is plain TypeScript. It must not import `node:*`, `electron`,
`react`, the DOM, or anything under `src/desktop/`, `src/preload/` or `src/ui/`,
and must not use `window`, `process`, `fetch` and the like. It reaches the
outside only through the interfaces in `src/core/port.ts`. ESLint enforces
this (`eslint.config.mjs`); do not disable the rule: add to the port instead.
The renderer never touches Node: only `src/desktop/` does, and the renderer
reaches it only through the preload's one object, `window.jukpo`.

## Before every merge

Run `npm run verify` on the branch rebased onto `main` and say so in the pull
request. There is no CI on pull requests. A pull request without it is not merged.

## Working rules

- One idea per commit; lowercase conventional commit subjects.
- Never start or kill a process you did not start; for an app you run, keep its
  pid and kill only that.
- When screens come, use the words of the learning design's glossary
  (`jukpo-docs/product/learning-flow.md`) in the UI and in code; do not invent synonyms.
- The Jukpo name, logo and icons (`build/icon.*`) are all rights reserved, not MIT.

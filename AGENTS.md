# AGENTS.md

Binding for every agent and person working in this repository. Details are in
[CONTRIBUTING.md](CONTRIBUTING.md).

The structural choices behind this layout, and their reasons, are in [`docs/decisions/`](docs/decisions/README.md);
read the ones your change touches, and add one when a change makes a new structural choice.

## Design rules (Ousterhout, _A Philosophy of Software Design_)

- **Deep modules.** A module hides a decision behind a small interface. Each
  file opens with what it is responsible for and what it hides; a folder's
  main module (its `index.ts`, if it has one) also says what the folder owns.
- **One decision, one place.** If one change edits two modules for one reason,
  fix the leak first. Before writing a constant, a list of kinds, a union, a
  regex, a path or a message, search for the one that already exists and import
  it. A closed set is one `as const` array its type derives from;
  `tests/repo/closed-sets.test.ts` fails when a copy of one it guards appears.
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
outside only through the interfaces in `src/core/port.ts`. ESLint
(`eslint.config.mjs`: relative imports only, no platform globals, no
`Date.now()`, `new Date()` or `Math.random()`; time comes from the clock port)
and a core-only TypeScript program (`tsconfig.core.json`: ES2023, no DOM, no
Node types) enforce this, and `tests/purity/` proves it with probes. Do not
disable the rules: add to the port instead.
The renderer never touches Node: only `src/desktop/` does, and the renderer
reaches it only through the preload's one object, `window.jukpo`.

## Every port is a security boundary

The renderer is untrusted. A port offers fixed operations with typed,
validated arguments, never a command, an argument list or a URL chosen by the
renderer. The one exception is the OpenAI-compatible base URL, a learner
setting: it is validated in the main process on every path (save, load and
use; https anywhere, plain http only to this computer) and never used to open
or navigate anything. Every method that crosses the bridge is listed, with its argument
types, in `src/desktop/bridge.ts`; nothing is exposed that is not in that
table. Errors that cross it carry a code and a relative path, never an
absolute path. Never ship `--no-sandbox`.

## Before every merge

Run `npm run verify` on the branch rebased onto `main` and say so in the pull
request. CI (`.github/workflows/verify.yml`) runs it on every pull request too, but
it does not replace your run. A pull request without a passing run is not merged.

## Working rules

- One idea per commit; lowercase conventional commit subjects.
- Never start or kill a process you did not start; for an app you run, keep its
  pid and kill only that.
- Use the learning design's words (Space, area, idea, key point, and the rest)
  in the UI and in code; do not invent synonyms.
- The Jukpo name, logo and icons (`build/icon.*`) are all rights reserved, not MIT.

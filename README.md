# Jukpo

Learn anything, at your pace. Jukpo is a desktop app (Electron and React, with a
plain TypeScript core behind a small platform port; app id `com.jukpo.app`).
You name what you want to learn; a language model drafts a **Space** of
**areas**, each holding **ideas**, each made of **key points**. You then study,
practise and answer questions on them, and Jukpo keeps a learning record of
what you have shown you know and schedules what to come back to. Your notes,
highlights and the record stay on your computer, in plain files you can sync.

Jukpo is an application, not a library. The package is `private: true`, is not
published to npm, and has no supported programmatic API; `window.jukpo` is the
renderer's private bridge to the main process, not an interface to build on.

## Install

Installers are on the
[GitHub releases](https://github.com/jukpodotcom/jukpo/releases) page. The
release workflow (`.github/workflows/release.yml`) builds them on a `v*` tag and
creates a draft release; the owner publishes it.

| System  | Installer                                                    |
| ------- | ------------------------------------------------------------ |
| Linux   | `.deb` (preferred) and `.AppImage`                           |
| macOS   | `.dmg` and `.zip`, for Intel (x64) and Apple silicon (arm64) |
| Windows | NSIS installer (`.exe`)                                      |

Notes:

- On Ubuntu 23.10 and newer the AppImage may not start, because AppArmor blocks
  the unprivileged user namespaces Chromium's sandbox needs. Use the `.deb`, or
  see [Linux sandbox](CONTRIBUTING.md#linux-sandbox). Jukpo never runs with
  `--no-sandbox`.
- A build made without signing credentials is unsigned, and its auto-update is
  off. Your system may warn on first start.

## Set up a model

Jukpo needs a language model to draft Spaces and lessons and to grade answers.
Open Settings › Model and turn on at least one of four providers:

| Provider             | What it uses                                                                                                      | Setup                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Antigravity (Google) | Your Antigravity CLI, `agy`                                                                                       | Install the CLI, then sign in from Settings                  |
| Claude               | Your Claude Code, `claude`                                                                                        | Install Claude Code, then sign in from Settings              |
| ChatGPT              | Your Codex CLI, `codex`                                                                                           | Install the Codex CLI, then sign in from Settings            |
| OpenAI-compatible    | Any server that speaks the chat completions API (OpenAI, the Gemini API, OpenRouter, a local Ollama or LM Studio) | Give a Base URL and an API key (a local server needs no key) |

For the three CLIs, the CLI keeps the sign-in: Jukpo never sees your
credential, and usage counts against that plan. Jukpo finds a CLI on your
`PATH`, then in the folders its installer uses. For the API provider, the key
is stored on this device only and never goes back to the window. If the
`OPENAI_API_KEY` environment variable is set, it is used for
`https://api.openai.com` only.

Each request has a **tier**: Fast, Standard or Deep. Choose which model
answers each tier in Settings › Model; Customize by task moves a single task to
another tier or model of its own.

Settings › Model controls how many model calls can run at once on this device
(2–6, default 4). One slot is reserved for learner-requested work. Background
model work can also be switched off; learner-requested calls still run.

## Where your data lives

Jukpo uses two folders:

- The **record**: your Spaces, notes and answers, as an append-only event log
  per device. It is safe to sync with a file-sync tool.
- The **device folder**: this device's id, settings, drafts and cache. Never
  sync it.

Settings can move the record; the move happens at the next start, and the old
copy is kept. If the chosen folder is missing (an unplugged drive), Jukpo
refuses to open and says so, rather than start an empty record elsewhere.

Where the record is, first match wins:

1. `$JUKPO_HOME/record`, when `JUKPO_HOME` is set (the device folder is then
   `$JUKPO_HOME` itself).
2. The folder you chose in Settings.
3. Linux: `$XDG_DATA_HOME/Jukpo/record`, else `~/.local/share/Jukpo/record`.
   macOS and Windows: `record/` inside Electron's per-user data folder.

The device folder is Electron's per-user data folder (`~/.config/Jukpo` on
Linux) unless `JUKPO_HOME` is set.

### Environment variables

| Variable                                                                            | Effect                                                                                                                 |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `JUKPO_HOME`                                                                        | Fixes the device folder and puts the record in `$JUKPO_HOME/record`; ignores the saved choice. Used by tests.          |
| `XDG_DATA_HOME`                                                                     | Linux only: where the default record goes (must be an absolute path).                                                  |
| `OPENAI_API_KEY`                                                                    | A key for `https://api.openai.com` only.                                                                               |
| `JUKPO_DIAGNOSTICS=1`                                                               | Unpackaged runs only (`npm run dev`): adds a page with each provider's state and a one-shot prompt box.                |
| `JUKPO_UPDATES=1`                                                                   | A build-time flag (`npm run package`), not a run-time setting: builds in auto-update. Set it only for builds you sign. |
| `JUKPO_E2E_VISIBLE=1`                                                               | Show the end-to-end test windows instead of using a virtual display.                                                   |
| `JUKPO_LIVE`, `JUKPO_PERF`, `JUKPO_PROP_RUNS`, `JUKPO_PROP_SEED`, `JUKPO_PROP_PATH` | Tests only: live checks against real providers, timing output, and property-test size and replay.                      |

## How it is built

```
  src/ui/        React renderer, no Node; reads window.jukpo only
      │
  src/preload/   contextBridge: the one object, window.jukpo
      │   IPC: fixed operations, typed and validated arguments
  src/desktop/   Electron main process: files, models, shell, updates
      │
  src/core/      plain TypeScript: the record and its rules
      └─ port.ts the only way out: files, clock, random, models, shell
```

The UI calls the core; the core calls the port; the desktop adapter does the
work. `src/core/` imports no `node:*`, `electron`, `react` or DOM code, and
ESLint, a core-only TypeScript program and the tests in `tests/purity/` keep it
that way.

The renderer is untrusted. The port offers fixed operations, never a command,
an argument list or a URL chosen by the renderer. `src/desktop/bridge.ts` is
the one table of every method that crosses the bridge, with its argument types;
nothing else is exposed. Errors that cross it carry a code and a relative path,
never an absolute one.

## Develop

Needs Node 24 or newer (`.nvmrc`).

```sh
npm ci
npm run dev       # run the app with hot reload
npm run verify    # typecheck, lint, unit tests, build, end-to-end tests
```

`npm run verify` must pass on the branch, rebased onto `main`, before a merge;
there is no CI on pull requests. The end-to-end tests need a display. On Linux
they use a virtual one when `xvfb-run` is installed; on a machine with no
display, run `xvfb-run -a npm run verify`.

| Script                              | Does                                                             |
| ----------------------------------- | ---------------------------------------------------------------- |
| `npm run typecheck`                 | The core, Node and web TypeScript programs                       |
| `npm run lint`                      | ESLint, including the core's no-platform rule                    |
| `npm test`                          | Vitest: core, desktop adapter and purity probes                  |
| `npm run build`                     | Production build into `out/`                                     |
| `npm run test:e2e`                  | Playwright against the built app                                 |
| `npm run screens`                   | Screenshots of every screen in both themes; not part of `verify` |
| `npm run package`                   | Installer for this system into `dist/`                           |
| `npm run package:dir`               | The unpacked app only                                            |
| `npm run verify:package`            | Starts the unpacked app under Playwright                         |
| `npm run release:prepare <version>` | Sets the version and writes the changelog section; tags nothing  |

[CONTRIBUTING.md](CONTRIBUTING.md) has the layout, the design of each part and
how to release; [AGENTS.md](AGENTS.md) the rules every change follows.

## Licence

The code is MIT-licensed: take it, change it, make it your own. The Jukpo
name, logo, wordmark and app icons are not covered by that licence; a fork
should use its own.

The files in `build/` (`icon.png`, `icon.icns`, `icon.ico`) are Jukpo's app
icon: all rights reserved, and not part of the MIT licence.

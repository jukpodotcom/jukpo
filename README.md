# Jukpo

Learn anything, at your pace. One app for desktop now and mobile later:
Electron and React, with a TypeScript core behind a small platform port
(app id `com.jukpo.app`).

Settings › Model controls how many model calls can run at once on this device
(2–6, default 4). One slot is reserved for learner-requested work. Background
model work can also be switched off; learner-requested calls still run.

## Developing

Node 24 or newer. `npm install`, then `npm run dev` runs the app with hot
reload; `npm run verify` (typecheck, lint, unit tests, build, end-to-end
tests) must pass before a merge. The code is a plain TypeScript core
(`src/core/`, the learning record and its rules) behind a small platform port,
an Electron main process (`src/desktop/`) and a React renderer (`src/ui/`).
[CONTRIBUTING.md](CONTRIBUTING.md) has the layout, the rules and the
commands; [AGENTS.md](AGENTS.md) the rules every change follows.

## Licence

The code is MIT-licensed: take it, change it, make it your own. The Jukpo
name, logo, wordmark and app icons are not covered by that licence; a fork
should use its own.

The files in `build/` (`icon.png`, `icon.icns`, `icon.ico`) are Jukpo's app
icon: all rights reserved, and not part of the MIT licence.

# Contributing

Jukpo is Electron + React + TypeScript (strict), built with electron-vite and
npm. Node 24 or newer. The plan is in
[jukpo-docs](https://github.com/jukpodotcom/jukpo-docs) (`desktop/phase-e.md`).

## Layout

| Folder | What | May import |
| --- | --- | --- |
| `src/core/` | The learning record and its rules. Plain TypeScript. | only itself |
| `src/core/port.ts` | The platform port: interfaces for files, the clock (models, dialogs, links are named, not built) | nothing |
| `src/desktop/` | Electron's main process: the window and the desktop adapter (node:fs, atomic writes) | core, node, electron |
| `src/preload/` | `contextBridge` exposing one object, `window.jukpo`, the port carried over IPC | core types, electron |
| `src/ui/` | The React renderer | core, react |

The UI calls the core; the core calls the port; the desktop adapter does the
work. The renderer has no Node (`contextIsolation` on, `nodeIntegration` off,
`sandbox` on). The home folder is `$JUKPO_HOME`, else `record/` inside
Electron's `userData` (never `userData` itself). Core and port paths are
relative to it and use `/`. `src/desktop/bridge.ts` is the one table of port
methods that cross the bridge; adding a method to the port is a compile error
there until it has a signature.

## How we design

We follow John Ousterhout's *A Philosophy of Software Design*:

- **Deep modules.** A module earns its place by hiding a decision behind a
  small interface. Each file opens with what it is responsible for and what it
  hides; a change that makes that paragraph longer needs a reason.
- **Information hiding.** One decision lives in one module. If a change makes
  you edit two modules for one reason, the decision has leaked: fix the leak first.
- **Define errors out of existence.** Prefer a design where the bad case
  cannot happen over code that handles it.
- **Pull complexity downward.** If a caller and a module could each take on a
  complication, the module takes it.
- **Design it twice.** For any new interface, sketch a second, different
  design before choosing. Put the one you rejected, and why, in the pull request.
- **Comments say what the code cannot.** Why this way, what must stay true,
  what the caller may rely on. Write the module's opening comment before its code.
- **Strategic, not tactical.** If the quickest fix adds a special case, a flag
  or a second way to do something, find the change that does not.

## Small batches

- One idea per commit and per pull request.
- Every commit typechecks and passes `npm test`.
- A change over about 300 lines is usually two changes: first make the change
  easy, then make the easy change.
- Commit subjects are lowercase [conventional commits](https://www.conventionalcommits.org):
  `feat: …`, `fix: …`, `docs: …`, `refactor: …`, `test: …`, `ci: …`, `chore: …`.

## Commands

| Command | Does |
| --- | --- |
| `npm run dev` | Run the app with hot reload |
| `npm run typecheck` | `tsc -b` (strict) |
| `npm run lint` | ESLint, including the core's no-platform rule |
| `npm test` | Vitest: the core (fake in-memory port), the desktop adapter (real fs in a temp dir), and the core-purity probes |
| `npm run build` | Production build into `out/` |
| `npm run test:e2e` | Playwright launches the built app with `JUKPO_HOME` set to a temp folder and saves a screenshot to `test-results/`; it also uses a temp `--user-data-dir`, so it never touches `~/.config/Jukpo` |
| `npm run verify` | typecheck, lint, test, build, test:e2e, in that order |
| `npm run package` | Installer for the current platform into `dist/` (Linux: deb and AppImage; macOS: dmg, x64 and arm64; Windows: nsis) |
| `npm run verify:package` | Builds the unpacked app (`package:dir`) and starts it under Playwright to check it shows the round trip |

**`npm run verify` is required before every merge**, run on the branch rebased
onto `main`, and the pull request says so. There is no CI on pull requests
(D6). On Linux without a display, run it under `xvfb-run -a`.

Every pull request that changes a screen includes a Playwright screenshot.

## Linux sandbox

Chromium's sandbox is always on; we never ship `--no-sandbox`. The deb is the
primary Linux package: it installs a setuid `chrome-sandbox`. The AppImage is
secondary: it cannot be setuid, so it relies on unprivileged user namespaces,
which Ubuntu 23.10 and newer block for unconfined apps through AppArmor
(`kernel.apparmor_restrict_unprivileged_userns=1`). There the AppImage fails to
start unless you add an AppArmor profile for it or relax that sysctl; prefer the deb.
The e2e tests pass `--no-sandbox` only when `CI` is set; the release workflow
relaxes the sysctl on its runner instead and tests with the sandbox on.

## Releases

`.github/workflows/release.yml` builds all three platforms on a `v*` tag (which must
equal `package.json`'s version) or by hand, runs `npm run verify` and the packaged-app
test on each, and uploads the installers as artifacts. Signing (placeholders
are in the file) and publishing come in E6. Actions are pinned by SHA.
`npm run package` for the deb needs a system `libcrypt.so.1` (on Arch:
`libxcrypt-compat`) for fpm.

## Brand

The Jukpo name, logo and icons (`build/icon.*`) are all rights reserved and
are not covered by the MIT licence.

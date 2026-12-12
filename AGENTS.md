# jukpo

Verify every change with `npm run verify` (or `xvfb-run -a npm run verify` on headless Linux). It runs Prettier, ESLint, TypeScript + `svelte-check`, Vitest, all three production builds (`server`, Electron `app`, Mobile `app`), and Playwright E2E — the exact gate CI runs on every pull request.

Follow the domain language in [docs/glossary.md](docs/glossary.md), stay consistent with [docs/architecture.md](docs/architecture.md) and [docs/adr/](docs/adr/), and preserve every rule in [docs/server-contract.md](docs/server-contract.md). The phased rebuild plan lives in [docs/roadmap-post-prototype.md](docs/roadmap-post-prototype.md).

## Autonomous PR workflow

For each roadmap issue:

1. Implement the issue on a feature branch off `main` and pass `npm run verify` (or `xvfb-run -a npm run verify`).
2. Run `$code-review-loop` automatically before opening the PR, fixing all Blocker, Major, and Minor findings until only Nits or none remain, then re-verify.
3. For UI slices, run `npm run screenshots -w @jukpo/app` (`xvfb-run -a` on headless Linux), visually inspect the generated light/dark screenshots under `app/test-results/screenshots/<platform>/<flow>/` (e.g. `desktop/auth/01-connect-light.png`), and embed them in the update for visual sign-off.
4. Open the PR and enable auto-merge (`gh pr merge --auto --squash --delete-branch`) on non-UI PRs (or after visual sign-off on UI PRs).

## Enforced package and layer boundaries

Checked automatically by `eslint.config.js` and `test/check-rules.test.ts`:

- `core/` has no Node, DOM, Electron, Capacitor, `@aparajita/*`, or Svelte dependencies.
- `app/src/client/` has no Node, Electron, Capacitor, `@aparajita/*`, Svelte, `renderer/`, `desktop/`, or `mobile/` imports.
- `app/src/desktop/` never imports from `renderer/` or `mobile/`.
- `app/src/mobile/` never imports from `renderer/` or `desktop/`.
- `app/src/renderer/` talks only to `Bridge` (no Node, Electron, Capacitor, `@aparajita/*`, `desktop/`, `mobile/`, or client internals, except `mobile-bridge.ts`).
- `app/src/bridge.ts` never imports from `renderer/`, `desktop/`, or `mobile/`.

# jukpo

Verify every change with `npm run check` (Prettier, ESLint, TypeScript across all workspaces, and Vitest). CI runs `npm run check` on every pull request.

Follow the domain language in [docs/glossary.md](docs/glossary.md), stay consistent with [docs/architecture.md](docs/architecture.md) and [docs/adr/](docs/adr/), and preserve every rule in [docs/server-contract.md](docs/server-contract.md). The phased rebuild plan lives in [docs/roadmap-post-prototype.md](docs/roadmap-post-prototype.md).

Enforced package and layer boundaries (checked by `eslint.config.js`):

- `core/` has no Node, DOM, Electron, Capacitor, or Svelte dependencies.
- `app/src/client/` has no Node, Electron, Capacitor, Svelte, `renderer/`, `desktop/`, or `mobile/` imports.
- `app/src/desktop/` never imports from `renderer/` or `mobile/`.
- `app/src/mobile/` never imports from `renderer/` or `desktop/`.
- `app/src/bridge.ts` never imports from `renderer/`, `desktop/`, or `mobile/`.

# jukpo

Verify every change with `npm run check` (Prettier, ESLint, TypeScript across all workspaces, and Vitest). CI runs `npm run check` on every pull request.

Follow the domain language in [docs/glossary.md](docs/glossary.md), stay consistent with [docs/architecture.md](docs/architecture.md) and [docs/adr/](docs/adr/), and preserve every rule in [docs/server-contract.md](docs/server-contract.md). The phased rebuild plan lives in [docs/roadmap-post-prototype.md](docs/roadmap-post-prototype.md).

Keep `core/` free of Node, DOM, Electron, and Svelte dependencies. Keep `app/src/main/`, `app/src/preload/`, and `app/src/bridge.ts` free of imports from `app/src/renderer/`. Both boundaries are enforced in `eslint.config.js`.

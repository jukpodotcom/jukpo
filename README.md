# Jukpo

Jukpo is a local-first, end-to-end encrypted collaborative notes app synced through a self-hosted Server backed by Postgres.

## Packages

The repository is an npm workspace with three packages:

- `core/`: platform-free TypeScript for cryptography, Yjs Page state, Space trees, Membership logs, and wire types.
- `server/`: Node and Hono HTTP API backed by Postgres 18 and a disk volume for encrypted Attachments.
- `app/`: Electron Desktop and Capacitor Mobile (iOS and Android) builds from one codebase, using Svelte 5 and Tiptap 3 for the UI.

## Requirements

- Node.js 26 or newer (`.nvmrc`).
- Postgres 18 to run the Server locally. Tests manage their own `embedded-postgres` instance.

## Setup and development

Install dependencies and Playwright's Chromium binary:

```bash
npm ci
npx playwright install chromium
```

Start the Desktop App, Mobile web preview, or Server:

```bash
# Desktop App (Electron)
npm run dev -w @jukpo/app

# Mobile web preview (browser)
npm run dev:mobile -w @jukpo/app

# Build and run the Server
npm run build -w @jukpo/server
node server/dist/index.js
```

The Server connects to Postgres through standard `PG*` environment variables and accepts `PORT` (default `3000`), `HOST` (default `127.0.0.1`), `ATTACHMENTS_DIR` (default `data/attachments`), and `TRUSTED_PROXIES`.

A fresh Server prints a one-time Setup code to stdout for creating the first Admin. To mint an Admin recovery Invite against an existing Server, run `node server/dist/index.js admin-invite <server-url>`.

## Verification

Run these commands from the repository root:

- `npm run check`: runs Prettier, ESLint, TypeScript and `svelte-check`, and Vitest.
- `npm run verify`: runs `check`, builds `@jukpo/server`, Desktop `@jukpo/app`, and Mobile `@jukpo/app`, and runs Playwright E2E. Use `xvfb-run -a npm run verify` on headless Linux.
- `npm run screenshots -w @jukpo/app`: captures light and dark UI screenshots under `app/test-results/screenshots/`.

## Documentation

Read the project documentation in `docs/`:

- [Architecture](docs/architecture.md): package layout and enforced layer boundaries.
- [Glossary](docs/glossary.md): canonical domain terms.
- [Server contract](docs/server-contract.md): HTTP API, auth, sync, and storage rules.
- [ADRs](docs/adr/): architectural decision records.
- [Roadmap](docs/roadmap-post-prototype.md): phased build plan.

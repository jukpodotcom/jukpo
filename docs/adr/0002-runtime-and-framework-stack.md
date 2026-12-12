# Runtime and framework stack (Node 26, TypeScript 6, Postgres 18, Electron, Svelte 5, node:sqlite)

We build Jukpo on Node 26, TypeScript `~6.0`, Hono, Postgres 18 (matched with `embedded-postgres` 18), Electron 45, Svelte 5, Tiptap 3, Yjs, and Node's built-in `node:sqlite`. The prototype proved this stack fits Jukpo's local-first and self-hosted constraints well, and every rough edge observed in the prototype came from module boundaries rather than framework limits.

## Considered Options

- **TypeScript 7.0.** Deferred because `typescript-eslint@8.75.0` requires `typescript >=4.8.4 <6.1.0` and `svelte-check@4.8.0` requires `^5.0.0 || ^6.0.0 || ^7.1.0`, so 7.0.2 breaks both linting and Svelte typechecking.
- **Postgres 19 and `embedded-postgres` 19.** Deferred to keep tests and Docker Compose aligned on stable Postgres 18.
- **An ORM (Drizzle or Prisma) on the Server.** Rejected because Jukpo relies on explicit row locks (`FOR UPDATE`), advisory migration locks, `REPEATABLE READ READ ONLY` transactions, and `LISTEN`/`NOTIFY` inside transactions; raw SQL via `postgres.js` keeps locking semantics visible.
- **`better-sqlite3` in Electron.** Rejected because `node:sqlite` ships with Node 26 and eliminates native ABI rebuilds across Electron upgrades and platforms.

## Consequences

- Desktop, Server, and tests run on one modern runtime baseline without native SQLite compilation steps.
- **Trade-offs:** Pinning to Node 26 and TypeScript `~6.0` increases ecosystem churn when plugins lag behind new major releases; `node:sqlite` ties local storage to Node's built-in API evolution; raw SQL via `postgres.js` gives up compile-time query checking in favor of explicit locking and real-Postgres tests; Electron carries Chromium's bundle size and memory footprint compared to native desktop toolkits.

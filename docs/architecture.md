# Architecture

Jukpo is a local-first, end-to-end encrypted collaborative notes app synced through a self-hosted Server backed by Postgres. Subsystem sections are added to this document as each vertical slice lands so it always reflects the live codebase.

For domain terms, see [Glossary](glossary.md). For Server rules, see [Server contract](server-contract.md). For structural trade-offs, see [ADRs](adr/). For the phased build sequence, see [Roadmap](roadmap-post-prototype.md).

## One repository, three packages

```mermaid
flowchart LR
  subgraph App["App (Desktop Electron and Mobile Capacitor)"]
    R["Responsive UI (Svelte 5 and Tiptap 3)"]
    B["Typed Bridge contract"]
    C["Shared client engine"]
    D["Desktop shell (Electron)"]
    M["Mobile shell (Capacitor iOS and Android)"]
    R <--> B
    B <--> C
    C <--> D
    C <--> M
  end

  subgraph Server["Server (Node and Hono)"]
    API["HTTP API"]
    PG[("Postgres 18")]
    Vol[("Attachment volume")]
    API <--> PG
    API <--> Vol
  end

  Core["core/"]

  C -- "HTTPS" --> API
  App -. "imports" .-> Core
  Server -. "imports" .-> Core
```

The App, the Server, and the shared `core/` package live in one repository as npm workspaces. Keeping all three packages together guarantees one wire contract and lets CI test the real App against the real Server before any change lands.

- `core/` holds pure ES2024 TypeScript with no Node, DOM, Electron, Capacitor, or Svelte dependencies.
- `server/` runs the Hono HTTP API and Postgres 18 persistence, with encrypted Attachment bytes on a mounted disk volume (`ATTACHMENTS_DIR`).
- `app/` builds both Desktop (Electron 45) and Mobile (Capacitor for iOS and Android) from one codebase split into four enforced layers:
  - `app/src/client/` holds the platform-free client engine programmed against async platform ports.
  - `app/src/desktop/` wires `app/src/client/` to Electron's main process and exposes `Bridge` across a sandboxed preload boundary.
  - `app/src/mobile/` wires `app/src/client/` to Capacitor native plugins behind the identical `Bridge` interface; in a plain browser (the Mobile dev server and E2E) SQLite falls back to jeep-sqlite's IndexedDB store.
  - `app/src/renderer/` holds the responsive Svelte 5 and Tiptap 3 UI, talking only to `Bridge`.

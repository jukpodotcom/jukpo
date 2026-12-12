# Architecture

Jukpo is a local-first, end-to-end encrypted collaborative notes app. Every Device keeps a full copy of its Spaces in SQLite and syncs encrypted updates through a self-hosted Server backed by Postgres.

For exact Server rules, see [Server contract](server-contract.md). For domain terms, see [Glossary](glossary.md). For structural trade-offs, see [ADRs](adr/).

## One repository, three packages

```mermaid
flowchart LR
  subgraph App["App (Desktop Electron and Mobile Capacitor)"]
    R["Responsive UI (Svelte 5 and Tiptap 3)"]
    B["Typed Bridge contract"]
    C["Shared client engine (store, sync, auth)"]
    D["Desktop shell (Electron, node:sqlite, safeStorage)"]
    M["Mobile shell (Capacitor iOS/Android, native SQLite, Keychain/Keystore)"]
    R <--> B
    B <--> C
    C <--> D
    C <--> M
  end

  subgraph Server["Server (Node and Hono)"]
    API["HTTP API and /events"]
    PG[("Postgres 18")]
    API <--> PG
  end

  Core["core/"]

  C -- "HTTPS JSON, binary, and NDJSON" --> API
  App -. "imports" .-> Core
  Server -. "imports" .-> Core
```

The App, the Server, and the shared `core/` package live in one repository as npm workspaces. Keeping all three packages together guarantees one encryption envelope and wire contract, and lets CI test the real App against the real Server before any change lands.

- `core/` holds pure TypeScript with no Node, DOM, Electron, Capacitor, or Svelte dependencies. Synchronous wire codecs stay separate from async cryptography (`libsodium-wrappers-sumo`), alongside Ed25519 signing, membership log replay, Yjs document models, and version thinning.
- `server/` runs the Hono HTTP API, Postgres 18 migrations, scoped `LISTEN`/`NOTIFY` event streaming, a periodic lease sweeper, and nightly logical backups.
- `app/` builds both the Desktop app (Electron 45) and the Mobile app (Capacitor for iOS and Android) from one codebase split into four strict layers:
  - `app/src/client/` holds the platform-free client engine (domain SQLite store, FTS5 search, outbox, sync engine, session manager, and 7-day lease logic) programmed against small async port interfaces (`SqlDriver`, `SecretStore`, `AttachmentStore`, `HttpClient`).
  - `app/src/desktop/` wraps `app/src/client/` inside Electron's main process (`node:sqlite`, `safeStorage`, local disk attachments, `net.fetch`) and exposes `Bridge` across a sandboxed preload boundary.
  - `app/src/mobile/` wires `app/src/client/` to Capacitor native plugins (`@capacitor-community/sqlite`, iOS Keychain and Android Keystore, Capacitor Filesystem) behind the identical `Bridge` interface.
  - `app/src/renderer/` holds the responsive Svelte 5 and Tiptap 3 UI, talking only to `Bridge` and adapting layout between desktop (rail, sidebar, tabs, split view) and mobile (single-pane stack navigation, touch toolbar, safe-area insets).

## Accounts, keys, and what the Server sees

A Device connects to a Server on first launch. There is no local-only mode, so every Space belongs to an Account from the start and no code reconciles local-only Spaces later. After login, reading and editing work offline.

A fresh Server prints a one-time Setup code to create the first Admin. Everyone else joins through a single-use, expiring Invite link. If no Admin can log in, the `admin-invite` Server CLI command prints a single-use Admin Invite link.

Each User picks a Password on their own Device. Argon2id and HKDF turn that Password, or a 12-word Recovery key, into two keys: an authentication proof sent to the Server, and a key-encryption key that never leaves the Device. The Server stores only hashes of proofs and session tokens alongside the User's wrapped keypair. Neither the Server nor an Admin can read Notes or reset a Password without making existing Notes unreadable.

Each Space has its own XChaCha20-Poly1305 key. A Device encrypts every Note, Space tree, Space name and Look, Version, and Attachment before upload, and signs every record with the author's Ed25519 key. Postgres is the authority for record order, history, accounts, and permissions, and stores only ciphertext for Space content. Of a Space's contents, the Server sees only UUIDs, sizes, timing, and the membership log.

## Storage and conflict-free editing

A Note is a title, optional properties, and a sequence of Blocks edited with Tiptap 3 and stored as a Yjs CRDT. The Server orders encrypted Yjs updates and Devices merge them, so concurrent edits converge without conflict copies. Live co-editing uses the same sync path as offline edits rather than a separate protocol. Markdown is used only for import and export.

Devices keep a full copy of their Spaces in `node:sqlite` inside Electron's main process, with a SQLite FTS5 index for search and a materialized attachment reference table for fast erasure cleanup. Desktop session keys and bearer tokens are wrapped with Electron `safeStorage` where available. Devices generate random UUID v4 identifiers for Spaces, Notes, Folders, Attachments, Versions, and changes so offline creation never collides. Folder IDs stay inside the encrypted Space tree. On the Server, deleted Spaces and erased Notes keep tombstones so their IDs cannot be reused.

## Spaces are the only sharing boundary

A Space is the unit of sharing, permissions, and encryption. Folders only organize Notes inside a Space and never have their own keys or Members. Every Space has one Owner and any number of Editors and Readers.

Each Space carries an append-only, hash-chained membership log (`open`, `grant`, `role`, `remove`, `hand-over`, `take-over`, `rekey`). Only the Owner's Ed25519 key signs membership entries. The Server verifies each signature, caches the verified head state alongside `spaces` to avoid O(N) replay on every write, and rejects writes from Readers or removed Members. Each Device also replays the membership log independently before accepting records, so a compromised Server cannot forge edits.

Removing a Member or handing over ownership rotates the Space key. The Owner's Device wraps the new key for each remaining Member's X25519 public key (binding the recipient into the signature) and seals the previous Space key under the new one. A new Member can read the Space's full history from one wrapped key, while a removed Member cannot read anything written after they leave.

A removed Member's copy is deleted on their next sync. If a Device has not synced for 7 days, it locks shared Spaces behind a local Password check while personal Spaces stay open. When an Admin deletes a User, the Server holds their record and username for a 7-day Lease so an Admin can undo the deletion. Shared Spaces pass to the Owner's pre-signed successor (the longest-standing Editor, or else the longest-standing Reader). Solo Spaces are dropped on the Server and kept read-only on the User's Devices until the Lease ends, and return to the Server if the deletion is undone.

## How Devices stay in sync

The Server numbers every record and membership entry in a Space sequentially (`1`, `2`, `3`, and so on) under a lock on the Space row. Devices pull pages after their last read number and apply each page in one SQLite transaction. While the App runs, it holds open an NDJSON `GET /events` stream backed by Postgres `NOTIFY`. Notifications carry only the Space ID and its latest number, are filtered to connected Devices with interest in that Space, and isolate stream errors per connection. A 5-minute catch-up poll covers missed notifications. Logging out, disabling a User, or deleting a User closes their open `/events` stream through `NOTIFY`.

Local edits and their outbox entries save in the same SQLite transaction. Typing merges into the newest unsent entry for the same document up to 4 MB and flushes every 250 ms. Sent entries never change, so retries under the same UUID are idempotent.

A Space's Folders, Note order, and Trash live in a Yjs tree document where edits beat deletes. Permanently erasing Notes sends signed erase records in batches of 100 Notes, with unreferenced Attachments on the final batch. The Server erases a Note only if the erasing Device had read its latest change, and answers `outdated` otherwise.

When a document's uncompacted changes weigh more than its last checkpoint and more than 16 KB, the Server asks the sending Device for a full-state checkpoint and drops the covered change records. Versions live on the Server and thin with age. Attachments up to 50 MB stream as raw binary (`application/octet-stream` with signed metadata headers) on their own queue so large files do not block typing or bloat JSON heaps.

The Server writes nightly Postgres backups and keeps 7 days of copies. Restoring a backup assigns a new Server history ID. Devices notice the new ID, read each Space again from the start, replay any Owner-signed membership entries the backup lacks, and send back missing local changes.

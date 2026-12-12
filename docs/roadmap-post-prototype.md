# Post-prototype rebuild roadmap

This roadmap sequences the from-scratch rebuild of `jukpo` to feature parity with `jukpo-prototype`. Work proceeds in six vertical phases totaling 31 single-PR issues. Each issue names its scope, dependencies, and verification gate. Architectural decisions live in the phase that requires them so commitments stay small and reversible until needed.

## Guiding constraints

- Reference `jukpo-prototype` for product behavior and edge cases, never as code to copy.
- Keep `core/` and `app/src/client/` free of Node, DOM, Electron, Capacitor, and Svelte dependencies, and enforce all layer boundaries with automated tests.
- Build Desktop (Electron) and Mobile (Capacitor for iOS and Android) simultaneously on one shared `app/src/client/` engine and one responsive `app/src/renderer/` UI behind a single typed `Bridge` contract.
- Land PRs inside each slice bottom-up (`core`, then `server`, then `app/src/client` and platform shells, then `app/src/renderer` and end-to-end tests) so every PR sits on fixed types and contracts.
- Treat each issue as done only when format, lint, typecheck, architectural tests, and its named verification gate pass.

## Milestone 0. Repo foundation and guardrails

Build the repository structure, domain specifications, and automated checks before writing application code.

### Decisions locked in

- **Runtime and framework stack.** Locked in. Keep Node 26, TypeScript `~6.0` (held until `typescript-eslint` and `svelte-check` support TypeScript 7), Hono, Postgres 18 (matching `embedded-postgres` 18), Electron 45, Capacitor (iOS and Android), Svelte 5, Tiptap 3, Yjs, and `node:sqlite` plus `@capacitor-community/sqlite` behind an async `SqlDriver` port, using latest minor and patch versions across packages.

### Issues

- **M0.1. Workspace toolchain and CI.**
  - Scope. Create npm workspaces (`core`, `server`, `app`), `.nvmrc` (Node 26), strict TypeScript 6 configs (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`), Prettier, ESLint, Vitest, and `.github/workflows/check.yml`.
  - Depends on. None.
  - Done when. `npm run check` passes locally and in CI.
- **M0.2. Domain docs and initial ADRs.**
  - Scope. Write `AGENTS.md`, `docs/glossary.md`, `docs/architecture.md`, `docs/server-contract.md` (updated for `PROTOCOL_VERSION = 1`, binary attachments, and trusted-proxy rate limiting), and `docs/adr/` for structural decisions.
  - Depends on. M0.1.
  - Done when. Docs pass formatting and every rule in `docs/server-contract.md` has a stable ID.
- **M0.3. Automated architectural fitness tests.**
  - Scope. Add `test/check-rules.test.ts` covering `core`, `server`, and `app` to enforce `core/` runtime isolation, `app/src/client/` platform isolation, `desktop`/`mobile`/`bridge` import boundaries, no `!` non-null assertions, and no `as` type assertions.
  - Depends on. M0.1.
  - Done when. Synthetic violation probes fail the test suite and clean packages pass.

## Slice 1. Auth and onboarding

Prove the full stack from Svelte through preload, Electron main, Hono, Postgres, and `@jukpo/core` on the first vertical slice.

### Decisions to lock in

- **Protocol version (S1.2).** Start `jukpo` at `PROTOCOL_VERSION = 1` with no wire compatibility with `jukpo-prototype`. Recommendation is a clean `PROTOCOL_VERSION = 1`.
- **Session key protection (S1.6).** Wrap stored private keys and bearer tokens behind a `SecretStore` port using Electron `safeStorage` on Desktop and iOS Keychain plus Android Keystore on Mobile, with an explicit fallback policy for headless Linux and automated tests. Recommendation is native secure storage by default in production.

### Issues

- **S1.1. `core/` crypto and key management.**
  - Scope. Implement branded byte types (`Salt`, `AuthKey`, `KeyEncryptionKey`, `SpaceKey`, `SigningPublicKey`, `EncryptionPublicKey`), Argon2id and HKDF derivation with pinned test vectors, XChaCha20-Poly1305 AEAD, X25519 and Ed25519 keypair wrapping with intermediate buffer zeroing, and recovery key normalization.
  - Depends on. M0.3.
  - Done when. Unit tests, `fast-check` round-trip and tamper tests, and `keys.bench.ts` pass.
- **S1.2. `core/` synchronous wire codecs and auth protocol types.**
  - Scope. Implement synchronous base64 and UTF-8 codecs (without `await sodium.ready`), `PROTOCOL_VERSION = 1`, username validation (`U1`), strict boundary parsers, `RefusalCode`, and request and response types for setup, accounts, and invites.
  - Depends on. S1.1.
  - Done when. Unit tests cover valid and malformed payloads for every auth and invite type.
- **S1.3. `server/` HTTP shell, CLI parser, migrations, and test DB helper.**
  - Scope. Build CLI subcommand dispatch (before running migrations, exiting non-zero on unknown arguments), Hono app with structured JSON logging, global `onError` JSON handler, protocol header middleware, trusted-proxy IP extraction, `GET /health`, advisory-locked Postgres migrator, and `embedded-postgres` plus `atOnce` concurrency test helpers.
  - Depends on. S1.2.
  - Done when. Health, protocol mismatch, proxy IP parsing, and migration lock tests pass against real `embedded-postgres`.
- **S1.4. `server/` setup, accounts, sessions, and rate limiting.**
  - Scope. Add v1 tables (`server`, `users`, `sessions`, `failed_tries`, `network_tries`) and routes (`GET /server`, `POST /setup/check`, `POST /setup`, rate-limited `GET /users/:username/salt`, `POST /login`, `POST /logout`, `POST /recovery`, `POST /reset`, `POST /me/unlock`, `POST /me/password`, `POST /me/recovery-key`).
  - Depends on. S1.3.
  - Done when. Contract tests (`S1` to `S12`, `U1` to `U22`) and `atOnce` race tests on setup and rate limits pass.
- **S1.5. `server/` invites, `admin-invite` CLI, and lease sweeper.**
  - Scope. Add the `invites` table, routes (`GET /invites/:token`, `GET /invites/:token/usernames/:username`, `POST /join`, `POST /invites`, `POST /invites/:token/revoke`), the `admin-invite` CLI command, and a periodic background sweeper for lapsed deleted users instead of write-on-read cleanup.
  - Depends on. S1.4.
  - Done when. Invite lifecycle, creator-revocation (`I9`), `atOnce` double-join race, and CLI `admin-invite` tests pass.
- **S1.6. `app/` shared auth engine, Electron shell, and Capacitor iOS and Android shell.**
  - Scope. Build the platform-free session and server-auth engine in `app/src/client/` behind `SecretStore` and `HttpClient` ports plus the typed `Bridge` contract (`app/src/bridge.ts`). Wire `app/src/desktop/` (Electron 45 sandboxed `BrowserWindow`, strict CSP, `senderFrame.url` IPC guards, `safeStorage`, `net.fetch`) and `app/src/mobile/` (Capacitor config, iOS and Android projects, native secure storage adapter, in-process `Bridge`).
  - Depends on. S1.2.
  - Done when. Client unit tests pass for bridge parsing, session encryption and reload, and HTTP error mapping, and both Electron and Capacitor web bundles build cleanly.
- **S1.7. `app/` responsive onboarding and auth UI plus real-server E2E.**
  - Scope. Build responsive **Connect**, **SetUpServer**, **JoinServer**, **LogIn**, **RecoverPassword**, **RecoveryKey** screens (with mobile safe-area insets and touch targets), and a minimal signed-in shell. Configure Playwright `_electron` and mobile viewport E2E against a real spawned `@jukpo/server`.
  - Depends on. S1.5, S1.6.
  - Done when. Playwright end-to-end tests pass on both desktop and mobile viewports for fresh server setup, invite join, login, logout, re-login, and recovery-key password reset.

## Slice 2. Single-user notes and live sync

Deliver a usable local-first notes app with live multi-device sync for a single user.

### Issues

- **S2.1. `core/` CRDT documents (`NoteDoc`, `SpaceTree`, `SpaceNameAndLook`).**
  - Scope. Implement clean Yjs models without legacy migration shims, fix the unloaded-note deletion bug (`sawAll` must not treat missing note state as seen), bound `SpaceTree` edit tracking, and avoid full rescans on every read.
  - Depends on. S1.1.
  - Done when. Unit and `fast-check` convergence tests pass, including concurrent edit-versus-delete on an unloaded note and cycle breaking.
- **S2.2. `core/` signed record envelopes and initial `open` membership.**
  - Scope. Unify `sealRecord`, `openRecord`, and `parseRecord` validation, distinguish `unknown-key` from `corrupt-ciphertext`, use a discriminated union for page items (records versus attachment stubs), and implement the `open` membership entry and signature verification.
  - Depends on. S1.2, S2.1.
  - Done when. Tamper tests on every header field, `number <= read` rejection, and wire round-trip tests pass.
- **S2.3. `server/` spaces, gapless record log, and checkpoints.**
  - Scope. Add `spaces`, `members`, `membership`, and `records` tables plus `GET /spaces`, `PUT /spaces/:id`, `POST /personal`, `POST /spaces/:id/records`, `GET /spaces/:id/records?after=`, checkpoint pruning, and `wantedCheckpoints`.
  - Depends on. S1.4, S2.2.
  - Done when. Contract tests (`N1` to `N17`, `M20`, `M21`) and `atOnce` tests for gapless numbering and concurrent `POST /personal` pass.
- **S2.4. `server/` real-time `GET /events` NDJSON stream.**
  - Scope. Implement transactional `LISTEN` and `NOTIFY` fan-out with per-space interest filtering, isolated per-stream error recovery (no global disconnect on transient database errors), 25-second heartbeats, logout disconnect, and graceful `SIGTERM` drain.
  - Depends on. S2.3.
  - Done when. Event delivery, disconnect on logout, and real-process `SIGTERM` drain tests pass.
- **S2.5. `app/` async `SqlDriver` and shared domain SQLite store.**
  - Scope. Define the async `SqlDriver` port in `app/src/client/` with adapters for `node:sqlite` (Desktop) and `@capacitor-community/sqlite` (Mobile). Build the clean v1 SQLite schema split into focused domain modules (`accounts`, `spaces`, `notes`, `folders`, `outbox`, `membership`, `known-users`) with CRDT-primary blobs, SQL projections, and 4 MB outbox coalescing.
  - Depends on. S1.6, S2.2.
  - Done when. Store unit tests pass against `SqlDriver` for CRUD, outbox coalescing, transaction atomicity, and multi-account shared local copies.
- **S2.6. `app/` shared decomposed sync engine.**
  - Scope. Build platform-free sync modules in `app/src/client/` for the `/events` stream follower, debounced outbox pusher (250 ms), paginated record puller, checkpoint sender, and personal-space bootstrap.
  - Depends on. S2.4, S2.5.
  - Done when. Real-server integration tests (`store` and `sync` against `TestApp`) and the typing-session overhead benchmark pass.
- **S2.7. `app/` responsive workspace shell, navigation, `NoteTree`, and `TabBar`.**
  - Scope. Build the decomposed Svelte 5 workspace controller and catalog store (returning folder and note counts directly from SQLite instead of opening every space), desktop chrome (**SpaceRail**, **SpacesPage**, **Sidebar**, **TabBar**), mobile single-pane stack navigation (Spaces to Note list to Editor with safe-area insets), drag-and-drop **NoteTree**, Tabler and emoji icon picker, and space look customization.
  - Depends on. S1.7, S2.6.
  - Done when. Renderer unit tests (`tabs`, `tree`, `catalog-order`) and end-to-end tests pass on both desktop and mobile viewports.
- **S2.8. `app/` responsive Tiptap and Yjs editor plus two-device live sync E2E.**
  - Scope. Wire the ref-counted `open-notes` cache and Tiptap 3 collaboration with `NoteDoc` (title, paragraphs, headings, lists, checklists, blockquote, code block, inline marks, undo, redo, and a touch formatting toolbar above the mobile keyboard).
  - Depends on. S2.7.
  - Done when. Playwright end-to-end tests prove offline editing, restart persistence, and live two-device co-editing through the real server across desktop and mobile viewports.

## Slice 3. Rich editor, binary attachments, search, trash, and split view

Complete the single-user editing, media, navigation, and workspace feature set.

### Decisions to lock in

- **Server attachment storage (S3.1).** Stream attachments as raw binary (`application/octet-stream`) over HTTP in all cases. Decide whether the server stores the encrypted bytes in Postgres `bytea` (single data store, simpler backups, matches prototype rule `F4`) or on disk in a mounted volume (avoids Postgres TOAST and database backup bloat, requires backup inclusion). Recommendation is raw binary streaming with disk storage if you expect heavy media use, or Postgres `bytea` if single-store simplicity is higher priority.
- **Local app attachment storage (S3.2).** Store local attachments as files under `userData/attachments/` with metadata in SQLite instead of BLOBs inside `jukpo.sqlite`. Recommendation is files on disk.

### Issues

- **S3.1. `core/` and `server/` binary attachment streaming.**
  - Scope. Implement strict attachment metadata framing in `core/` (rejecting names or MIME types over 65,535 bytes instead of silently truncating) and raw `application/octet-stream` upload and download routes (`PUT /spaces/:id/attachments/:attachment` and `GET /spaces/:id/attachments/:attachment`) with signed metadata headers and 50 MB limit enforcement.
  - Depends on. S2.3.
  - Done when. Streaming upload and download, 50 MB limit, and signature-tamper tests pass without JSON base64 encoding.
- **S3.2. `app/` `AttachmentStore` (Desktop disk and Mobile Filesystem), `fileLane` sync, and PDF preview.**
  - Scope. Define the `AttachmentStore` port in `app/src/client/` with adapters for `userData/attachments/` (Desktop) and Capacitor Filesystem (Mobile) plus a materialized `note_attachments` join table, add the separate attachment sync queue, register `jukpo-file://` and isolated PDF preview on Desktop, and wire native media/file viewing on Mobile.
  - Depends on. S2.6, S3.1.
  - Done when. Attachment upload and download, refcount tracking, safe-extension opening, and PDF thumbnail tests pass.
- **S3.3. `app/` rich editor blocks, menus, backlinks, and find-in-note.**
  - Scope. Add the `/` slash menu, `@` mentions (people, notes, dates), selection bubble menu, block drag handle, callouts, resizable tables, images, file cards, video embeds (YouTube nocookie and Vimeo with `Referer` header), page blocks, **LinkedFrom** backlinks, and **FindBar** (`Cmd/Ctrl+F`).
  - Depends on. S2.8, S3.2.
  - Done when. Editor end-to-end suites pass for every block type, menus, media, mentions, backlinks, and find-in-note.
- **S3.4. `app/` FTS5 search index and `SearchPanel`.**
  - Scope. Add a SQLite FTS5 virtual table synced in transactions with `notes`, expand PUA `@mention` markers against current display names, and build **SearchPanel** (`Cmd/Ctrl+K`) with recent notes on a blank query and highlighted snippets.
  - Depends on. S2.7.
  - Done when. Search unit tests (ranking, NFC normalization, mention expansion) and end-to-end tests pass.
- **S3.5. `server/` and `app/` Trash and permanent erasure.**
  - Scope. Add `POST /spaces/:id/erase`, `erased_notes` tombstones, O(1) unreferenced attachment cleanup using `note_attachments`, and **TrashPanel** (restore, erase, empty trash, undo toast).
  - Depends on. S3.2, S2.8.
  - Done when. Server contract tests (`N8`, `N10`, `outdated`, `erased`) and end-to-end tests for edit-beats-delete and permanent erase pass.
- **S3.6. `app/` two-side split view and persisted layout.**
  - Scope. Add `Cmd/Ctrl+\` split view, tab drag-to-split, resizable divider, live shared `NoteDoc` across both sides, and persistence of open tabs, split layout, and expanded folders across app restarts.
  - Depends on. S2.8.
  - Done when. Split-view end-to-end tests pass, including typing on one side updating the same note on the other side and surviving app restart.

## Slice 4. Collaboration, roles, rekeying, admin, and lease

Add multi-user sharing, cryptographic key rotation, offline lease protection, and server administration.

### Issues

- **S4.1. `core/` full membership state machine.**
  - Scope. Implement `grant`, `role`, `remove`, `hand-over`, `rekey`, and `take-over`, recipient-bound `wrapSpaceKey`, strict entry validation, and chain-verified `openKeys` unwrapping.
  - Depends on. S2.2.
  - Done when. Full lifecycle, branching and forgery refusal, and forward and backward key-access tests pass.
- **S4.2. `server/` membership routes, people directory, and admin user actions.**
  - Scope. Persist verified membership head state on `spaces` to eliminate O(N) log replay under row locks, add `POST /spaces/:id/membership`, `POST /spaces/:id/leave`, `DELETE /spaces/:id`, `GET /people`, `POST /me/display-name`, `POST /server/name`, and admin user routes (`make-admin`, `remove-admin`, `disable`, `enable`, `delete`, `restore`) with the 7-day lease and `takeOutDeleted` successor handover.
  - Depends on. S1.5, S2.4, S4.1.
  - Done when. Contract tests (`A1` to `A16`, `M1` to `M23`, `D1` to `D8`) and concurrency tests pass.
- **S4.3. `app/` membership sync, TOFU pinning, rekeying, lease lock, and refused edits.**
  - Scope. Add TOFU public-key verification, automatic owner rekeys and successor takeover, removed-member local cleanup, 7-day offline lease locking and password unlock, and refused-edit capture (`read-only`, `not-a-member`, `erased`).
  - Depends on. S2.6, S4.2.
  - Done when. Real-server sync integration tests cover every membership transition, rekeying under offline edits (`N12`), lease lock (`D7`), and refused edits (`N13`).
- **S4.4. `app/` sharing, roles, and edge-state UI plus multi-user E2E.**
  - Scope. Build **ShareSpace**, **SpaceMembers**, **LeaveSpace**, **DeleteSpace**, **UnlockSpaces**, strict Reader mode, owner-gone and deleted-with-user banners, and the refused-edits export and discard flow.
  - Depends on. S4.3, S2.8.
  - Done when. Multi-user Playwright end-to-end suites pass for sharing, role changes, member removal, ownership handover, lease unlock, and refused-edit export.
- **S4.5. `app/` server admin UI plus E2E.**
  - Scope. Build **ManageServer** inside unified settings (rename server, create and revoke invites, disable, enable, promote, demote, delete, and restore users with undo deadlines).
  - Depends on. S4.2, S4.4.
  - Done when. Admin Playwright end-to-end tests pass for every admin action plus self-target and last-admin guards.

## Slice 5. Version history, Markdown I/O, backups, polish, and packaging

Finish remaining parity features, operational hardening, performance gates, and distribution builds.

### Issues

- **S5.1. `core/`, `server/`, and `app/` version history.**
  - Scope. Implement `thinnedVersions`, server version storage and thinning, client auto-save schedule (2 minutes idle, 10 minutes continuous, note close, app quit), and **VersionHistory** with ProseMirror visual diff and one-click undoable restore.
  - Depends on. S2.8, S4.2.
  - Done when. Property tests for thinning idempotency and end-to-end tests for version diff and restore pass.
- **S5.2. `app/` Markdown import and export plus print and PDF.**
  - Scope. Implement lossless GFM Markdown export and import (single note, folder, or space with `attachments/`, Obsidian-compatible), print (`Cmd/Ctrl+P`), and `printToPDF` (locale Letter or A4).
  - Depends on. S3.3, S3.2.
  - Done when. Markdown round-trip unit tests and import, export, and print end-to-end suites pass.
- **S5.3. `server/` and `app/` backups, restore, history recovery, and deploy.**
  - Scope. Implement the nightly backup scheduler with overlap lock and manifest checksums, `back-up` and `restore` CLI commands (with a live-connection guard and `server.history` rotation), cached backup timestamp outside `GET /people` transactions, client post-restore recovery replay, Docker Compose (localhost-bound by default), and Proxmox deploy scripts.
  - Depends on. S4.3, S5.1.
  - Done when. Backup and restore tests, post-restore client replay end-to-end tests, and the CI Docker Compose smoke check pass.
- **S5.4. `app/` unified settings, sync status indicator, and desktop polish.**
  - Scope. Build **Settings** and **AccountSettings** (appearance, accent colors, note width, editor-scoped text size, display name, password change, recovery key rotation, drag-reorderable servers and accounts) and a visible sync and connection status indicator.
  - Depends on. S4.5.
  - Done when. Settings and account-settings end-to-end suites pass and offline, syncing, and error states display clearly.
- **S5.5. Performance budgets and Desktop plus Mobile packaging.**
  - Scope. Port cold-start benchmarks (0 and 5,000 notes) and keystroke save latency benchmarks with explicit pass thresholds, and configure Desktop packaging alongside Capacitor iOS and Android release build pipelines.
  - Depends on. S5.4.
  - Done when. Benchmarks produce repeatable numbers within budget, and Desktop plus Capacitor iOS and Android artifacts build cleanly.

# Post-prototype rebuild roadmap

This roadmap sequences the from-scratch rebuild of `jukpo` to feature parity with `jukpo-prototype`. Work proceeds in six vertical phases of single-PR issues. Each issue names its scope, dependencies, and verification gate. Architectural decisions live in the phase that requires them so commitments stay small and reversible until needed.

## Guiding constraints

- Reference `jukpo-prototype` for product behavior and edge cases, never as code to copy.
- Keep `core/` and `app/src/client/` free of Node, DOM, Electron, Capacitor, and Svelte dependencies, and enforce all layer boundaries with automated tests.
- Build Desktop (Electron) and Mobile (Capacitor for iOS and Android) on one shared `app/src/client/` engine and typed `Bridge` contract, landing each UI slice back-to-back as Desktop UI (`a`) followed immediately by Mobile UI (`b`).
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
  - Scope. Write `AGENTS.md`, `docs/glossary.md`, `docs/architecture.md`, `docs/server-contract.md` (conventions and slice map; contract rules land in each slice alongside their tests), and `docs/adr/` for upfront structural decisions.
  - Depends on. M0.1.
  - Done when. Docs pass formatting and every upfront structural decision is recorded.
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
- **S1.7a. `app/` Desktop onboarding and auth UI plus real-server Electron E2E.**
  - Scope. Build **Connect**, **SetUpServer**, **JoinServer**, **LogIn**, **RecoverPassword**, **RecoveryKey** screens, and a minimal signed-in shell for Desktop. Configure Playwright `_electron` E2E against a real spawned `@jukpo/server`.
  - Depends on. S1.5, S1.6.
  - Done when. Playwright `_electron` end-to-end tests pass for fresh server setup, invite join, login, logout, re-login, and recovery-key password reset.
- **S1.7b. `app/` Mobile onboarding and auth UI plus mobile viewport E2E.**
  - Scope. Adapt the onboarding and auth screens for Mobile (safe-area insets, touch targets, keyboard handling, Capacitor mobile web bundle) and add mobile viewport Playwright E2E against a real spawned `@jukpo/server`.
  - Depends on. S1.7a.
  - Done when. Mobile viewport end-to-end tests pass for fresh server setup, invite join, login, logout, re-login, and recovery-key password reset.

## Slice 2. Single-user pages and live sync

Deliver a usable local-first notes app with live multi-device sync for a single user.

### Issues

- **S2.1. `core/` CRDT documents (`NoteDoc`, `SpaceTree`, `SpaceNameAndLook`).**
  - Scope. Implement clean Yjs models without legacy migration shims, fix the unloaded-page deletion bug (`sawAll` must not treat missing page state as seen), bound `SpaceTree` edit tracking, and avoid full rescans on every read.
  - Depends on. S1.1.
  - Done when. Unit and `fast-check` convergence tests pass, including concurrent edit-versus-delete on an unloaded page and cycle breaking.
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
- **S2.7a. `app/` Desktop workspace shell, navigation, `NoteTree`, and `TabBar`.**
  - Scope. Build the decomposed Svelte 5 workspace controller and catalog store (returning folder and page counts directly from SQLite instead of opening every space), Desktop chrome (**SpaceRail**, **SpacesPage**, **Sidebar**, **TabBar**), drag-and-drop **NoteTree**, Tabler and emoji icon picker, and space look customization.
  - Depends on. S1.7a, S2.6.
  - Done when. Renderer unit tests (`tabs`, `tree`, `catalog-order`) and Desktop end-to-end tests pass.
- **S2.7b. `app/` Mobile workspace navigation shell.**
  - Scope. Build Mobile single-pane stack navigation (Spaces to Page list to Editor with safe-area insets and touch targets) on top of the shared workspace controller and catalog store.
  - Depends on. S1.7b, S2.7a.
  - Done when. Mobile viewport end-to-end tests pass for space, folder, and page navigation.
- **S2.8a. `app/` Desktop Tiptap and Yjs editor plus two-device live sync E2E.**
  - Scope. Wire the ref-counted `open-notes` cache and Tiptap 3 collaboration with `NoteDoc` (title, paragraphs, headings, lists, checklists, blockquote, code block, inline marks, undo, redo) on Desktop.
  - Depends on. S2.7a.
  - Done when. Desktop Playwright end-to-end tests prove offline editing, restart persistence, and live two-device co-editing through the real server.
- **S2.8b. `app/` Mobile Tiptap and Yjs editor plus live sync E2E.**
  - Scope. Wire the Mobile editor view with a touch formatting toolbar above the mobile keyboard and mobile viewport live-sync E2E against the real server.
  - Depends on. S2.7b, S2.8a.
  - Done when. Mobile viewport end-to-end tests prove offline editing, restart persistence, and live co-editing through the real server.

## Slice 3. Rich editor, binary attachments, search, trash, and split view

Complete the single-user editing, media, navigation, and workspace feature set.

### Decisions to lock in

- **Server attachment storage (S3.1). Locked in:** raw binary (`application/octet-stream`) streaming over HTTP, with Postgres holding Attachment metadata and a mounted disk volume (`ATTACHMENTS_DIR`) holding the encrypted bytes. See [ADR 0005](adr/0005-server-attachment-disk-storage.md).
- **Local app attachment storage (S3.2). Locked in:** decrypted Attachment bytes as files behind an `AttachmentStore` port (`userData/attachments/` on Desktop, Capacitor Filesystem on Mobile) with metadata and Page references in SQLite, eager uploads in a separate file lane, on-demand downloads, and isolated Desktop PDF thumbnails. See [ADR 0006](adr/0006-local-attachment-storage-and-preview.md).

### Issues

- **S3.1. `core/` and `server/` binary attachment streaming.**
  - Scope. Implement strict attachment metadata framing in `core/` (rejecting names or MIME types over 65,535 bytes instead of silently truncating) and raw `application/octet-stream` upload and download routes (`PUT /spaces/:id/attachments/:attachment` and `GET /spaces/:id/attachments/:attachment`) with signed metadata headers and 50 MB limit enforcement.
  - Depends on. S2.3.
  - Done when. Streaming upload and download, 50 MB limit, and signature-tamper tests pass without JSON base64 encoding.
- **S3.2. `app/` `AttachmentStore` (Desktop disk and Mobile Filesystem), `fileLane` sync, and PDF preview.**
  - Scope. Define the `AttachmentStore` port in `app/src/client/` with adapters for `userData/attachments/` (Desktop) and Capacitor Filesystem (Mobile) plus a materialized `note_attachments` join table, add the separate attachment sync queue, register `jukpo-file://` and isolated PDF preview on Desktop, and wire native media/file viewing on Mobile.
  - Depends on. S2.6, S3.1.
  - Done when. Attachment upload and download, refcount tracking, safe-extension opening, and PDF thumbnail tests pass.
- **S3.3a. `app/` Desktop rich editor blocks, menus, backlinks, and find-in-page.**
  - Scope. Add the `/` slash menu (with Headings 1–6 and `/page`, which creates a Page and links it inline), `[[` inline Page links, a single-color highlight, the selection bubble menu, the block drag handle, callouts, resizable tables, images (Attachments or public `https:` links), file cards with PDF first-page thumbnails, GFM Markdown paste, `dompurify` paste sanitization with no iframes under the CSP, Back/Forward navigation between viewed Pages, **LinkedFrom** backlinks, and **FindBar** (`Cmd/Ctrl+F`) on Desktop.
  - Depends on. S2.8a, S3.2.
  - Done when. Desktop editor end-to-end suites pass for every block type, menus, media, Page links, Markdown paste, Back/Forward, backlinks, and find-in-page.
- **S3.3b. `app/` Mobile rich editor blocks, touch menus, backlinks, and find-in-page.**
  - Scope. Adapt rich editor blocks, insert/mention sheets, media viewing, **LinkedFrom**, and **FindBar** for Mobile touch interaction.
  - Depends on. S2.8b, S3.3a.
  - Done when. Mobile viewport editor end-to-end suites pass for rich blocks, media, mentions, backlinks, and find-in-page.
- **S3.4a. `app/` FTS5 search index and Desktop `SearchPanel`.**
  - Scope. Add a SQLite FTS5 virtual table synced in transactions with `notes`, expand PUA `@mention` markers against current display names, and build Desktop **SearchPanel** (`Cmd/Ctrl+K`) with recent pages on a blank query and highlighted snippets.
  - Depends on. S2.7a.
  - Done when. Search unit tests (ranking, NFC normalization, mention expansion) and Desktop end-to-end tests pass.
- **S3.4b. `app/` Mobile `SearchPanel`.**
  - Scope. Adapt **SearchPanel** for Mobile full-screen search and touch navigation.
  - Depends on. S2.7b, S3.4a.
  - Done when. Mobile viewport search end-to-end tests pass.
- **S3.5a. `server/` and Desktop Trash and permanent erasure.**
  - Scope. Add `POST /spaces/:id/erase`, `erased_notes` tombstones, O(1) unreferenced attachment cleanup using `note_attachments`, and Desktop **TrashPanel** (restore, erase, empty trash, undo toast).
  - Depends on. S3.2, S2.8a.
  - Done when. Server contract tests (`N8`, `N10`, `outdated`, `erased`) and Desktop end-to-end tests for edit-beats-delete and permanent erase pass.
- **S3.5b. `app/` Mobile `TrashPanel`.**
  - Scope. Adapt **TrashPanel** restore, erase, empty trash, and undo toast flows for Mobile.
  - Depends on. S2.8b, S3.5a.
  - Done when. Mobile viewport trash and permanent-erase end-to-end tests pass.
- **S3.6. `app/` Desktop two-side split view and persisted layout.**
  - Scope. Add `Cmd/Ctrl+\` split view, tab drag-to-split, resizable divider, live shared `NoteDoc` across both sides, and persistence of open tabs, split layout, and expanded folders across app restarts.
  - Depends on. S2.8a.
  - Done when. Split-view end-to-end tests pass, including typing on one side updating the same page on the other side and surviving app restart.
- **S3.7. `core/` and `app/` Page properties and `note_properties` index.**
  - Scope. Add `Y.Map("properties")` to `NoteDoc`, update `note_properties` in SQLite inside the `notes` transaction, and add the Page properties editor bar on Desktop and Mobile for text, number, checkbox, date, list, tags, and page links. See [ADR 0007](adr/0007-page-properties-and-obsidian-bases.md).
  - Depends on. S3.3a, S3.3b.
  - Done when. Yjs merge tests, SQLite projection tests, and Desktop and Mobile property-editing end-to-end tests pass.
- **S3.7b. `core/` and `app/` Inline `#tags`, `note_tags` index, and Space-wide tag autocomplete.**
  - Scope. Extract Obsidian-compatible inline `#tags` from `NoteDoc` body text, project unified `tags` properties + inline `#tags` into `note_tags` inside the `notes` transaction, and add `#` editor autocomplete, inline `.inline-tag` highlighting, and Space-wide tag suggestions in the properties bar.
  - Depends on. S3.7.
  - Done when. Unicode/case-folding unit tests, `note_tags` migration/projection tests, and Desktop/Mobile autocomplete end-to-end tests pass.

## Slice 4. Collaboration, roles, rekeying, admin, and lease

Add multi-user sharing, cryptographic key rotation, offline lease protection, inline Page comments, and server administration.

### Decisions to lock in

- **Inline Page comments and Reader permissions (S4.6, S4.7, S5.2).** Readers must comment without Editor rights on the
  Page, so comments never touch `NoteDoc`, `Y.XmlFragment("body")`, or Markdown export, and an exported `.md` stays pure
  Obsidian Markdown. Each comment event (`create`, `reply`, `resolve`, `reopen`, `edit`, `delete`) is a signed,
  encrypted `comment` record in the Space log whose document is the Page ID, and any Member may post batches of them
  (`N5`). A thread anchors to its span with Yjs relative positions plus the quoted text and some context. Every Device
  replays a Page's events in log order into the same threads, judging each author by their role at the record's number,
  so only the thread's creator, the Owner, and Editors can resolve or reopen it, and only a comment's author can edit or
  delete it, even if someone forges the event. Signed `erases` headers (`N19`) let comment edits and reply deletes
  physically erase superseded records authored by the sender on the Server and every synced Device, and let a thread's
  creator physically erase the whole thread while leaving only a content-free delete tombstone. In S5.2, export comments
  only when the User asks, as Obsidian-compatible highlights and footnotes (`==text==[^c1]`) with indented reply bullets
  and a hidden `<!-- jukpo-comment ... -->` metadata tag.

### Issues

- **S4.1. `core/` full membership state machine.**
  - Scope. Implement `grant`, `role`, `remove`, `hand-over`, and `rekey`, recipient-bound `wrapSpaceKey`, strict entry validation, and chain-verified `openKeys` unwrapping.
  - Depends on. S2.2.
  - Done when. Full lifecycle, branching and forgery refusal, and forward and backward key-access tests pass.
- **S4.2. `server/` membership routes, people directory, and admin user actions.**
  - Scope. Persist verified membership head state on `spaces` to eliminate O(N) log replay under row locks, add `POST /spaces/:id/membership`, `POST /spaces/:id/leave`, `DELETE /spaces/:id`, `GET /people`, `POST /me/display-name`, `POST /server/name`, and admin user routes (`make-admin`, `remove-admin`, `disable`, `enable`, `delete`, `restore`) with the 7-day lease, during which a deleted Owner's Spaces are held for Undo.
  - Depends on. S1.5, S2.4, S4.1.
  - Note. Devices judge each record's author by the membership entries numbered below it (S4.1), so `POST /spaces/:id/membership` must number the entry and update `members` and `spaces.key` in one transaction under the Space row lock; a concurrent remove-plus-write test covers it.
  - Done when. Contract tests (`A1`, `A3` to `A16`, `M1` to `M9`, `M13` to `M18`, `M23`, `D1` to `D6`) and concurrency tests pass.
- **S4.3. `app/` membership sync, TOFU pinning, rekeying, lease lock, and refused edits.**
  - Scope. Add TOFU public-key verification, automatic owner rekeys, removed-member local cleanup, 7-day offline lease locking and password unlock, and refused-edit capture (`read-only`, `not-a-member`, `erased`).
  - Depends on. S2.6, S4.2.
  - Done when. Real-server sync integration tests cover every membership transition, rekeying under offline edits (`N12`), lease lock (`D7`), and refused edits (`N13`).
- **S4.4a. `app/` Desktop sharing, roles, and edge-state UI plus multi-user E2E.**
  - Scope. Build Desktop **ShareSpace**, **SpaceMembers**, **LeaveSpace**, **DeleteSpace**, **UnlockSpaces**, strict Reader mode, owner-deleted and deleted-Space banners, and the refused-edits export and discard flow.
  - Depends on. S4.3, S2.8a.
  - Done when. Multi-user Desktop Playwright end-to-end suites pass for sharing, role changes, member removal, ownership handover, lease unlock, and refused-edit export.
- **S4.4b. `app/` Mobile sharing, roles, and edge-state UI plus E2E.**
  - Scope. Adapt **ShareSpace**, **SpaceMembers**, **LeaveSpace**, **DeleteSpace**, **UnlockSpaces**, Reader mode, and edge-state banners for Mobile.
  - Depends on. S2.8b, S4.4a.
  - Done when. Mobile viewport end-to-end suites pass for sharing, role changes, and lease unlock.
- **S4.5a. `app/` Desktop server admin UI plus E2E.**
  - Scope. Build Desktop **ManageServer** inside unified settings (rename server, create and revoke invites, disable, enable, promote, demote, delete, and restore users with undo deadlines).
  - Depends on. S4.2, S4.4a.
  - Done when. Desktop admin Playwright end-to-end tests pass for every admin action plus self-target and last-admin guards.
- **S4.5b. `app/` Mobile server admin UI plus E2E.**
  - Scope. Adapt **ManageServer** for Mobile settings navigation and touch actions.
  - Depends on. S4.4b, S4.5a.
  - Done when. Mobile viewport admin end-to-end tests pass.
- **S4.6.1. `core/`, `server/`, and `app/` signed comment records, sync, and `Bridge.comments`.**
  - Scope. Add the `comment` record kind any Member may author, the comment payload codec and deterministic replay, the Server's Reader comment batches (`N5`, `N8`, `N10`, `N17`), the local `comment_events` store with push and pull, and `Bridge.comments` with Desktop IPC, without changing the Page body.
  - Depends on. S4.3.
  - Done when. Codec, replay, and permission unit tests, Server contract tests, and real-Server integration tests for Reader comments, forged resolves, key rotation, and erasure pass.
- **S4.6a. `app/` Desktop inline Page comments and threads.**
  - Scope. Show each thread's span in the Desktop editor by resolving its anchor, and build comment creation, thread popover, reply, and resolve controls on `Bridge.comments`.
  - Depends on. S3.3a, S4.4a, S4.6.1.
  - Done when. Desktop multi-user comment end-to-end tests pass, a Reader included.
- **S4.6b. `app/` Mobile inline Page comments and threads.**
  - Scope. Adapt comment creation, thread sheets, reply, and resolve controls for Mobile viewports.
  - Depends on. S3.3b, S4.4b, S4.6.1, S4.6a.
  - Done when. Mobile viewport comment end-to-end tests pass.
- **S4.7. `core/`, `server/`, and `app/` real server-side comment erasure (`N19`).**
  - Scope. Bind `thread` and optional `erases` into signed `comment` record headers, make opening `edit` payloads
    self-contained (`anchor`), stamp Server-authoritative `origin` and `createdAt` on edited comments, physically erase
    superseded records by author and whole threads by creator on the Server, and prune superseded local `comment_events`
    rows on every Device.
  - Depends on. S4.6.1.
  - Done when. Codec/replay unit tests, Server contract tests, and real-Server sync tests prove neither Postgres, synced
    Devices, nor newly invited Members retain erased comment wording.

## Slice 5. Version history, Markdown I/O, backups, polish, and packaging

Finish remaining parity features, operational hardening, performance gates, and distribution builds.

- **Release gate: mixed-version Page body schema (DDIA Rule 5).** Before the first public release, freeze the Yjs Block schema S3.3a ships (Block names, attributes, and nesting) and test that an older App opening a Page a newer one wrote keeps every Block it does not know, rather than dropping or rewriting it. Until then, Block schema changes may break pre-release Pages.

### Issues

- **S5.1. `core/`, `server/`, and `app/` version history.**
  - Scope. Implement `thinnedVersions`, server version storage and thinning, client auto-save schedule (2 minutes idle, 10 minutes continuous, page close, app quit), and **VersionHistory** with ProseMirror visual diff and one-click undoable restore.
  - Depends on. S2.8, S4.2.
  - Done when. Property tests for thinning idempotency and end-to-end tests for version diff and restore pass.
- **S5.2. `app/` Markdown import and export plus print and PDF.**
  - Scope. Implement lossless GFM Markdown export and import for a single Page, Folder, or Space with `attachments/` and Obsidian-compatible YAML frontmatter for Page properties. Round-trip inline comments as Obsidian-compatible highlights and footnotes (`==text==[^c1]`), indented reply bullets, and hidden `<!-- jukpo-comment ... -->` metadata tags. Attach multiple footnote markers to shared spans for overlapping comments. Add an export toggle to include open comments, omit resolved threads, or write resolved threads inside a collapsed `> [!note]-` callout. Add print (`Cmd/Ctrl+P`) and `printToPDF` for Letter or A4.
  - Depends on. S3.2, S3.3, S3.7, S4.6.
  - Done when. Markdown round-trip unit tests for YAML frontmatter, inline comments, and overlapping comment spans pass alongside import, export, and print end-to-end suites.
- **S5.3. `server/` and `app/` backups, restore, history recovery, and deploy.**
  - Scope. Implement the nightly backup scheduler with overlap lock and manifest checksums, `back-up` and `restore` CLI commands (with a live-connection guard and `server.history` rotation), cached backup timestamp outside `GET /people` transactions, client post-restore recovery replay, Docker Compose (localhost-bound by default), and Proxmox deploy scripts.
  - Depends on. S4.3, S5.1.
  - Done when. Backup and restore tests, post-restore client replay end-to-end tests, and the CI Docker Compose smoke check pass.
- **S5.4a. `app/` Desktop unified settings, sync status indicator, and polish.**
  - Scope. Build Desktop **Settings** and **AccountSettings** (appearance, accent colors, page width, editor-scoped text size, display name, password change, recovery key rotation, drag-reorderable servers and accounts) and a visible sync and connection status indicator.
  - Depends on. S4.5a.
  - Done when. Desktop settings and account-settings end-to-end suites pass and offline, syncing, and error states display clearly.
- **S5.4b. `app/` Mobile unified settings, sync status indicator, and polish.**
  - Scope. Adapt **Settings**, **AccountSettings**, and the sync and connection status indicator for Mobile.
  - Depends on. S4.5b, S5.4a.
  - Done when. Mobile viewport settings and account-settings end-to-end suites pass.
- **S5.5. Performance budgets and Desktop plus Mobile packaging.**
  - Scope. Port cold-start benchmarks (0 and 5,000 pages) and keystroke save latency benchmarks with explicit pass thresholds, and configure Desktop packaging alongside Capacitor iOS and Android release build pipelines.
  - Depends on. S5.4b.
  - Done when. Benchmarks produce repeatable numbers within budget, and Desktop plus Capacitor iOS and Android artifacts build cleanly.

## Slice 6. Obsidian Bases and sandboxed interactive widgets

Add structured Page queries and views compatible with Obsidian Bases, plus zero-network sandboxed interactive widgets on Desktop and Mobile.

### Decisions locked in

- **Page properties and Obsidian Bases (S3.7, S6.1, and S6.2).** Store structured properties in each Page's `Y.Map("properties")`, update `note_properties` in local SQLite inside the `notes` write transaction, and run the `.base` YAML parser, filter AST, and deterministic formula evaluator in pure TypeScript inside `core/`. See [ADR 0007](adr/0007-page-properties-and-obsidian-bases.md).
- **Sandboxed interactive widgets (S6.3 and S6.4).** Run inline and Attachment-backed HTML, CSS, and JavaScript widgets inside `<iframe sandbox="allow-scripts">` with a zero-network CSP, backed on Desktop by an Electron `webRequest.onBeforeRequest` guard. Gate shared-Space widgets with click-to-run and connect them through a typed `postMessage` bridge. See [ADR 0008](adr/0008-sandboxed-interactive-widgets.md).

### Issues

- **S6.1. `core/` and `app/` Obsidian `.base` parser, filter and formula evaluator, and SQLite query runner.**
  - Scope. Implement the `.base` YAML parser, filter AST, and deterministic formula evaluator (`note.*`, `file.*`, `formula.*`, `this`, no `eval()`) in `core/`, plus the local SQLite query runner over `note_properties` in `app/src/client/`.
  - Depends on. S3.7.
  - Done when. Parser, filter, formula evaluator, and 5,000-Page SQLite query benchmark and unit tests pass.
- **S6.2a. `app/` Desktop Base views, inline `base` blocks, two-way editing, and Markdown and PDF I/O.**
  - Scope. Build Desktop Table, Cards, and List Base views, standalone `.base` items in `SpaceTree`, and inline `base` blocks in Tiptap with `this` host-Page context. Add two-way cell editing through `notes.saveUpdate`, `.base` Markdown import and export, and print and PDF rendering.
  - Depends on. S6.1, S5.2.
  - Done when. Desktop Base view, two-way editing, `this` context, Markdown round-trip, and print and PDF end-to-end tests pass.
- **S6.2b. `app/` Mobile Base views and touch property editing.**
  - Scope. Adapt Table, Cards, and List Base views and touch property editing for Mobile viewports.
  - Depends on. S6.2a.
  - Done when. Mobile viewport Base view and two-way property-editing end-to-end tests pass.
- **S6.3a. `app/` Desktop sandboxed interactive widgets.**
  - Scope. Add inline Tiptap `widget` nodes and Attachment-backed widgets on Desktop using `<iframe sandbox="allow-scripts">`, a zero-network CSP, and an Electron `webRequest.onBeforeRequest` guard. Add the typed `postMessage` host bridge (auto-resize, theme and accent sync, size-capped Yjs state), click-to-run gating with **Stop** and **Reset** controls and a heartbeat watchdog, and Markdown (` ```html-widget ` fenced code blocks), HTML, and PDF export.
  - Depends on. S3.3a, S5.2.
  - Done when. Sandbox isolation, zero-network enforcement, watchdog, click-to-run, and Markdown, HTML, and PDF export end-to-end tests pass on Desktop.
- **S6.3b. `app/` Mobile sandboxed interactive widgets.**
  - Scope. Adapt sandboxed interactive widgets (`iframe`, zero-network CSP, `postMessage` bridge, click-to-run gating, **Stop** and **Reset** controls, and watchdog) for Mobile WebViews.
  - Depends on. S3.3b, S6.3a.
  - Done when. Mobile viewport sandboxed widget end-to-end tests pass.
- **S6.4. `app/` Widget-to-Base read-only data binding.**
  - Scope. Expose live read-only Base query snapshots to widgets over the typed `postMessage` bridge while `connect-src 'none'` prevents exfiltration. Optionally bake a static Base query snapshot into exported standalone `attachments/<name>.html` files.
  - Depends on. S6.2a, S6.3a.
  - Done when. Live Base-to-widget reactivity tests and standalone HTML static-snapshot export tests pass.

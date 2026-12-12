# Capacitor mobile client and shared client engine

We develop Desktop (Electron) and Mobile (Capacitor for iOS and Android) simultaneously inside `app/`, sharing one platform-free client engine (`app/src/client/`) and one responsive Svelte 5 and Tiptap 3 UI (`app/src/renderer/`) behind a single typed `Bridge` contract (`app/src/bridge.ts`). Thin platform shells (`app/src/desktop/` and `app/src/mobile/`) supply only the native adapters: SQLite, secure secret storage, attachment files, HTTP transport, and window or lifecycle hooks.

Because `@capacitor-community/sqlite` is asynchronous across the native bridge while Node's `node:sqlite` is synchronous, `app/src/client/` defines an asynchronous `SqlDriver` port from day one. Wrapping `node:sqlite` in a thin async adapter costs ~20 lines and prevents writing or maintaining two separate storage and sync engines.

## Considered Options

- **Electron-only first, mobile later.** Rejected because binding storage and sync directly to `node:sqlite` and Electron IPC (as in `jukpo-prototype`) would force a full rewrite of the store and sync engine when adding mobile.
- **React Native or Expo.** Rejected because Tiptap and ProseMirror require a WebView anyway and React Native would duplicate the entire UI and state layer.
- **Native Swift and Kotlin clients.** Rejected because maintaining three independent UI, CRDT, and sync codebases would slow parity and increase divergence risk.

## Consequences

- `app/src/client/` has no Node, Electron, Capacitor, DOM, or Svelte imports, enforced by `eslint.config.js` and architectural tests.
- Every vertical slice delivers and tests both desktop and mobile viewports against the real Server, with native iOS and Android builds verified through Capacitor.
- Desktop runs `app/src/client/` inside Electron's main process across preload IPC; mobile runs `app/src/client/` inside the Capacitor WebView over native plugins behind the identical `Bridge` interface.
- **Trade-offs:** Running the shared client engine and WASM `libsodium-wrappers-sumo` (including 64 MiB Argon2id key derivation) inside a mobile WebView increases peak memory pressure on low-RAM phones, adds serialization latency across Capacitor's native bridge for storage/keychain calls, and limits background sync compared to native Swift/Kotlin services. Electron also requires maintaining a preload IPC forwarder and validated main-process handler for every `Bridge` method.

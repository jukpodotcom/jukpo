# Three-package monorepo with a platform-free core

We keep `core/`, `server/`, and `app/` in one npm workspaces repository, and restrict `core/` to pure ES2024 TypeScript with no Node, DOM, Electron, or Svelte dependencies. Encryption envelopes, signature headers, membership replay, and CRDT document rules are one shared contract between the App and the Server; keeping them in one repo lets CI test the real App against the real Server on every pull request while guaranteeing that `core/` runs identically on desktop, server, and future mobile clients.

## Considered Options

- **Separate repositories for client and server.** Rejected because wire-format changes would require lockstep releases and cross-repo integration tests.
- **Allowing Node globals in `core/`.** Rejected because `core/` must run inside the Electron renderer and any future web or mobile client without polyfills.

## Consequences

- `core/tsconfig.json` sets `"lib": ["ES2024"]` and `"types": []`, and `eslint.config.js` forbids Node builtins, platform packages, and dynamic `import()` inside `core/`.
- Pure wire codecs in `core/` stay synchronous using `@scure/base` (`utf8` and `base64`), separate from async `libsodium-wrappers-sumo` calls.
- **Trade-offs:** `core/` cannot use native Node `crypto` on the Server, paying WASM startup and async `sodium.ready` overhead on every runtime. Every workspace also shares one lockfile and CI run, so dependency upgrades affect all three packages together.

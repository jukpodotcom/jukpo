# Sandboxed interactive artifacts

Notes support interactive HTML/CSS/JS widgets on both Desktop and Mobile: small co-editable widgets live as inline Tiptap `artifact` nodes inside Yjs, while larger multi-asset artifacts are backed by Attachments. Every artifact executes inside a double-layer sandbox: `<iframe sandbox="allow-scripts">` (strictly omitting `allow-same-origin`, `allow-top-navigation`, `allow-popups`, and `allow-modals`) paired with a zero-network Content Security Policy (`default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none';`). On Desktop, an Electron main-process `webRequest.onBeforeRequest` guard blocks any outbound request from artifact frames as defense-in-depth.

Artifacts in shared Spaces—or any artifact not last edited by the current User—use a click-to-run trust model by default, with explicit Stop and Reset controls and a heartbeat watchdog to tear down frozen scripts. A small typed `postMessage` host bridge provides height auto-resize, theme and accent synchronization, optional size-capped Yjs-persisted widget state, and optional read-only Base query data binding (safe from exfiltration because `connect-src 'none'` is enforced). Markdown export degrades cleanly: inline artifacts export as fenced `html jukpo-artifact` blocks, Attachment-backed artifacts export as self-contained `attachments/<name>.html` files (optionally baking in a static Base query snapshot) with a marker for lossless Jukpo re-import, and print/PDF renders the mounted snapshot or a fallback card.

## Considered Options

- **Electron `<webview>` or a separate `BrowserWindow` per artifact.** Rejected because `<webview>` and `BrowserWindow` are Desktop-only, incompatible with Capacitor Mobile WebViews, and allocate heavy OS and Chromium processes for each embedded widget.
- **Allowing CDN or external network access inside artifacts.** Rejected because an artifact in a shared Space (especially one bound to read-only Base query data) could exfiltrate decrypted Note data over the network, and external URLs break offline-first Notes.
- **`<iframe sandbox="allow-scripts allow-same-origin">`.** Rejected because combining `allow-scripts` with `allow-same-origin` allows the framed script to remove its own `sandbox` attribute and access the host App's origin, storage, and `Bridge`.

## Consequences

- Artifact frames run with an opaque (`null`) origin and zero network access on both Desktop and Mobile, with Electron's main-process `webRequest.onBeforeRequest` block providing a second enforcement layer on Desktop.
- Click-to-run gating protects Users from untrusted scripts in shared Spaces, while Stop/Reset controls and the heartbeat watchdog bound runaway CPU or infinite loops without crashing the Note editor.
- All host interaction flows through a narrow, validated `postMessage` bridge, keeping Space keys, SQLite, and the App `Bridge` unreachable from artifact code.
- **Trade-offs:** Blocking network access requires artifacts to inline or bundle scripts, styles, and fonts rather than loading from CDNs, increasing inline or Attachment size. Opaque-origin iframes cannot use origin-scoped browser storage (`localStorage`, `IndexedDB`), so persisted widget state must fit inside the size-capped Yjs bridge. Print and PDF output cannot execute live scripts and must render a static snapshot or fallback card.

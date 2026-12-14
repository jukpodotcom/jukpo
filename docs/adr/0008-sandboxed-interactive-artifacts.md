# Sandboxed interactive artifacts

Notes support interactive HTML, CSS, and JavaScript widgets on both Desktop and Mobile. Small co-editable widgets live as inline Tiptap `artifact` nodes inside Yjs, and larger multi-asset artifacts live in Attachments. Each artifact runs inside a double-layer sandbox. The iframe uses `<iframe sandbox="allow-scripts">` and omits `allow-same-origin`, `allow-top-navigation`, `allow-popups`, and `allow-modals`. A Content Security Policy blocks all network traffic with `default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none';`. On Desktop, an Electron main-process `webRequest.onBeforeRequest` guard also blocks every outbound request from artifact frames.

Artifacts in shared Spaces, and any artifact that another User edited last, require a click to run by default. Each widget shows **Stop** and **Reset** controls, and a heartbeat watchdog tears down frozen scripts. A typed `postMessage` host bridge handles height auto-resize, theme and accent sync, optional size-capped Yjs widget state, and optional read-only Base query data. Because `connect-src 'none'` blocks network requests, read-only Base data cannot leave the frame. Markdown export writes inline artifacts as fenced `html jukpo-artifact` blocks and Attachment-backed artifacts as standalone `attachments/<name>.html` files with a Jukpo re-import marker. Standalone HTML exports may include a static Base query snapshot. Print and PDF render the mounted snapshot or a fallback card.

## Considered options

- **Electron `<webview>` or a separate `BrowserWindow` per artifact.** Rejected because `<webview>` and `BrowserWindow` work only on Desktop, do not run in Capacitor Mobile WebViews, and allocate heavy OS and Chromium processes per widget.
- **CDN or external network access inside artifacts.** Rejected because an artifact in a shared Space could exfiltrate decrypted Note or Base data over the network. External URLs also break offline Notes.
- **`<iframe sandbox="allow-scripts allow-same-origin">`.** Rejected because combining `allow-scripts` with `allow-same-origin` lets framed scripts remove their own `sandbox` attribute and reach the host App's origin, storage, and `Bridge`.

## Consequences

- Artifact frames run with an opaque `null` origin and zero network access on both Desktop and Mobile. On Desktop, Electron's main-process `webRequest.onBeforeRequest` guard enforces the same block a second time.
- Click-to-run gating protects Users from untrusted scripts in shared Spaces. **Stop** and **Reset** controls and the heartbeat watchdog stop runaway CPU loops without crashing the Note editor.
- All host interaction flows through a narrow, validated `postMessage` bridge, so Space keys, SQLite, and the App `Bridge` stay unreachable from artifact code.
- **Trade-offs.** Blocking network access means artifacts must inline or bundle their scripts, styles, and fonts instead of loading from CDNs, which increases inline or Attachment size. Opaque-origin iframes cannot use `localStorage` or `IndexedDB`, so persisted widget state must fit inside the size-capped Yjs bridge. Print and PDF output cannot run live scripts and must render a static snapshot or a fallback card.

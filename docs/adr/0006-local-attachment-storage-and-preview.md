# Local attachment files, a separate file lane, and isolated previews

The App keeps each Attachment's decrypted bytes as a file behind the `AttachmentStore` port: `userData/attachments/<space>/<attachment>` on Desktop and Capacitor Filesystem `Directory.Data/attachments/<space>/<attachment>` on Mobile (IndexedDB-backed on the web platform). SQLite holds only metadata in `attachments` and the Note references in `note_attachments`. Uploads run eagerly in their own `fileLane` queue, apart from the Note outbox, and downloads happen only when something asks for an Attachment's bytes.

## Considered Options

- **BLOBs inside `jukpo.sqlite`.** Rejected because 50 MB values bloat the database file and its backups, every read copies the whole value through the async `SqlDriver` bridge, and SQLite cannot stream byte ranges for media seeking.
- **Eager downloads during `pullSpace`.** Rejected because one media-heavy Space would hold up Note text sync for every Device and fill phones with files nobody opens.
- **Electron's built-in PDF viewer for thumbnails.** Rejected because capturing it needs a visible window or plugins enabled, and macOS-only `createThumbnailFromPath` leaves Linux and Windows without previews.

## Consequences

- Bytes are written (fsynced and renamed into place on Desktop) before their SQLite row commits, so a crash leaves at worst an orphan file, never a row without bytes. A `pending-upload` row whose bytes vanished outside the App is dropped; a `ready` row whose bytes vanished downloads again.
- `pullSpace` records each `attachment-stub` as `remote` without bytes. `fileLane.ensureDownloaded` fetches, verifies, and decrypts before writing anything, retrying once after pulling the Space when the record names an unknown key or writer, and shares one download among concurrent callers.
- An upload reuses its record ID, but re-sealing changes its signature, so the Server refuses a retry after a filed first try (`F3`). The stub of the App's own record ID in the Space log marks the upload done, so a lost answer heals on the next pull. An `old-key` refusal pulls the Space and retries once.
- `note_attachments` has no foreign key to `attachments`, because a Note can name an Attachment before its stub arrives; it cascades with its Note row, so reference counts and unreferenced lists come from one indexed table.
- Desktop serves bytes to the main window only through `jukpo-file://`, with a MIME type from the passive allowlist (anything else is `application/octet-stream`), `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, byte ranges, and a Space access check. Desktop and Mobile hand a file to the operating system only when its final extension is on the document and media allowlist; any other type is never opened, and the App offers Save As.
- Desktop renders a PDF's first page with pdf.js in a hidden, sandboxed `BrowserWindow` on its own in-memory session that can load nothing outside its bundled page, one render at a time with a timeout, and caches the PNG under `userData/attachments/.thumbs/`. Mobile renders no thumbnails.
- **Trade-offs:** Two stores can drift: deleting files by hand or restoring `jukpo.sqlite` alone leaves rows to re-download or files to sweep, and no sweeper for orphan files or stale thumbnails exists yet. pdf.js adds about 2.8 MB to the Desktop bundle. Mobile reads and writes go through base64 across the Capacitor bridge, so a 50 MB Attachment briefly needs several times its size in WebView memory, and native Mobile has no file-opener plugin yet, so opening relies on the WebView.

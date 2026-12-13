# Server attachment bytes on a disk volume, metadata in Postgres

The Server stores each Attachment's sealed bytes as a file at `<ATTACHMENTS_DIR>/<space>/<attachment>` on a mounted volume and keeps its record header, size, and SHA-256 hash in Postgres (`records` and `attachments`). Postgres stays the single source of truth for which Attachments exist; the volume holds only bytes that Postgres points at, plus orphans the sweeper removes.

## Considered Options

- **Postgres `bytea` (prototype rule `F4`).** Rejected because 50 MB values go through TOAST, a full copy in Server memory per query, and every logical backup, so media-heavy Spaces bloat the database and its backups.
- **Object storage (S3-compatible).** Rejected for now because self-hosters would need a second service and credentials; the `AttachmentBlobStore` interface keeps this open.

## Consequences

- Uploads stream to `.tmp/` while counting bytes, so a body over 50 MB stops and is deleted without buffering. The signature is checked before any row or final file exists.
- The two stores are written in one order: the blob is renamed into place while the upload holds the Space row lock, then the `records` and `attachments` rows commit in the same transaction. A failure inside the transaction deletes the placed blob; a crash or unknown commit outcome leaves an orphan instead of a row without bytes.
- The sweeper deletes `.tmp/` files and blobs untouched for 5 minutes only when no `attachments` row claims them, checking under the same Space row lock so it can never race a commit.
- **Trade-offs:** Backups must include `ATTACHMENTS_DIR` alongside the database dump, and restoring one without the other leaves downloads that return `404` or orphans that the sweeper removes. Signature verification still reads the whole sealed body into memory once, because Ed25519 signs the full message.

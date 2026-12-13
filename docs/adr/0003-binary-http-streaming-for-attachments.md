# Raw binary HTTP streaming for attachments

Attachments up to 50 MB upload and download as raw `application/octet-stream` bodies with signed metadata in HTTP headers, instead of base64-encoded strings inside JSON payloads. In `jukpo-prototype`, base64-in-JSON inflated 50 MB attachments to ~67 MB JSON strings parsed into V8 heap before decoding, creating unnecessary memory pressure on both the App and the Server.

## Considered Options

- **Base64 inside JSON (prototype approach).** Rejected because of the 33% wire overhead and full-payload string allocation in V8.
- **Multipart form data.** Rejected because each attachment upload carries a single encrypted blob plus fixed signed header fields, which map cleanly to HTTP headers and a raw binary stream without multipart boundary parsing.

## Consequences

- Server attachment routes (`PUT` and `GET /spaces/:id/attachments/:attachment`) stream raw ciphertext and verify the signed header before accepting bytes.
- Where the Server persists those encrypted bytes (Postgres `bytea` versus a mounted disk volume) stays decoupled from the wire protocol; `S3.1` chose a mounted disk volume ([ADR 0005](0005-server-attachment-disk-storage.md)).
- **Trade-offs:** Reverse proxies can reject or strip custom or oversized headers, so signed metadata headers must stay compact and documented; interrupted binary streams require explicit temporary-upload cleanup and full-payload integrity verification before committing an attachment.

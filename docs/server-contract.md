# Server contract

This reference specifies what the Jukpo Server must accept and what it must refuse. For design context, see [Architecture](architecture.md). For domain terms, see [Glossary](glossary.md).

Rules are added to this contract in the slice that implements and tests them, so every rule listed here is enforced by the live Server test suite.

## Conventions

- Each rule has a stable ID, such as `U3`. Removed rules leave a gap.
- Capitalized terms such as Member and Lease follow [Glossary](glossary.md).
- Inline `code` is the error code or state returned by the Server. Braced names such as `{token}` stand for runtime values.
- "Refuses" means the Server makes no state change and returns an error.
- The Lease is 7 days, counted from the named event.

## Servers and setup

- **S1** Every request except the health check names the App's protocol version in `Jukpo-Protocol` (starting at `PROTOCOL_VERSION = 1`). The Server refuses a mismatch with `protocol-missing`, `app-too-old`, or `server-too-old`.
- **S2** `GET /health` needs no login and no protocol header, and reports whether the Server and Postgres are reachable (`200` or `503`).
- **S11** The Server parses and validates CLI subcommands before opening Postgres, runs database migrations under an advisory lock on startup, and refuses to start against a schema from a newer Server.

## Planned sections by slice

- **Slice 1.** Servers and setup (`S`), encryption and auth boundary (`E`), users and sessions (`U`), and invites (`I`).
- **Slice 2.** Spaces (`M1` to `M4`, `M20`, `M21`) and single-user notes and sync (`N1` to `N7`, `N14` to `N18`).
- **Slice 3.** Attachments (`F`) and trash and permanent erasure (`N8`, `N10`).
- **Slice 4.** Full membership and roles (`M`), admins and deletion leases (`A`), deleted spaces (`D`), and refused edits (`N12`, `N13`).
- **Slice 5.** Version history (`N9`, `N11`) and backups and restore (`S13`, `S14`).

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
- **S4** Without logging in, anyone can check whether the Server is set up and read its Server name (`GET /server`).
- **S5** A new Server prints a one-time Setup code of 8 letters and numbers, such as `7Q4K-M2XD`. The Server ignores case, dashes, and spaces when checking it.
- **S6** Setup (`POST /setup`) takes the Setup code, Server name, and first User in one step, makes that User an Admin, and consumes the Setup code atomically.
- **S7** Until setup completes, the Server has no Users and refuses logins, recovery, and salt lookups.
- **S8** The Server name is never blank after trimming.
- **S9** The Server returns its current name on setup, join, login, and reset.
- **S10** If no Admin can log in, `admin-invite <http(s)-url>` prints a single-use Invite link that creates an Admin. It expires after 7 days and has no creator, so `I9` does not apply.
- **S11** The Server parses and validates CLI subcommands before opening Postgres, runs database migrations under an advisory lock on startup, and refuses to start against a schema from a newer Server.
- **S12** Setup or `POST /setup/check` with an invalid Setup code fails with `wrong-setup-code`.

## Encryption and auth boundary

- **E3** The Server never receives a Password or Recovery key. It receives a derived 32-byte proof from the Device and stores only a SHA-256 hash of that proof.
- **E4** Each User has a random 16-byte salt, returned by `GET /users/{username}/salt` so a Device can derive the proof.
- **E5** The Server stores a User's private keys wrapped under a key that never leaves their Devices.
- **E7** The Server stores each User's 32-byte X25519 encryption and Ed25519 signing public keys.

## Users and sessions

- **U1** A username is 2 to 32 lowercase ASCII letters, digits, `-`, or `_`, starting with a letter.
- **U2** A username is unique on its Server and never changes.
- **U4** Username availability (`GET /invites/{token}/usernames/{username}`) is `free`, `taken`, or `held` (with the release date).
- **U5** A Display name is optional and trimmed.
- **U8** Logging in with an unknown or deleted username fails with `unknown-user`.
- **U9** Logging in with the wrong Password fails with `wrong-password`.
- **U10** Logging in as a disabled User fails with `disabled`. The Server checks the Password first so only someone who knows it learns the User is disabled.
- **U11** A successful login returns the User's Display name, Server name, role, and wrapped keys.
- **U12** Changing a Password (`POST /me/password`) requires proof of the current Password and keeps all of the User's Devices logged in.
- **U14** Resetting a Password with the Recovery key (`POST /reset`) sets the new Password and logs the Device in. The Recovery key continues to work afterward.
- **U15** A Password reset replaces the login proof and wrapped keys in one transaction.
- **U16** Resetting or recovering with the wrong Recovery key fails with `wrong-key`.
- **U17** Recovering or resetting a disabled User fails with `disabled` only after a valid Recovery key.
- **U18** Creating a new Recovery key (`POST /me/recovery-key`) requires the Password and replaces the old key atomically; the old key stops working immediately.
- **U19** The Server records when each Recovery key was created.
- **U20** Logging out (`POST /logout`) ends that Device's session idempotently.
- **U22** After 5 failed logins and Recovery key resets combined for one username within 15 minutes, the Server enforces an exponential wait doubling from 2 seconds up to 60 seconds, returning `too-many-tries` with `retryAfter`.
- **U23** Salt lookups (`GET /users/{username}/salt`), Setup code attempts, Invite lookups, and unknown-user probes on `/login`, `/recovery`, and `/reset` are rate-limited per client network address (20 wrong tries in 15 minutes, then the same wait schedule; IPv6 `/64` counts as one network), honoring `TRUSTED_PROXIES` right-to-left.

## Admins and deletion leases

- **A14** When a deleted User's 7-day Lease expires, a periodic background sweeper erases the User record and prunes expired rate-limit entries. If a new User claims the username before the sweeper ticks, `POST /join` reclaims it atomically and assigns a new User ID.

## Invites

- **I1** An Invite lets one person create one non-Admin User, unless created by `admin-invite` (`S10`).
- **I2** An Invite expires 7 days after creation.
- **I3** An Invite token contains only URL-safe characters (`A`–`Z`, `a`–`z`, `0`–`9`, `-`, `_`).
- **I4** Without logging in, `GET /invites/{token}` returns the Server name and the inviter's current Display name.
- **I5** An Invite state is `open`, `expired`, `used`, or `revoked`. Used and revoked Invites remain stored so lookups explain why they failed.
- **I6** Invite lookup returns the inviter's Display name alongside `expired`, `used`, or `revoked`.
- **I7** `POST /join` with an open Invite and a free username creates the User and marks the Invite `used` in one transaction (`FOR UPDATE OF invites`).
- **I9** An Invite works only while its creator remains an enabled, non-deleted Admin. Otherwise lookups return `revoked` and joins fail with `closed-invite`.
- **I10** Invite lookups and joins are rate-limited per client network address under `U23`.

## Planned sections by slice

- **Slice 2.** Spaces (`M1` to `M4`, `M20`, `M21`) and single-user notes and sync (`N1` to `N7`, `N14` to `N18`).
- **Slice 3.** Attachments (`F`) and trash and permanent erasure (`N8`, `N10`).
- **Slice 4.** Full membership and roles (`M`), admins and deletion leases (`A`), deleted spaces (`D`), and refused edits (`N12`, `N13`).
- **Slice 5.** Version history (`N9`, `N11`) and backups and restore (`S13`, `S14`).

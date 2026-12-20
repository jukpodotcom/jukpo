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

- **S1** Every request except the health check names the App's protocol version in `Jukpo-Protocol`
  (currently `PROTOCOL_VERSION = 4`). The Server refuses a mismatch with `protocol-missing`,
  `app-too-old`, or `server-too-old`.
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
- **E8** The author of every record signs it, and the Server verifies and stores the signature with the record.
- **E10** The App and the Server share one record and membership format in `core/`. The Server stores and relays each record verbatim.
- **E11** Each Device pins a User's public keys by User ID the first time it sees them and refuses different keys for that ID. A User's keys never change across Password changes, resets, or Undo (`U15`, `A11`), and a username taken again after a Lease gets a new User ID (`A14`). When the Owner's Device rotates a Space key, it removes any Member whose keys it does not know.
- **E12** The signed header of every record names its Space, document (`tree`, `name`, or a Page UUID), record ID, key number, author, and the last Space record number the Device had read (`read`). The Server refuses fresh records with `read >= number`.

## Users and sessions

- **U1** A username is 2 to 32 lowercase ASCII letters, digits, `-`, or `_`, starting with a letter.
- **U2** A username is unique on its Server and never changes.
- **U4** Username availability (`GET /invites/{token}/usernames/{username}`) is `free`, `taken`, or `held` (with the release date).
- **U5** A Display name is optional and trimmed. A User changes their own at any time (`POST /me/display-name`). No text in a request body may hold NUL; the Server refuses it with `bad-request`.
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
- **U20** Logging out (`POST /logout`) ends that Device's session idempotently and closes its open `GET /events` stream.
- **U21** Any signed-in User can list the Users not deleted on their Server (`GET /people`), with their Display names and public keys, for sharing. Only Admins see disabled Users.
- **U22** After 5 failed logins and Recovery key resets combined for one username within 15 minutes, the Server enforces an exponential wait doubling from 2 seconds up to 60 seconds, returning `too-many-tries` with `retryAfter`.
- **U23** Salt lookups (`GET /users/{username}/salt`), Setup code attempts, Invite lookups, and unknown-user probes on `/login`, `/recovery`, and `/reset` are rate-limited per client network address (20 wrong tries in 15 minutes, then the same wait schedule; IPv6 `/64` counts as one network), honoring `TRUSTED_PROXIES` right-to-left.

## Admins and deletion leases

- **A1** Only Admins can rename the Server (`POST /server/name`), create and revoke Invites, and make, remove, disable, enable, delete, and restore Users (`POST /users/{username}/{change}`). Anyone else is refused with `not-admin`. Each change answers with `GET /people`'s view.
- **A2** No Admin can read another User's Pages or reset their Password.
- **A3** The Server refuses an Admin's change to their own User with `own-user`.
- **A4** Changes to Users and to the Server's name take turns under a lock on the server row and read the acting Admin after taking it, so the Server always keeps at least one enabled Admin.
- **A5** A disabled User is omitted from non-Admins' `GET /people` and cannot be granted (`M7`). They stay a Member and Owner of their Spaces, which keep working for other Members.
- **A6** Deleting a User keeps their record (ID, keys, role, disabled state, and Display name) for one Lease, counted from the deletion.
- **A7** During the Lease, the Server holds the deleted User's username (`U4`), treats them as unknown on login and reset (`U8`), and refuses to grant them Spaces (`M7`).
- **A8** Deleting a User takes them out of every Space at once: each Space they own is held for the Lease (`D4`), and they lose every other one as `removed`.
- **A9** The Server refuses new Spaces from a deleted User.
- **A10** A deleted User's Devices stay logged in during the Lease. `GET /spaces` and `GET /people` answer them with the undo deadline, and every other request is refused with `deleted`.
- **A11** Within the Lease, an Admin can undo the deletion (`restore`), bringing back the same User record and keys and letting everyone each held Space took out back in, except Users deleted since (`D4`). After the Lease, the Server refuses Undo with `unknown-user`.
- **A12** Undo does not reverse ownership handovers or re-add the User to shared Spaces they did not own.
- **A13** While a Space is held, the Server keeps its records and log untouched and lets nobody in, refusing every read, write, and membership change with `not-a-member`.
- **A14** When a deleted User's 7-day Lease expires, a periodic background sweeper erases the User record, deletes every Space still held for them (`D4`), and prunes expired rate-limit entries. If a new User claims the username before the sweeper ticks, `POST /join` reclaims it atomically and assigns a new User ID.
- **A15** `GET /people` lists deleted Users still within their Lease, with their undo deadlines, to Admins only.
- **A16** The Server refuses every request from a disabled User's Devices with `disabled`, and disabling or deleting a User closes their open `GET /events` streams.

## Invites

- **I1** An Invite lets one person create one non-Admin User, unless created by `admin-invite` (`S10`).
- **I2** An Invite expires 7 days after creation.
- **I3** An Invite token contains only URL-safe characters (`A`–`Z`, `a`–`z`, `0`–`9`, `-`, `_`).
- **I4** Without logging in, `GET /invites/{token}` returns the Server name and the inviter's current Display name.
- **I5** An Invite state is `open`, `expired`, `used`, or `revoked`. Used and revoked Invites remain stored so lookups explain why they failed.
- **I6** Invite lookup returns the inviter's Display name alongside `expired`, `used`, or `revoked`.
- **I7** `POST /join` with an open Invite and a free username creates the User and marks the Invite `used` in one transaction (`FOR UPDATE OF invites`).
- **I8** `GET /people` lists each Admin the open Invites they can still hand out, oldest first, with the token, expiry, and the creator's current Display name. Non-Admins see none, and `admin-invite` links (`S10`) are never listed.
- **I9** An Invite works only while its creator remains an enabled, non-deleted Admin. Otherwise lookups return `revoked` and joins fail with `closed-invite`.
- **I10** Invite lookups and joins are rate-limited per client network address under `U23`.

## Spaces and single-user records

- **M1** A Space belongs to one Server and has one key, one history, one Owner, and one membership log.
- **M2** Any non-deleted User can create a Space (`PUT /spaces/{id}`) at any time. Resending the opening entry of a Space the sender already belongs to is idempotent (`204`), a different one fails with `outdated`, and claiming another User's Space fails with `not-a-member`.
- **M3** The User who creates a Space signs its opening membership entry naming themselves Owner with their Server-held public keys.
- **M4** `GET /spaces` lists the Spaces in which the User is a current Member, along with `serverName`, `history`, the IDs of the Users the Server lets in, the Spaces the User lost (`D6`), and `deletedUntil` (for deleted Users within their Lease, per `A10`).
- **M5** Only a Space's Owner sends its membership changes (`POST /spaces/{id}/membership`) and deletes it. The Server refuses anyone else in the Space with `not-owner`, and anyone outside it with `not-a-member`.
- **M6** A Member role is Editor or Reader. The Server lets in at most one Owner per Space.
- **M7** An Owner can grant only Users the Server has, neither deleted nor disabled, under the username and public keys it holds for them; the Server refuses any other grant with `unknown-user`. It refuses role changes and hand-overs naming someone it no longer lets in with `outdated`.
- **M8** The Server checks each entry against the Space's stored membership head with the shared rules in `core/` (signature, signer, hash chain, keys), numbers it in the Space log (`N15`), and refuses an entry that does not follow the head with `outdated` and any other invalid entry with `bad-request`.
- **M9** `POST /spaces/{id}/membership` takes a batch of entries, numbered all or none. An entry the log already holds answers with its number, so a Device can resend a batch safely.
- **M10** Folders live inside a Space's encrypted tree, so they have no Members, keys, or access of their own; sharing and permissions apply to a whole Space.
- **M11** Every Member, including Readers, sees the Space's member list with roles and current Display names: their Device replays the membership log for the roles and reads Display names from `GET /people` (`U21`).
- **M12** Membership additions, role changes, and removals reach affected Devices without a reload, through the Space event with `members: true` (`N18`, `D6`).
- **M13** Removing any Member, including an outgoing Owner, rotates the Space key (`N12`). When a Member leaves or is deleted, the Server lets them in no more at once, and the Owner's Device writes their removal and the new key on its next sync, as it does when the log owes a rotation (`rekeyOwed`).
- **M14** The Server refuses writes from removed Users and stops serving them the Space's records (`not-a-member`). Their Devices delete the Space on the next sync, after offering to export refused edits (`N13`).
- **M15** Any non-Owner Member can leave a Space (`POST /spaces/{id}/leave`). Only the Owner can grant them again.
- **M16** An Owner leaves only by handing the Space to a current Member in one signed entry, which takes the old Owner out.
- **M17** Only the Owner's own hand-over (`M16`) passes a Space on; deleting the Owner passes it to nobody (`D4`).
- **M18** A Space whose only Member is its Owner cannot be left, only deleted. The Server refuses an Owner's leave request with `bad-request`.
- **M19** A Space's Look travels encrypted with its name and is withheld from former Members.
- **M20** When an Account has no writable Space, its Device creates a Personal Space. Two Devices of one User converge on the same Personal Space (`M21`). A Device opens none while the User's Space is held for them (`D4`), so Undo finds it again.
- **M21** `POST /personal` locks the User row (`FOR UPDATE`), keeps the sent Space and initial records (which must include `name`) only if the User has no writable Space (`owner` or `editor`), and otherwise discards the request and returns the oldest existing writable Space.
- **M22** When a grant fails because the target User was deleted (`M7`), the App refreshes the member list, reports the missing User, and saves the remaining changes.
- **M23** A Space the Server lets anyone into always lets its Owner in, so no Space is ever left without one.
- **N1** Spaces sync whole via `GET /spaces/{id}/records?after={n}` in a repeatable-read snapshot, returning membership entries after `after` and up to 500 records or 4 MB of sealed payload per page (always returning at least one record so large records make progress).
- **N2** The Server orders each Space's encrypted changes and relays them to Members' Devices.
- **N4** The Server accepts offline edits on the next sync if the User still has write access (`N5`, `N12`).
- **N5** Only the Owner and Editors can write (`POST /spaces/{id}/records`), except that any Member may post a batch holding only `comment` records (each at most 128 KiB sealed; larger `comment` records are refused with `bad-request`). The Server refuses any other batch from a Reader, an empty one included, with `read-only`, and writes from non-Members with `not-a-member`. `POST /personal` refuses `comment` records with `bad-request`. Devices hold every record to the same rule, judging its author's role by the membership entries numbered below it. Because the Server cannot read encrypted Space trees, it cannot check whether a `comment` document UUID names a live Page; Devices drop confirmed comments for unknown Pages once caught up and ignore corrupted or oversized `comment` records, and Owners remove abusive Members (`M13`).
- **N6** The Server keeps each Space's history and is the authority for record order.
- **N8** Permanent erasure (`POST /spaces/{id}/erase`) takes `{ read, tree, notes, attachments }`. Only the Owner and
  Editors can erase (`read-only`, `not-a-member`). Under the Space row lock, the Server requires `tree` to be a signed
  `tree` record at the Space's current key (`old-key`) with `tree.read === read` and `read === latest` (refusing
  `read < latest` with `outdated` and `read > latest` with `bad-request`), numbers `tree`, records each Page ID in
  `erased_notes`, deletes all `records`, `comment_threads`, `comment_authors`, and `record_ids` for those Pages (their
  `comment` and `version` records included) and all `attachment` records (and stored bytes) for the listed unreferenced
  Attachments, and announces the Space update. Resending an already-numbered `tree` record with matching ID and signature returns its
  original number idempotently (`N16`). An Attachment uploaded by another Device after the erase and referenced only by
  an already-erased Page stays on the Server (F6 does not remove committed Attachments).
- **N9** A `version` record keeps one Version of a Page: its document is the Page ID, its signed header carries
  `saved` (when the Device saved it, in ms since the epoch), and its sealed payload holds the Page's title, Blocks, and
  properties, at most 4 MiB sealed (larger ones are refused with `bad-request`). Only the Owner and Editors file
  Versions (`N5`), so a Reader's batch holding one is refused with `read-only`, and `POST /personal` refuses them with
  `bad-request`. `GET /spaces/{id}/records` returns each Version with its `saved` time.
- **N10** Once a Page ID is recorded in `erased_notes`, the Server refuses any fresh record for that Page, `comment`
  and `version` records included, on `POST /spaces/{id}/records` with `erased` (`410`).
- **N11** When a batch files a fresh `version` record, the Server thins that Page's Versions under the Space row lock
  with `thinnedVersions` from `core/` at the filing time: it keeps every Version saved or filed in the last 24 hours (or
  later), then the newest of each UTC day for 30 days, then the newest of each 7-day bucket, judging each bucket across
  all of the Page's Versions so the newest always stays. If every fresh Version in the batch is already superseded, only
  those fresh rows are deleted so existing Versions stay untouched across all Devices. Dropped IDs stay in `record_ids`,
  so a resend answers its original number (`N16`) without filing it again. Devices thin their confirmed copies by the
  same rule, and keep unsent local Versions across `N13` reverts until they are sent, their Page is erased, or their
  Account leaves the Device.
- **N12** The Server refuses fresh records encrypted under a Space key other than the Space's current key with `old-key`. Devices keep unsent outbox entries unencrypted and re-encrypt them under the new key on retry, so a key rotation loses no offline edits from remaining Members.
- **N13** When the Server refuses offline edits because the User became a Reader (`N5`), lost the Space (`M14`), or edited an erased Page (`N10`), with `read-only`, `not-a-member`, or `erased`, the App lists the unsaved Pages and offers to export them. It then drops the refused edits and reverts to the Server's state.
- **N14** Devices generate random UUID v4 IDs for Spaces, Pages, and records. Record IDs are globally unique across Spaces and kinds.
- **N15** The Server numbers each Space's membership entries and records in one sequence `1`, `2`, `3`, and so on without gaps under a lock on the Space row (`FOR UPDATE OF spaces`), and serves pages in order after `after`.
- **N16** Resending an already-numbered record ID returns its original number idempotently (even after a key rotation).
- **N17** When a document's `change` records since its last `checkpoint` weigh more than that checkpoint and more than
  16 KB on the wire, `POST /spaces/{id}/records` returns that document ID in `checkpoints` to the batch carrying its
  latest change. When a `checkpoint` record arrives, the Server deletes that document's `change` and `checkpoint`
  records at or below the checkpoint's `read` number, keeping its `comment` and `version` records, which no checkpoint
  covers.
- **N18** While running, the App holds an open `GET /events` (`application/x-ndjson`) stream. The Server fans out content-free `{ space, latest }` lines via transactional Postgres `LISTEN`/`NOTIFY` only to connected Members of that Space, and to Users a membership change just took out (`D6`), emits a blank heartbeat line every 25 seconds, isolates transient delivery errors per stream, ends streams on `LISTEN` reconnect so Devices resync, and drains open streams cleanly on `SIGTERM`.
- **N19** Every `comment` record binds an opaque thread UUID (`thread`) and an optional `erases` directive (`"thread"`,
  a comment UUID for edits, or `"delete:<uuid>"` for reply deletes) into its signed header and AEAD associated data; a
  thread's opening `create` record uses `id === thread`. Under the Space row lock, the Server records each thread's
  `(document, creator_id, deleted)` in `comment_threads` and each comment slot's
  `(document, thread_id, author_id, origin, created_at, deleted)` in `comment_authors`. Only an opening-slot record
  (`id === thread` with no `erases`, an opening edit `erases === thread`, or a thread delete `erases === "thread"`) may
  start a new thread; any other record for an unknown thread, cross-Page reuse, non-author edits/deletes,
  `delete:<threadId>`, and non-creator `erases: "thread"` are refused with `bad-request`. On a slot edit
  (`erases: "<uuid>"`), the Server stamps the slot's original `origin` and `created_at` on the record and physically
  deletes prior `comment` records for that slot authored by the sender; if the slot is already marked `deleted`, or if
  a late slot original (with no `erases`) arrives after an edit already established that slot, the Server numbers it in
  `record_ids` without storing its ciphertext. On a reply delete (`erases: "delete:<uuid>"`), the Server marks the slot
  `deleted = true` and physically deletes prior records for that slot. On a thread delete (`erases: "thread"`), the
  Server marks `comment_threads.deleted = true` and physically deletes every prior `comment` record in that thread,
  leaving only the content-free delete tombstone; late offline records for a deleted thread are numbered idempotently in
  `record_ids` without storing their ciphertext. Global ID reservation in `record_ids` enforces `N14` across all filing
  paths and lets `N16` retries of erased comments and checkpoint-compacted records return their original log numbers
  without resurrecting erased wording; `POST /spaces/{id}/erase` (`N8`) clears `comment_threads`, `comment_authors`, and
  `record_ids` for erased Pages so subsequent retries hit `N10` (`erased`). Once a thread's original `create` is erased,
  Devices rely on the Server for creator checks on `erases: "thread"` tombstones, just as they rely on the Server for
  record numbering (`N6`) and erasure enforcement.

## Deleted Spaces

- **D1** Only the current Owner can delete a Space (`DELETE /spaces/{id}`). The Server drops its records and log, and every Member loses access.
- **D2** Deleting a Space is permanent.
- **D3** A deleted Space's ID is never reused (`N14`); opening it again is refused with `not-a-member`.
- **D4** When an Admin deletes an Owner, the Server holds each Space they own: everyone in it, the Owner included, loses it as `owner-deleted` (`A13`). Undo within the Lease lets them back in (`A11`); otherwise the Space is deleted when the Lease ends, and its Members' reason becomes `deleted`. A Member deleted while it was held loses it as `removed` instead, so no Undo lets them back (`A12`).
- **D5** The Server refuses leave or delete requests for a Space already deleted with `not-a-member`.
- **D6** `GET /spaces` lists every Space the User lost and why: `removed`, `left`, `handed-over`, `deleted`, or `owner-deleted`. Each loss also reaches their connected Devices as a Space event with `members: true`, except a deleted User's, whose streams end (`A16`). A Device removes a Space lost as `removed`, `left`, `handed-over`, or `deleted` (`M14`), and keeps one lost as `owner-deleted` read-only until Undo lets its User back in or the loss becomes `deleted`.
- **D7** A Device that has not synced for one Lease, counted from its last `GET /spaces`, locks every shared Space behind a local Password check that needs no Server. Personal Spaces, whose only Member is their Owner, never lock. Each sync resets the Lease, and Devices delete a Space only when a sync confirms its loss (`D6`). A Space shared by two Accounts on one Device stays open while either Account is synced or unlocked. A deleted User's Device still receives their `GET /spaces` list (`A10`), so their held Spaces do not lock while it syncs.

## Attachments

- **F1** `PUT /spaces/{id}/attachments/{attachment}` takes the sealed Attachment as a raw `application/octet-stream` body, with its record ID, key number, `read`, and signature in `Jukpo-Record-Id`, `Jukpo-Key`, `Jukpo-Read`, and `Jukpo-Signature`. The Server refuses the upload with `bad-request` unless the sender signed that header, the path's Space and Attachment IDs, and every body byte (`E8`, `E12`).
- **F2** The Server refuses a sealed body over 50 MB with `too-large`, before reading it when `Content-Length` says so and as soon as the count passes 50 MB otherwise, and keeps no bytes from a refused upload.
- **F3** Only the Owner and Editors can upload (`read-only`, `not-a-member`, `old-key` as in `N5` and `N12`). The Server numbers the Attachment in the Space log under `N15`, returns `{ number, at }`, resends that answer for a repeated record ID (`N16`), and refuses a second record for the same Attachment ID with `bad-request`.
- **F4** `GET /spaces/{id}/records` lists an Attachment as an `attachment-stub` in log order, carrying its signed header but not its bytes, so Attachments never count toward the 4 MB page budget (`N1`).
- **F5** Any Member can download an Attachment (`GET /spaces/{id}/attachments/{attachment}`) as a raw `application/octet-stream` body with its `Content-Length` and signed header in `Jukpo-Record-Id`, `Jukpo-Key`, `Jukpo-Author`, `Jukpo-Read`, `Jukpo-Number`, `Jukpo-At`, and `Jukpo-Signature`. Non-Members get `not-a-member`, and an unknown Attachment gets `404`.
- **F6** A periodic sweeper deletes temporary upload files and stored Attachment bytes untouched for 5 minutes that no committed Attachment claims, and never deletes the bytes of a committed Attachment.

## Planned sections by slice

- **Slice 5.** Backups and restore (`S13`, `S14`).

# Server contract

This reference specifies what the Jukpo Server must accept and what it must refuse. For design context, see [Architecture](architecture.md). For domain terms, see [Glossary](glossary.md).

## Conventions

- Each rule has a stable ID, such as `U3`. Removed rules leave a gap.
- Capitalized terms such as Member and Lease follow [Glossary](glossary.md).
- Inline `code` is the error code or state returned by the Server. Braced names such as `{token}` stand for runtime values.
- "Refuses" means the Server makes no state change and returns an error.
- The Lease is 7 days, counted from the named event.

## Servers and setup

- **S1** Every request except the health check names the App's protocol version (starting at `PROTOCOL_VERSION = 1`). The Server refuses a mismatch with `protocol-missing`, `app-too-old`, or `server-too-old`.
- **S2** The health check needs no login and reports whether the Server and its database are reachable.
- **S3** Devices connect over HTTPS. Only a Server on the same computer may use plain HTTP. The App refuses any other address.
- **S4** Without logging in, anyone can check whether the Server is set up and read its Server name.
- **S5** A new Server prints a one-time Setup code of 8 letters and numbers, such as `7Q4K-M2XD`. The Server ignores case, dashes, and spaces when checking it.
- **S6** Setup takes the Setup code, Server name, and first User in one step, makes that User an Admin, and consumes the Setup code.
- **S7** Until setup completes, the Server refuses logins, joins, and Invites.
- **S8** The Server name is never blank after trimming. Any Admin can rename the Server.
- **S9** The Server returns its current name on setup, join, login, and sync so the App displays it in Invites and beside every Space.
- **S10** If no Admin can log in, a Server CLI command prints a single-use Invite link that creates an Admin. The App's join screens accept it like any Invite (`I3` to `I7`). It expires after 7 days and has no creator, so `I9` does not apply.
- **S11** The Server runs database migrations on startup and refuses to start against a schema from a newer Server. CLI subcommands parse and validate before running migrations.
- **S12** Setup with an invalid Setup code fails with `wrong-setup-code`.
- **S13** The Server backs up its database nightly to `BACKUP_DIR` with manifest checksums and keeps 7 days of copies. The Server reports the cached timestamp of the newest copy to Admins without running filesystem I/O inside a database transaction, and Manage server treats a copy older than 2 days as not backed up.
- **S14** Backups contain only what the Server holds, so a lost backup exposes no Notes (`E1`). Restoring a backup with the Server CLI guards against live Server connections, assigns a new Server history ID, and can bring back Spaces and Users deleted since the backup. When a Device sees a new history ID or a Space numbered below what it already read (`N15`), it reads that Space from the start, replays any Owner-signed membership entries the Server lacks (`M8`), and uploads missing local changes. The Server accepts those Owner-signed entries from any Member's Device, and accepts Spaces created after the backup under their original IDs.
- **S15** _(planned)_ The Server reports Jukpo's data size and disk size to Admins. No User has a storage quota.
- **S16** _(planned)_ When the disk is nearly full, the Server refuses new writes with `disk-full`.

## Encryption and trust boundary

- **E1** Everything inside a Space arrives encrypted with the Space key: its name and Look, Notes, Folders, Icons, Trash, Versions, and Attachments (including file names). Inside a Space, the Server sees only UUIDs, sizes, timing, and the metadata needed to order, refuse, thin, and drop records: record kind (change, checkpoint, Version, or Attachment), document ID, author ID, and Space key number.
- **E2** The Server reads accounts and membership logs: usernames, display names, roles, Space membership, and the Server name. It uses these to refuse writes from Readers and removed Users (`N5`, `M14`).
- **E3** The Server never receives a Password or Recovery key. It receives a derived proof from the Device and stores only a hash of that proof.
- **E4** Each User has a random salt, which the Server returns before login so the Device can derive the proof.
- **E5** The Server stores a User's private keys wrapped under a key that never leaves their Devices. Neither the Server nor an Admin can unlock them or reset a Password.
- **E6** Each Space has its own key, stored on the Server wrapped for each Member's public key with the recipient bound into the signature. Each new key seals the previous key, so a Member can decrypt the Space's full history (including older Versions and Trash) using the newest key.
- **E7** The Server stores each User's public keys and serves them to other Users on the Server so Owners can share Spaces and Devices can verify signatures (`E11`). Opening and grant membership entries also carry the Member's User ID and public signing key, so Devices can verify past changes even after a User is erased (`A14`).
- **E8** The author of every change signs it, and the Server stores the signature with the change.
- **E9** Each App accepts a change only if the Space's membership log shows the Owner or an Editor wrote it. A compromised Server cannot forge edits.
- **E10** The App and the Server share one record and encryption format in `core/`. The Server stores and relays each record verbatim.
- **E11** Each Device pins a User's public keys by User ID on first sight and refuses different keys for that ID. A User's keys never change across Password changes, resets, or Undo (`U15`, `A11`), and a recycled username after a Lease gets a new User ID (`A14`). When rotating a Space key, a Device removes any Member whose keys it does not know.
- **E12** The signed header of every record names its Space, document (a Note, the Space tree, or the Space name and Look document), record ID, key number, author, and the last Space record number the Device had read (`N15`). Version records also include their local save timestamp (`N11`). Each App refuses any record delivered for a different document or numbered at or below its `read` number. Replayed records are harmless because Yjs merges are idempotent.

## Users and sessions

- **U1** A username is 2 to 32 lowercase letters, digits, `-`, or `_`, starting with a letter. The Server refuses any other username.
- **U2** A username is unique on its Server and never changes, because `@mentions` inside Notes reference Users by username.
- **U3** Usernames are scoped to one Server. The same username on two Servers identifies two distinct Users.
- **U4** Username availability is `free`, `taken`, or `held` (with the release date).
- **U5** A Display name is optional and trimmed. A User can change it at any time, and the App falls back to the username when it is blank.
- **U6** The Server returns each User's current Display name everywhere it lists them: Invites, member lists, Manage server, and share pickers.
- **U7** Each User chooses their Password and Recovery key on their own Device. The Server never sees the Password, so the App enforces a minimum length of 10 characters.
- **U8** Logging in with an unknown or deleted username fails with `unknown-user`.
- **U9** Logging in with the wrong Password fails with `wrong-password`.
- **U10** Logging in as a disabled User fails with `disabled`. The Server checks the Password first so only someone who knows it learns the account is disabled.
- **U11** A successful login returns the User's Display name and the Server name.
- **U12** Changing a Password requires proof of the current Password and keeps all of the User's Devices logged in.
- **U13** A Recovery key is 12 words, generated on the Device and shown once.
- **U14** Resetting a Password with the Recovery key sets the new Password and logs the Device in. The Recovery key continues to work afterward.
- **U15** A Password reset replaces the login proof and wrapped keys in one transaction, so the new Password unlocks the same keys and Notes.
- **U16** Resetting with the wrong Recovery key fails with `wrong-key`.
- **U17** Resetting an unknown username fails with `unknown-user`. Resetting a disabled User fails with `disabled` only after a valid Recovery key.
- **U18** Creating a new Recovery key requires the Password and replaces the old key atomically after the Device confirms the new words. The old key stops working immediately.
- **U19** The Server records when each Recovery key was created and returns that date to the User's Devices.
- **U20** Logging out ends that Device's session and closes its open `/events` stream. The User's Spaces remain on the Device and reappear if the same User logs in again.
- **U21** Any signed-in User can list non-disabled Users on the Server, with their Display names, for sharing.
- **U22** After 5 failed logins and Recovery key resets combined for one username within 15 minutes, the Server enforces an exponential wait doubling from 2 seconds up to 60 seconds. Early attempts fail with `too-many-tries` and the remaining seconds. Accounts never lock permanently, and a valid credential succeeds once the wait expires.
- **U23** Salt lookups (`GET /users/:username/salt`) are rate-limited per client network address under the same trusted-proxy rules as `I10`, returning `too-many-tries` when exceeded.

## Admins, disabling, and deleting Users

- **A1** Only Admins can create and revoke Invites, rename the Server, grant and revoke Admin roles, and disable, enable, delete, and restore Users.
- **A2** No Admin can read another User's Notes or reset their Password.
- **A3** The Server refuses Admin changes targeting the Admin's own User, preventing self-demotion, self-disable, and self-deletion.
- **A4** The Server always keeps at least one enabled Admin and refuses any change that would leave none.
- **A5** A disabled User cannot log in or reset their Password and is omitted from share pickers. They remain a Member and Owner of their Spaces, which continue working for other Members, while the disabled User's own Devices cannot sync (`A16`).
- **A6** Deleting a User retains their record (ID, keys, role, disabled state, and Display name) for one Lease.
- **A7** During the Lease, the Server refuses the deleted User's username to new Users, treats them as unknown on login and reset, and refuses to share Spaces with them.
- **A8** Deleting a User removes them from every Space immediately. Shared Spaces they owned pass to their successor (`M17`), or become read-only if that successor left (`M23`). Solo Spaces are deleted with them (`D4`).
- **A9** The Server refuses new Spaces from a deleted User.
- **A10** A deleted User's Devices stay connected during the Lease and receive the deletion state and undo deadline.
- **A11** Within the Lease, an Admin can undo the deletion and restore the exact User record and keys. After the Lease, the Server refuses Undo.
- **A12** Undo does not reverse ownership handovers or re-add the User to shared Spaces.
- **A13** A solo Space deleted with a restored User returns only when one of their Devices uploads it with a new key and membership log. The Server accepts this only from that User, within the Lease, for a Space deleted with them, and refuses any other attempt with `not-a-member`. The new log continues numbering from where the old log stopped. Undo notifies the User's Devices so the first Device restores the Space and others sync it. Old opening entries from other Devices cannot restore it (`S14`).
- **A14** When the Lease expires, the Server erases the User record via a periodic background sweeper (and filters expired records on reads), frees the username, and refuses to restore old Spaces. A later User who claims the username receives a new User ID and no old memberships.
- **A15** The Server lists deleted Users still within the Lease to Admins, with their undo deadlines.
- **A16** The Server refuses every request from a disabled User's Devices with `disabled` and closes their open `/events` streams. Devices keep the User's Spaces (locking shared ones under `D7`) and resume syncing if an Admin re-enables the User.

## Invites

- **I1** An Invite lets one person create one User. That User is never an Admin unless the Invite came from `S10`.
- **I2** An Invite expires 7 days after creation.
- **I3** An Invite link has the form `{Server address}/invite/{token}`, where `token` contains only letters, digits, `-`, and `_`.
- **I4** Without logging in, anyone with an Invite link can read the Server name and the inviter's current Display name.
- **I5** An Invite state is `open`, `expired`, `used`, or `revoked`. The Server keeps used and revoked Invites so it can report why they failed.
- **I6** Invite lookup returns the inviter's Display name alongside `expired`, `used`, or `revoked` so the App can tell the recipient whom to ask for a new link.
- **I7** Joining with an open Invite and a free username creates the User and consumes the Invite in one transaction. Unavailable usernames fail under `U4`.
- **I8** The Server lists each open Invite to Admins with its token, expiration date, and creator's Display name.
- **I9** An Invite works only while its creator remains an enabled, non-deleted Admin. Otherwise lookups return `revoked`, joins fail, and Manage server hides it.
- **I10** The Server rate-limits Invite lookups, Setup code attempts, and salt lookups per client network address (more loosely than `U22`) and returns `too-many-tries`. An IPv6 `/64` counts as one address. When configured behind a trusted reverse proxy, the Server reads the client address from the trusted forwarding header instead of collapsing all clients to the proxy's loopback address.

## Spaces and Members

- **M1** A Space belongs to one Server and has one key, one history, one Owner, and one membership log.
- **M2** Any non-deleted User can create a Space at any time, including a User with no Spaces. The Server has no "last space" rule.
- **M3** The User who creates a Space is its initial Owner. The membership log records the original creator for display, but creator identity never grants access after they leave.
- **M4** A User's Spaces are the Spaces in which they are a current Member.
- **M5** Only the Owner can add Members, change roles, remove Members, rename the Space, change its Look, and delete it. The Server refuses membership changes or Space deletion from anyone else with `not-owner`.
- **M6** A Member role is Editor or Reader. The Owner is stored separately, so every Space has at most one Owner.
- **M7** An Owner can add only enabled, non-deleted Users on the same Server. The Server refuses grants or role changes naming Users it no longer has or who are no longer Members.
- **M8** The membership log is append-only and hash-chained, and the current Owner signs every entry. The Server checks each signature and refuses entries that skip or branch from the latest entry.
- **M9** Saving member changes appends one entry per changed Member instead of replacing the list. Saves built on a stale log fail, and the App rebases its changes onto the current log.
- **M10** Folders have no Members and no keys. The Server refuses access metadata for Folders.
- **M11** Every Member, including Readers, receives the Space's member list with roles and current Display names.
- **M12** Membership additions, role changes, and removals reach affected Devices without a reload.
- **M13** Removing any Member (including an outgoing Owner) rotates the Space key and wraps the new key only for remaining Members. When an Admin deletes a Member or Owner, the Server blocks the deleted User immediately, and the Owner's or successor's Device writes the removal and new key on its next sync.
- **M14** The Server refuses writes from removed Users and stops serving them Space records. Their Devices delete the Space on the next sync after offering to export refused edits (`N13`).
- **M15** Any non-Owner Member can leave a Space, removing themselves and deleting the Space from their Devices. Only the Owner can re-add them.
- **M16** An Owner leaves only by handing ownership to a current Member (Editor or Reader) in one signed entry that promotes the new Owner and removes the old one.
- **M17** The Owner's App keeps a pre-signed successor in the log (the longest-standing Editor, or else the longest-standing Reader) and updates it as Members change. When an Admin deletes the Owner, the successor becomes the Owner.
- **M18** A Space whose only Member is its Owner cannot be left, only deleted.
- **M19** A Space's Look travels encrypted with its name and is withheld from former Members.
- **M20** When an Account has no writable Space, the App creates a new Personal Space. Two Devices of one User must converge on the same Personal Space (`M21`).
- **M21** A Device with no writable Space sends a new Personal Space to `POST /personal`. The Server keeps it only if the User has no writable Space on the Server. Otherwise it discards the request and returns an existing writable Space.
- **M22** When a grant fails because the target User was deleted (`M7`), the App refreshes the member list, reports the missing User, and saves the remaining changes.
- **M23** If an Admin deletes an Owner whose pre-signed successor already left before a new successor was signed (`M17`), the Space has no Owner. Remaining Members keep it read-only for viewing and export. The Server refuses writes with `read-only`, excludes it from writable Spaces (`M21`), and flags it as `ownerGone`. Members can still leave. Undo does not restore ownership (`A12`), and replaying the opening entry cannot recreate it (`S14`). Restoring a Server backup from before the Owner's deletion makes it writable again.

## Deleted Spaces and the Lease

- **D1** Only the current Owner can delete a Space. The Server drops it and every Member loses access. Other Members can only leave.
- **D2** Deleting a Space is permanent.
- **D3** A deleted Space's ID is never reused (`N14`).
- **D4** When an Admin deletes the sole Member of a Space, the Server deletes the Space and reports it as lost with the undo deadline. The User's Devices keep it read-only until that date and then remove it.
- **D5** The Server refuses leave or delete requests for a Space already deleted with its Owner.
- **D6** On its next sync, a Device learns of every Space its User lost by removal, leaving, handover, or deletion, and removes it locally.
- **D7** A Device that has not synced for one Lease (measured from its last `GET /spaces` sync) locks every shared Space behind a local Password check. Personal Spaces never lock. The Device verifies the Password locally by unlocking its stored keys, with no Server required. Each sync resets the Lease, and Devices delete a Space only when a sync confirms loss (`D6`). A Space shared by two Accounts on one Device stays open while either Account is synced or unlocked. A deleted User's Device still receives their list, so their solo Spaces (`D4`) do not lock.
- **D8** Version history dropped when a Space is deleted stays gone even if the Space is restored.

## Notes and sync

- **N1** Spaces sync whole, and every Device holds a full copy: Notes, Folders, positions, Icons, Trash, Attachments, and Space name and Look (`N10`). Multiple Accounts on one Device that belong to the same Space share one local copy, and each Account sends only its own User's edits.
- **N2** The Server orders each Space's encrypted changes and relays them to Members' Devices, which merge them without conflict copies.
- **N3** An edit beats a delete. A Note edited on one Device and deleted on another comes back.
- **N4** The Server accepts offline edits on the next sync if the User still has write access (`N12`, `N13`).
- **N5** Only the Owner and Editors can write. The Server refuses writes from Readers (Notes, Folders, names, Icons, Trash, Versions, imports, and Attachments) based on their current role.
- **N6** The Server keeps each Space's history and is the authority for change order.
- **N7** Opening a Note writes nothing, so every record sent to the Server represents an edit.
- **N8** Deleting a Note or Folder moves it to the Space's Trash, where all Members see it and Owners or Editors can restore or permanently erase it.
- **N9** Readers can view Version history, but only Owners and Editors can restore a Version (`N11`).
- **N10** A Space's Folders, Note positions, Icons, and Trash live in one Yjs tree document per Space so concurrent changes merge. A Note's name is its title inside its own document. Deletions record what the deleting Device had seen (its tree clock and, for a Note, a Yjs snapshot of the Note). Any edit or restore beyond that brings the item back on every Device, so edits beat deletes for both Notes and Folders (`N3`). A live Note whose parent Folder is trashed appears at the top of the Space. Permanent erase succeeds on the Server only if the erasing Device had read the Note's latest change, otherwise returning `outdated`. Erased Notes receive an erase record that causes every Device to drop its copy, and later writes fail with `erased` (`N13`). Folder erases judge each Note independently and drop Attachments referenced only by erased Notes.
- **N11** The Server stores each Note's Versions (encrypted full Note states) so every Device shows the same history. Versions thin with age: all from the last day, one per hour for a week, one per day for 3 months, and one per week after that. The Server files each Version at the earlier of its Device timestamp or arrival time, and the Server and Devices apply the same thinning rule.
- **N12** The Server refuses records encrypted under a rotated Space key (`M13`) with `old-key`. Devices store unsent outbox entries unencrypted and re-encrypt them under the new key on retry, so key rotations lose no offline edits from remaining Members.
- **N13** When the Server refuses offline edits because the User became a Reader (`N5`), lost the Space (`M14`), or edited an erased Note (`N10`), it returns `read-only`, `not-a-member`, or `erased`. The App lists the unsaved Notes and offers to export them before dropping the refused edits and reverting to the Server's state. Dropping refused edits keeps unsent local Versions so they upload if write access returns.
- **N14** Devices generate random UUID v4 IDs for Spaces, Notes, Folders, Attachments, Versions, and changes so offline creation never collides. Folder IDs stay inside the encrypted Space tree (`N10`). The Server keeps tombstones for deleted Spaces and erased Notes so those IDs cannot be reused, except a solo Space restored under `A13`.
- **N15** The Server numbers each Space's records `1`, `2`, `3`, and so on under a lock on the Space row, and serves pages in order after a Device's last read number. No Device can observe a record before every lower-numbered record is committed.
- **N16** Every record carries a Device-generated UUID (`N14`). Resending an already-numbered ID returns its original number. Devices never modify an entry after sending it, so retries are idempotent.
- **N17** When a document's changes since its last checkpoint weigh more than that checkpoint and more than 16 KB, the Server requests a full-state checkpoint from the sending Device. A Device sends a checkpoint only when that document has no unsent outbox entries. The Server then drops that document's change and checkpoint records at or below the checkpoint's `read` number.
- **N18** While running, the App holds an open `/events` stream. The Server sends a content-free notification whenever a Space gets a new record or membership changes, prompting an immediate sync. Missed notifications are recovered on the next scheduled sync.

## Attachments

- **F1** An Attachment belongs to one Space. Pasting it into a Note in another Space stores a separate copy for that Space.
- **F2** An Attachment stays until its Space is deleted, or until every Note referencing it is permanently erased (`N10`).
- **F3** The Server refuses Attachments larger than 50 MB before encryption with `too-big`.
- **F4** _(storage location decided in S3.1)_ Encrypted Attachments are stored either in Postgres `bytea` or on a mounted Server disk volume included in backups.
- **F5** Each Attachment uploads and downloads as raw binary (`application/octet-stream`) under its Device-generated UUID with signed metadata in request and response headers. Duplicate files are stored separately so the Server cannot detect identical content. Every Device of every Member downloads every Attachment in its Spaces (`N1`).

## Limits

| Limit                                     | Value                                                  | Rule             |
| ----------------------------------------- | ------------------------------------------------------ | ---------------- |
| Username                                  | 2 to 32 characters                                     | `U1`             |
| Password                                  | At least 10 characters, checked on the Device          | `U7`             |
| Setup code                                | 8 letters and numbers                                  | `S5`             |
| Recovery key                              | 12 words                                               | `U13`            |
| Invite                                    | One use, 7 days                                        | `I1`, `I2`       |
| Lease                                     | 7 days                                                 | `A6`, `D4`, `D7` |
| Attachment                                | 50 MB before encryption (raw binary stream)            | `F3`, `F5`       |
| Request body (default)                    | 64 KB                                                  | None             |
| Request body (records, erase, membership) | 16 MB                                                  | None             |
| Failed logins and resets                  | 5 per username in 15 minutes, then 2 to 60 second wait | `U22`            |
| Per-network lookups and setup tries       | 20 wrong tries in 15 minutes, then 2 to 60 second wait | `I10`, `U23`     |

There is no per-User storage quota (`S15`), and no hard limit on the number of Users, Spaces, or Notes.

# A Space lives as long as its Owner

A Space has one Owner for its whole life, and only that Owner's own hand-over passes it on. When an Admin deletes an Owner, the Server holds each Space they own for the Lease: everyone is taken out as `owner-deleted`, while its records and membership log stay untouched. Undo lets them all back in; when the Lease ends, the Space is deleted. The membership log no longer names a successor, and there is no take-over change (entry format 2).

## Considered Options

- **A named successor who takes over.** Each entry named the longest-standing Editor, else Reader, who could sign a take-over once the Owner was deleted. Rejected because it brought states a Space could get stuck in: a Space with no Owner, read-only for good, once the successor left first; a disabled successor blocking the take-over; and a Space deleted when its last Member left, since nobody could delete it otherwise.
- **A group that holds every Space key** (as 1Password's recovery group or Bitwarden's organizations do). Rejected because whoever holds those keys could read every shared Space, and the Server's Admins must never be able to read content.

## Consequences

- No live Space is ever without an Owner (`M23`). Deleting a User either holds the Spaces they own or takes them out of the others as `removed` (`A8`, `D4`).
- A held Space keeps its log and key unchanged, so Undo needs no new entry or key: the Server lets back in each User it took out, except Users deleted since, with their logged roles (`A11`).
- **Trade-offs:** Deleting an Owner who never handed over ends shared work for everyone after the Lease, as deleting a file's owner does in Google Drive when nobody transfers it first. Spaces and membership entries written before format 2 cannot be read, so a Server with data from earlier slices must start from an empty database.

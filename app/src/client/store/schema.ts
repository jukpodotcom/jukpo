// Versioned SQLite schema migrations and typed row decoders shared by all client store domain modules.
import { decodeCommentPayload, encodeCommentPayload, type CommentEventPayload } from "@jukpo/core/comments";
import { applyEntry, readEntry, type Membership } from "@jukpo/core/membership";
import { NoteDoc } from "@jukpo/core/note-doc";
import { treeDocument } from "@jukpo/core/record";
import { noteIdsInTreeUpdate, SpaceTree, type NoteStates } from "@jukpo/core/space-tree";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { indexNoteReferencesTx } from "./note-references";
import { indexAllNotePropertiesTx } from "./note-properties";
import { indexAllNoteTagsTx } from "./note-tags";
import { indexAllNoteTasksTx } from "./note-tasks";
import { createSearchIndexTx } from "./search";
import type { SpaceRefusal } from "../../bridge";
import type { LocalSpaceRole } from "./spaces";

export const STORE_SCHEMA_VERSION = 15;

const v1Statements: readonly string[] = [
  `create table if not exists accounts (
    id text primary key,
    server_origin text not null,
    server_name text not null,
    server_history text,
    user_id text not null,
    username text not null,
    display_name text not null,
    role text not null check (role in ('admin', 'user')),
    last_synced_at integer,
    deleted_until text,
    unique (server_origin, user_id)
  ) strict`,

  `create table if not exists spaces (
    id text primary key,
    server_origin text not null,
    tree_state blob not null,
    name_state blob not null,
    name text not null,
    color text,
    icon text,
    read_to integer not null default 0,
    created_at integer not null,
    updated_at integer not null
  ) strict`,

  `create table if not exists account_spaces (
    account_id text not null references accounts (id) on delete cascade,
    space_id text not null references spaces (id) on delete cascade,
    role text not null check (role in ('owner', 'editor', 'reader')),
    read_to integer,
    unsaved_reason text check (unsaved_reason in ('read-only', 'not-a-member')),
    owner_gone integer not null default 0 check (owner_gone in (0, 1)),
    removed_at integer,
    primary key (account_id, space_id)
  ) strict`,

  `create index if not exists account_spaces_space_idx on account_spaces (space_id)`,

  `create table if not exists folders (
    space_id text not null references spaces (id) on delete cascade,
    id text not null,
    parent_id text,
    name text not null,
    icon text,
    created_at integer,
    deleted_at integer,
    primary key (space_id, id)
  ) strict`,

  `create index if not exists folders_space_parent_idx on folders (space_id, parent_id)`,

  `create table if not exists notes (
    space_id text not null references spaces (id) on delete cascade,
    id text not null,
    state blob,
    title text not null,
    parent_id text,
    icon text,
    created_at integer,
    updated_at integer not null,
    deleted_at integer,
    erased integer not null default 0 check (erased in (0, 1)),
    primary key (space_id, id)
  ) strict`,

  `create index if not exists notes_space_parent_idx on notes (space_id, parent_id)`,

  `create table if not exists outbox (
    seq integer primary key autoincrement,
    account_id text not null references accounts (id) on delete cascade,
    space_id text not null references spaces (id) on delete cascade,
    id text not null unique,
    kind text not null check (kind in ('change', 'checkpoint')),
    document text not null,
    content blob not null,
    read_to integer not null,
    created_at integer not null
  ) strict`,

  `create index if not exists outbox_account_space_idx on outbox (account_id, space_id, seq)`,

  `create index if not exists outbox_coalesce_idx on outbox (account_id, space_id, document, seq)`,

  `create table if not exists membership (
    space_id text not null references spaces (id) on delete cascade,
    number integer not null,
    entry blob not null,
    signature blob not null,
    primary key (space_id, number)
  ) strict`,

  `create table if not exists known_users (
    server_origin text not null,
    user_id text not null,
    username text not null,
    display_name text not null,
    signing_key blob not null,
    encryption_key blob not null,
    pinned_at integer not null,
    primary key (server_origin, user_id)
  ) strict`,
];

// Attachment metadata, and which Notes reference each Attachment so unreferenced ones are found without a scan.
// Only a pending upload names an Account: the one that added it and alone may upload it, as with outbox rows.
// `note_attachments` has no foreign key to `attachments` because a Note update can name an Attachment before its
// stub arrives.
const v2Statements: readonly string[] = [
  `create table if not exists attachments (
    space_id text not null references spaces (id) on delete cascade,
    id text not null,
    account_id text references accounts (id) on delete cascade,
    name text,
    mime text,
    size integer,
    state text not null check (state in ('pending-upload', 'ready', 'remote')),
    record_id text not null,
    record_number integer,
    created_at integer not null,
    primary key (space_id, id),
    check ((state = 'pending-upload') = (account_id is not null))
  ) strict`,

  `create index if not exists attachments_account_space_state_idx on attachments (account_id, space_id, state)`,

  `create table if not exists note_attachments (
    space_id text not null,
    note_id text not null,
    attachment_id text not null,
    primary key (space_id, note_id, attachment_id),
    foreign key (space_id, note_id) references notes (space_id, id) on delete cascade
  ) strict`,

  `create index if not exists note_attachments_attachment_idx on note_attachments (space_id, attachment_id)`,
];

// Which Notes each Note links to, so backlinks are found without a scan. The target has no foreign key because a
// link can name a Note that has not arrived yet.
const v3Statements: readonly string[] = [
  `create table if not exists note_links (
    space_id text not null,
    from_note_id text not null,
    to_note_id text not null,
    primary key (space_id, from_note_id, to_note_id),
    foreign key (space_id, from_note_id) references notes (space_id, id) on delete cascade
  ) strict`,

  `create index if not exists note_links_target_idx on note_links (space_id, to_note_id)`,
];

// Each Page's title and searchable body text as shown, and as search compares them, which `search.ts` keeps and, where
// the engine has FTS5, indexes in `notes_fts`. The integer key gives FTS5 a rowid that VACUUM keeps.
const v4Statements: readonly string[] = [
  `create table if not exists note_search (
    id integer primary key,
    space_id text not null,
    note_id text not null,
    title text not null,
    body text not null,
    title_folded text not null,
    body_folded text not null,
    unique (space_id, note_id),
    foreign key (space_id, note_id) references notes (space_id, id) on delete cascade
  ) strict`,
];

// Each Page's to-do items in document order, so Space and Folder overviews aggregate checkboxes without decoding Yjs.
const v5Statements: readonly string[] = [
  `create table if not exists note_tasks (
    space_id text not null,
    note_id text not null,
    position integer not null,
    text text not null,
    checked integer not null check (checked in (0, 1)),
    primary key (space_id, note_id, position),
    foreign key (space_id, note_id) references notes (space_id, id) on delete cascade
  ) strict`,
];

// Schema v6 adds `notes_active_updated_idx` for cross-Space recent Pages (the `last_edited_by` column and solo-Space
// backfill run conditionally in `initializeStoreSchema` below so re-running v5 -> v6 stays idempotent).
const v6Statements: readonly string[] = [
  `create index if not exists notes_active_updated_idx
   on notes (updated_at desc, space_id, id) where deleted_at is null and erased = 0`,
];

/** Statements that move the schema from version `index` to `index + 1`. */
// Projected top-level Trash entries per Space so listing Trash reads SQL without rebuilding SpaceTree.
const v7Statements: readonly string[] = [
  `create table if not exists trash_items (
    space_id text not null references spaces (id) on delete cascade,
    kind text not null check (kind in ('note', 'folder')),
    id text not null,
    deleted_at integer not null,
    note_count integer not null,
    primary key (space_id, kind, id)
  ) strict`,
];

// Materialized Page properties synced inside each Note write transaction for fast offline queries and Bases.
const v8Statements: readonly string[] = [
  `create table if not exists note_properties (
    space_id text not null,
    note_id text not null,
    key text not null,
    type text not null check (type in ('text', 'number', 'checkbox', 'date', 'list', 'tags', 'page')),
    text_value text,
    number_value real,
    bool_value integer,
    json_value text,
    primary key (space_id, note_id, key),
    foreign key (space_id, note_id) references notes (space_id, id) on delete cascade
  ) strict`,

  `create index if not exists note_properties_space_key_idx on note_properties (space_id, key, type)`,
];

// Materialized Page tags (`tags` property + inline `#tags`) for Space-wide autocomplete and Bases `file.tags`.
const v9Statements: readonly string[] = [
  `create table if not exists note_tags (
    space_id text not null,
    note_id text not null,
    tag text not null,
    primary key (space_id, note_id, tag),
    foreign key (space_id, note_id) references notes (space_id, id) on delete cascade
  ) strict`,

  `create index if not exists note_tags_space_tag_idx on note_tags (space_id, tag)`,
];

// The verified roster each Space's membership log reached, so member lists and Lease checks never replay the log,
// and kept Page states for unsent edits lost to a Server erasure or another Account's revert, for export (N13).
// `account_spaces` is rebuilt in `initializeStoreSchema` below, after the backfills that read its older columns.
const v10Statements: readonly string[] = [
  `create table if not exists space_members (
    space_id text not null references spaces (id) on delete cascade,
    user_id text not null,
    username text not null,
    role text not null check (role in ('owner', 'editor', 'reader')),
    position integer not null,
    primary key (space_id, user_id)
  ) strict`,

  `create table if not exists refused_notes (
    account_id text not null references accounts (id) on delete cascade,
    space_id text not null references spaces (id) on delete cascade,
    note_id text not null,
    reason text not null check (reason in ('erased', 'reverted')),
    title text not null,
    state blob not null,
    created_at integer not null,
    primary key (account_id, space_id, note_id)
  ) strict`,

  `create table if not exists reverted_space_changes (
    account_id text not null references accounts (id) on delete cascade,
    space_id text not null references spaces (id) on delete cascade,
    primary key (account_id, space_id)
  ) strict`,

  `create table if not exists pending_reverts (
    space_id text primary key references spaces (id) on delete cascade
  ) strict`,

  `create table if not exists revert_fallbacks (
    space_id text not null references spaces (id) on delete cascade,
    note_id text not null,
    title text not null,
    state blob not null,
    primary key (space_id, note_id)
  ) strict`,

  `create index if not exists outbox_space_doc_seq_idx on outbox (space_id, document, seq)`,
];

// Each Page's comment events, filed by the Server (`record_number`) or waiting for one local Account to send them
// (`account_id`). They sit beside `notes` without a foreign key, since a comment can arrive before its Page.
const v11Statements: readonly string[] = [
  `create table if not exists comment_events (
    space_id text not null references spaces (id) on delete cascade,
    note_id text not null,
    id text not null,
    account_id text references accounts (id) on delete cascade,
    record_number integer,
    local_seq integer not null default 0,
    read_to integer not null default 0,
    author text not null,
    author_role text not null check (author_role in ('owner', 'editor', 'reader')),
    at integer not null,
    payload blob not null,
    primary key (space_id, id),
    check ((record_number is null) = (account_id is not null))
  ) strict`,

  `create index if not exists comment_events_space_note_idx
   on comment_events (space_id, note_id, record_number, local_seq)`,

  `create index if not exists comment_events_pending_idx
   on comment_events (account_id, space_id, local_seq) where record_number is null`,
];

// Schema v12 adds `thread_id`, `erases`, and their index conditionally in `initializeStoreSchema` below so
// re-running earlier migrations stays idempotent.
const v12Statements: readonly string[] = [];

// Each Page's saved Versions, filed by the Server (`record_number`) or waiting for one local Account to send them
// (`account_id`). Like comments they sit beside `notes` without a foreign key, since a Version can arrive first.
const v13Statements: readonly string[] = [
  `create table if not exists note_versions (
    space_id text not null references spaces (id) on delete cascade,
    note_id text not null,
    id text not null,
    account_id text references accounts (id) on delete cascade,
    record_number integer,
    read_to integer not null default 0,
    saved_at integer not null,
    filed_at integer,
    author text not null,
    title text,
    payload blob not null,
    primary key (space_id, id),
    check ((record_number is null) = (account_id is not null))
  ) strict`,

  `create index if not exists note_versions_space_note_idx on note_versions (space_id, note_id, saved_at desc)`,

  `create index if not exists note_versions_pending_idx
   on note_versions (account_id, space_id, saved_at) where record_number is null`,
];

// Schema v14 adds `filed_at` to `note_versions` conditionally in `initializeStoreSchema` below.
const v14Statements: readonly string[] = [];

// Schema v15 adds `kind` ('page' | 'base') to `notes` conditionally in `initializeStoreSchema` below.
const v15Statements: readonly string[] = [];

const migrations: readonly (readonly string[])[] = [
  v1Statements,
  v2Statements,
  v3Statements,
  v4Statements,
  v5Statements,
  v6Statements,
  v7Statements,
  v8Statements,
  v9Statements,
  v10Statements,
  v11Statements,
  v12Statements,
  v13Statements,
  v14Statements,
  v15Statements,
];

export async function initializeStoreSchema(driver: SqlDriver): Promise<void> {
  await driver.transaction(async (tx) => {
    const rows = await tx.query("pragma user_version");
    const version = rows[0] ? numberCol(rows[0], "user_version") : 0;
    if (version > STORE_SCHEMA_VERSION) {
      throw new Error(
        `Local database schema version ${version} is newer than supported version ${STORE_SCHEMA_VERSION}.`,
      );
    }
    if (version === STORE_SCHEMA_VERSION) return;

    for (const statements of migrations.slice(version)) {
      for (const statement of statements) {
        await tx.execute(statement);
      }
    }
    if (version < 8) await indexAllNoteReferencesTx(tx);
    if (version < 4) await createSearchIndexTx(tx);
    if (version < 5) await indexAllNoteTasksTx(tx);
    if (version < 6) {
      const columns = await tx.query(`pragma table_info(notes)`);
      if (!columns.some((col) => stringCol(col, "name") === "last_edited_by")) {
        await tx.execute(`alter table notes add column last_edited_by text`);
      }
      await tx.execute(
        `update notes
         set last_edited_by = (
           select a.user_id
           from account_spaces asp
           join accounts a on a.id = asp.account_id
           where asp.space_id = notes.space_id and asp.role = 'owner'
           limit 1
         )
         where erased = 0
           and last_edited_by is null
           and (select count(*) from membership m where m.space_id = notes.space_id) <= 1
           and (select count(*) from account_spaces s where s.space_id = notes.space_id) = 1`,
      );
    }
    if (version < 7) await backfillTrashItemsTx(tx);
    if (version < 8) await indexAllNotePropertiesTx(tx);
    if (version < 9) await indexAllNoteTagsTx(tx);
    if (version < 10) await rebuildAccountSpacesTx(tx);
    if (version < 11) {
      const columns = await tx.query(`pragma table_info(notes)`);
      if (!columns.some((col) => stringCol(col, "name") === "unfiled_by")) {
        await tx.execute(`alter table notes add column unfiled_by text references accounts (id) on delete set null`);
      }
      await backfillUnfiledNotesTx(tx);
    }
    if (version < 12) {
      const columns = await tx.query(`pragma table_info(comment_events)`);
      for (const [name, type] of [
        ["thread_id", "text"],
        ["erases", "text"],
        ["origin", "integer"],
        ["created_at", "integer"],
      ] as const) {
        if (!columns.some((col) => stringCol(col, "name") === name)) {
          await tx.execute(`alter table comment_events add column ${name} ${type}`);
        }
      }
      // Drop pre-v3 confirmed rows so upgraded Devices agree with Postgres 0008, and fold/backfill pending rows.
      await tx.execute(`delete from comment_events where record_number is not null and thread_id is null`);
      await migratePendingCommentsToV12Tx(tx);
      await tx.execute(
        `create index if not exists comment_events_space_note_thread_idx
         on comment_events (space_id, note_id, thread_id)`,
      );
    }
    if (version < 14) {
      const columns = await tx.query(`pragma table_info(note_versions)`);
      if (!columns.some((col) => stringCol(col, "name") === "filed_at")) {
        await tx.execute(`alter table note_versions add column filed_at integer`);
      }
      // Drop pre-v14 confirmed rows lacking Server filing times and replay those Spaces on next sync so thinning
      // converges identically with the Server.
      await tx.execute(
        `update spaces set read_to = 0
         where id in (
           select distinct space_id from note_versions where record_number is not null and filed_at is null
         )`,
      );
      await tx.execute(`delete from note_versions where record_number is not null and filed_at is null`);
    }
    if (version < 15) {
      const columns = await tx.query(`pragma table_info(notes)`);
      if (!columns.some((col) => stringCol(col, "name") === "kind")) {
        await tx.execute(
          `alter table notes add column kind text not null default 'page' check (kind in ('page', 'base'))`,
        );
      }
    }
    await tx.execute(`pragma user_version = ${STORE_SCHEMA_VERSION}`);
  });
}

// Folds legacy v11 pending edits/deletes into their target pending rows so deleted or edited-away offline text is
// never published on upgrade, drops orphaned replies to dropped pre-v3 threads, and aligns pending `create` IDs.
async function migratePendingCommentsToV12Tx(tx: SqlConnection): Promise<void> {
  const rows = await tx.query(
    `select space_id, note_id, id, account_id, payload
     from comment_events
     where record_number is null and thread_id is null
     order by local_seq asc`,
  );
  type PendingRow = {
    spaceId: string;
    noteId: string;
    id: string;
    accountId: string | null;
    decoded: CommentEventPayload;
    dirty: boolean;
  };
  const pendingById = new Map<string, PendingRow>();
  const survivingThreads = new Set<string>();
  const keyOf = (spaceId: string, id: string): string => `${spaceId}\0${id}`;
  const threadKeyOf = (spaceId: string, noteId: string, threadId: string): string =>
    `${spaceId}\0${noteId}\0${threadId}`;

  for (const row of rows) {
    const spaceId = stringCol(row, "space_id");
    const noteId = stringCol(row, "note_id");
    const id = stringCol(row, "id");
    const accountId = nullableStringCol(row, "account_id");
    const decoded = decodeCommentPayload(bytesCol(row, "payload"));
    if (decoded === undefined) {
      await tx.execute(`delete from comment_events where space_id = ? and id = ?`, [spaceId, id]);
      continue;
    }
    if (decoded.op === "edit") {
      const target = pendingById.get(keyOf(spaceId, decoded.commentId));
      if (
        target !== undefined &&
        target.accountId === accountId &&
        (target.decoded.op === "create" || target.decoded.op === "reply")
      ) {
        target.decoded = { ...target.decoded, body: decoded.body };
        target.dirty = true;
      }
      await tx.execute(`delete from comment_events where space_id = ? and id = ?`, [spaceId, id]);
      continue;
    }
    if (decoded.op === "delete") {
      const target = pendingById.get(keyOf(spaceId, decoded.commentId));
      if (target !== undefined && target.accountId === accountId) {
        if (target.decoded.op === "create") {
          const tKey = threadKeyOf(spaceId, noteId, target.decoded.threadId);
          survivingThreads.delete(tKey);
          for (const [k, entry] of [...pendingById.entries()]) {
            if (
              entry.spaceId === spaceId &&
              entry.noteId === noteId &&
              entry.decoded.threadId === target.decoded.threadId &&
              entry.accountId === accountId
            ) {
              pendingById.delete(k);
              await tx.execute(`delete from comment_events where space_id = ? and id = ?`, [spaceId, entry.id]);
            }
          }
        } else if (target.decoded.op === "reply") {
          pendingById.delete(keyOf(spaceId, target.id));
          await tx.execute(`delete from comment_events where space_id = ? and id = ?`, [spaceId, target.id]);
        }
      }
      await tx.execute(`delete from comment_events where space_id = ? and id = ?`, [spaceId, id]);
      continue;
    }
    pendingById.set(keyOf(spaceId, id), { spaceId, noteId, id, accountId, decoded, dirty: false });
    if (decoded.op === "create") survivingThreads.add(threadKeyOf(spaceId, noteId, decoded.threadId));
  }

  for (const entry of pendingById.values()) {
    const tKey = threadKeyOf(entry.spaceId, entry.noteId, entry.decoded.threadId);
    if (entry.decoded.op !== "create" && !survivingThreads.has(tKey)) {
      await tx.execute(`delete from comment_events where space_id = ? and id = ?`, [entry.spaceId, entry.id]);
      continue;
    }
    const nextPayload = entry.dirty ? encodeCommentPayload(entry.decoded) : undefined;
    if (entry.decoded.op === "create" && entry.id !== entry.decoded.threadId) {
      await tx.execute(`delete from comment_events where space_id = ? and id = ?`, [
        entry.spaceId,
        entry.decoded.threadId,
      ]);
      if (nextPayload !== undefined) {
        await tx.execute(`update comment_events set id = ?, thread_id = ?, payload = ? where space_id = ? and id = ?`, [
          entry.decoded.threadId,
          entry.decoded.threadId,
          nextPayload,
          entry.spaceId,
          entry.id,
        ]);
      } else {
        await tx.execute(`update comment_events set id = ?, thread_id = ? where space_id = ? and id = ?`, [
          entry.decoded.threadId,
          entry.decoded.threadId,
          entry.spaceId,
          entry.id,
        ]);
      }
    } else if (nextPayload !== undefined) {
      await tx.execute(`update comment_events set thread_id = ?, payload = ? where space_id = ? and id = ?`, [
        entry.decoded.threadId,
        nextPayload,
        entry.spaceId,
        entry.id,
      ]);
    } else {
      await tx.execute(`update comment_events set thread_id = ? where space_id = ? and id = ?`, [
        entry.decoded.threadId,
        entry.spaceId,
        entry.id,
      ]);
    }
  }
}

// Replaces the `unsaved_reason`, `owner_gone`, and `removed_at` columns with one `access` state, since a Space the User
// lost now stays only while it holds refused edits, and one held for its deleted Owner reopens on Undo (ADR 0009).
async function rebuildAccountSpacesTx(tx: SqlConnection): Promise<void> {
  const columns = await tx.query(`pragma table_info(account_spaces)`);
  if (!columns.some((col) => stringCol(col, "name") === "access")) {
    await tx.execute(
      `create table account_spaces_v10 (
        account_id text not null references accounts (id) on delete cascade,
        space_id text not null references spaces (id) on delete cascade,
        role text not null check (role in ('owner', 'editor', 'reader')),
        read_to integer,
        access text not null default 'live' check (access in ('live', 'held', 'lost')),
        refusal text check (refusal in ('read-only', 'not-a-member')),
        primary key (account_id, space_id),
        check ((access = 'lost') = (coalesce(refusal, '') = 'not-a-member'))
      ) strict`,
    );
    await tx.execute(
      `insert into account_spaces_v10 (account_id, space_id, role, read_to, access, refusal)
       select account_id, space_id, role, read_to,
         case when unsaved_reason = 'not-a-member' then 'lost'
              when owner_gone = 1 or removed_at is not null then 'held'
              else 'live' end,
         case when unsaved_reason = 'not-a-member' then 'not-a-member'
              when unsaved_reason = 'read-only' then 'read-only'
              else null end
       from account_spaces`,
    );
    await tx.execute(`drop table account_spaces`);
    await tx.execute(`alter table account_spaces_v10 rename to account_spaces`);
    await tx.execute(`create index if not exists account_spaces_space_idx on account_spaces (space_id)`);
  }
  await backfillSpaceMembersTx(tx);
}

// Replays each Space's stored format-2 membership log into `space_members` so offline upgrades keep the full roster
// and Lease lock; Spaces not yet sent to a Server fall back to their local Owner.
async function backfillSpaceMembersTx(tx: SqlConnection): Promise<void> {
  const spaces = await tx.query(`select id from spaces`);
  for (const spaceRow of spaces) {
    const spaceId = stringCol(spaceRow, "id");
    const entries = await tx.query(`select entry, signature from membership where space_id = ? order by number asc`, [
      spaceId,
    ]);
    let membership: Membership | undefined;
    for (const row of entries) {
      const parsed = await readEntry(bytesCol(row, "entry"), bytesCol(row, "signature"));
      if (parsed === undefined) {
        membership = undefined;
        break;
      }
      const applied = await applyEntry(spaceId, membership, parsed, (id) =>
        id === parsed.newcomer?.id ? parsed.newcomer : undefined,
      );
      if (!applied.ok) {
        membership = undefined;
        break;
      }
      membership = applied.membership;
    }
    if (membership !== undefined) {
      const roster = [{ ...membership.owner, role: "owner" as const }, ...membership.members];
      await tx.execute(`delete from space_members where space_id = ?`, [spaceId]);
      for (const [position, member] of roster.entries()) {
        await tx.execute(
          `insert into space_members (space_id, user_id, username, role, position) values (?, ?, ?, ?, ?)`,
          [spaceId, member.id, member.username, member.role, position],
        );
      }
      continue;
    }
    await tx.execute(
      `insert or ignore into space_members (space_id, user_id, username, role, position)
       select asp.space_id, a.user_id, a.username, asp.role, 0
       from account_spaces asp
       join accounts a on a.id = asp.account_id
       where asp.space_id = ? and asp.role = 'owner'`,
      [spaceId],
    );
  }
}

// Re-indexes `note_links` and `note_attachments` from every Note's Yjs state (including `page` properties added in v8).
async function indexAllNoteReferencesTx(tx: SqlConnection): Promise<void> {
  const rows = await tx.query(`select space_id, id, state from notes where erased = 0 and state is not null`);
  for (const row of rows) {
    const doc = new NoteDoc(bytesCol(row, "state"));
    try {
      await indexNoteReferencesTx(tx, stringCol(row, "space_id"), stringCol(row, "id"), doc);
    } finally {
      doc.destroy();
    }
  }
}

// Spaces stored before version 7 have no projected `trash_items` rows, so project them once from `tree_state`.
async function backfillTrashItemsTx(tx: SqlConnection): Promise<void> {
  const spaces = await tx.query(`select id, tree_state from spaces`);
  for (const spaceRow of spaces) {
    const spaceId = stringCol(spaceRow, "id");
    const noteRows = await tx.query(`select id, state, erased from notes where space_id = ?`, [spaceId]);
    const states = new Map<string, Uint8Array | "erased">();
    for (const row of noteRows) {
      const id = stringCol(row, "id");
      if (boolCol(row, "erased")) {
        states.set(id, "erased");
      } else {
        const state = nullableBytesCol(row, "state");
        if (state !== null) states.set(id, state);
      }
    }
    const noteStates: NoteStates = (id) => states.get(id);
    const tree = new SpaceTree(bytesCol(spaceRow, "tree_state"));
    try {
      const view = tree.view(noteStates);
      await tx.execute(`delete from trash_items where space_id = ?`, [spaceId]);
      for (const entry of view.trash) {
        const noteCount = entry.item.kind === "folder" ? entry.notes.length : 1;
        await tx.execute(
          `insert into trash_items (space_id, kind, id, deleted_at, note_count) values (?, ?, ?, ?, ?)`,
          [spaceId, entry.item.kind, entry.item.id, entry.deletedAt, noteCount],
        );
      }
    } finally {
      tree.destroy();
    }
  }
}

// Marks pre-v11 locally-created Pages whose tree outbox change has not yet been filed on the Server.
async function backfillUnfiledNotesTx(tx: SqlConnection): Promise<void> {
  const rows = await tx.query(
    `select account_id, space_id, content from outbox where document = ? and kind = 'change' order by seq asc`,
    [treeDocument],
  );
  for (const row of rows) {
    const accountId = stringCol(row, "account_id");
    const spaceId = stringCol(row, "space_id");
    for (const noteId of noteIdsInTreeUpdate(bytesCol(row, "content"))) {
      await tx.execute(
        `update notes set unfiled_by = ? where space_id = ? and id = ? and erased = 0 and unfiled_by is null`,
        [accountId, spaceId, noteId],
      );
    }
  }
}

export function stringCol(row: SqlRow, column: string): string {
  const value = row[column];
  if (typeof value !== "string") throw new Error(`Expected string column "${column}".`);
  return value;
}

export function nullableStringCol(row: SqlRow, column: string): string | null {
  const value = row[column];
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error(`Expected nullable string column "${column}".`);
  return value;
}

export function numberCol(row: SqlRow, column: string): number {
  const value = row[column];
  if (typeof value !== "number") throw new Error(`Expected number column "${column}".`);
  return value;
}

export function nullableNumberCol(row: SqlRow, column: string): number | null {
  const value = row[column];
  if (value === null || value === undefined) return null;
  if (typeof value !== "number") throw new Error(`Expected nullable number column "${column}".`);
  return value;
}

export function bytesCol(row: SqlRow, column: string): Uint8Array {
  const value = row[column];
  if (!(value instanceof Uint8Array)) throw new Error(`Expected blob column "${column}".`);
  return value;
}

export function nullableBytesCol(row: SqlRow, column: string): Uint8Array | null {
  const value = row[column];
  if (value === null || value === undefined) return null;
  if (!(value instanceof Uint8Array)) throw new Error(`Expected nullable blob column "${column}".`);
  return value;
}

export function boolCol(row: SqlRow, column: string): boolean {
  return numberCol(row, column) !== 0;
}

export function roleCol(row: SqlRow, column: string): LocalSpaceRole {
  const value = stringCol(row, column);
  if (value !== "owner" && value !== "editor" && value !== "reader") throw new Error(`Invalid space role: ${value}`);
  return value;
}

export function refusalCol(row: SqlRow, column: string): SpaceRefusal | null {
  const value = nullableStringCol(row, column);
  if (value !== null && value !== "read-only" && value !== "not-a-member") throw new Error(`Invalid refusal: ${value}`);
  return value;
}

export function keptRefusalCol(row: SqlRow, column: string): "erased" | "reverted" {
  const value = stringCol(row, column);
  if (value !== "erased" && value !== "reverted") throw new Error(`Invalid refused note reason: ${value}`);
  return value;
}

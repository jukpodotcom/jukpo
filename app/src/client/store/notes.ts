// CRDT-primary Note persistence, SQL projections, remote merges, and atomic outbox queueing.
// Every write that changes a Note updates its materialized links, Attachment references, tasks, properties, and FTS.
import { defaultBaseYaml, emptyNoteState, mergeDocumentUpdates, NoteDoc, type NoteKind } from "@jukpo/core/note-doc";
import { encodeVersionPayload, type VersionSnapshot } from "@jukpo/core/versions";
import type { PropertyKeySuggestion, RecentPage, RecentPageEditor, RecentPageFilter } from "../../bridge";
import { normalizeSpaceColor } from "../../space-look";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { dropNoteCommentsTx } from "./comments";
import {
  dropNotePropertiesTx,
  listSpaceProperties,
  listSpacePropertyKeys,
  storeNotePropertiesTx,
  type StoredNoteProperty,
} from "./note-properties";
import { dropNoteTagsTx, listSpaceTags, storeNoteTagsTx } from "./note-tags";
import { dropNoteReferencesTx, storeNoteReferencesTx, type ReferenceChanges } from "./note-references";
import { dropNoteTasksTx, listSpaceTasks, reindexTaskLinksTx, storeNoteTasksTx, type StoredTask } from "./note-tasks";
import { enqueueChangeTx } from "./outbox";
import type { ErasedNoteFallback } from "./refused-edits";
import { forgetPageTx, indexPageTx } from "./search";
import { boolCol, nullableBytesCol, nullableNumberCol, nullableStringCol, numberCol, stringCol } from "./schema";
import { dropNoteVersionsTx, recordLocalVersionTx } from "./versions";
import {
  applyRemoteTreeUpdateTx,
  applyTreeEditTx,
  listTrashTx,
  previewEraseTx,
  replayPendingTreeUpdateTx,
  reprojectTreeTx,
  type ErasePlan,
  type TrashErasure,
  type TrashListingItem,
} from "./tree-projection";

export type StoredNoteSummary = {
  spaceId: string;
  id: string;
  kind: NoteKind;
  title: string;
  parentId: string | null;
  icon: string | null;
  createdAt: number | null;
  updatedAt: number;
  deletedAt: number | null;
  erased: boolean;
};

export type StoredNote = StoredNoteSummary & {
  state: Uint8Array;
  /** Local Account whose `tree` creation of this Page has not yet been filed on the Server; null once filed. */
  unfiledBy: string | null;
};

/** A Note after a local edit, with what the edit changed beyond its body, judged inside the same transaction. */
export type SavedLocalNote = StoredNote & {
  titleChanged: boolean;
  /** True when the edit brought back a deleted Note, because an edit beats a delete. */
  restored: boolean;
} & ReferenceChanges;

export type NotesStore = {
  create(
    accountId: string,
    spaceId: string,
    input?: { id?: string; parentId?: string | null; title?: string; kind?: NoteKind; baseYaml?: string; now?: number },
  ): Promise<StoredNote>;
  get(spaceId: string, noteId: string): Promise<StoredNote | undefined>;
  /** Pages in the Space, neither deleted nor erased, oldest first. */
  list(spaceId: string): Promise<StoredNoteSummary[]>;
  /** Notes in the Space, neither deleted nor erased, that link to `noteId`; most recently updated first. */
  linkedFrom(spaceId: string, noteId: string): Promise<StoredNoteSummary[]>;
  /** To-do items across all non-deleted, non-erased Pages in the Space. */
  tasks(spaceId: string): Promise<StoredTask[]>;
  /** Projected structured properties across all non-deleted, non-erased Pages in the Space. */
  properties(spaceId: string): Promise<StoredNoteProperty[]>;
  /** Distinct property keys used across live Pages in the Space, with each key's most common type. */
  propertyKeys(spaceId: string): Promise<PropertyKeySuggestion[]>;
  /** Distinct tags across live Pages in the Space (frontmatter + inline), ordered by total uses. */
  tags(spaceId: string, excludeNoteId?: string): Promise<string[]>;
  /** Most recently updated Pages across all Spaces held by `accountIds`, deduplicated per Page. */
  recentAcrossSpaces(
    accountIds: readonly string[],
    limit: number,
    filter?: RecentPageFilter,
    excludedSpaceIds?: readonly string[],
  ): Promise<RecentPage[]>;
  saveLocalUpdate(
    accountId: string,
    spaceId: string,
    noteId: string,
    delta: Uint8Array,
    now?: number,
  ): Promise<SavedLocalNote>;
  /**
   * Atomically backs up the Page's current state as a Version and replaces its content with `snapshot` in one
   * transaction so concurrent edits cannot be overwritten without being preserved in the recovery Version.
   * `backupId` names the Version holding the Page as it was: the one just saved, or its newest when that already held
   * it (`savedBackup` false).
   */
  restoreSnapshot(
    accountId: string,
    spaceId: string,
    noteId: string,
    snapshot: VersionSnapshot,
    now?: number,
  ): Promise<{
    backupId: string;
    backupSnapshot: VersionSnapshot;
    savedBackup: boolean;
    update: Uint8Array | null;
    saved: SavedLocalNote | null;
  }>;
  applyRemoteNoteUpdate(
    spaceId: string,
    noteId: string,
    update: Uint8Array,
    now?: number,
    authorId?: string,
    kind?: "change" | "checkpoint",
  ): Promise<StoredNote>;
  /** Replays another local Account's pending Note delta after a Space reset, marking any inserted row unfiled. */
  replayPendingNoteUpdate(
    spaceId: string,
    accountId: string,
    noteId: string,
    update: Uint8Array,
    now: number,
    authorId?: string,
    kind?: "change" | "checkpoint",
  ): Promise<StoredNote>;
  applyRemoteTreeUpdate(
    spaceId: string,
    update: Uint8Array,
    now?: number,
    authorId?: string,
    erasedFallbacks?: ReadonlyMap<string, ErasedNoteFallback>,
  ): Promise<{ newlyErased: string[]; unreferencedAttachments: string[] }>;
  /** Replays another local Account's pending tree delta after a Space reset, marking new Pages unfiled by them. */
  replayPendingTreeUpdate(
    spaceId: string,
    accountId: string,
    update: Uint8Array,
    now: number,
    authorId?: string,
  ): Promise<void>;
  listTrash(spaceId: string): Promise<TrashListingItem[]>;
  previewErase(spaceId: string, edit: TrashErasure): Promise<ErasePlan | undefined>;
  dropErasedOutbox(accountId: string, spaceId: string): Promise<number>;
  move(accountId: string, spaceId: string, noteId: string, parentId: string | null, now?: number): Promise<boolean>;
  setIcon(accountId: string, spaceId: string, noteId: string, icon: string | null, now?: number): Promise<boolean>;
  delete(accountId: string, spaceId: string, noteId: string, now?: number): Promise<boolean>;
  restore(accountId: string, spaceId: string, noteId: string, now?: number): Promise<boolean>;
  markErased(spaceId: string, noteId: string, now?: number): Promise<void>;
};

export function createNotesStore(driver: SqlDriver): NotesStore {
  return {
    async create(accountId, spaceId, input = {}) {
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      const doc = new NoteDoc(emptyNoteState);
      const deltas: Uint8Array[] = [];
      const docKind: NoteKind = input.kind === "base" ? "base" : "page";
      try {
        doc.onEdit((delta) => {
          deltas.push(delta);
        });
        if (input.title) {
          doc.title = input.title;
        }
        if (docKind === "base") {
          doc.setKind("base");
          doc.setBaseYaml(input.baseYaml ?? defaultBaseYaml);
        }
        const initialDelta = deltas.length > 0 ? mergeDocumentUpdates(deltas) : undefined;
        const state = doc.state;
        const title = doc.title;

        return await driver.transaction(async (tx) => {
          const spaceRows = await tx.query(`select read_to from spaces where id = ?`, [spaceId]);
          const spaceRow = spaceRows[0];
          if (!spaceRow) throw new Error(`Space not found: ${spaceId}`);
          const readTo = numberCol(spaceRow, "read_to");
          const authorId = await accountUserIdTx(tx, accountId);

          await tx.execute(
            `insert into notes (space_id, id, kind, state, title, parent_id, icon, created_at, updated_at, deleted_at,
                                erased, last_edited_by, unfiled_by)
             values (?, ?, ?, ?, ?, ?, null, ?, ?, null, 0, ?, ?)`,
            [spaceId, id, docKind, state, title, input.parentId ?? null, now, now, authorId, accountId],
          );
          await indexPageTx(tx, spaceId, id, doc);
          await applyTreeEditTx(
            tx,
            accountId,
            spaceId,
            { type: "addNote", id, parent: input.parentId ?? null, at: now },
            now,
          );
          if (initialDelta !== undefined) {
            await enqueueChangeTx(tx, accountId, spaceId, id, initialDelta, readTo, now);
          }
          const rows = await tx.query(
            `select space_id, id, kind, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased,
                    unfiled_by
             from notes where space_id = ? and id = ?`,
            [spaceId, id],
          );
          const saved = rows[0];
          if (!saved) throw new Error(`Page missing after create: ${id}`);
          return toStoredNote(saved);
        });
      } finally {
        doc.destroy();
      }
    },

    async get(spaceId, noteId) {
      const rows = await driver.query(
        `select space_id, id, kind, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased,
                unfiled_by
         from notes where space_id = ? and id = ?`,
        [spaceId, noteId],
      );
      return rows[0] ? toStoredNote(rows[0]) : undefined;
    },

    async list(spaceId) {
      const rows = await driver.query(
        `select space_id, id, kind, title, parent_id, icon, created_at, updated_at, deleted_at, erased
         from notes
         where space_id = ? and deleted_at is null and erased = 0
         order by created_at asc, id asc`,
        [spaceId],
      );
      return rows.map(toStoredNoteSummary);
    },

    async linkedFrom(spaceId, noteId) {
      const rows = await driver.query(
        `select n.space_id, n.id, n.kind, n.title, n.parent_id, n.icon, n.created_at, n.updated_at, n.deleted_at,
                n.erased
         from note_links l
         join notes n on n.space_id = l.space_id and n.id = l.from_note_id
         where l.space_id = ? and l.to_note_id = ? and n.deleted_at is null and n.erased = 0
         order by n.updated_at desc, n.id asc`,
        [spaceId, noteId],
      );
      return rows.map(toStoredNoteSummary);
    },

    async tasks(spaceId) {
      return listSpaceTasks(driver, spaceId);
    },

    async properties(spaceId) {
      return listSpaceProperties(driver, spaceId);
    },

    async propertyKeys(spaceId) {
      return listSpacePropertyKeys(driver, spaceId);
    },

    async tags(spaceId, excludeNoteId) {
      return listSpaceTags(driver, spaceId, excludeNoteId);
    },

    async recentAcrossSpaces(accountIds, limit, filter = "all", excludedSpaceIds = []) {
      if (accountIds.length === 0 || limit <= 0) return [];
      const placeholders = accountIds.map(() => "?").join(", ");
      const excludedClause =
        excludedSpaceIds.length > 0 ? `and n.space_id not in (${excludedSpaceIds.map(() => "?").join(", ")})` : "";
      const editorClause =
        filter === "you"
          ? `and n.last_edited_by is not null and exists (
               select 1 from account_spaces asp
               join accounts a on a.id = asp.account_id
               where asp.space_id = n.space_id
                 and asp.access != 'lost'
                 and asp.account_id in (${placeholders})
                 and a.user_id = n.last_edited_by
             )`
          : filter === "other"
            ? `and n.last_edited_by is not null and not exists (
                 select 1 from account_spaces asp
                 join accounts a on a.id = asp.account_id
                 where asp.space_id = n.space_id
                   and asp.access != 'lost'
                   and asp.account_id in (${placeholders})
                   and a.user_id = n.last_edited_by
               )`
            : "";
      const params: (string | number)[] = [
        ...accountIds,
        ...accountIds,
        ...excludedSpaceIds,
        ...(filter === "all" ? [] : accountIds),
        ...accountIds,
        limit,
      ];
      const rows = await driver.query(
        `select
           picked.account_id,
           picked.space_id,
           s.name as space_name,
           s.color as space_color,
           s.icon as space_icon,
           picked.note_id,
           picked.title,
           picked.icon,
           picked.updated_at,
           picked.last_edited_by,
           a.user_id as account_user_id,
           ku.display_name as editor_display_name,
           ku.username as editor_username
         from (
           select
             n.space_id,
             n.id as note_id,
             n.title,
             n.icon,
             n.updated_at,
             n.last_edited_by,
             -- Two WHERE-correlated subqueries instead of a correlated ORDER BY for sql.js WASM compatibility.
             coalesce(
               (
                 select asp.account_id
                 from account_spaces asp
                 join accounts acc on acc.id = asp.account_id
                 where asp.space_id = n.space_id
                   and asp.access != 'lost'
                   and asp.account_id in (${placeholders})
                   and acc.user_id = n.last_edited_by
                 order by asp.account_id asc
                 limit 1
               ),
               (
                 select asp.account_id
                 from account_spaces asp
                 join accounts acc on acc.id = asp.account_id
                 where asp.space_id = n.space_id
                   and asp.access != 'lost'
                   and asp.account_id in (${placeholders})
                 order by asp.account_id asc
                 limit 1
               )
             ) as account_id
           from notes n
           where n.deleted_at is null
             and n.erased = 0
             ${excludedClause}
             ${editorClause}
             and exists (
               select 1 from account_spaces asp
               where asp.space_id = n.space_id
                 and asp.access != 'lost'
                 and asp.account_id in (${placeholders})
             )
           order by n.updated_at desc, n.space_id asc, n.id asc
           limit ?
         ) picked
         join spaces s on s.id = picked.space_id
         join accounts a on a.id = picked.account_id
         left join known_users ku on ku.server_origin = a.server_origin and ku.user_id = picked.last_edited_by
         order by picked.updated_at desc, picked.space_id asc, picked.note_id asc`,
        params,
      );
      return rows.map((row) => {
        const lastEditedBy = nullableStringCol(row, "last_edited_by");
        const accountUserId = stringCol(row, "account_user_id");
        const editedBy: RecentPageEditor =
          lastEditedBy === null ? "unknown" : lastEditedBy === accountUserId ? "you" : "other";
        const displayName = nullableStringCol(row, "editor_display_name")?.trim() ?? "";
        const username = nullableStringCol(row, "editor_username")?.trim() ?? "";
        const editorName = editedBy === "other" ? displayName || username || null : null;
        return {
          accountId: stringCol(row, "account_id"),
          spaceId: stringCol(row, "space_id"),
          spaceName: stringCol(row, "space_name"),
          spaceColor: normalizeSpaceColor(nullableStringCol(row, "space_color")),
          spaceIcon: nullableStringCol(row, "space_icon"),
          noteId: stringCol(row, "note_id"),
          title: stringCol(row, "title"),
          icon: nullableStringCol(row, "icon"),
          updatedAt: numberCol(row, "updated_at"),
          editedBy,
          editorName,
        };
      });
    },

    async saveLocalUpdate(accountId, spaceId, noteId, delta, now = Date.now()) {
      return driver.transaction(async (tx) => {
        const spaceRows = await tx.query(`select read_to from spaces where id = ?`, [spaceId]);
        const spaceRow = spaceRows[0];
        if (!spaceRow) throw new Error(`Space not found: ${spaceId}`);
        const readTo = numberCol(spaceRow, "read_to");

        const noteRows = await tx.query(
          `select state, title, deleted_at, erased from notes where space_id = ? and id = ?`,
          [spaceId, noteId],
        );
        const noteRow = noteRows[0];
        if (!noteRow) throw new Error("That page no longer exists.");
        if (boolCol(noteRow, "erased")) throw new Error("That page no longer exists; it was erased.");

        const authorId = await accountUserIdTx(tx, accountId);
        const doc = new NoteDoc(nullableBytesCol(noteRow, "state") ?? emptyNoteState);
        let references: ReferenceChanges;
        try {
          doc.apply(delta);
          await tx.execute(
            `update notes set kind = ?, state = ?, title = ?, updated_at = ?, last_edited_by = ?
             where space_id = ? and id = ?`,
            [doc.kind, doc.state, doc.title, now, authorId, spaceId, noteId],
          );
          references = await storeNoteReferencesTx(tx, spaceId, noteId, doc);
          await storeNoteTasksTx(tx, spaceId, noteId, doc);
          await storeNotePropertiesTx(tx, spaceId, noteId, doc);
          await storeNoteTagsTx(tx, spaceId, noteId, doc);
          if (doc.title !== stringCol(noteRow, "title")) {
            await reindexTaskLinksTx(tx, spaceId, [noteId]);
          }
          await indexPageTx(tx, spaceId, noteId, doc);
        } finally {
          doc.destroy();
        }
        if (nullableNumberCol(noteRow, "deleted_at") !== null) {
          await reprojectTreeTx(tx, spaceId, now);
        }
        await enqueueChangeTx(tx, accountId, spaceId, noteId, delta, readTo, now);

        const rows = await tx.query(
          `select space_id, id, kind, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased,
                  unfiled_by
           from notes where space_id = ? and id = ?`,
          [spaceId, noteId],
        );
        const updated = rows[0];
        if (!updated) throw new Error(`Page missing after update: ${noteId}`);
        const saved = toStoredNote(updated);
        return {
          ...saved,
          titleChanged: saved.title !== stringCol(noteRow, "title"),
          restored: nullableNumberCol(noteRow, "deleted_at") !== null && saved.deletedAt === null,
          ...references,
        };
      });
    },

    async restoreSnapshot(accountId, spaceId, noteId, snapshot, now = Date.now()) {
      return driver.transaction(async (tx) => {
        const spaceRows = await tx.query(`select read_to from spaces where id = ?`, [spaceId]);
        const spaceRow = spaceRows[0];
        if (!spaceRow) throw new Error(`Space not found: ${spaceId}`);
        const readTo = numberCol(spaceRow, "read_to");

        const noteRows = await tx.query(
          `select state, title, deleted_at, erased from notes where space_id = ? and id = ?`,
          [spaceId, noteId],
        );
        const noteRow = noteRows[0];
        if (!noteRow) throw new Error("That page no longer exists.");
        if (boolCol(noteRow, "erased")) throw new Error("That page no longer exists; it was erased.");

        const authorId = await accountUserIdTx(tx, accountId);
        const doc = new NoteDoc(nullableBytesCol(noteRow, "state") ?? emptyNoteState);
        let references: ReferenceChanges | undefined;
        let update: Uint8Array | null = null;
        let savedBackup: boolean;
        let backupId: string;
        let backupSnapshot: VersionSnapshot;
        try {
          const before = doc.snapshot;
          backupSnapshot = before;
          const backupPayload = encodeVersionPayload(before);
          if (backupPayload === undefined) {
            throw new Error("This page is too large to back up before restoring.");
          }
          const backup = await recordLocalVersionTx(tx, accountId, spaceId, noteId, now, backupPayload, before.title);
          backupId = backup.id;
          savedBackup = backup.saved;

          const edits: Uint8Array[] = [];
          const stop = doc.onEdit((edit) => edits.push(edit));
          doc.replaceSnapshot(snapshot);
          stop();
          if (edits.length > 0) {
            update = mergeDocumentUpdates(edits);
            await tx.execute(
              `update notes set state = ?, title = ?, updated_at = ?, last_edited_by = ?
               where space_id = ? and id = ?`,
              [doc.state, doc.title, now, authorId, spaceId, noteId],
            );
            references = await storeNoteReferencesTx(tx, spaceId, noteId, doc);
            await storeNoteTasksTx(tx, spaceId, noteId, doc);
            await storeNotePropertiesTx(tx, spaceId, noteId, doc);
            await storeNoteTagsTx(tx, spaceId, noteId, doc);
            if (doc.title !== stringCol(noteRow, "title")) {
              await reindexTaskLinksTx(tx, spaceId, [noteId]);
            }
            await indexPageTx(tx, spaceId, noteId, doc);
          }
        } finally {
          doc.destroy();
        }
        if (update === null || references === undefined) {
          return { backupId, backupSnapshot, savedBackup, update: null, saved: null };
        }
        if (nullableNumberCol(noteRow, "deleted_at") !== null) {
          await reprojectTreeTx(tx, spaceId, now);
        }
        await enqueueChangeTx(tx, accountId, spaceId, noteId, update, readTo, now);

        const rows = await tx.query(
          `select space_id, id, kind, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased,
                  unfiled_by
           from notes where space_id = ? and id = ?`,
          [spaceId, noteId],
        );
        const updated = rows[0];
        if (!updated) throw new Error(`Page missing after update: ${noteId}`);
        const savedNote = toStoredNote(updated);
        return {
          backupId,
          backupSnapshot,
          savedBackup,
          update,
          saved: {
            ...savedNote,
            titleChanged: savedNote.title !== stringCol(noteRow, "title"),
            restored: nullableNumberCol(noteRow, "deleted_at") !== null && savedNote.deletedAt === null,
            ...references,
          },
        };
      });
    },

    async applyRemoteNoteUpdate(spaceId, noteId, update, now = Date.now(), authorId, kind = "change") {
      return applyNoteUpdate(driver, spaceId, noteId, update, now, authorId, kind, null);
    },

    async replayPendingNoteUpdate(spaceId, accountId, noteId, update, now, authorId, kind = "change") {
      return applyNoteUpdate(driver, spaceId, noteId, update, now, authorId, kind, accountId);
    },

    async applyRemoteTreeUpdate(spaceId, update, now = Date.now(), authorId, erasedFallbacks) {
      const { newlyErased, unreferencedAttachments } = await driver.transaction((tx) =>
        applyRemoteTreeUpdateTx(tx, spaceId, update, now, authorId, erasedFallbacks),
      );
      return { newlyErased, unreferencedAttachments };
    },

    async replayPendingTreeUpdate(spaceId, accountId, update, now, authorId) {
      await driver.transaction((tx) => replayPendingTreeUpdateTx(tx, spaceId, accountId, update, now, authorId));
    },

    async listTrash(spaceId) {
      return driver.transaction((tx) => listTrashTx(tx, spaceId));
    },

    async previewErase(spaceId, edit) {
      return driver.transaction((tx) => previewEraseTx(tx, spaceId, edit));
    },

    async dropErasedOutbox(accountId, spaceId) {
      return driver.transaction(async (tx) => {
        const where = `account_id = ? and space_id = ? and exists (
          select 1 from notes n where n.space_id = outbox.space_id and n.id = outbox.document and n.erased = 1
        )`;
        const rows = await tx.query(`select count(*) as total from outbox where ${where}`, [accountId, spaceId]);
        const count = rows[0] ? numberCol(rows[0], "total") : 0;
        if (count > 0) await tx.execute(`delete from outbox where ${where}`, [accountId, spaceId]);
        return count;
      });
    },

    async move(accountId, spaceId, noteId, parentId, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(
          tx,
          accountId,
          spaceId,
          { type: "move", item: { kind: "note", id: noteId }, parent: parentId },
          now,
        ),
      );
      return delta !== undefined;
    },

    async setIcon(accountId, spaceId, noteId, icon, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(tx, accountId, spaceId, { type: "setIcon", item: { kind: "note", id: noteId }, icon }, now),
      );
      return delta !== undefined;
    },

    async delete(accountId, spaceId, noteId, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(tx, accountId, spaceId, { type: "delete", item: { kind: "note", id: noteId }, at: now }, now),
      );
      return delta !== undefined;
    },

    async restore(accountId, spaceId, noteId, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(tx, accountId, spaceId, { type: "restore", item: { kind: "note", id: noteId } }, now),
      );
      return delta !== undefined;
    },

    async markErased(spaceId, noteId, now = Date.now()) {
      await driver.transaction(async (tx) => {
        await tx.execute(
          `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at,
                              erased, last_edited_by, unfiled_by)
           values (?, ?, null, '', null, null, null, ?, ?, 1, null, null)
           on conflict (space_id, id) do update set
             state = null,
             title = '',
             deleted_at = coalesce(notes.deleted_at, excluded.deleted_at),
             erased = 1,
             last_edited_by = null,
             unfiled_by = null,
             updated_at = excluded.updated_at`,
          [spaceId, noteId, now, now],
        );
        await dropNoteReferencesTx(tx, spaceId, noteId);
        await dropNoteTasksTx(tx, spaceId, noteId);
        await dropNotePropertiesTx(tx, spaceId, noteId);
        await dropNoteTagsTx(tx, spaceId, noteId);
        await dropNoteCommentsTx(tx, spaceId, noteId);
        await dropNoteVersionsTx(tx, spaceId, noteId);
        await forgetPageTx(tx, spaceId, noteId);
      });
    },
  };
}

async function applyNoteUpdate(
  driver: SqlDriver,
  spaceId: string,
  noteId: string,
  update: Uint8Array,
  now: number,
  authorId: string | undefined,
  kind: "change" | "checkpoint",
  insertUnfiledBy: string | null,
): Promise<StoredNote> {
  return driver.transaction(async (tx) => {
    const rows = await tx.query(
      `select state, title, erased, last_edited_by from notes where space_id = ? and id = ?`,
      [spaceId, noteId],
    );
    const existing = rows[0];
    if (!existing || !boolCol(existing, "erased")) {
      const prevState = existing ? nullableBytesCol(existing, "state") : null;
      const doc = new NoteDoc(prevState ?? emptyNoteState);
      let changed = true;
      try {
        doc.apply(update);
        const nextState = doc.state;
        const title = doc.title;
        const editor = authorId ?? null;
        if (!existing) {
          await tx.execute(
            `insert into notes (space_id, id, kind, state, title, parent_id, icon, created_at, updated_at, deleted_at,
                                erased, last_edited_by, unfiled_by)
             values (?, ?, ?, ?, ?, null, null, ?, ?, null, 0, ?, ?)`,
            [spaceId, noteId, doc.kind, nextState, title, now, now, editor, insertUnfiledBy],
          );
        } else if (prevState !== null && bytesEqual(prevState, nextState)) {
          changed = false;
          if (kind === "change") {
            // An echoed change record already merged locally still carries the authoritative server timestamp and
            // author (N6).
            await tx.execute(`update notes set updated_at = ?, last_edited_by = ? where space_id = ? and id = ?`, [
              now,
              editor,
              spaceId,
              noteId,
            ]);
          } else if (nullableStringCol(existing, "last_edited_by") === null && editor !== null) {
            // Redundant checkpoints preserve updated_at and existing attribution, filling only when previously unknown.
            await tx.execute(`update notes set last_edited_by = ? where space_id = ? and id = ?`, [
              editor,
              spaceId,
              noteId,
            ]);
          }
        } else {
          await tx.execute(
            `update notes set kind = ?, state = ?, title = ?, updated_at = ?, last_edited_by = ?
             where space_id = ? and id = ?`,
            [doc.kind, nextState, title, now, editor, spaceId, noteId],
          );
        }
        if (changed) {
          await storeNoteReferencesTx(tx, spaceId, noteId, doc);
          await storeNoteTasksTx(tx, spaceId, noteId, doc);
          await storeNotePropertiesTx(tx, spaceId, noteId, doc);
          await storeNoteTagsTx(tx, spaceId, noteId, doc);
          if (!existing || title !== stringCol(existing, "title")) {
            await reindexTaskLinksTx(tx, spaceId, [noteId]);
          }
          await indexPageTx(tx, spaceId, noteId, doc);
        }
      } finally {
        doc.destroy();
      }
      if (changed) await reprojectTreeTx(tx, spaceId, now);
    }

    const savedRows = await tx.query(
      `select space_id, id, kind, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased, unfiled_by
       from notes where space_id = ? and id = ?`,
      [spaceId, noteId],
    );
    const saved = savedRows[0];
    if (!saved) throw new Error(`Page missing after remote update: ${noteId}`);
    return toStoredNote(saved);
  });
}

async function accountUserIdTx(tx: SqlConnection, accountId: string): Promise<string | null> {
  const rows = await tx.query(`select user_id from accounts where id = ?`, [accountId]);
  return rows[0] ? stringCol(rows[0], "user_id") : null;
}

function toStoredNoteSummary(row: SqlRow): StoredNoteSummary {
  const rawKind = row.kind;
  return {
    spaceId: stringCol(row, "space_id"),
    id: stringCol(row, "id"),
    kind: rawKind === "base" ? "base" : "page",
    title: stringCol(row, "title"),
    parentId: nullableStringCol(row, "parent_id"),
    icon: nullableStringCol(row, "icon"),
    createdAt: nullableNumberCol(row, "created_at"),
    updatedAt: numberCol(row, "updated_at"),
    deletedAt: nullableNumberCol(row, "deleted_at"),
    erased: boolCol(row, "erased"),
  };
}

function toStoredNote(row: SqlRow): StoredNote {
  return {
    ...toStoredNoteSummary(row),
    state: nullableBytesCol(row, "state") ?? emptyNoteState,
    unfiledBy: nullableStringCol(row, "unfiled_by"),
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

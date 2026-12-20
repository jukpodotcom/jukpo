// Projects SpaceTree CRDT state into `folders`, `notes`, and `trash_items`, lists Trash, and previews erasures.
import { blockAttachmentIds } from "@jukpo/core/note-doc";
import { treeDocument } from "@jukpo/core/record";
import {
  noteIdsInTreeUpdate,
  SpaceTree,
  type NoteStates,
  type TreeEdit,
  type TreeItem,
  type TreeView,
} from "@jukpo/core/space-tree";
import { decodeVersionPayload } from "@jukpo/core/versions";
import type { SqlConnection } from "../ports";
import { dropNoteCommentsTx } from "./comments";
import { dropNotePropertiesTx } from "./note-properties";
import { dropNoteTagsTx } from "./note-tags";
import { dropNoteReferencesTx } from "./note-references";
import { enqueueChangeTx } from "./outbox";
import { reindexTaskLinksTx } from "./note-tasks";
import { keepErasedEditsTx, type ErasedNoteFallback } from "./refused-edits";
import { forgetPageTx, indexBlankPageTx, reindexLinksToPagesTx } from "./search";
import { dropNoteVersionsTx } from "./versions";
import {
  boolCol,
  bytesCol,
  nullableBytesCol,
  nullableNumberCol,
  nullableStringCol,
  numberCol,
  stringCol,
} from "./schema";

export type TrashErasure = { type: "erase"; item: TreeItem } | { type: "emptyTrash" };

export type ErasePlan = {
  readTo: number;
  delta: Uint8Array;
  erasedNoteIds: string[];
  unreferencedAttachmentIds: string[];
};

export type ProjectionResult = {
  newlyErased: string[];
  unreferencedAttachments: string[];
};

export type TrashListingItem = {
  item: TreeItem;
  label: string;
  icon: string | null;
  deletedAt: number;
  noteCount: number;
};

export async function applyTreeEditTx(
  tx: SqlConnection,
  accountId: string,
  spaceId: string,
  edit: TreeEdit,
  now: number,
): Promise<{ view: TreeView; delta: Uint8Array | undefined }> {
  return withSpaceTreeTx(tx, spaceId, async ({ tree, readTo, noteStates }) => {
    const delta = tree.edit(edit, noteStates);
    const view = tree.view(noteStates);
    if (delta !== undefined) {
      const nextState = tree.state;
      await tx.execute(`update spaces set tree_state = ?, updated_at = ? where id = ?`, [nextState, now, spaceId]);
      await projectTreeViewTx(tx, spaceId, view, now);
      await enqueueChangeTx(tx, accountId, spaceId, treeDocument, delta, readTo, now);
    }
    return { view, delta };
  });
}

/** Clears `unfiled_by` for `accountId` in `spaceId` once its last pending `tree` outbox entry is acknowledged. */
export async function markAccountNotesFiledTx(tx: SqlConnection, spaceId: string, accountId: string): Promise<void> {
  await tx.execute(`update notes set unfiled_by = null where space_id = ? and unfiled_by = ?`, [spaceId, accountId]);
}

export async function applyRemoteTreeUpdateTx(
  tx: SqlConnection,
  spaceId: string,
  update: Uint8Array,
  now: number,
  authorId?: string,
  erasedFallbacks?: ReadonlyMap<string, ErasedNoteFallback>,
): Promise<{ view: TreeView; newlyErased: string[]; unreferencedAttachments: string[] }> {
  return applyTreeDeltaTx(tx, spaceId, update, now, authorId, erasedFallbacks, {
    mode: "remote",
    filedNotes: noteIdsInTreeUpdate(update),
  });
}

export async function replayPendingTreeUpdateTx(
  tx: SqlConnection,
  spaceId: string,
  accountId: string,
  update: Uint8Array,
  now: number,
  authorId?: string,
): Promise<void> {
  await applyTreeDeltaTx(tx, spaceId, update, now, authorId, undefined, { mode: "pending", accountId });
}

async function applyTreeDeltaTx(
  tx: SqlConnection,
  spaceId: string,
  update: Uint8Array,
  now: number,
  authorId: string | undefined,
  erasedFallbacks: ReadonlyMap<string, ErasedNoteFallback> | undefined,
  origin: TreeProjectionOrigin,
): Promise<{ view: TreeView; newlyErased: string[]; unreferencedAttachments: string[] }> {
  return withSpaceTreeTx(tx, spaceId, async ({ tree, noteStates }) => {
    tree.apply(update);
    const nextState = tree.state;
    const view = tree.view(noteStates);
    await tx.execute(`update spaces set tree_state = ?, updated_at = ? where id = ?`, [nextState, now, spaceId]);
    const { newlyErased, unreferencedAttachments } = await projectTreeViewTx(
      tx,
      spaceId,
      view,
      now,
      authorId,
      erasedFallbacks,
      origin,
    );
    return { view, newlyErased, unreferencedAttachments };
  });
}

export async function listTrashTx(tx: SqlConnection, spaceId: string): Promise<TrashListingItem[]> {
  const rows = await tx.query(
    `select
       t.kind as kind,
       t.id as id,
       t.deleted_at as deleted_at,
       t.note_count as note_count,
       case when t.kind = 'folder' then coalesce(f.name, 'Folder') else coalesce(n.title, '') end as label,
       case when t.kind = 'folder' then f.icon else n.icon end as icon
     from trash_items t
     left join folders f on t.kind = 'folder' and f.space_id = t.space_id and f.id = t.id
     left join notes n on t.kind = 'note' and n.space_id = t.space_id and n.id = t.id
     where t.space_id = ?
     order by t.deleted_at desc, t.id asc`,
    [spaceId],
  );
  return rows.map((row) => ({
    item: { kind: stringCol(row, "kind") === "folder" ? "folder" : "note", id: stringCol(row, "id") },
    label: stringCol(row, "label"),
    icon: nullableStringCol(row, "icon"),
    deletedAt: numberCol(row, "deleted_at"),
    noteCount: numberCol(row, "note_count"),
  }));
}

/** Computes a SpaceTree erase delta, newly erased Pages, and Attachments left unreferenced by those Pages. */
export async function previewEraseTx(
  tx: SqlConnection,
  spaceId: string,
  edit: TrashErasure,
): Promise<ErasePlan | undefined> {
  return withSpaceTreeTx(tx, spaceId, async ({ tree, readTo, noteStates }) => {
    const beforeErased = new Set(tree.view(noteStates).erasedNotes);
    let delta: Uint8Array | undefined;
    try {
      delta = tree.edit(edit, noteStates);
    } catch {
      return undefined;
    }
    if (delta === undefined) return undefined;
    const afterView = tree.view(noteStates);
    const erasedNoteIds = afterView.erasedNotes.filter((id) => !beforeErased.has(id));
    const unreferencedAttachmentIds = await findUnreferencedAfterEraseTx(tx, spaceId, erasedNoteIds);
    return { readTo, delta, erasedNoteIds, unreferencedAttachmentIds };
  });
}

async function findUnreferencedAfterEraseTx(
  tx: SqlConnection,
  spaceId: string,
  erasedNoteIds: readonly string[],
): Promise<string[]> {
  if (erasedNoteIds.length === 0) return [];
  const placeholders = erasedNoteIds.map(() => "?").join(", ");
  const rows = await tx.query(
    `select distinct a.attachment_id
     from note_attachments a
     where a.space_id = ?
       and a.note_id in (${placeholders})
       and not exists (
         select 1 from note_attachments other
         where other.space_id = a.space_id
           and other.attachment_id = a.attachment_id
           and other.note_id not in (${placeholders})
       )`,
    [spaceId, ...erasedNoteIds, ...erasedNoteIds],
  );
  const candidateSet = new Set(rows.map((row) => stringCol(row, "attachment_id")));
  // Also consider Attachments referenced only by Versions of the erased Pages so they are not stranded on the Server.
  const erasedVersionIds = await tx.query(
    `select id from note_versions where space_id = ? and note_id in (${placeholders})`,
    [spaceId, ...erasedNoteIds],
  );
  for (const { id } of erasedVersionIds) {
    if (typeof id !== "string") continue;
    const [row] = await tx.query(`select payload from note_versions where space_id = ? and id = ?`, [spaceId, id]);
    const raw = row?.payload;
    if (!(raw instanceof Uint8Array)) continue;
    const snapshot = decodeVersionPayload(raw);
    if (snapshot === undefined) continue;
    for (const attachmentId of blockAttachmentIds(snapshot.blocks)) {
      if (candidateSet.has(attachmentId)) continue;
      const live = await tx.query(
        `select 1 as found from note_attachments
         where space_id = ? and attachment_id = ? and note_id not in (${placeholders}) limit 1`,
        [spaceId, attachmentId, ...erasedNoteIds],
      );
      if (live.length === 0) candidateSet.add(attachmentId);
    }
  }
  if (candidateSet.size === 0) return [];
  // Single pass over surviving Version IDs, loading one payload at a time to keep memory O(1) per Version.
  const versionIds = await tx.query(
    `select id from note_versions where space_id = ? and note_id not in (${placeholders})`,
    [spaceId, ...erasedNoteIds],
  );
  for (const { id } of versionIds) {
    if (typeof id !== "string") continue;
    const [row] = await tx.query(`select payload from note_versions where space_id = ? and id = ?`, [spaceId, id]);
    const raw = row?.payload;
    if (!(raw instanceof Uint8Array)) continue;
    const snapshot = decodeVersionPayload(raw);
    if (snapshot !== undefined) {
      for (const attachmentId of blockAttachmentIds(snapshot.blocks)) {
        candidateSet.delete(attachmentId);
        if (candidateSet.size === 0) return [];
      }
    } else {
      // Unknown payload format from a newer App: conservatively keep any candidate UUID that appears in it.
      const text = new TextDecoder().decode(raw);
      for (const attachmentId of [...candidateSet]) {
        if (text.includes(attachmentId)) {
          candidateSet.delete(attachmentId);
          if (candidateSet.size === 0) return [];
        }
      }
    }
  }
  return [...candidateSet];
}

export async function reprojectTreeTx(tx: SqlConnection, spaceId: string, now: number): Promise<TreeView> {
  return withSpaceTreeTx(tx, spaceId, async ({ tree, noteStates }) => {
    const view = tree.view(noteStates);
    await projectTreeViewTx(tx, spaceId, view, now);
    return view;
  });
}

type LoadedSpaceTree = { tree: SpaceTree; readTo: number; noteStates: NoteStates };

/** Runs `use` on the Space's stored tree and Page states, then destroys the tree; throws for an unknown Space. */
async function withSpaceTreeTx<T>(
  tx: SqlConnection,
  spaceId: string,
  use: (loaded: LoadedSpaceTree) => Promise<T>,
): Promise<T> {
  const [spaceRow] = await tx.query(`select tree_state, read_to from spaces where id = ?`, [spaceId]);
  if (spaceRow === undefined) throw new Error(`Space not found: ${spaceId}`);
  const noteStates = await loadNoteStatesTx(tx, spaceId);
  const tree = new SpaceTree(bytesCol(spaceRow, "tree_state"));
  try {
    return await use({ tree, readTo: numberCol(spaceRow, "read_to"), noteStates });
  } finally {
    tree.destroy();
  }
}

export async function loadNoteStatesTx(tx: SqlConnection, spaceId: string): Promise<NoteStates> {
  const rows = await tx.query(`select id, state, erased from notes where space_id = ?`, [spaceId]);
  const map = new Map<string, Uint8Array | "erased">();
  for (const row of rows) {
    const id = stringCol(row, "id");
    if (boolCol(row, "erased")) {
      map.set(id, "erased");
      continue;
    }
    const state = nullableBytesCol(row, "state");
    if (state !== null) map.set(id, state);
  }
  return (id) => map.get(id);
}

type TreeProjectionOrigin =
  { mode: "local" } | { mode: "remote"; filedNotes: ReadonlySet<string> } | { mode: "pending"; accountId: string };

export async function projectTreeViewTx(
  tx: SqlConnection,
  spaceId: string,
  view: TreeView,
  now: number,
  authorId?: string,
  erasedFallbacks?: ReadonlyMap<string, ErasedNoteFallback>,
  origin: TreeProjectionOrigin = { mode: "local" },
): Promise<ProjectionResult> {
  await tx.execute(`delete from folders where space_id = ?`, [spaceId]);
  for (const folder of view.folders) {
    await tx.execute(
      `insert into folders (space_id, id, parent_id, name, icon, created_at, deleted_at)
       values (?, ?, ?, ?, ?, ?, ?)`,
      [spaceId, folder.id, folder.parent, folder.name, folder.icon, folder.createdAt, folder.deletedAt],
    );
  }

  await tx.execute(`delete from trash_items where space_id = ?`, [spaceId]);
  for (const entry of view.trash) {
    const noteCount = entry.item.kind === "folder" ? entry.notes.length : 1;
    await tx.execute(`insert into trash_items (space_id, kind, id, deleted_at, note_count) values (?, ?, ?, ?, ?)`, [
      spaceId,
      entry.item.kind,
      entry.item.id,
      entry.deletedAt,
      noteCount,
    ]);
  }

  const trashChanged: string[] = [];
  for (const note of view.notes) {
    const existing = await tx.query(`select deleted_at from notes where space_id = ? and id = ?`, [spaceId, note.id]);
    const stored = existing[0];
    if (stored === undefined) {
      const unfiledBy = origin.mode === "pending" ? origin.accountId : null;
      await tx.execute(
        `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at,
                            erased, last_edited_by, unfiled_by)
         values (?, ?, null, '', ?, ?, ?, ?, ?, 0, ?, ?)`,
        [spaceId, note.id, note.parent, note.icon, note.createdAt, now, note.deletedAt, authorId ?? null, unfiledBy],
      );
      await indexBlankPageTx(tx, spaceId, note.id);
    } else {
      const clearUnfiled = origin.mode === "remote" && origin.filedNotes.has(note.id) ? 1 : 0;
      await tx.execute(
        `update notes
         set parent_id = ?, icon = ?, created_at = ?, deleted_at = ?,
             unfiled_by = case when ? then null else unfiled_by end
         where space_id = ? and id = ?`,
        [note.parent, note.icon, note.createdAt, note.deletedAt, clearUnfiled, spaceId, note.id],
      );
      if ((nullableNumberCol(stored, "deleted_at") === null) !== (note.deletedAt === null)) trashChanged.push(note.id);
    }
  }
  await reindexLinksToPagesTx(tx, spaceId, trashChanged);
  await reindexTaskLinksTx(tx, spaceId, trashChanged);

  const newlyErased: string[] = [];
  for (const erasedId of view.erasedNotes) {
    const existing = await tx.query(`select erased from notes where space_id = ? and id = ?`, [spaceId, erasedId]);
    if (existing[0] !== undefined && boolCol(existing[0], "erased")) continue;
    newlyErased.push(erasedId);
  }
  const unreferencedAttachments = await findUnreferencedAfterEraseTx(tx, spaceId, newlyErased);

  for (const erasedId of newlyErased) {
    await keepErasedEditsTx(tx, spaceId, erasedId, now, erasedFallbacks?.get(erasedId));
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
      [spaceId, erasedId, now, now],
    );
    await dropNoteReferencesTx(tx, spaceId, erasedId);
    await dropNotePropertiesTx(tx, spaceId, erasedId);
    await dropNoteTagsTx(tx, spaceId, erasedId);
    await tx.execute(`delete from note_tasks where space_id = ? and note_id = ?`, [spaceId, erasedId]);
    await dropNoteCommentsTx(tx, spaceId, erasedId);
    await dropNoteVersionsTx(tx, spaceId, erasedId);
    await forgetPageTx(tx, spaceId, erasedId);
  }
  await reindexTaskLinksTx(tx, spaceId, newlyErased);
  return { newlyErased, unreferencedAttachments };
}

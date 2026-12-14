// Projects a SpaceTree CRDT state into the `folders` and `notes` SQL tables inside an active transaction.
import { treeDocument } from "@jukpo/core/record";
import { SpaceTree, type NoteStates, type TreeEdit, type TreeView } from "@jukpo/core/space-tree";
import type { SqlConnection } from "../ports";
import { enqueueChangeTx } from "./outbox";
import { reindexTaskLinksTx } from "./note-tasks";
import { forgetPageTx, indexBlankPageTx, reindexLinksToPagesTx } from "./search";
import { boolCol, bytesCol, nullableBytesCol, nullableNumberCol, numberCol, stringCol } from "./schema";

export async function applyTreeEditTx(
  tx: SqlConnection,
  accountId: string,
  spaceId: string,
  edit: TreeEdit,
  now: number,
): Promise<{ view: TreeView; delta: Uint8Array | undefined }> {
  const spaceRows = await tx.query(`select tree_state, read_to from spaces where id = ?`, [spaceId]);
  const spaceRow = spaceRows[0];
  if (!spaceRow) throw new Error(`Space not found: ${spaceId}`);

  const treeState = bytesCol(spaceRow, "tree_state");
  const readTo = numberCol(spaceRow, "read_to");
  const noteStates = await loadNoteStatesTx(tx, spaceId);

  const tree = new SpaceTree(treeState);
  try {
    const delta = tree.edit(edit, noteStates);
    const view = tree.view(noteStates);
    if (delta !== undefined) {
      const nextState = tree.state;
      await tx.execute(`update spaces set tree_state = ?, updated_at = ? where id = ?`, [nextState, now, spaceId]);
      await projectTreeViewTx(tx, spaceId, view, now);
      await enqueueChangeTx(tx, accountId, spaceId, treeDocument, delta, readTo, now);
    }
    return { view, delta };
  } finally {
    tree.destroy();
  }
}

export async function applyRemoteTreeUpdateTx(
  tx: SqlConnection,
  spaceId: string,
  update: Uint8Array,
  now: number,
  authorId?: string,
): Promise<TreeView> {
  const spaceRows = await tx.query(`select tree_state from spaces where id = ?`, [spaceId]);
  const spaceRow = spaceRows[0];
  if (!spaceRow) throw new Error(`Space not found: ${spaceId}`);

  const noteStates = await loadNoteStatesTx(tx, spaceId);
  const tree = new SpaceTree(bytesCol(spaceRow, "tree_state"));
  try {
    tree.apply(update);
    const nextState = tree.state;
    const view = tree.view(noteStates);
    await tx.execute(`update spaces set tree_state = ?, updated_at = ? where id = ?`, [nextState, now, spaceId]);
    await projectTreeViewTx(tx, spaceId, view, now, authorId);
    return view;
  } finally {
    tree.destroy();
  }
}

export async function reprojectTreeTx(tx: SqlConnection, spaceId: string, now: number): Promise<TreeView> {
  const spaceRows = await tx.query(`select tree_state from spaces where id = ?`, [spaceId]);
  const spaceRow = spaceRows[0];
  if (!spaceRow) throw new Error(`Space not found: ${spaceId}`);

  const noteStates = await loadNoteStatesTx(tx, spaceId);
  const tree = new SpaceTree(bytesCol(spaceRow, "tree_state"));
  try {
    const view = tree.view(noteStates);
    await projectTreeViewTx(tx, spaceId, view, now);
    return view;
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

export async function projectTreeViewTx(
  tx: SqlConnection,
  spaceId: string,
  view: TreeView,
  now: number,
  authorId?: string,
): Promise<void> {
  await tx.execute(`delete from folders where space_id = ?`, [spaceId]);
  for (const folder of view.folders) {
    await tx.execute(
      `insert into folders (space_id, id, parent_id, name, icon, created_at, deleted_at)
       values (?, ?, ?, ?, ?, ?, ?)`,
      [spaceId, folder.id, folder.parent, folder.name, folder.icon, folder.createdAt, folder.deletedAt],
    );
  }

  const trashChanged: string[] = [];
  for (const note of view.notes) {
    const existing = await tx.query(`select deleted_at from notes where space_id = ? and id = ?`, [spaceId, note.id]);
    const stored = existing[0];
    if (stored === undefined) {
      await tx.execute(
        `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased, last_edited_by)
         values (?, ?, null, '', ?, ?, ?, ?, ?, 0, ?)`,
        [spaceId, note.id, note.parent, note.icon, note.createdAt, now, note.deletedAt, authorId ?? null],
      );
      await indexBlankPageTx(tx, spaceId, note.id);
    } else {
      await tx.execute(
        `update notes set parent_id = ?, icon = ?, created_at = ?, deleted_at = ?
         where space_id = ? and id = ?`,
        [note.parent, note.icon, note.createdAt, note.deletedAt, spaceId, note.id],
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
    await tx.execute(
      `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased, last_edited_by)
       values (?, ?, null, '', null, null, null, ?, ?, 1, null)
       on conflict (space_id, id) do update set
         state = null,
         title = '',
         deleted_at = coalesce(notes.deleted_at, excluded.deleted_at),
         erased = 1,
         last_edited_by = null,
         updated_at = excluded.updated_at`,
      [spaceId, erasedId, now, now],
    );
    await tx.execute(`delete from note_tasks where space_id = ? and note_id = ?`, [spaceId, erasedId]);
    await forgetPageTx(tx, spaceId, erasedId);
    newlyErased.push(erasedId);
  }
  await reindexTaskLinksTx(tx, spaceId, newlyErased);
}

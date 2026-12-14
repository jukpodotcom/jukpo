// Materialized to-do checklist index (`note_tasks`) kept in sync with each Note's Yjs body so Space and Folder
// overviews can aggregate checkboxes across Pages without decoding every NoteDoc.
import { NoteDoc } from "@jukpo/core/note-doc";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { boolCol, bytesCol, numberCol, stringCol } from "./schema";

export type StoredTask = {
  noteId: string;
  index: number;
  text: string;
  checked: boolean;
};

/** Replaces a Note's stored tasks to match `doc`; returns true when the task list changed. */
export async function storeNoteTasksTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  doc: NoteDoc,
): Promise<boolean> {
  const next = doc.tasks;
  const rows = await tx.query(
    `select position, text, checked from note_tasks where space_id = ? and note_id = ? order by position asc`,
    [spaceId, noteId],
  );
  if (
    rows.length === next.length &&
    rows.every((row, i) => {
      const task = next[i];
      return (
        task !== undefined &&
        numberCol(row, "position") === task.index &&
        stringCol(row, "text") === task.text &&
        boolCol(row, "checked") === task.checked
      );
    })
  ) {
    return false;
  }

  await tx.execute(`delete from note_tasks where space_id = ? and note_id = ?`, [spaceId, noteId]);
  for (const task of next) {
    await tx.execute(`insert into note_tasks (space_id, note_id, position, text, checked) values (?, ?, ?, ?, ?)`, [
      spaceId,
      noteId,
      task.index,
      task.text,
      task.checked ? 1 : 0,
    ]);
  }
  return true;
}

/** Removes all indexed tasks for an erased Note. */
export async function dropNoteTasksTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  await tx.execute(`delete from note_tasks where space_id = ? and note_id = ?`, [spaceId, noteId]);
}

/** Backfills `note_tasks` for all non-erased Notes during the v4 -> v5 schema migration. */
export async function indexAllNoteTasksTx(tx: SqlConnection): Promise<void> {
  const rows = await tx.query(`select space_id, id, state from notes where erased = 0 and state is not null`);
  for (const row of rows) {
    const doc = new NoteDoc(bytesCol(row, "state"));
    try {
      await storeNoteTasksTx(tx, stringCol(row, "space_id"), stringCol(row, "id"), doc);
    } finally {
      doc.destroy();
    }
  }
}

/** Lists all tasks across non-deleted, non-erased Pages in a Space, most recently updated Pages first. */
export async function listSpaceTasks(driver: SqlDriver, spaceId: string): Promise<StoredTask[]> {
  const rows = await driver.query(
    `select t.note_id, t.position, t.text, t.checked
     from note_tasks t
     join notes n on n.space_id = t.space_id and n.id = t.note_id
     where t.space_id = ? and n.deleted_at is null and n.erased = 0
     order by n.updated_at desc, n.id asc, t.position asc`,
    [spaceId],
  );
  return rows.map(toStoredTask);
}

function toStoredTask(row: SqlRow): StoredTask {
  return {
    noteId: stringCol(row, "note_id"),
    index: numberCol(row, "position"),
    text: stringCol(row, "text"),
    checked: boolCol(row, "checked"),
  };
}

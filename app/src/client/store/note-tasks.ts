// Materialized to-do checklist index (`note_tasks`) kept in sync with each Note's Yjs body so Space and Folder
// overviews can aggregate checkboxes across Pages without decoding every NoteDoc.
import { NoteDoc } from "@jukpo/core/note-doc";
import { untitledPageTitle } from "../../bridge";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { boolCol, bytesCol, numberCol, stringCol } from "./schema";

export type StoredTask = {
  noteId: string;
  index: number;
  text: string;
  checked: boolean;
};

type TitleLookup = (noteId: string) => string | undefined;

/** Replaces a Note's stored tasks to match `doc`, writing only when the task list changed. */
export async function storeNoteTasksTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  doc: NoteDoc,
  preloadedTitles?: TitleLookup,
): Promise<void> {
  const titleOf = preloadedTitles ?? (await titlesForLinkedTx(tx, spaceId, doc));
  const next = doc.tasks(titleOf);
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
    return;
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
}

/** Re-indexes tasks for Pages that link to any of `targetIds` (e.g. after a linked Page was renamed, trashed, or erased). */
export async function reindexTaskLinksTx(
  tx: SqlConnection,
  spaceId: string,
  targetIds: readonly string[],
): Promise<void> {
  if (targetIds.length === 0) return;
  const placeholders = targetIds.map(() => "?").join(", ");
  const rows = await tx.query(
    `select distinct n.id, n.state
     from note_links l
     join notes n on n.space_id = l.space_id and n.id = l.from_note_id
     where l.space_id = ? and l.to_note_id in (${placeholders}) and n.erased = 0 and n.state is not null`,
    [spaceId, ...targetIds],
  );
  if (rows.length === 0) return;
  const titleOf = await liveTitlesTx(tx, spaceId);
  for (const row of rows) {
    const doc = new NoteDoc(bytesCol(row, "state"));
    try {
      await storeNoteTasksTx(tx, spaceId, stringCol(row, "id"), doc, titleOf);
    } finally {
      doc.destroy();
    }
  }
}

/** Removes all indexed tasks for an erased Note and refreshes any Pages whose tasks linked to it. */
export async function dropNoteTasksTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  await tx.execute(`delete from note_tasks where space_id = ? and note_id = ?`, [spaceId, noteId]);
  await reindexTaskLinksTx(tx, spaceId, [noteId]);
}

/** Backfills `note_tasks` for all non-erased Notes during the v4 -> v5 schema migration. */
export async function indexAllNoteTasksTx(tx: SqlConnection): Promise<void> {
  const rows = await tx.query(`select space_id, id, state from notes where erased = 0 and state is not null`);
  const titlesBySpace = new Map<string, TitleLookup>();
  for (const row of rows) {
    const spaceId = stringCol(row, "space_id");
    let titleOf = titlesBySpace.get(spaceId);
    if (titleOf === undefined) {
      titleOf = await liveTitlesTx(tx, spaceId);
      titlesBySpace.set(spaceId, titleOf);
    }
    const doc = new NoteDoc(bytesCol(row, "state"));
    try {
      await storeNoteTasksTx(tx, spaceId, stringCol(row, "id"), doc, titleOf);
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

async function titlesForLinkedTx(tx: SqlConnection, spaceId: string, doc: NoteDoc): Promise<TitleLookup> {
  const ids = [...doc.linkedNotes];
  if (ids.length === 0) return () => undefined;
  const placeholders = ids.map(() => "?").join(", ");
  const rows = await tx.query(
    `select id, title from notes where space_id = ? and id in (${placeholders}) and deleted_at is null and erased = 0`,
    [spaceId, ...ids],
  );
  return titleLookupFromRows(rows);
}

async function liveTitlesTx(tx: SqlConnection, spaceId: string): Promise<TitleLookup> {
  const rows = await tx.query(`select id, title from notes where space_id = ? and deleted_at is null and erased = 0`, [
    spaceId,
  ]);
  return titleLookupFromRows(rows);
}

function titleLookupFromRows(rows: readonly SqlRow[]): TitleLookup {
  const map = new Map<string, string>();
  for (const row of rows) {
    const raw = stringCol(row, "title").trim();
    map.set(stringCol(row, "id"), raw.length > 0 ? raw : untitledPageTitle);
  }
  return (noteId) => map.get(noteId);
}

function toStoredTask(row: SqlRow): StoredTask {
  return {
    noteId: stringCol(row, "note_id"),
    index: numberCol(row, "position"),
    text: stringCol(row, "text"),
    checked: boolCol(row, "checked"),
  };
}

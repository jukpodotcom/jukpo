// Materialized Page tag index (`note_tags`) combining `tags` properties and inline `#tags`, synced inside each Note
// write transaction so Space-wide tag autocomplete and Bases `file.tags` queries stay fast offline.
import { foldTag, NoteDoc } from "@jukpo/core/note-doc";
import type { SqlConnection, SqlDriver } from "../ports";
import { bytesCol, numberCol, stringCol } from "./schema";

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Syncs `note_tags` rows for one Note inside the caller's write transaction, writing only changed tags. */
export async function storeNoteTagsTx(tx: SqlConnection, spaceId: string, noteId: string, doc: NoteDoc): Promise<void> {
  const existingRows = await tx.query(`select tag from note_tags where space_id = ? and note_id = ?`, [
    spaceId,
    noteId,
  ]);
  const current = new Set(existingRows.map((row) => stringCol(row, "tag")));
  const next = new Set(doc.allTags);

  for (const tag of current) {
    if (!next.has(tag)) {
      await tx.execute(`delete from note_tags where space_id = ? and note_id = ? and tag = ?`, [spaceId, noteId, tag]);
    }
  }
  for (const tag of next) {
    if (!current.has(tag)) {
      await tx.execute(`insert into note_tags (space_id, note_id, tag) values (?, ?, ?)`, [spaceId, noteId, tag]);
    }
  }
}

/** Removes all projected tag rows for an erased Note. */
export async function dropNoteTagsTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  await tx.execute(`delete from note_tags where space_id = ? and note_id = ?`, [spaceId, noteId]);
}

/** Backfills `note_tags` for all non-erased Notes during the v8 -> v9 schema migration. */
export async function indexAllNoteTagsTx(tx: SqlConnection): Promise<void> {
  const rows = await tx.query(`select space_id, id, state from notes where erased = 0 and state is not null`);
  for (const row of rows) {
    const doc = new NoteDoc(bytesCol(row, "state"));
    try {
      await storeNoteTagsTx(tx, stringCol(row, "space_id"), stringCol(row, "id"), doc);
    } finally {
      doc.destroy();
    }
  }
}

/** Lists distinct tags across live Pages in a Space (frontmatter + inline), ordered by total uses descending. */
export async function listSpaceTags(driver: SqlDriver, spaceId: string, excludeNoteId?: string): Promise<string[]> {
  const rows = await driver.query(
    excludeNoteId === undefined
      ? `select t.tag as tag, count(*) as uses
         from note_tags t
         join notes n on n.space_id = t.space_id and n.id = t.note_id
         where t.space_id = ? and n.deleted_at is null and n.erased = 0
         group by t.tag`
      : `select t.tag as tag, count(*) as uses
         from note_tags t
         join notes n on n.space_id = t.space_id and n.id = t.note_id
         where t.space_id = ? and t.note_id != ? and n.deleted_at is null and n.erased = 0
         group by t.tag`,
    excludeNoteId === undefined ? [spaceId] : [spaceId, excludeNoteId],
  );
  const buckets = new Map<string, { total: number; spellings: Map<string, number> }>();
  for (const row of rows) {
    const tag = stringCol(row, "tag");
    const uses = numberCol(row, "uses");
    const lower = foldTag(tag);
    let bucket = buckets.get(lower);
    if (bucket === undefined) {
      bucket = { total: 0, spellings: new Map() };
      buckets.set(lower, bucket);
    }
    bucket.total += uses;
    bucket.spellings.set(tag, (bucket.spellings.get(tag) ?? 0) + uses);
  }
  const ranked: { lower: string; total: number; tag: string }[] = [];
  for (const [lower, bucket] of buckets) {
    const best = [...bucket.spellings.entries()].sort((a, b) =>
      b[1] !== a[1] ? b[1] - a[1] : compareCodeUnits(a[0], b[0]),
    )[0]?.[0];
    if (best !== undefined) ranked.push({ lower, total: bucket.total, tag: best });
  }
  ranked.sort((a, b) => (b.total !== a.total ? b.total - a.total : compareCodeUnits(a.lower, b.lower)));
  return ranked.map(({ tag }) => tag);
}

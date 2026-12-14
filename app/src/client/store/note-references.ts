// The only writer of `note_links` and `note_attachments` from a Note's body, so the migration that first fills them
// and every later save agree on what a Note references. A Note's link to itself is not a reference.
import type { NoteDoc } from "@jukpo/core/note-doc";
import type { SqlConnection } from "../ports";

type ReferenceTable = { table: string; from: string; to: string };

const linkTable: ReferenceTable = { table: "note_links", from: "from_note_id", to: "to_note_id" };
const attachmentTable: ReferenceTable = { table: "note_attachments", from: "note_id", to: "attachment_id" };

function bodyReferences(doc: NoteDoc, noteId: string): [ReferenceTable, ReadonlySet<string>][] {
  const notes = doc.linkedNotes;
  notes.delete(noteId);
  return [
    [linkTable, notes],
    [attachmentTable, doc.referencedAttachments],
  ];
}

/** Makes the Note's stored references match `doc`'s body; resolves whether the Notes it links to changed. */
export async function storeNoteReferencesTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  doc: NoteDoc,
): Promise<boolean> {
  let linksChanged = false;
  for (const [table, next] of bodyReferences(doc, noteId)) {
    const current = await storedReferencesTx(tx, table, spaceId, noteId);
    const changed = await writeReferencesTx(tx, table, spaceId, noteId, current, next);
    if (table === linkTable) linksChanged = changed;
  }
  return linksChanged;
}

/**
 * Adds what `doc`'s body references to what is stored, keeping the rest: a file still uploading is referenced before
 * the body that shows it is saved, so a schema upgrade must not drop it.
 */
export async function indexNoteReferencesTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  doc: NoteDoc,
): Promise<void> {
  for (const [table, found] of bodyReferences(doc, noteId)) {
    const current = await storedReferencesTx(tx, table, spaceId, noteId);
    await writeReferencesTx(tx, table, spaceId, noteId, current, new Set([...current, ...found]));
  }
}

/** Forgets everything an erased Note referenced. */
export async function dropNoteReferencesTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  for (const table of [linkTable, attachmentTable]) {
    const current = await storedReferencesTx(tx, table, spaceId, noteId);
    await writeReferencesTx(tx, table, spaceId, noteId, current, new Set());
  }
}

async function storedReferencesTx(
  tx: SqlConnection,
  { table, from, to }: ReferenceTable,
  spaceId: string,
  noteId: string,
): Promise<Set<string>> {
  const rows = await tx.query(`select ${to} as target from ${table} where space_id = ? and ${from} = ?`, [
    spaceId,
    noteId,
  ]);
  const stored = new Set<string>();
  for (const { target } of rows) {
    if (typeof target !== "string") throw new Error(`Expected string column "${to}".`);
    stored.add(target);
  }
  return stored;
}

// Writes only the difference, so an unchanged body costs one read per table.
async function writeReferencesTx(
  tx: SqlConnection,
  { table, from, to }: ReferenceTable,
  spaceId: string,
  noteId: string,
  current: ReadonlySet<string>,
  next: ReadonlySet<string>,
): Promise<boolean> {
  const removed = [...current].filter((target) => !next.has(target));
  const added = [...next].filter((target) => !current.has(target));
  for (const target of removed) {
    await tx.execute(`delete from ${table} where space_id = ? and ${from} = ? and ${to} = ?`, [
      spaceId,
      noteId,
      target,
    ]);
  }
  for (const target of added) {
    await tx.execute(`insert into ${table} (space_id, ${from}, ${to}) values (?, ?, ?)`, [spaceId, noteId, target]);
  }
  return removed.length > 0 || added.length > 0;
}

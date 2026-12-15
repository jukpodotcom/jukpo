// The only writer of `note_links` and `note_attachments` from a Note (body and `page` properties), so migrations
// and every save agree on what a Note references. A Note's link to itself is not a reference.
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

/** What a save changed in the Note's stored references. */
export type ReferenceChanges = {
  /** The Notes it links to changed. */
  linksChanged: boolean;
  /** It now shows an Attachment it did not before, which may be a staged one ready to upload. */
  attachmentsAdded: boolean;
};

/** Makes the Note's stored references match `doc` (body and `page` properties). */
export async function storeNoteReferencesTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  doc: NoteDoc,
): Promise<ReferenceChanges> {
  const changes: ReferenceChanges = { linksChanged: false, attachmentsAdded: false };
  for (const [table, next] of bodyReferences(doc, noteId)) {
    const current = await storedReferencesTx(tx, table, spaceId, noteId);
    const { removed, added } = await writeReferencesTx(tx, table, spaceId, noteId, current, next);
    if (table === linkTable) changes.linksChanged = removed + added > 0;
    else changes.attachmentsAdded = added > 0;
  }
  return changes;
}

/**
 * Adds what `doc`'s body references to what is stored, keeping the rest: older versions referenced a file still
 * uploading before the body that shows it was saved, so a schema upgrade must not drop it.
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

// Writes only the difference, so an unchanged body costs one read per table; resolves how many rows each way.
async function writeReferencesTx(
  tx: SqlConnection,
  { table, from, to }: ReferenceTable,
  spaceId: string,
  noteId: string,
  current: ReadonlySet<string>,
  next: ReadonlySet<string>,
): Promise<{ removed: number; added: number }> {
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
  return { removed: removed.length, added: added.length };
}

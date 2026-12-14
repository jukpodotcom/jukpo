// CRDT-primary Note persistence, SQL projections, remote merges, and atomic outbox queueing.
// Every write that changes a Note's body also replaces its materialized links and Attachment references.
import { emptyNoteState, NoteDoc } from "@jukpo/core/note-doc";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { enqueueChangeTx } from "./outbox";
import { boolCol, nullableBytesCol, nullableNumberCol, nullableStringCol, numberCol, stringCol } from "./schema";
import { applyRemoteTreeUpdateTx, applyTreeEditTx, reprojectTreeTx } from "./tree-projection";

export type StoredNoteSummary = {
  spaceId: string;
  id: string;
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
};

/** A Note after a local edit, with what the edit changed beyond its body, judged inside the same transaction. */
export type SavedLocalNote = StoredNote & {
  titleChanged: boolean;
  /** True when the edit brought back a deleted Note, because an edit beats a delete. */
  restored: boolean;
  /** True when the edit changed which other Notes this Note links to. */
  linksChanged: boolean;
};

export type NotesStore = {
  create(
    accountId: string,
    spaceId: string,
    input?: { id?: string; parentId?: string | null; title?: string; now?: number },
  ): Promise<StoredNote>;
  get(spaceId: string, noteId: string): Promise<StoredNote | undefined>;
  list(spaceId: string, options?: { includeDeleted?: boolean; includeErased?: boolean }): Promise<StoredNoteSummary[]>;
  /** Notes in the Space, neither deleted nor erased, that link to `noteId`; most recently updated first. */
  linkedFrom(spaceId: string, noteId: string): Promise<StoredNoteSummary[]>;
  saveLocalUpdate(
    accountId: string,
    spaceId: string,
    noteId: string,
    delta: Uint8Array,
    now?: number,
  ): Promise<SavedLocalNote>;
  applyRemoteNoteUpdate(spaceId: string, noteId: string, update: Uint8Array, now?: number): Promise<StoredNote>;
  applyRemoteTreeUpdate(spaceId: string, update: Uint8Array, now?: number): Promise<void>;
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
      let initialDelta: Uint8Array | undefined;
      let state: Uint8Array;
      let title: string;
      try {
        if (input.title) {
          doc.onEdit((delta) => {
            initialDelta = delta;
          });
          doc.title = input.title;
        }
        state = doc.state;
        title = doc.title;
      } finally {
        doc.destroy();
      }

      return driver.transaction(async (tx) => {
        const spaceRows = await tx.query(`select read_to from spaces where id = ?`, [spaceId]);
        const spaceRow = spaceRows[0];
        if (!spaceRow) throw new Error(`Space not found: ${spaceId}`);
        const readTo = numberCol(spaceRow, "read_to");

        await tx.execute(
          `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased)
           values (?, ?, ?, ?, ?, null, ?, ?, null, 0)`,
          [spaceId, id, state, title, input.parentId ?? null, now, now],
        );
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
          `select space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased
           from notes where space_id = ? and id = ?`,
          [spaceId, id],
        );
        const saved = rows[0];
        if (!saved) throw new Error(`Note missing after create: ${id}`);
        return toStoredNote(saved);
      });
    },

    async get(spaceId, noteId) {
      const rows = await driver.query(
        `select space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased
         from notes where space_id = ? and id = ?`,
        [spaceId, noteId],
      );
      return rows[0] ? toStoredNote(rows[0]) : undefined;
    },

    async list(spaceId, options = {}) {
      const clauses = ["space_id = ?"];
      if (!options.includeDeleted) clauses.push("deleted_at is null");
      if (!options.includeErased) clauses.push("erased = 0");
      const rows = await driver.query(
        `select space_id, id, title, parent_id, icon, created_at, updated_at, deleted_at, erased
         from notes
         where ${clauses.join(" and ")}
         order by created_at asc, id asc`,
        [spaceId],
      );
      return rows.map(toStoredNoteSummary);
    },

    async linkedFrom(spaceId, noteId) {
      const rows = await driver.query(
        `select n.space_id, n.id, n.title, n.parent_id, n.icon, n.created_at, n.updated_at, n.deleted_at, n.erased
         from note_links l
         join notes n on n.space_id = l.space_id and n.id = l.from_note_id
         where l.space_id = ? and l.to_note_id = ? and n.deleted_at is null and n.erased = 0
         order by n.updated_at desc, n.id asc`,
        [spaceId, noteId],
      );
      return rows.map(toStoredNoteSummary);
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
        if (!noteRow) throw new Error("That note no longer exists.");
        if (boolCol(noteRow, "erased")) throw new Error("That note no longer exists; it was erased.");

        const doc = new NoteDoc(nullableBytesCol(noteRow, "state") ?? emptyNoteState);
        let linksChanged: boolean;
        try {
          doc.apply(delta);
          await tx.execute(`update notes set state = ?, title = ?, updated_at = ? where space_id = ? and id = ?`, [
            doc.state,
            doc.title,
            now,
            spaceId,
            noteId,
          ]);
          linksChanged = await storeReferencesTx(tx, spaceId, noteId, referencesOf(doc, noteId));
        } finally {
          doc.destroy();
        }
        if (nullableNumberCol(noteRow, "deleted_at") !== null) {
          await reprojectTreeTx(tx, spaceId, now);
        }
        await enqueueChangeTx(tx, accountId, spaceId, noteId, delta, readTo, now);

        const rows = await tx.query(
          `select space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased
           from notes where space_id = ? and id = ?`,
          [spaceId, noteId],
        );
        const updated = rows[0];
        if (!updated) throw new Error(`Note missing after update: ${noteId}`);
        const saved = toStoredNote(updated);
        return {
          ...saved,
          titleChanged: saved.title !== stringCol(noteRow, "title"),
          restored: nullableNumberCol(noteRow, "deleted_at") !== null && saved.deletedAt === null,
          linksChanged,
        };
      });
    },

    async applyRemoteNoteUpdate(spaceId, noteId, update, now = Date.now()) {
      return driver.transaction(async (tx) => {
        const rows = await tx.query(`select state, erased from notes where space_id = ? and id = ?`, [spaceId, noteId]);
        const existing = rows[0];
        if (!existing || !boolCol(existing, "erased")) {
          const doc = new NoteDoc((existing && nullableBytesCol(existing, "state")) ?? emptyNoteState);
          try {
            doc.apply(update);
            const nextState = doc.state;
            const title = doc.title;
            if (!existing) {
              await tx.execute(
                `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased)
                 values (?, ?, ?, ?, null, null, ?, ?, null, 0)`,
                [spaceId, noteId, nextState, title, now, now],
              );
            } else {
              await tx.execute(`update notes set state = ?, title = ?, updated_at = ? where space_id = ? and id = ?`, [
                nextState,
                title,
                now,
                spaceId,
                noteId,
              ]);
            }
            await storeReferencesTx(tx, spaceId, noteId, referencesOf(doc, noteId));
          } finally {
            doc.destroy();
          }
          await reprojectTreeTx(tx, spaceId, now);
        }

        const savedRows = await tx.query(
          `select space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased
           from notes where space_id = ? and id = ?`,
          [spaceId, noteId],
        );
        const saved = savedRows[0];
        if (!saved) throw new Error(`Note missing after remote update: ${noteId}`);
        return toStoredNote(saved);
      });
    },

    async applyRemoteTreeUpdate(spaceId, update, now = Date.now()) {
      await driver.transaction((tx) => applyRemoteTreeUpdateTx(tx, spaceId, update, now));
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
          `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased)
           values (?, ?, null, '', null, null, null, ?, ?, 1)
           on conflict (space_id, id) do update set
             state = null,
             title = '',
             deleted_at = coalesce(notes.deleted_at, excluded.deleted_at),
             erased = 1,
             updated_at = excluded.updated_at`,
          [spaceId, noteId, now, now],
        );
        await storeReferencesTx(tx, spaceId, noteId, noReferences);
      });
    },
  };
}

/** What a Note's body points at; a Note's link to itself is not a reference. */
type NoteReferences = { notes: ReadonlySet<string>; attachments: ReadonlySet<string> };

const noReferences: NoteReferences = { notes: new Set(), attachments: new Set() };

function referencesOf(doc: NoteDoc, noteId: string): NoteReferences {
  const notes = doc.linkedNotes;
  notes.delete(noteId);
  return { notes, attachments: doc.referencedAttachments };
}

type ReferenceTable = { table: string; from: string; to: string };

const linkTable: ReferenceTable = { table: "note_links", from: "from_note_id", to: "to_note_id" };
const attachmentTable: ReferenceTable = { table: "note_attachments", from: "note_id", to: "attachment_id" };

/** Replaces the Note's materialized references and resolves whether its linked Notes changed. */
async function storeReferencesTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  references: NoteReferences,
): Promise<boolean> {
  const linksChanged = await replaceReferencesTx(tx, linkTable, spaceId, noteId, references.notes);
  await replaceReferencesTx(tx, attachmentTable, spaceId, noteId, references.attachments);
  return linksChanged;
}

// Writes only the difference, so an unchanged body costs one read per table.
async function replaceReferencesTx(
  tx: SqlConnection,
  { table, from, to }: ReferenceTable,
  spaceId: string,
  noteId: string,
  next: ReadonlySet<string>,
): Promise<boolean> {
  const rows = await tx.query(`select ${to} as target from ${table} where space_id = ? and ${from} = ?`, [
    spaceId,
    noteId,
  ]);
  const current = new Set(rows.map((row) => stringCol(row, "target")));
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

function toStoredNoteSummary(row: SqlRow): StoredNoteSummary {
  return {
    spaceId: stringCol(row, "space_id"),
    id: stringCol(row, "id"),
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
  };
}

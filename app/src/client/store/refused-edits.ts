// Edits the Server refused (N13): listing what each Account can still export, keeping the last state of an erased Page
// it had unsent edits for, and dropping them to revert to the Server's state. The only owner of `refused_erased_notes`.
import { nameDocument, treeDocument } from "@jukpo/core/record";
import { emptyNameAndLook } from "@jukpo/core/space-name";
import { emptyTreeState } from "@jukpo/core/space-tree";
import type { RefusedEdits, RefusedNoteEdit } from "../../bridge";
import type { SqlConnection, SqlDriver } from "../ports";
import { toAttachmentFile, type DroppedFiles } from "./attachments";
import { bytesCol, nullableBytesCol, refusalCol, stringCol } from "./schema";

export type RefusedEditsStore = {
  /** The Pages whose unsent edits the Server refused, with their last local state to export. */
  list(accountId: string, spaceId: string): Promise<RefusedEdits>;
  /** Forgets the kept states of erased Pages, or only `noteId`'s. */
  dropErased(accountId: string, spaceId: string, noteId?: string): Promise<void>;
  /**
   * Drops the Account's refused edits and pending uploads and empties the Space's local copy, so pulling it from the
   * start restores the Server's state. Other Accounts' unsent edits stay queued for the caller to apply again. The
   * caller deletes the files the result names.
   */
  revert(accountId: string, spaceId: string): Promise<DroppedFiles>;
};

/**
 * Keeps the last state of a Page the Server erased for each Account with unsent edits to it, then drops those edits,
 * which the Server would refuse as `erased` (N10, N13).
 */
export async function keepErasedEditsTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  now: number,
): Promise<void> {
  const [note] = await tx.query(`select title, state from notes where space_id = ? and id = ?`, [spaceId, noteId]);
  const state = note === undefined ? null : nullableBytesCol(note, "state");
  if (note !== undefined && state !== null) {
    const editors = await tx.query(
      `select distinct account_id from outbox where space_id = ? and document = ? and kind = 'change'`,
      [spaceId, noteId],
    );
    for (const editor of editors) {
      await tx.execute(
        `insert or replace into refused_erased_notes (account_id, space_id, note_id, title, state, created_at)
         values (?, ?, ?, ?, ?, ?)`,
        [stringCol(editor, "account_id"), spaceId, noteId, stringCol(note, "title"), state, now],
      );
    }
  }
  await tx.execute(`delete from outbox where space_id = ? and document = ? and kind in ('change', 'checkpoint')`, [
    spaceId,
    noteId,
  ]);
}

export function createRefusedEditsStore(driver: SqlDriver): RefusedEditsStore {
  return {
    async list(accountId, spaceId) {
      return driver.transaction(async (tx): Promise<RefusedEdits> => {
        const [hold] = await tx.query(`select refusal from account_spaces where account_id = ? and space_id = ?`, [
          accountId,
          spaceId,
        ]);
        const refusal = hold === undefined ? null : refusalCol(hold, "refusal");
        const notes: RefusedNoteEdit[] = [];
        let hasSpaceChanges = false;
        if (refusal !== null) {
          const documents = await tx.query(
            `select distinct document from outbox where account_id = ? and space_id = ? and kind = 'change'`,
            [accountId, spaceId],
          );
          for (const row of documents) {
            const document = stringCol(row, "document");
            if (document === treeDocument || document === nameDocument) {
              hasSpaceChanges = true;
              continue;
            }
            const [note] = await tx.query(
              `select title, state from notes where space_id = ? and id = ? and erased = 0 and state is not null`,
              [spaceId, document],
            );
            if (note === undefined) continue;
            notes.push({
              noteId: document,
              title: stringCol(note, "title"),
              state: bytesCol(note, "state"),
              reason: refusal,
            });
          }
        }
        const erased = await tx.query(
          `select note_id, title, state from refused_erased_notes
           where account_id = ? and space_id = ? order by created_at asc, note_id asc`,
          [accountId, spaceId],
        );
        for (const row of erased) {
          const noteId = stringCol(row, "note_id");
          if (notes.some((note) => note.noteId === noteId)) continue;
          notes.push({ noteId, title: stringCol(row, "title"), state: bytesCol(row, "state"), reason: "erased" });
        }
        return { refusal, notes, hasSpaceChanges };
      });
    },

    async dropErased(accountId, spaceId, noteId) {
      await driver.execute(
        `delete from refused_erased_notes where account_id = ? and space_id = ? and (? is null or note_id = ?)`,
        [accountId, spaceId, noteId ?? null, noteId ?? null],
      );
    },

    async revert(accountId, spaceId) {
      return driver.transaction(async (tx): Promise<DroppedFiles> => {
        // Unsent Versions are no edits the Server refused, so only edits and checkpoints go (N13).
        await tx.execute(
          `delete from outbox where account_id = ? and space_id = ? and kind in ('change', 'checkpoint')`,
          [accountId, spaceId],
        );
        const pending = await tx.query(
          `select space_id, id from attachments where account_id = ? and space_id = ? and state = 'pending-upload'`,
          [accountId, spaceId],
        );
        await tx.execute(`delete from attachments where account_id = ? and space_id = ? and state = 'pending-upload'`, [
          accountId,
          spaceId,
        ]);
        await tx.execute(`delete from refused_erased_notes where account_id = ? and space_id = ?`, [
          accountId,
          spaceId,
        ]);
        await tx.execute(
          `update account_spaces set refusal = null where account_id = ? and space_id = ? and access != 'lost'`,
          [accountId, spaceId],
        );
        await tx.execute(
          `update spaces set tree_state = ?, name_state = ?, name = '', color = null, icon = null, read_to = 0
           where id = ?`,
          [emptyTreeState, emptyNameAndLook, spaceId],
        );
        await tx.execute(`update account_spaces set read_to = 0 where space_id = ? and read_to is not null`, [spaceId]);
        await tx.execute(`delete from trash_items where space_id = ?`, [spaceId]);
        await tx.execute(`delete from folders where space_id = ?`, [spaceId]);
        // Deleting a Page drops its links, Attachment references, tasks, properties, tags, and search entry with it.
        await tx.execute(`delete from notes where space_id = ?`, [spaceId]);
        return { spaceIds: [], attachments: pending.map(toAttachmentFile) };
      });
    },
  };
}

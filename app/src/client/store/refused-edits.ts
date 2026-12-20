// Edits the Server refused (N13): listing what each Account can still export, keeping the last state of Pages lost
// to an erasure or another Account's revert, and dropping them to revert to the Server's state. Owns `refused_notes`.
import { nameDocument, treeDocument } from "@jukpo/core/record";
import { emptyNameAndLook } from "@jukpo/core/space-name";
import { emptyTreeState } from "@jukpo/core/space-tree";
import type { RefusedEdits, RefusedNoteEdit } from "../../bridge";
import type { SqlConnection, SqlDriver } from "../ports";
import { toAttachmentFile, type DroppedFiles } from "./attachments";
import {
  dropFiledCommentsTx,
  dropOrphanedPendingCommentsTx,
  dropPendingCommentsForUnfiledNotesTx,
  hasPendingCommentsTx,
} from "./comments";
import { bytesCol, keptRefusalCol, nullableBytesCol, refusalCol, stringCol } from "./schema";
import { detachAccountTx } from "./spaces";
import { dropFiledVersionsTx, dropPendingVersionsForUnfiledNotesTx } from "./versions";

/** The pre-revert title and state of a Page another local Account still has unsent edits for. */
export type ErasedNoteFallback = { title: string; state: Uint8Array };

export type RefusedEditsStore = {
  /** The Pages whose unsent edits the Server refused, with their last local state to export. */
  list(accountId: string, spaceId: string): Promise<RefusedEdits>;
  /** Forgets kept refused Pages (and reverted Space-change flags when `noteId` is omitted). */
  dropKept(accountId: string, spaceId: string, noteId?: string): Promise<void>;
  /**
   * Preserves `snapshot` as a `reverted` refused edit for `accountId` and deletes the broken outbox row whose Yjs
   * causal dependencies were dropped with another Account's refused edits.
   */
  keepRevertedEdit(
    accountId: string,
    spaceId: string,
    noteId: string,
    outboxId: string,
    snapshot: ErasedNoteFallback,
    now: number,
  ): Promise<void>;
  /** Records a Space-level tree or name change lost to another Account's revert and deletes its broken outbox row. */
  keepRevertedSpaceChange(accountId: string, spaceId: string, outboxId: string): Promise<void>;
  /** Whether `spaceId` was reset by a revert and has not yet completed a clean pull and dependency check. */
  hasPendingRevert(spaceId: string): Promise<boolean>;
  /**
   * If `spaceId` has a pending revert, snapshots any remaining local pending Pages, resets the Space copy to empty so
   * the upcoming pull starts clean, and returns all stored pre-revert Page fallbacks. Returns `undefined` otherwise.
   */
  preparePendingRevert(spaceId: string): Promise<Map<string, ErasedNoteFallback> | undefined>;
  /** Marks the pending revert on `spaceId` complete and drops its temporary pre-revert snapshots. */
  clearPendingRevert(spaceId: string): Promise<void>;
  /**
   * Detaches a lost Account from `spaceId` and, in the same transaction, snapshots remaining Accounts' pending Pages,
   * marks a pending revert when other Accounts' pending edits or comments remain, and empties the Space's shared local
   * copy when any other Account remains on this Device. The caller deletes the files in `dropped`.
   */
  detachAndResetIfShared(
    accountId: string,
    spaceId: string,
  ): Promise<{ dropped: DroppedFiles; sharedRemaining: boolean }>;
  /**
   * Snapshots other Accounts' pending Pages, drops the Account's refused edits, pending uploads, and comments on its
   * unfiled Pages, marks a pending revert when remaining edits or pending comments exist, and empties the Space's local
   * copy so pulling from the start restores the Server's state. The caller deletes the files the result names.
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
  fallback?: ErasedNoteFallback,
): Promise<void> {
  const [note] = await tx.query(`select title, state from notes where space_id = ? and id = ?`, [spaceId, noteId]);
  const noteState = note === undefined ? null : nullableBytesCol(note, "state");
  const snapshot =
    note !== undefined && noteState !== null ? { title: stringCol(note, "title"), state: noteState } : fallback;
  if (snapshot !== undefined) {
    const editors = await tx.query(
      `select distinct account_id from outbox where space_id = ? and document = ? and kind = 'change'`,
      [spaceId, noteId],
    );
    for (const editor of editors) {
      await tx.execute(
        `insert or replace into refused_notes (account_id, space_id, note_id, reason, title, state, created_at)
         values (?, ?, ?, 'erased', ?, ?, ?)`,
        [stringCol(editor, "account_id"), spaceId, noteId, snapshot.title, snapshot.state, now],
      );
    }
  }
  await tx.execute(`delete from outbox where space_id = ? and document = ?`, [spaceId, noteId]);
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
          const seen = new Set<string>();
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
            seen.add(document);
            notes.push({
              noteId: document,
              title: stringCol(note, "title"),
              state: bytesCol(note, "state"),
              reason: refusal,
            });
          }
          // Pending Attachments whose Page text already synced still belong to that Page's refused edits.
          const pendingUploads = await tx.query(
            `select id from attachments where account_id = ? and space_id = ? and state = 'pending-upload'`,
            [accountId, spaceId],
          );
          if (pendingUploads.length > 0) {
            const linkedPages = await tx.query(
              `select distinct a.id as attachment_id, n.id, n.title, n.state
               from attachments a
               join note_attachments na on na.space_id = a.space_id and na.attachment_id = a.id
               join notes n on n.space_id = na.space_id and n.id = na.note_id
               where a.account_id = ? and a.space_id = ? and a.state = 'pending-upload'
                 and n.erased = 0 and n.state is not null`,
              [accountId, spaceId],
            );
            const linkedAttachmentIds = new Set<string>();
            for (const row of linkedPages) {
              linkedAttachmentIds.add(stringCol(row, "attachment_id"));
              const noteId = stringCol(row, "id");
              if (seen.has(noteId)) continue;
              seen.add(noteId);
              notes.push({
                noteId,
                title: stringCol(row, "title"),
                state: bytesCol(row, "state"),
                reason: refusal,
              });
            }
            if (pendingUploads.some((row) => !linkedAttachmentIds.has(stringCol(row, "id")))) {
              hasSpaceChanges = true;
            }
          }
        }
        const kept = await tx.query(
          `select note_id, reason, title, state from refused_notes
           where account_id = ? and space_id = ? order by created_at asc, note_id asc`,
          [accountId, spaceId],
        );
        for (const row of kept) {
          const noteId = stringCol(row, "note_id");
          if (notes.some((note) => note.noteId === noteId)) continue;
          notes.push({
            noteId,
            title: stringCol(row, "title"),
            state: bytesCol(row, "state"),
            reason: keptRefusalCol(row, "reason"),
          });
        }
        if (!hasSpaceChanges) {
          const revertedSpace = await tx.query(
            `select 1 as found from reverted_space_changes where account_id = ? and space_id = ? limit 1`,
            [accountId, spaceId],
          );
          if (revertedSpace.length > 0) hasSpaceChanges = true;
        }
        return { refusal, notes, hasSpaceChanges };
      });
    },

    async dropKept(accountId, spaceId, noteId) {
      await driver.transaction(async (tx) => {
        await tx.execute(
          `delete from refused_notes where account_id = ? and space_id = ? and (? is null or note_id = ?)`,
          [accountId, spaceId, noteId ?? null, noteId ?? null],
        );
        if (noteId === undefined) {
          await tx.execute(`delete from reverted_space_changes where account_id = ? and space_id = ?`, [
            accountId,
            spaceId,
          ]);
        }
      });
    },

    async keepRevertedEdit(accountId, spaceId, noteId, outboxId, snapshot, now) {
      await driver.transaction(async (tx) => {
        await tx.execute(
          `insert or replace into refused_notes (account_id, space_id, note_id, reason, title, state, created_at)
           values (?, ?, ?, 'reverted', ?, ?, ?)`,
          [accountId, spaceId, noteId, snapshot.title, snapshot.state, now],
        );
        await tx.execute(`delete from outbox where id = ? and account_id = ? and space_id = ?`, [
          outboxId,
          accountId,
          spaceId,
        ]);
      });
    },

    async keepRevertedSpaceChange(accountId, spaceId, outboxId) {
      await driver.transaction(async (tx) => {
        await tx.execute(`insert or ignore into reverted_space_changes (account_id, space_id) values (?, ?)`, [
          accountId,
          spaceId,
        ]);
        await tx.execute(`delete from outbox where id = ? and account_id = ? and space_id = ?`, [
          outboxId,
          accountId,
          spaceId,
        ]);
      });
    },

    async hasPendingRevert(spaceId) {
      const rows = await driver.query(`select 1 as found from pending_reverts where space_id = ? limit 1`, [spaceId]);
      return rows.length > 0;
    },

    async preparePendingRevert(spaceId) {
      return driver.transaction(async (tx) => {
        const pending = await tx.query(`select 1 as found from pending_reverts where space_id = ? limit 1`, [spaceId]);
        if (pending.length === 0) return undefined;
        await snapshotPendingNotesTx(tx, spaceId);
        await resetSpaceCopyTx(tx, spaceId);
        const rows = await tx.query(`select note_id, title, state from revert_fallbacks where space_id = ?`, [spaceId]);
        const fallbacks = new Map<string, ErasedNoteFallback>();
        for (const row of rows) {
          fallbacks.set(stringCol(row, "note_id"), { title: stringCol(row, "title"), state: bytesCol(row, "state") });
        }
        return fallbacks;
      });
    },

    async clearPendingRevert(spaceId) {
      await driver.transaction(async (tx) => {
        await dropOrphanedPendingCommentsTx(tx, spaceId);
        await tx.execute(`delete from pending_reverts where space_id = ?`, [spaceId]);
        await tx.execute(`delete from revert_fallbacks where space_id = ?`, [spaceId]);
      });
    },

    async detachAndResetIfShared(accountId, spaceId) {
      return driver.transaction(async (tx) => {
        await snapshotPendingNotesTx(tx, spaceId, accountId);
        await dropPendingCommentsForUnfiledNotesTx(tx, spaceId, accountId);
        await dropPendingVersionsForUnfiledNotesTx(tx, spaceId, accountId);
        await markPendingRevertIfPendingTx(tx, spaceId, accountId, false);
        const dropped = await detachAccountTx(tx, accountId, spaceId);
        const sharedRemaining = dropped.spaceIds.length === 0;
        if (sharedRemaining) await resetSpaceCopyTx(tx, spaceId);
        return { dropped, sharedRemaining };
      });
    },

    async revert(accountId, spaceId) {
      return driver.transaction(async (tx): Promise<DroppedFiles> => {
        await snapshotPendingNotesTx(tx, spaceId, accountId);
        await dropPendingCommentsForUnfiledNotesTx(tx, spaceId, accountId);
        await dropPendingVersionsForUnfiledNotesTx(tx, spaceId, accountId);
        await markPendingRevertIfPendingTx(tx, spaceId, accountId, true);
        await tx.execute(`delete from outbox where account_id = ? and space_id = ?`, [accountId, spaceId]);
        const pending = await tx.query(
          `select space_id, id from attachments where account_id = ? and space_id = ? and state = 'pending-upload'`,
          [accountId, spaceId],
        );
        await tx.execute(`delete from attachments where account_id = ? and space_id = ? and state = 'pending-upload'`, [
          accountId,
          spaceId,
        ]);
        await tx.execute(`delete from refused_notes where account_id = ? and space_id = ?`, [accountId, spaceId]);
        await tx.execute(`delete from reverted_space_changes where account_id = ? and space_id = ?`, [
          accountId,
          spaceId,
        ]);
        await tx.execute(
          `update account_spaces set refusal = null where account_id = ? and space_id = ? and access != 'lost'`,
          [accountId, spaceId],
        );
        await resetSpaceCopyTx(tx, spaceId);
        return { spaceIds: [], attachments: pending.map(toAttachmentFile) };
      });
    },
  };
}

/**
 * Snapshots remaining Accounts' pending Pages, marks a pending revert when other Accounts' pending edits or comments
 * remain, and empties the shared Space copy inside an active transaction when `accountId`'s unsent edits are dropped.
 */
export async function prepareSharedRevertTx(tx: SqlConnection, accountId: string, spaceId: string): Promise<void> {
  await snapshotPendingNotesTx(tx, spaceId, accountId);
  await dropPendingCommentsForUnfiledNotesTx(tx, spaceId, accountId);
  await dropPendingVersionsForUnfiledNotesTx(tx, spaceId, accountId);
  await markPendingRevertIfPendingTx(tx, spaceId, accountId, false);
  await resetSpaceCopyTx(tx, spaceId);
}

async function snapshotPendingNotesTx(tx: SqlConnection, spaceId: string, excludeAccountId?: string): Promise<void> {
  await tx.execute(
    `insert or ignore into revert_fallbacks (space_id, note_id, title, state)
     select distinct o.space_id, n.id, n.title, n.state
     from outbox o
     join notes n on n.space_id = o.space_id and n.id = o.document
     where o.space_id = ? and (? is null or o.account_id != ?) and o.kind = 'change'
       and n.erased = 0 and n.state is not null`,
    [spaceId, excludeAccountId ?? null, excludeAccountId ?? null],
  );
}

async function markPendingRevertIfPendingTx(
  tx: SqlConnection,
  spaceId: string,
  excludeAccountId: string,
  includeOwnComments: boolean,
): Promise<void> {
  const otherOutbox = await tx.query(`select 1 as found from outbox where space_id = ? and account_id != ? limit 1`, [
    spaceId,
    excludeAccountId,
  ]);
  const hasPendingComments = includeOwnComments
    ? await hasPendingCommentsTx(tx, spaceId)
    : await hasPendingCommentsTx(tx, spaceId, excludeAccountId);
  if (otherOutbox.length > 0 || hasPendingComments) {
    await tx.execute(`insert or ignore into pending_reverts (space_id) values (?)`, [spaceId]);
  }
}

async function resetSpaceCopyTx(tx: SqlConnection, spaceId: string): Promise<void> {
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
  await dropFiledCommentsTx(tx, spaceId);
  await dropFiledVersionsTx(tx, spaceId);
}

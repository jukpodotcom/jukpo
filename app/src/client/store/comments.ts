// The only reader and writer of `comment_events`: each Page's comment events as this Device holds them, filed by the
// Server or waiting for one local Account to send them, and the threads they replay into with their authors' names.
import { decodeCommentPayload, replayComments, type CommentEventRecord } from "@jukpo/core/comments";
import { treeDocument, type CommentErasure } from "@jukpo/core/record";
import type { CommentAuthor, CommentReplySummary, CommentThreadSummary } from "../../bridge";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { boolCol, bytesCol, nullableNumberCol, nullableStringCol, numberCol, roleCol, stringCol } from "./schema";
import type { LocalSpaceRole } from "./spaces";

/** A comment event waiting for its Account to send it, with the log position it was written against. */
export type PendingCommentEvent = {
  id: string;
  noteId: string;
  threadId: string;
  erases?: CommentErasure;
  readTo: number;
  payload: Uint8Array;
};

/** A comment event the Server filed, verified against the membership log at its number. */
export type ConfirmedCommentEvent = {
  spaceId: string;
  noteId: string;
  threadId: string;
  erases?: CommentErasure;
  id: string;
  recordNumber: number;
  author: string;
  authorRole: LocalSpaceRole;
  at: number;
  payload: Uint8Array;
};

export type StoredCommentReply = Omit<CommentReplySummary, "mine"> & { origin?: number };

export type StoredCommentThread = Omit<CommentThreadSummary, "canResolve" | "replies"> & {
  replies: StoredCommentReply[];
};

export type CommentsStore = {
  /**
   * Queues a comment event by the Account's User, in their current role, on a Page that exists and is not erased;
   * throws otherwise. Answers the event's ID.
   */
  recordLocal(accountId: string, spaceId: string, noteId: string, payload: Uint8Array, now?: number): Promise<string>;
  /**
   * Keeps a filed event, replacing a pending copy of it; answers false, keeping nothing, when its Page is erased here.
   */
  upsertConfirmed(event: ConfirmedCommentEvent): Promise<boolean>;
  /**
   * Pending comment events `accountId` may send now, plus whether any pending comment is waiting on another live local
   * Account (a Space revert, another Account's unfiled Page creation, or another Account's earlier pending comment on
   * the same Page).
   */
  nextSendable(
    accountId: string,
    spaceId: string,
  ): Promise<{ sendable: PendingCommentEvent[]; waitingOnOther: boolean }>;
  countPending(accountId: string, spaceId: string): Promise<number>;
  /**
   * Marks sent events filed at their numbers (updating their role to the verified Space role when supplied), unless a
   * pull already filed them, and answers the Pages that changed.
   */
  acknowledgePending(
    spaceId: string,
    filed: readonly { id: string; recordNumber: number }[],
    authorRole?: LocalSpaceRole,
  ): Promise<string[]>;
  /** Drops confirmed comment events for unknown Pages once a pull has caught up to the Space's latest. */
  dropOrphanedConfirmed(spaceId: string): Promise<void>;
  /** The Page's threads, replayed from every event this Device holds for it. */
  listThreads(spaceId: string, noteId: string): Promise<StoredCommentThread[]>;
};

/** Drops every comment event (filed or pending) for an erased Page. */
export async function dropNoteCommentsTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  await tx.execute(`delete from comment_events where space_id = ? and note_id = ?`, [spaceId, noteId]);
}

/** Drops filed comment events when resetting a Space copy; other Accounts' pending comments stay to be sent. */
export async function dropFiledCommentsTx(tx: SqlConnection, spaceId: string): Promise<void> {
  await tx.execute(`delete from comment_events where space_id = ? and record_number is not null`, [spaceId]);
}

/**
 * Drops pending comment events targeting Pages whose creation by `accountId` was never filed on the Server, so
 * reverting or detaching those unfiled Pages never leaves orphaned pending comments behind.
 */
export async function dropPendingCommentsForUnfiledNotesTx(
  tx: SqlConnection,
  spaceId: string,
  accountId: string,
): Promise<void> {
  await tx.execute(
    `delete from comment_events
     where space_id = ? and record_number is null
       and note_id in (select id from notes where space_id = ? and unfiled_by = ?)`,
    [spaceId, spaceId, accountId],
  );
}

/** Drops one detached Account's pending comments and any pending comments on its unfiled local Pages. */
export async function dropAccountCommentsTx(tx: SqlConnection, spaceId: string, accountId: string): Promise<void> {
  await dropPendingCommentsForUnfiledNotesTx(tx, spaceId, accountId);
  await tx.execute(`delete from comment_events where account_id = ? and space_id = ?`, [accountId, spaceId]);
}

/** Whether `spaceId` holds any pending comment (optionally excluding one Account being detached). */
export async function hasPendingCommentsTx(
  tx: SqlConnection,
  spaceId: string,
  excludeAccountId?: string,
): Promise<boolean> {
  const rows =
    excludeAccountId === undefined
      ? await tx.query(`select 1 as found from comment_events where space_id = ? and record_number is null limit 1`, [
          spaceId,
        ])
      : await tx.query(
          `select 1 as found from comment_events
           where space_id = ? and record_number is null and account_id != ? limit 1`,
          [spaceId, excludeAccountId],
        );
  return rows.length > 0;
}

/**
 * Drops pending comment events whose Page no longer exists in `notes`, or whose unfiled creator no longer has a
 * pending `tree` creation in `outbox` (for example after a shared-Device revert drops a dependent tree delta).
 */
export async function dropOrphanedPendingCommentsTx(tx: SqlConnection, spaceId: string): Promise<void> {
  await tx.execute(
    `delete from comment_events
     where space_id = ? and record_number is null
       and not exists (
         select 1 from notes n
         where n.space_id = comment_events.space_id
           and n.id = comment_events.note_id
           and n.erased = 0
           and (
             n.unfiled_by is null
             or exists (
               select 1 from outbox o
               where o.space_id = n.space_id and o.account_id = n.unfiled_by and o.document = ?
             )
           )
       )`,
    [spaceId, treeDocument],
  );
}

const formerMember = "Former member";

export function createCommentsStore(driver: SqlDriver): CommentsStore {
  return {
    async recordLocal(accountId, spaceId, noteId, payload, now = Date.now()) {
      const id = crypto.randomUUID();
      const decoded = decodeCommentPayload(payload);
      if (decoded === undefined) throw new RangeError("Invalid comment payload.");
      await driver.transaction(async (tx) => {
        const [hold] = await tx.query(
          `select s.read_to, a.user_id, h.role
           from account_spaces h
           join spaces s on s.id = h.space_id
           join accounts a on a.id = h.account_id
           where h.account_id = ? and h.space_id = ?`,
          [accountId, spaceId],
        );
        if (hold === undefined) throw new Error(`Space not held: ${spaceId}`);
        const [note] = await tx.query(`select erased from notes where space_id = ? and id = ?`, [spaceId, noteId]);
        if (note === undefined || boolCol(note, "erased")) throw new Error("That page no longer exists.");
        const userId = stringCol(hold, "user_id");
        const { erases, reuseLocalSeq } = await pruneBeforeLocalTx(tx, accountId, spaceId, noteId, userId, decoded);
        const [last] = await tx.query(
          `select coalesce(max(local_seq), 0) as seq from comment_events where space_id = ?`,
          [spaceId],
        );
        const localSeq = reuseLocalSeq ?? (last === undefined ? 0 : numberCol(last, "seq")) + 1;
        await tx.execute(
          `insert into comment_events (space_id, note_id, id, account_id, record_number, local_seq, read_to, author,
                                       author_role, at, payload, thread_id, erases)
           values (?, ?, ?, ?, null, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            spaceId,
            noteId,
            id,
            accountId,
            localSeq,
            numberCol(hold, "read_to"),
            userId,
            roleCol(hold, "role"),
            now,
            payload,
            decoded.threadId,
            erases ?? null,
          ],
        );
      });
      return id;
    },

    async upsertConfirmed(event) {
      return driver.transaction(async (tx) => {
        const erased = await tx.query(`select 1 as found from notes where space_id = ? and id = ? and erased = 1`, [
          event.spaceId,
          event.noteId,
        ]);
        if (erased.length > 0) return false;
        const deletedThread = await tx.query(
          `select record_number from comment_events
           where space_id = ? and note_id = ? and thread_id = ? and erases = 'thread' and record_number is not null
             and record_number < ?
           limit 1`,
          [event.spaceId, event.noteId, event.threadId, event.recordNumber],
        );
        if (deletedThread.length > 0) return false;
        await tx.execute(
          `insert into comment_events (space_id, note_id, id, account_id, record_number, author, author_role, at,
                                       payload, thread_id, erases)
           values (?, ?, ?, null, ?, ?, ?, ?, ?, ?, ?)
           on conflict (space_id, id) do update set
             account_id = null,
             record_number = excluded.record_number,
             author = excluded.author,
             author_role = excluded.author_role,
             at = excluded.at,
             payload = excluded.payload,
             thread_id = excluded.thread_id,
             erases = excluded.erases`,
          [
            event.spaceId,
            event.noteId,
            event.id,
            event.recordNumber,
            event.author,
            event.authorRole,
            event.at,
            event.payload,
            event.threadId,
            event.erases ?? null,
          ],
        );
        await pruneAfterConfirmedTx(tx, event);
        return true;
      });
    },

    async nextSendable(accountId, spaceId) {
      const rows = await driver.query(
        `select e.id, e.note_id, e.thread_id, e.erases, e.read_to, e.payload,
                n.id is not null as note_present,
                n.unfiled_by,
                exists (select 1 from pending_reverts pr where pr.space_id = e.space_id) as pending_revert,
                (
                  n.unfiled_by is not null
                  and n.unfiled_by != e.account_id
                  and exists (
                    select 1 from account_spaces asp
                    where asp.account_id = n.unfiled_by and asp.space_id = e.space_id and asp.access = 'live'
                  )
                ) as unfiled_by_live_other,
                exists (
                  select 1 from comment_events earlier
                  join account_spaces asp on asp.account_id = earlier.account_id and asp.space_id = earlier.space_id
                  where earlier.space_id = e.space_id
                    and earlier.note_id = e.note_id
                    and earlier.record_number is null
                    and earlier.account_id != e.account_id
                    and earlier.local_seq < e.local_seq
                    and asp.access = 'live'
                ) as behind_live_other
         from comment_events e
         left join notes n on n.space_id = e.space_id and n.id = e.note_id
         where e.account_id = ? and e.space_id = ? and e.record_number is null and coalesce(n.erased, 0) = 0
         order by e.local_seq asc`,
        [accountId, spaceId],
      );
      const sendable: PendingCommentEvent[] = [];
      let waitingOnOther = false;
      for (const row of rows) {
        const pendingRevert = boolCol(row, "pending_revert");
        const behindOther = boolCol(row, "behind_live_other");
        const unfiledByOther = boolCol(row, "unfiled_by_live_other");
        if (pendingRevert || behindOther || unfiledByOther) {
          waitingOnOther = true;
          continue;
        }
        if (boolCol(row, "note_present") && nullableStringCol(row, "unfiled_by") === null) {
          sendable.push(toPendingComment(row));
        }
      }
      return { sendable, waitingOnOther };
    },

    async countPending(accountId, spaceId) {
      const [row] = await driver.query(
        `select count(*) as total from comment_events
         where account_id = ? and space_id = ? and record_number is null`,
        [accountId, spaceId],
      );
      return row === undefined ? 0 : numberCol(row, "total");
    },

    async acknowledgePending(spaceId, filed, authorRole) {
      return driver.transaction(async (tx) => {
        const notes = new Set<string>();
        for (const { id, recordNumber } of filed) {
          // A pull that filed the event first holds the Server's time and verified role, which this must not replace.
          const [row] = await tx.query(
            `select note_id, author, author_role, at, payload, thread_id, erases
             from comment_events
             where space_id = ? and id = ? and record_number is null`,
            [spaceId, id],
          );
          if (row === undefined) continue;
          const noteId = stringCol(row, "note_id");
          const payload = bytesCol(row, "payload");
          const threadId = nullableStringCol(row, "thread_id") ?? decodeCommentPayload(payload)?.threadId ?? "";
          const erases = nullableStringCol(row, "erases") ?? undefined;
          await tx.execute(
            `update comment_events
             set record_number = ?, account_id = null, author_role = coalesce(?, author_role)
             where space_id = ? and id = ?`,
            [recordNumber, authorRole ?? null, spaceId, id],
          );
          await pruneAfterConfirmedTx(tx, {
            spaceId,
            noteId,
            threadId,
            ...(erases === undefined ? {} : { erases }),
            id,
            recordNumber,
            author: stringCol(row, "author"),
            authorRole: authorRole ?? roleCol(row, "author_role"),
            at: numberCol(row, "at"),
            payload,
          });
          notes.add(noteId);
        }
        return [...notes];
      });
    },

    async dropOrphanedConfirmed(spaceId) {
      await driver.execute(
        `delete from comment_events
         where space_id = ? and record_number is not null
           and not exists (
             select 1 from notes n
             where n.space_id = comment_events.space_id and n.id = comment_events.note_id and n.erased = 0
           )`,
        [spaceId],
      );
    },

    async listThreads(spaceId, noteId) {
      const rows = await driver.query(
        `select e.id, e.record_number, e.local_seq, e.at, e.author, e.author_role, e.payload, e.erases,
                coalesce(ku.username, a.username, m.username) as username,
                coalesce(nullif(trim(ku.display_name), ''), nullif(trim(a.display_name), '')) as display_name
         from comment_events e
         join spaces s on s.id = e.space_id
         left join known_users ku on ku.server_origin = s.server_origin and ku.user_id = e.author
         left join accounts a on a.server_origin = s.server_origin and a.user_id = e.author
         left join space_members m on m.space_id = e.space_id and m.user_id = e.author
         where e.space_id = ? and e.note_id = ?`,
        [spaceId, noteId],
      );
      const authors = new Map<string, CommentAuthor>();
      const events: CommentEventRecord[] = [];
      for (const row of rows) {
        const author = stringCol(row, "author");
        if (!authors.has(author)) authors.set(author, authorOf(author, row));
        const payload = decodeCommentPayload(bytesCol(row, "payload"));
        if (payload === undefined) continue;
        const erasesThread = nullableStringCol(row, "erases") === "thread";
        events.push({
          id: stringCol(row, "id"),
          number: nullableNumberCol(row, "record_number"),
          localSeq: numberCol(row, "local_seq"),
          at: numberCol(row, "at"),
          author,
          authorRole: roleCol(row, "author_role"),
          ...(erasesThread ? { erasesThread: true } : {}),
          payload,
        });
      }
      const named = (userId: string): CommentAuthor =>
        authors.get(userId) ?? { userId, username: null, displayName: formerMember };
      return replayComments(events).map((thread) => ({
        id: thread.id,
        creator: named(thread.creator),
        anchor: thread.anchor,
        status: thread.status,
        createdAt: thread.createdAt,
        replies: thread.replies.map((reply) => ({ ...reply, author: named(reply.author) })),
      }));
    },
  };
}

async function pruneBeforeLocalTx(
  tx: SqlConnection,
  accountId: string,
  spaceId: string,
  noteId: string,
  userId: string,
  decoded: NonNullable<ReturnType<typeof decodeCommentPayload>>,
): Promise<{ erases: CommentErasure | undefined; reuseLocalSeq: number | undefined }> {
  if (decoded.op !== "edit" && decoded.op !== "delete") return { erases: undefined, reuseLocalSeq: undefined };
  const rows = await tx.query(
    `select id, account_id, record_number, local_seq, author, payload, thread_id, erases
     from comment_events
     where space_id = ? and note_id = ?`,
    [spaceId, noteId],
  );
  const inThread = rows.filter((row) => {
    const stored = nullableStringCol(row, "thread_id");
    if (stored !== null) return stored === decoded.threadId;
    return decodeCommentPayload(bytesCol(row, "payload"))?.threadId === decoded.threadId;
  });

  const isThreadDelete = decoded.op === "delete" && isOpeningComment(inThread, decoded.commentId, userId);
  const erases: CommentErasure = isThreadDelete ? "thread" : decoded.commentId;

  // Prune only THIS Account's superseded pending rows so confirmed rows and other Accounts' pending rows stay intact
  // until the Server actually files the edit or delete (protecting shared-Device detach and offline revert).
  const supersededIds: string[] = [];
  let minSeq: number | undefined;
  for (const row of inThread) {
    if (nullableNumberCol(row, "record_number") !== null) continue;
    if (nullableStringCol(row, "account_id") !== accountId) continue;
    const rowId = stringCol(row, "id");
    const rowErasure = nullableStringCol(row, "erases");
    const matches =
      isThreadDelete ||
      rowId === decoded.commentId ||
      rowErasure === decoded.commentId ||
      decodeCommentPayload(bytesCol(row, "payload"))?.op === "edit";
    if (!matches) continue;
    if (!isThreadDelete && rowId !== decoded.commentId && rowErasure !== decoded.commentId) {
      const p = decodeCommentPayload(bytesCol(row, "payload"));
      if (p?.op !== "edit" || p.commentId !== decoded.commentId) continue;
    }
    supersededIds.push(rowId);
    const seq = numberCol(row, "local_seq");
    if (minSeq === undefined || seq < minSeq) minSeq = seq;
  }
  await deleteCommentRowsTx(tx, spaceId, supersededIds);
  return { erases, reuseLocalSeq: minSeq };
}

async function pruneAfterConfirmedTx(tx: SqlConnection, event: ConfirmedCommentEvent): Promise<void> {
  const decoded = decodeCommentPayload(event.payload);
  if (event.erases === undefined && decoded?.op !== "edit" && decoded?.op !== "delete") return;
  const rows = await tx.query(
    `select id, record_number, author, payload, thread_id, erases
     from comment_events
     where space_id = ? and note_id = ? and id != ?`,
    [event.spaceId, event.noteId, event.id],
  );
  const inThread = rows.filter((row) => {
    const stored = nullableStringCol(row, "thread_id");
    if (stored !== null) return stored === event.threadId;
    return decodeCommentPayload(bytesCol(row, "payload"))?.threadId === event.threadId;
  });

  if (event.erases === "thread") {
    const opening = findOpeningAuthor(inThread);
    if (opening === undefined || opening === event.author) {
      const toDelete = inThread
        .filter((row) => {
          const num = nullableNumberCol(row, "record_number");
          return num === null || num < event.recordNumber;
        })
        .map((row) => stringCol(row, "id"));
      await deleteCommentRowsTx(tx, event.spaceId, toDelete);
    }
    return;
  }

  const targetCommentId =
    event.erases ?? (decoded?.op === "edit" || decoded?.op === "delete" ? decoded.commentId : undefined);
  if (targetCommentId === undefined) return;
  const toDelete: string[] = [];
  for (const row of inThread) {
    if (stringCol(row, "author") !== event.author) continue;
    const num = nullableNumberCol(row, "record_number");
    // Never drop pending local edits when pulling an earlier confirmed edit from another Device.
    if (num === null || num >= event.recordNumber) continue;
    const rowId = stringCol(row, "id");
    const rowErasure = nullableStringCol(row, "erases");
    if (rowId === targetCommentId || rowErasure === targetCommentId) {
      toDelete.push(rowId);
      continue;
    }
    const rowPayload = decodeCommentPayload(bytesCol(row, "payload"));
    if (rowPayload?.op === "edit" && rowPayload.commentId === targetCommentId) toDelete.push(rowId);
  }
  await deleteCommentRowsTx(tx, event.spaceId, toDelete);
}

function isOpeningComment(rows: readonly SqlRow[], commentId: string, author: string): boolean {
  for (const row of rows) {
    if (stringCol(row, "author") !== author) continue;
    const payload = decodeCommentPayload(bytesCol(row, "payload"));
    if (payload?.op === "create" && stringCol(row, "id") === commentId) return true;
    if (payload?.op === "edit" && payload.anchor !== undefined && payload.commentId === commentId) return true;
  }
  return false;
}

function findOpeningAuthor(rows: readonly SqlRow[]): string | undefined {
  for (const row of rows) {
    const payload = decodeCommentPayload(bytesCol(row, "payload"));
    if (payload?.op === "create" || (payload?.op === "edit" && payload.anchor !== undefined)) {
      return stringCol(row, "author");
    }
  }
  return undefined;
}

async function deleteCommentRowsTx(tx: SqlConnection, spaceId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => "?").join(", ");
  await tx.execute(`delete from comment_events where space_id = ? and id in (${placeholders})`, [spaceId, ...ids]);
}

function toPendingComment(row: SqlRow): PendingCommentEvent {
  const payload = bytesCol(row, "payload");
  const threadId = nullableStringCol(row, "thread_id") ?? decodeCommentPayload(payload)?.threadId ?? "";
  const erases = nullableStringCol(row, "erases") ?? undefined;
  return {
    id: stringCol(row, "id"),
    noteId: stringCol(row, "note_id"),
    threadId,
    ...(erases === undefined ? {} : { erases }),
    readTo: numberCol(row, "read_to"),
    payload,
  };
}

function authorOf(userId: string, row: SqlRow): CommentAuthor {
  const username = nullableStringCol(row, "username");
  const displayName = nullableStringCol(row, "display_name") ?? username ?? formerMember;
  return { userId, username, displayName };
}

// The only reader and writer of `comment_events`: each Page's comment events as this Device holds them, filed by the
// Server or waiting for one local Account to send them, and the threads they replay into with their authors' names.
import {
  decodeCommentPayload,
  erasureForCommentPayload,
  replayComments,
  type CommentEventRecord,
} from "@jukpo/core/comments";
import {
  deleteReplyErasure,
  editErasure,
  parseCommentErasureDirective,
  threadErasure,
  treeDocument,
  type CommentErasure,
} from "@jukpo/core/record";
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
  origin?: number;
  createdAt?: number;
  id: string;
  recordNumber: number;
  author: string;
  authorRole: LocalSpaceRole;
  at: number;
  payload: Uint8Array;
};

/** Authenticated erasure header from a Server-filed comment whose ciphertext could not be kept. */
export type ConfirmedCommentErasure = {
  spaceId: string;
  noteId: string;
  threadId: string;
  erases: CommentErasure;
  id: string;
  recordNumber: number;
  author: string;
  at: number;
};

export type StoredCommentReply = Omit<CommentReplySummary, "mine">;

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
   * Applies an authenticated Server-filed erasure directive locally even when the record's ciphertext was corrupt or
   * discarded, so Devices never retain wording the Server physically erased. Answers whether any local rows were
   * pruned.
   */
  applyConfirmedErasure(event: ConfirmedCommentErasure): Promise<boolean>;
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

/** Drops one detached Account's pending comments, its unfiled Pages' comments, and replies to its unfiled threads. */
export async function dropAccountCommentsTx(tx: SqlConnection, spaceId: string, accountId: string): Promise<void> {
  await dropPendingCommentsForUnfiledNotesTx(tx, spaceId, accountId);
  // Drop other Accounts' pending replies to threads whose only opening belonged to the detached Account.
  await tx.execute(
    `delete from comment_events
     where space_id = ? and record_number is null and account_id != ?
       and exists (
         select 1 from comment_events opener
         where opener.space_id = comment_events.space_id
           and opener.note_id = comment_events.note_id
           and opener.thread_id = comment_events.thread_id
           and opener.record_number is null
           and opener.account_id = ?
           and (opener.id = opener.thread_id or opener.erases = opener.thread_id or opener.erases = ?)
       )
       and not exists (
         select 1 from comment_events filed
         where filed.space_id = comment_events.space_id
           and filed.note_id = comment_events.note_id
           and filed.thread_id = comment_events.thread_id
           and filed.record_number is not null
       )`,
    [spaceId, accountId, accountId, threadErasure()],
  );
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
      const decoded = decodeCommentPayload(payload);
      if (decoded === undefined) throw new RangeError("Invalid comment payload.");
      // Opening a thread uses `threadId` as the record ID so slot ownership is bound to the thread's creator (N19).
      const id = decoded.op === "create" ? decoded.threadId : crypto.randomUUID();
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
        const { erases, reuseLocalSeq, origin, createdAt } = await pruneBeforeLocalTx(
          tx,
          accountId,
          spaceId,
          noteId,
          decoded,
        );
        const [last] = await tx.query(
          `select coalesce(max(local_seq), 0) as seq from comment_events where space_id = ?`,
          [spaceId],
        );
        const localSeq = reuseLocalSeq ?? (last === undefined ? 0 : numberCol(last, "seq")) + 1;
        await tx.execute(
          `insert into comment_events (space_id, note_id, id, account_id, record_number, local_seq, read_to, author,
                                       author_role, at, payload, thread_id, erases, origin, created_at)
           values (?, ?, ?, ?, null, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
            origin ?? null,
            createdAt ?? null,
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
        const parsedErasure = parseCommentErasureDirective(event.erases);
        const threadDirective = threadErasure();
        if (parsedErasure?.kind !== "thread") {
          const deletedThread = await tx.query(
            `select 1 as found from comment_events
             where space_id = ? and note_id = ? and thread_id = ? and erases = ? and record_number is not null
               and id != ?
             limit 1`,
            [event.spaceId, event.noteId, event.threadId, threadDirective, event.id],
          );
          if (deletedThread.length > 0) return false;
          if (parsedErasure?.kind === "edit") {
            const deletedSlot = await tx.query(
              `select 1 as found from comment_events
               where space_id = ? and note_id = ? and thread_id = ? and author = ? and erases = ?
                 and record_number is not null and id != ?
               limit 1`,
              [
                event.spaceId,
                event.noteId,
                event.threadId,
                event.author,
                deleteReplyErasure(parsedErasure.commentId),
                event.id,
              ],
            );
            if (deletedSlot.length > 0) return false;
          }
        }
        await tx.execute(
          `insert into comment_events (space_id, note_id, id, account_id, record_number, author, author_role, at,
                                       payload, thread_id, erases, origin, created_at)
           values (?, ?, ?, null, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           on conflict (space_id, id) do update set
             account_id = null,
             record_number = excluded.record_number,
             author = excluded.author,
             author_role = excluded.author_role,
             at = excluded.at,
             payload = excluded.payload,
             thread_id = excluded.thread_id,
             erases = excluded.erases,
             origin = excluded.origin,
             created_at = excluded.created_at`,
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
            event.origin ?? null,
            event.createdAt ?? null,
          ],
        );
        await pruneAfterConfirmedTx(tx, event);
        return true;
      });
    },

    async applyConfirmedErasure(event) {
      return driver.transaction(async (tx) => {
        const erasedNote = await tx.query(`select 1 as found from notes where space_id = ? and id = ? and erased = 1`, [
          event.spaceId,
          event.noteId,
        ]);
        if (erasedNote.length > 0) return false;
        const parsed = parseCommentErasureDirective(event.erases);
        // Persist a content-free confirmed row for any verified erasure directive (role is an unused placeholder) so
        // late pending edits or replies cannot resurrect erased wording on acknowledgePending.
        if (parsed !== undefined) {
          await tx.execute(
            `insert into comment_events (space_id, note_id, id, account_id, record_number, author, author_role, at,
                                         payload, thread_id, erases)
             values (?, ?, ?, null, ?, ?, 'reader', ?, ?, ?, ?)
             on conflict (space_id, id) do update set
               account_id = null,
               record_number = excluded.record_number,
               author = excluded.author,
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
              event.at,
              new Uint8Array(),
              event.threadId,
              event.erases,
            ],
          );
        }
        return pruneAfterConfirmedTx(tx, event);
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
                ) as behind_live_other,
                (
                  exists (
                    select 1 from comment_events creator
                    where creator.space_id = e.space_id
                      and creator.note_id = e.note_id
                      and creator.thread_id = e.thread_id
                      and creator.record_number is null
                      and creator.account_id != e.account_id
                      and (creator.id = creator.thread_id or creator.erases = creator.thread_id or creator.erases = ?)
                  )
                  and not exists (
                    select 1 from comment_events filed
                    where filed.space_id = e.space_id
                      and filed.note_id = e.note_id
                      and filed.thread_id = e.thread_id
                      and filed.record_number is not null
                  )
                ) as unfiled_thread_by_other
         from comment_events e
         left join notes n on n.space_id = e.space_id and n.id = e.note_id
         where e.account_id = ? and e.space_id = ? and e.record_number is null and coalesce(n.erased, 0) = 0
         order by e.local_seq asc`,
        [threadErasure(), accountId, spaceId],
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
        if (boolCol(row, "unfiled_thread_by_other")) continue;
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
            `select note_id, author, author_role, at, payload, thread_id, erases, origin, created_at
             from comment_events
             where space_id = ? and id = ? and record_number is null`,
            [spaceId, id],
          );
          if (row === undefined) continue;
          const noteId = stringCol(row, "note_id");
          const author = stringCol(row, "author");
          const payload = bytesCol(row, "payload");
          const threadId = nullableStringCol(row, "thread_id") ?? decodeCommentPayload(payload)?.threadId ?? "";
          const erases = nullableStringCol(row, "erases") ?? undefined;
          const parsedErasure = parseCommentErasureDirective(erases);
          const isThreadDelete = parsedErasure?.kind === "thread";
          const isSlotDelete = parsedErasure?.kind === "delete";
          const slotId = parsedErasure === undefined || isThreadDelete ? id : parsedErasure.commentId;
          const editDirective = editErasure(slotId);
          const deleteDirective = deleteReplyErasure(slotId);

          const threadDirective = threadErasure();
          // If a confirmed thread tombstone, reply delete, or newer edit of this slot already landed, drop it.
          const supersededByThread = isThreadDelete
            ? (
                await tx.query(
                  `select 1 as found from comment_events
                   where space_id = ? and note_id = ? and thread_id = ? and erases = ?
                     and record_number is not null and id != ? and record_number < ?
                   limit 1`,
                  [spaceId, noteId, threadId, threadDirective, id, recordNumber],
                )
              ).length > 0
            : (
                await tx.query(
                  `select 1 as found from comment_events
                   where space_id = ? and note_id = ? and thread_id = ? and erases = ?
                     and record_number is not null and id != ?
                   limit 1`,
                  [spaceId, noteId, threadId, threadDirective, id],
                )
              ).length > 0;
          const supersededBySlot =
            !isThreadDelete &&
            (isSlotDelete
              ? (
                  await tx.query(
                    `select 1 as found from comment_events
                     where space_id = ? and note_id = ? and thread_id = ? and author = ? and erases = ?
                       and record_number is not null and id != ? and record_number < ?
                     limit 1`,
                    [spaceId, noteId, threadId, author, deleteDirective, id, recordNumber],
                  )
                ).length > 0
              : parsedErasure === undefined
                ? (
                    await tx.query(
                      `select 1 as found from comment_events
                       where space_id = ? and note_id = ? and thread_id = ? and author = ?
                         and record_number is not null and id != ?
                         and erases in (?, ?)
                       limit 1`,
                      [spaceId, noteId, threadId, author, id, deleteDirective, editDirective],
                    )
                  ).length > 0
                : (
                    await tx.query(
                      `select 1 as found from comment_events
                       where space_id = ? and note_id = ? and thread_id = ? and author = ?
                         and record_number is not null and id != ?
                         and (erases = ? or (erases = ? and record_number > ?))
                       limit 1`,
                      [spaceId, noteId, threadId, author, id, deleteDirective, editDirective, recordNumber],
                    )
                  ).length > 0);
          if (supersededByThread || supersededBySlot) {
            await tx.execute(`delete from comment_events where space_id = ? and id = ?`, [spaceId, id]);
            notes.add(noteId);
            continue;
          }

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
            author,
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
                e.origin, e.created_at,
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
        const erasesThread =
          parseCommentErasureDirective(nullableStringCol(row, "erases") ?? undefined)?.kind === "thread";
        const origin = nullableNumberCol(row, "origin");
        const createdAt = nullableNumberCol(row, "created_at");
        events.push({
          id: stringCol(row, "id"),
          number: nullableNumberCol(row, "record_number"),
          localSeq: numberCol(row, "local_seq"),
          at: numberCol(row, "at"),
          author,
          authorRole: roleCol(row, "author_role"),
          ...(origin === null ? {} : { origin }),
          ...(createdAt === null ? {} : { createdAt }),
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
  decoded: NonNullable<ReturnType<typeof decodeCommentPayload>>,
): Promise<{
  erases: CommentErasure | undefined;
  reuseLocalSeq: number | undefined;
  origin: number | undefined;
  createdAt: number | undefined;
}> {
  if (decoded.op !== "edit" && decoded.op !== "delete") {
    return { erases: undefined, reuseLocalSeq: undefined, origin: undefined, createdAt: undefined };
  }
  const erases = erasureForCommentPayload(decoded);
  const isThreadDelete = parseCommentErasureDirective(erases)?.kind === "thread";

  if (isThreadDelete) {
    const [minRow] = await tx.query(
      `select min(local_seq) as seq from comment_events
       where space_id = ? and note_id = ? and thread_id = ? and record_number is null and account_id = ?`,
      [spaceId, noteId, decoded.threadId, accountId],
    );
    const reuseLocalSeq = minRow === undefined ? undefined : (nullableNumberCol(minRow, "seq") ?? undefined);
    await tx.execute(
      `delete from comment_events
       where space_id = ? and note_id = ? and thread_id = ? and record_number is null and account_id = ?`,
      [spaceId, noteId, decoded.threadId, accountId],
    );
    return { erases, reuseLocalSeq, origin: undefined, createdAt: undefined };
  }

  const rows = await tx.query(
    `select id, account_id, record_number, local_seq, at, payload, erases, origin, created_at
     from comment_events
     where space_id = ? and note_id = ? and thread_id = ?`,
    [spaceId, noteId, decoded.threadId],
  );

  // Refuse a concurrent edit once a delete tombstone for the thread or target slot is already queued or confirmed.
  if (decoded.op === "edit") {
    for (const row of rows) {
      const rowParsed = parseCommentErasureDirective(nullableStringCol(row, "erases") ?? undefined);
      if (rowParsed?.kind === "thread" || (rowParsed?.kind === "delete" && rowParsed.commentId === decoded.commentId)) {
        throw new Error("That comment no longer exists.");
      }
    }
  }

  // Capture the target comment's original log number and creation time for local display while the edit is pending.
  let origin: number | undefined;
  let createdAt: number | undefined;
  if (decoded.op === "edit") {
    for (const row of rows) {
      const rowId = stringCol(row, "id");
      const rowParsed = parseCommentErasureDirective(nullableStringCol(row, "erases") ?? undefined);
      const rowSlot = rowParsed === undefined || rowParsed.kind === "thread" ? undefined : rowParsed.commentId;
      if (rowId !== decoded.commentId && rowSlot !== decoded.commentId) continue;
      const rowOrigin = nullableNumberCol(row, "origin") ?? nullableNumberCol(row, "record_number");
      const rowCreatedAt = nullableNumberCol(row, "created_at") ?? numberCol(row, "at");
      if (rowOrigin !== null && (origin === undefined || rowOrigin < origin)) origin = rowOrigin;
      if (createdAt === undefined || rowCreatedAt < createdAt) createdAt = rowCreatedAt;
    }
  }

  // Prune only THIS Account's superseded pending rows so confirmed rows and other Accounts' pending rows stay intact
  // until the Server actually files the edit or delete (protecting shared-Device detach and offline revert).
  const supersededIds: string[] = [];
  let minSeq: number | undefined;
  for (const row of rows) {
    if (nullableNumberCol(row, "record_number") !== null) continue;
    if (nullableStringCol(row, "account_id") !== accountId) continue;
    const rowId = stringCol(row, "id");
    const rowParsed = parseCommentErasureDirective(nullableStringCol(row, "erases") ?? undefined);
    const rowSlot = rowParsed === undefined || rowParsed.kind === "thread" ? undefined : rowParsed.commentId;
    if (rowId !== decoded.commentId && rowSlot !== decoded.commentId) continue;
    supersededIds.push(rowId);
    const seq = numberCol(row, "local_seq");
    if (minSeq === undefined || seq < minSeq) minSeq = seq;
  }
  await deleteCommentRowsTx(tx, spaceId, supersededIds);
  return { erases, reuseLocalSeq: minSeq, origin, createdAt };
}

async function pruneAfterConfirmedTx(
  tx: SqlConnection,
  event: Pick<
    ConfirmedCommentEvent,
    "spaceId" | "noteId" | "threadId" | "erases" | "id" | "recordNumber" | "author"
  > & {
    payload?: Uint8Array;
  },
): Promise<boolean> {
  const decoded = event.payload === undefined ? undefined : decodeCommentPayload(event.payload);
  const parsed = parseCommentErasureDirective(event.erases);
  if (parsed === undefined && decoded?.op !== "edit" && decoded?.op !== "delete") return false;

  if (parsed?.kind === "thread") {
    // Server drops every record in a deleted thread except the tombstone; prune by indexed columns without bind limits.
    const existing = await tx.query(
      `select 1 as found from comment_events
       where space_id = ? and note_id = ? and thread_id = ? and id != ?
       limit 1`,
      [event.spaceId, event.noteId, event.threadId, event.id],
    );
    if (existing.length === 0) return false;
    await tx.execute(
      `delete from comment_events
       where space_id = ? and note_id = ? and thread_id = ? and id != ?`,
      [event.spaceId, event.noteId, event.threadId, event.id],
    );
    return true;
  }

  const targetCommentId =
    parsed?.commentId ?? (decoded?.op === "edit" || decoded?.op === "delete" ? decoded.commentId : undefined);
  if (targetCommentId === undefined) return false;
  const isSlotDelete = parsed?.kind === "delete" || decoded?.op === "delete";
  const rows = await tx.query(
    `select id, record_number, author, erases
     from comment_events
     where space_id = ? and note_id = ? and thread_id = ? and id != ?`,
    [event.spaceId, event.noteId, event.threadId, event.id],
  );
  const toDelete: string[] = [];
  for (const row of rows) {
    if (stringCol(row, "author") !== event.author) continue;
    const num = nullableNumberCol(row, "record_number");
    // Never drop pending local edits when pulling an earlier confirmed edit, but do prune them on a confirmed delete.
    if (!isSlotDelete && (num === null || num >= event.recordNumber)) continue;
    const rowId = stringCol(row, "id");
    const rowParsed = parseCommentErasureDirective(nullableStringCol(row, "erases") ?? undefined);
    const rowSlot = rowParsed === undefined || rowParsed.kind === "thread" ? undefined : rowParsed.commentId;
    if (rowId === targetCommentId || rowSlot === targetCommentId) toDelete.push(rowId);
  }
  await deleteCommentRowsTx(tx, event.spaceId, toDelete);
  return toDelete.length > 0;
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

// Attachment metadata and the materialized Note-to-Attachment references, so reference counts never scan Notes.
// Bytes live in the platform AttachmentStore; a row's state says whether this Device holds them.
import type { AttachmentStub } from "@jukpo/core/record";
import type { SqlDriver, SqlRow } from "../ports";
import { nullableNumberCol, nullableStringCol, numberCol, stringCol } from "./schema";

/**
 * `pending-upload`: local bytes the Server has not filed yet. `ready`: local bytes the Server has filed.
 * `remote`: known from an `attachment-stub`, with bytes still on the Server.
 */
export type StoredAttachmentState = "pending-upload" | "ready" | "remote";

/** An Attachment's metadata; name, MIME type, and size stay null until a remote Attachment's bytes arrive. */
export type StoredAttachment = {
  spaceId: string;
  id: string;
  name: string | null;
  mime: string | null;
  size: number | null;
  state: StoredAttachmentState;
  recordId: string;
  recordNumber: number | null;
  createdAt: number;
};

/** A local Attachment waiting to upload; its name, MIME type, and size are always known. */
export type PendingUpload = StoredAttachment & { state: "pending-upload"; name: string; mime: string; size: number };

export type LocalAttachmentInput = {
  /** The Account that added the Attachment, and the only one that may upload it. */
  accountId: string;
  spaceId: string;
  id: string;
  name: string;
  mime: string;
  size: number;
  now?: number;
};

export type DownloadedAttachmentInput = {
  recordId: string;
  number: number;
  at: number;
  name: string;
  mime: string;
  size: number;
};

/** An Attachment's file on this Device. */
export type AttachmentFile = { spaceId: string; id: string };

/** Local files a store change left without rows: whole Spaces, and single Attachments in Spaces still kept. */
export type DroppedFiles = { spaceIds: string[]; attachments: AttachmentFile[] };

export type AttachmentsStore = {
  /**
   * Records a new local Attachment as `pending-upload`. It is staged: nothing references it, and it never uploads,
   * until a saved Note body shows it.
   */
  recordLocal(input: LocalAttachmentInput): Promise<StoredAttachment>;
  /**
   * Records a Space log stub as `remote`. A stub for this Device's own pending upload proves the Server filed it,
   * even if the upload's answer was lost, so that row becomes `ready`; any other existing row is kept.
   */
  recordRemoteStub(spaceId: string, stub: AttachmentStub): Promise<void>;
  markUploaded(spaceId: string, attachmentId: string, number: number): Promise<void>;
  /** Marks verified, decrypted bytes as held locally, creating the row when no stub arrived first. */
  markDownloaded(spaceId: string, attachmentId: string, input: DownloadedAttachmentInput): Promise<StoredAttachment>;
  get(spaceId: string, attachmentId: string): Promise<StoredAttachment | undefined>;
  /** The Account's pending uploads in the Space that some Note's body shows, in the order they were added. */
  listPendingUploads(accountId: string, spaceId: string): Promise<PendingUpload[]>;
  /** Replaces the set of Attachments a Note references. */
  setNoteAttachments(spaceId: string, noteId: string, attachmentIds: readonly string[]): Promise<void>;
  refCount(spaceId: string, attachmentId: string): Promise<number>;
  listUnreferenced(spaceId: string): Promise<StoredAttachment[]>;
  remove(spaceId: string, attachmentId: string): Promise<void>;
  /** Drops rows for `attachmentIds` in `spaceId` and returns the files whose local bytes should be removed. */
  removeMany(spaceId: string, attachmentIds: readonly string[]): Promise<AttachmentFile[]>;
  /**
   * Drops non-staged Attachments in `onlyIds` that no Page in `spaceId` references, and returns the files to remove.
   */
  removeUnreferenced(spaceId: string, onlyIds: readonly string[]): Promise<AttachmentFile[]>;
  /**
   * Drops the Attachment's row if it is still staged, and only then, even while a Note save races it; resolves whether
   * it did, so the caller deletes the file.
   */
  removeStaged(spaceId: string, attachmentId: string): Promise<boolean>;
  /** Drops every staged Attachment's row, in every Space; the caller deletes the files the result names. */
  removeAllStaged(): Promise<AttachmentFile[]>;
};

// A pending upload no saved Note body shows: it never uploads, and nothing can show it again once its Note closes.
const staged = `state = 'pending-upload' and not exists (
  select 1 from note_attachments n where n.space_id = attachments.space_id and n.attachment_id = attachments.id
)`;

const columns = "space_id, id, name, mime, size, state, record_id, record_number, created_at";

export function createAttachmentsStore(driver: SqlDriver): AttachmentsStore {
  async function get(spaceId: string, attachmentId: string): Promise<StoredAttachment | undefined> {
    const rows = await driver.query(`select ${columns} from attachments where space_id = ? and id = ?`, [
      spaceId,
      attachmentId,
    ]);
    return rows[0] ? toAttachment(rows[0]) : undefined;
  }

  async function getKnown(spaceId: string, attachmentId: string): Promise<StoredAttachment> {
    const stored = await get(spaceId, attachmentId);
    if (stored === undefined) throw new Error(`Attachment not found: ${attachmentId}`);
    return stored;
  }

  return {
    async recordLocal({ accountId, spaceId, id, name, mime, size, now = Date.now() }) {
      await driver.execute(
        `insert into attachments (account_id, ${columns}) values (?, ?, ?, ?, ?, ?, 'pending-upload', ?, null, ?)`,
        [accountId, spaceId, id, name, mime, size, crypto.randomUUID(), now],
      );
      return getKnown(spaceId, id);
    },

    async recordRemoteStub(spaceId, stub) {
      await driver.execute(
        `insert into attachments (${columns}) values (?, ?, null, null, null, 'remote', ?, ?, ?)
         on conflict (space_id, id) do update set
           state = case
             when state = 'pending-upload' and record_id = excluded.record_id then 'ready'
             else state
           end,
           account_id = case
             when state = 'pending-upload' and record_id = excluded.record_id then null
             else account_id
           end,
           record_number = case
             when record_id = excluded.record_id then coalesce(record_number, excluded.record_number)
             else record_number
           end`,
        [spaceId, stub.document, stub.id, stub.number, stub.at],
      );
    },

    async markUploaded(spaceId, attachmentId, number) {
      await driver.execute(
        `update attachments set state = 'ready', account_id = null, record_number = ?
         where space_id = ? and id = ? and state = 'pending-upload'`,
        [number, spaceId, attachmentId],
      );
    },

    async markDownloaded(spaceId, attachmentId, { recordId, number, at, name, mime, size }) {
      await driver.execute(
        `insert into attachments (${columns}) values (?, ?, ?, ?, ?, 'ready', ?, ?, ?)
         on conflict (space_id, id) do update set
           name = excluded.name,
           mime = excluded.mime,
           size = excluded.size,
           state = 'ready',
           account_id = null,
           record_id = excluded.record_id,
           record_number = excluded.record_number`,
        [spaceId, attachmentId, name, mime, size, recordId, number, at],
      );
      return getKnown(spaceId, attachmentId);
    },

    get,

    async listPendingUploads(accountId, spaceId) {
      const rows = await driver.query(
        `select ${columns} from attachments a
         where a.account_id = ? and a.space_id = ? and a.state = 'pending-upload' and exists (
           select 1 from note_attachments n where n.space_id = a.space_id and n.attachment_id = a.id
         )
         order by a.created_at, a.id`,
        [accountId, spaceId],
      );
      return rows.map(toPendingUpload);
    },

    async setNoteAttachments(spaceId, noteId, attachmentIds) {
      await driver.transaction(async (tx) => {
        await tx.execute(`delete from note_attachments where space_id = ? and note_id = ?`, [spaceId, noteId]);
        for (const attachmentId of new Set(attachmentIds)) {
          await tx.execute(`insert into note_attachments (space_id, note_id, attachment_id) values (?, ?, ?)`, [
            spaceId,
            noteId,
            attachmentId,
          ]);
        }
      });
    },

    async refCount(spaceId, attachmentId) {
      const rows = await driver.query(
        `select count(*) as refs from note_attachments where space_id = ? and attachment_id = ?`,
        [spaceId, attachmentId],
      );
      return rows[0] ? numberCol(rows[0], "refs") : 0;
    },

    async listUnreferenced(spaceId) {
      const rows = await driver.query(
        `select ${columns} from attachments a where a.space_id = ? and not exists (
           select 1 from note_attachments n where n.space_id = a.space_id and n.attachment_id = a.id
         ) order by a.created_at, a.id`,
        [spaceId],
      );
      return rows.map(toAttachment);
    },

    async remove(spaceId, attachmentId) {
      await driver.execute(`delete from attachments where space_id = ? and id = ?`, [spaceId, attachmentId]);
    },

    async removeMany(spaceId, attachmentIds) {
      if (attachmentIds.length === 0) return [];
      const unique = [...new Set(attachmentIds)];
      const placeholders = unique.map(() => "?").join(", ");
      return driver.transaction(async (tx) => {
        const rows = await tx.query(
          `select space_id, id from attachments where space_id = ? and id in (${placeholders})`,
          [spaceId, ...unique],
        );
        await tx.execute(`delete from attachments where space_id = ? and id in (${placeholders})`, [
          spaceId,
          ...unique,
        ]);
        return rows.map(toAttachmentFile);
      });
    },

    async removeUnreferenced(spaceId, onlyIds) {
      if (onlyIds.length === 0) return [];
      const unique = [...new Set(onlyIds)];
      const placeholders = unique.map(() => "?").join(", ");
      return driver.transaction(async (tx) => {
        const where = `space_id = ? and id in (${placeholders}) and state <> 'pending-upload' and not exists (
          select 1 from note_attachments n where n.space_id = attachments.space_id and n.attachment_id = attachments.id
        )`;
        const params = [spaceId, ...unique];
        const rows = await tx.query(`select space_id, id from attachments where ${where}`, params);
        if (rows.length > 0) {
          await tx.execute(`delete from attachments where ${where}`, params);
        }
        return rows.map(toAttachmentFile);
      });
    },

    async removeStaged(spaceId, attachmentId) {
      return driver.transaction(async (tx) => {
        const match = `from attachments where space_id = ? and id = ? and ${staged}`;
        const found = await tx.query(`select 1 as ok ${match}`, [spaceId, attachmentId]);
        if (found.length === 0) return false;
        await tx.execute(`delete ${match}`, [spaceId, attachmentId]);
        return true;
      });
    },

    async removeAllStaged() {
      return driver.transaction(async (tx) => {
        const rows = await tx.query(`select space_id, id from attachments where ${staged}`);
        await tx.execute(`delete from attachments where ${staged}`);
        return rows.map(toAttachmentFile);
      });
    },
  };
}

export function toAttachmentFile(row: SqlRow): AttachmentFile {
  return { spaceId: stringCol(row, "space_id"), id: stringCol(row, "id") };
}

function toAttachment(row: SqlRow): StoredAttachment {
  return {
    spaceId: stringCol(row, "space_id"),
    id: stringCol(row, "id"),
    name: nullableStringCol(row, "name"),
    mime: nullableStringCol(row, "mime"),
    size: nullableNumberCol(row, "size"),
    state: stateCol(row),
    recordId: stringCol(row, "record_id"),
    recordNumber: nullableNumberCol(row, "record_number"),
    createdAt: numberCol(row, "created_at"),
  };
}

function toPendingUpload(row: SqlRow): PendingUpload {
  return {
    ...toAttachment(row),
    state: "pending-upload",
    name: stringCol(row, "name"),
    mime: stringCol(row, "mime"),
    size: numberCol(row, "size"),
  };
}

function stateCol(row: SqlRow): StoredAttachmentState {
  const state = stringCol(row, "state");
  if (state === "pending-upload" || state === "ready" || state === "remote") return state;
  throw new Error(`Unexpected attachment state "${state}".`);
}

// Owns Attachment upload, download, and orphan sweeping (F1–F6): bytes go to the disk store, metadata to Postgres.
// Hides the dual-write order: a blob is placed under the Space row lock before its rows commit in the same transaction.
import { timingSafeEqual } from "node:crypto";
import { decodeBase64, encodeBase64, isKeyNumber, isUuid, type AttachmentUploadAnswer } from "@jukpo/core";
import { ATTACHMENT_HEADERS, ATTACHMENT_MAX_BYTES } from "@jukpo/core/attachment";
import { isSignedBy, type SealedRecord } from "@jukpo/core/record";
import { Hono, type Context } from "hono";
import type { Sql } from "postgres";
import { sessionOf } from "./accounts";
import type { AttachmentBlobStore, StagedAttachment } from "./attachment-store";
import { announceSpace } from "./events";
import { isDuplicateRecordId } from "./spaces";
import { refuse, refuseNotFound } from "./wire";

/** Uploads keep writing their temporary file, so anything untouched this long is abandoned. */
const orphanGraceMs = 5 * 60 * 1000;

type SignedHeader = { recordId: string; key: number; read: number; signature: Uint8Array };

type Filed =
  | { kind: "numbered"; answer: AttachmentUploadAnswer }
  | { kind: "refused"; code: "bad-request" | "not-a-member" | "read-only" | "old-key" };

export function attachmentRoutes(sql: Sql, store: AttachmentBlobStore, now: () => Date): Hono {
  const routes = new Hono();

  routes.put("/spaces/:id/attachments/:attachment", async (c) => {
    const space = c.req.param("id");
    const attachment = c.req.param("attachment");
    const session = await sessionOf(sql, c, now());
    if (session.state !== "signed-in") return refuse(c, session.state);
    const sender = session.user;
    const header = signedHeaderOf(c);
    const body = c.req.raw.body;
    const isBinary = isOctetStream(c.req.header("content-type"));
    if (!isUuid(space) || !isUuid(attachment) || !header || !body || !isBinary) return refuse(c, "bad-request");
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > ATTACHMENT_MAX_BYTES) return refuse(c, "too-large");

    // Checked before staging so non-writers cannot fill the disk; fileAttachment checks again under the lock.
    const [member] = await sql<{ role: string }[]>`
      select role from members where space_id = ${space} and user_id = ${sender.id}`;
    if (!member) return refuse(c, "not-a-member");
    if (member.role === "reader") return refuse(c, "read-only");

    const staged = await store.stageUpload(body, ATTACHMENT_MAX_BYTES);
    if (staged.kind === "too-large") return refuse(c, "too-large");
    if (staged.kind === "empty") return refuse(c, "bad-request");
    try {
      const record = {
        space,
        kind: "attachment" as const,
        document: attachment,
        id: header.recordId,
        key: header.key,
        author: sender.id,
        read: header.read,
        sealed: await staged.readAll(),
        signature: header.signature,
      };
      if (!(await isSignedBy(record, sender.signingKey))) return refuse(c, "bad-request");
      const filed = await fileAttachment(sql, store, staged, record, now()).catch((error: unknown) => {
        if (isDuplicateRecordId(error)) return { kind: "refused", code: "bad-request" } as const;
        throw error;
      });
      return filed.kind === "numbered" ? c.json(filed.answer) : refuse(c, filed.code);
    } finally {
      await staged.discard();
    }
  });

  routes.get("/spaces/:id/attachments/:attachment", async (c) => {
    const space = c.req.param("id");
    const attachment = c.req.param("attachment");
    const session = await sessionOf(sql, c, now());
    if (session.state !== "signed-in") return refuse(c, session.state);
    if (!isUuid(space) || !isUuid(attachment)) return refuse(c, "bad-request");

    const [row] = await sql<
      {
        id: string | null;
        key: number;
        author: string;
        read: string;
        number: string;
        at: Date;
        signature: Uint8Array;
      }[]
    >`
      select r.id, r.key, r.author, r.read, r.number, r.at, r.signature
      from members m
      left join attachments a on a.space_id = m.space_id and a.attachment_id = ${attachment}
      left join records r on r.space_id = a.space_id and r.number = a.number
      where m.space_id = ${space} and m.user_id = ${session.user.id}`;
    if (!row) return refuse(c, "not-a-member");
    if (row.id === null) return refuseNotFound(c);
    const blob = await store.openStream(space, attachment);
    if (!blob) return refuseNotFound(c);

    return new Response(blob.stream, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(blob.size),
        "Cache-Control": "private, immutable",
        [ATTACHMENT_HEADERS.recordId]: row.id,
        [ATTACHMENT_HEADERS.key]: String(row.key),
        [ATTACHMENT_HEADERS.author]: row.author,
        [ATTACHMENT_HEADERS.read]: row.read,
        [ATTACHMENT_HEADERS.number]: row.number,
        [ATTACHMENT_HEADERS.at]: String(row.at.getTime()),
        [ATTACHMENT_HEADERS.signature]: encodeBase64(row.signature),
      },
    });
  });

  return routes;
}

/** Deletes stale temporary uploads and blobs that no committed `attachments` row claims. */
export async function sweepAttachments(
  sql: Sql,
  store: AttachmentBlobStore,
  now: Date,
): Promise<{ tmpRemoved: number; blobsRemoved: number }> {
  const tmpRemoved = await store.sweepTemp(orphanGraceMs, now);
  const bySpace = new Map<string, string[]>();
  for (const { space, attachment } of await store.staleBlobs(orphanGraceMs, now)) {
    const list = bySpace.get(space);
    if (list) list.push(attachment);
    else bySpace.set(space, [attachment]);
  }
  let blobsRemoved = 0;
  for (const [space, candidates] of bySpace) {
    const committedRows = await sql<{ attachment_id: string }[]>`
      select attachment_id from attachments where space_id = ${space} and attachment_id = any(${candidates})`;
    const committed = new Set(committedRows.map((row) => row.attachment_id));
    for (const attachment of candidates) {
      if (committed.has(attachment)) continue;
      // Uploads place blobs under this lock, so with it held a blob without a row cannot be mid-commit.
      const removed = await sql.begin(async (tx) => {
        await tx`select from spaces where id = ${space} for update`;
        const [kept] = await tx`select from attachments where space_id = ${space} and attachment_id = ${attachment}`;
        if (kept) return false;
        await store.remove(space, attachment);
        return true;
      });
      if (removed) blobsRemoved++;
    }
  }
  return { tmpRemoved, blobsRemoved };
}

async function fileAttachment(
  sql: Sql,
  store: AttachmentBlobStore,
  staged: StagedAttachment,
  record: Omit<SealedRecord, "sealed">,
  at: Date,
): Promise<Filed> {
  const { space, document: attachment } = record;
  return sql.begin(async (tx): Promise<Filed> => {
    const [log] = await tx<{ latest: string; key: number; role: string | null }[]>`
      select s.latest, s.key, m.role
      from spaces s
      left join members m on m.space_id = s.id and m.user_id = ${record.author}
      where s.id = ${space}
      for update of s`;
    if (!log?.role) return { kind: "refused", code: "not-a-member" };
    if (log.role === "reader") return { kind: "refused", code: "read-only" };

    const [held] = await tx<
      { space_id: string; kind: string; document: string; signature: Uint8Array; number: string; at: Date }[]
    >`
      select space_id, kind, document, signature, number, at from records where id = ${record.id}`;
    if (held) {
      if (
        held.space_id !== space ||
        held.kind !== "attachment" ||
        held.document !== attachment ||
        !sameBytes(held.signature, record.signature)
      ) {
        return { kind: "refused", code: "bad-request" };
      }
      return { kind: "numbered", answer: { number: Number(held.number), at: held.at.getTime() } };
    }
    const [taken] = await tx`select from attachments where space_id = ${space} and attachment_id = ${attachment}`;
    if (taken) return { kind: "refused", code: "bad-request" };

    const number = Number(log.latest) + 1;
    if (record.key !== log.key) return { kind: "refused", code: "old-key" };
    if (record.read >= number) return { kind: "refused", code: "bad-request" };

    await staged.commit(space, attachment);
    try {
      await tx`
        insert into records (space_id, number, id, kind, document, key, author, read, sealed, signature, at)
        values (
          ${space}, ${number}, ${record.id}, 'attachment', ${attachment}, ${record.key}, ${record.author},
          ${record.read}, ${new Uint8Array()}, ${record.signature}, ${at}
        )`;
      await tx`
        insert into attachments (space_id, attachment_id, record_id, number, size, content_hash, created_at)
        values (${space}, ${attachment}, ${record.id}, ${number}, ${staged.size}, ${staged.contentHash}, ${at})`;
      await tx`update spaces set latest = ${number} where id = ${space}`;
      await announceSpace(tx, space);
    } catch (error) {
      await store.remove(space, attachment);
      throw error;
    }
    return { kind: "numbered", answer: { number, at: at.getTime() } };
  });
}

function signedHeaderOf(c: Context): SignedHeader | undefined {
  const recordId = c.req.header(ATTACHMENT_HEADERS.recordId);
  const key = countOf(c.req.header(ATTACHMENT_HEADERS.key));
  const read = countOf(c.req.header(ATTACHMENT_HEADERS.read));
  const signatureRaw = c.req.header(ATTACHMENT_HEADERS.signature);
  const signature = signatureRaw === undefined ? undefined : decodeBase64(signatureRaw);
  if (!isUuid(recordId) || key === undefined || !isKeyNumber(key) || read === undefined) return undefined;
  if (signature === undefined || signature.length !== 64) return undefined;
  return { recordId, key, read, signature };
}

function isOctetStream(raw: string | undefined): boolean {
  return raw !== undefined && raw.split(";", 1)[0]?.trim().toLowerCase() === "application/octet-stream";
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

function countOf(raw: string | undefined): number | undefined {
  if (raw === undefined || !/^\d{1,16}$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

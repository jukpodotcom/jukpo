// Owns Attachment upload, download, and orphan sweeping (F1 to F6): bytes go to the disk volume, metadata to Postgres.
// Hides the dual-write order: bytes are placed under the Space row lock just before their `attachments` row commits.
import { decodeBase64, encodeBase64, isKeyNumber, isUuid } from "@jukpo/core";
import { ATTACHMENT_HEADERS, ATTACHMENT_MAX_BYTES } from "@jukpo/core/attachment";
import { isSignedBy } from "@jukpo/core/record";
import { Hono, type Context } from "hono";
import type { Sql } from "postgres";
import { sessionOf } from "./accounts";
import type { AttachmentVolume } from "./attachment-volume";
import { fileAttachment, withSpaceLock, writeRefusal, type AttachmentFiling } from "./spaces";
import { refuse, refuseNotFound } from "./wire";

/**
 * How long an untracked temporary file, or a placed file no `attachments` row claims, sits untouched before it counts as
 * a crashed or failed upload's leftover.
 */
const orphanGraceMs = 5 * 60 * 1000;
/** Verifying a signature holds about twice the sealed body in memory, so this caps that peak near 4 × 50 MB. */
const maxConcurrentVerifications = 2;

type SignedHeader = { recordId: string; key: number; read: number; signature: Uint8Array };

export function attachmentRoutes(sql: Sql, volume: AttachmentVolume, now: () => Date): Hono {
  const routes = new Hono();
  const verifying = createLimiter(maxConcurrentVerifications);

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

    // Checked before staging so non-writers cannot fill the disk.
    const refusal = await writeRefusal(sql, space, sender.id);
    if (refusal) return refuse(c, refusal);

    const staged = await volume.stageUpload(body, ATTACHMENT_MAX_BYTES);
    if (staged.kind === "too-large") return refuse(c, "too-large");
    if (staged.kind === "empty" || staged.kind === "timed-out") return refuse(c, "bad-request");
    try {
      const filing: AttachmentFiling = {
        space,
        document: attachment,
        id: header.recordId,
        key: header.key,
        author: sender.id,
        read: header.read,
        signature: header.signature,
      };
      const isSigned = await verifying(async () => {
        const sealed = await staged.readAll();
        return isSignedBy({ ...filing, kind: "attachment", sealed }, sender.signingKey);
      });
      if (!isSigned) return refuse(c, "bad-request");
      const at = now();
      const filed = await fileAttachment(sql, filing, at, async (tx, number, lock) => {
        const [taken] = await tx`select from attachments where space_id = ${space} and attachment_id = ${attachment}`;
        if (taken) return "taken";
        try {
          await staged.commit(lock, attachment);
          await tx`
            insert into attachments (space_id, attachment_id, record_id, number, size, content_hash, created_at)
            values (${space}, ${attachment}, ${filing.id}, ${number}, ${staged.size}, ${staged.contentHash}, ${at})`;
        } catch (error) {
          await volume.remove(lock, attachment);
          throw error;
        }
        return "placed";
      });
      return typeof filed === "string" ? refuse(c, filed) : c.json(filed);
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
    const file = await volume.openStream(space, attachment);
    if (!file) return refuseNotFound(c);

    return new Response(file.stream, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(file.size),
        "Cache-Control": "private, max-age=31536000, immutable",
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

/** Deletes stale temporary uploads and files that no committed `attachments` row claims. */
export async function sweepAttachments(
  sql: Sql,
  volume: AttachmentVolume,
  now: Date,
): Promise<{ tmpRemoved: number; filesRemoved: number }> {
  const tmpRemoved = await volume.sweepTemp(orphanGraceMs, now);
  const bySpace = new Map<string, string[]>();
  for (const { space, attachment } of await volume.staleFiles(orphanGraceMs, now)) {
    const list = bySpace.get(space);
    if (list) list.push(attachment);
    else bySpace.set(space, [attachment]);
  }
  let filesRemoved = 0;
  for (const [space, candidates] of bySpace) {
    const committedRows = await sql<{ attachment_id: string }[]>`
      select attachment_id from attachments where space_id = ${space} and attachment_id = any(${candidates})`;
    const committed = new Set(committedRows.map((row) => row.attachment_id));
    for (const attachment of candidates) {
      if (committed.has(attachment)) continue;
      // Rechecked under the lock because an upload may have committed this file since the query above.
      const removed = await withSpaceLock(sql, space, async (tx, lock) => {
        const [kept] = await tx`select from attachments where space_id = ${space} and attachment_id = ${attachment}`;
        if (kept) return false;
        await volume.remove(lock, attachment);
        return true;
      });
      if (removed) filesRemoved++;
    }
  }
  return { tmpRemoved, filesRemoved };
}

/** Runs at most `slots` tasks at once, starting queued ones in arrival order as slots free up. */
function createLimiter(slots: number): <T>(task: () => Promise<T>) => Promise<T> {
  let free = slots;
  const queued: (() => void)[] = [];
  return async (task) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => queued.push(resolve));
    try {
      return await task();
    } finally {
      const next = queued.shift();
      if (next) next();
      else free++;
    }
  };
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

function countOf(raw: string | undefined): number | undefined {
  if (raw === undefined || !/^\d{1,16}$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

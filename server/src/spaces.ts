// Owns the gapless log numbering a Space's membership entries and records share, checkpoint pruning, Version thinning,
// and paginated log reads (M1, M4, M20–M21, N1–N17, F3). Hides row-locking discipline, wire-weight checkpoint
// thresholds, and idempotent retry handling.
import { timingSafeEqual } from "node:crypto";
import {
  hasExactKeys,
  isUuid,
  type AttachmentUploadAnswer,
  type EraseAnswer,
  type LostReason,
  type PageAnswer,
  type PersonalAnswer,
  type RecordsAnswer,
  type SpacesAnswer,
} from "@jukpo/core";
import type { AttachmentHeader } from "@jukpo/core/attachment";
import { maxCommentRecordBytes } from "@jukpo/core/comments";
import { numberedEntryToWire, parseEntry, readEntry, type NumberedWireMembershipEntry } from "@jukpo/core/membership";
import {
  deleteReplyErasure,
  editErasure,
  isSignedBy,
  nameDocument,
  pageItemToWire,
  parseCommentErasureDirective,
  parseRecord,
  treeDocument,
  type AttachmentStub,
  type CommentErasure,
  type PageItem,
  type SealedRecord,
} from "@jukpo/core/record";
import { maxVersionRecordBytes, thinnedVersions } from "@jukpo/core/versions";
import { Hono } from "hono";
import postgres, { type ISql, type Sql } from "postgres";
import { requireSignedIn, sessionOf, type SignedIn } from "./accounts";
import type { AttachmentVolume } from "./attachment-volume";
import { announceSpace } from "./events";
import { requireServerInfo } from "./server-state";
import { openSpace, type SpaceRole } from "./space-members";
import { Refused, refuse } from "./wire";

const maxPageRecords = 500;
const maxPageBytes = 4 * 1024 * 1024;
const recordsPerInsert = 1000;
const checkpointFloorBytes = 16 * 1024;
// Approximate JSON wire overhead of a record header + signature (excluding base64 sealed payload).
const headerBytes = 370;

type WriteRefusal = "not-a-member" | "read-only";
type StoredKind = "change" | "checkpoint" | "comment" | "version";
type StoredRecord =
  | (Omit<Extract<SealedRecord, { kind: "comment" }>, "kind" | "thread" | "erases"> & { kind: "change" | "checkpoint" })
  | Extract<SealedRecord, { kind: "comment" | "version" }>;

/** An Attachment record as filed in the Space log; its sealed bytes live on the attachment volume. */
export type AttachmentFiling = AttachmentHeader & { signature: Uint8Array };

const spaceLockBrand = Symbol("spaceLock");

/** Proof that the holder's transaction has locked a Space row (N15); only this module can make one. */
export type SpaceLock = { readonly space: string; readonly [spaceLockBrand]: true };

type RecordRow = {
  number: string;
  id: string;
  kind: StoredKind | "attachment";
  document: string;
  key: number;
  author: string;
  read: string;
  sealed: Uint8Array;
  signature: Uint8Array;
  at: Date;
  thread: string | null;
  erases: string | null;
  origin: string | null;
  created_at: Date | null;
  saved: string | null;
};

type EntryRow = {
  number: string;
  entry: Uint8Array;
  signature: Uint8Array;
};

export function spaceRoutes(sql: Sql, volume: AttachmentVolume, now: () => Date): Hono {
  const routes = new Hono();

  routes.get("/spaces", async (c) => {
    const at = now();
    const result = await sql.begin("isolation level repeatable read, read only", async (tx) => {
      const session = await sessionOf(tx, c, at);
      if (session.state !== "signed-in" && session.state !== "deleted") return session.state;
      const userId = session.state === "deleted" ? session.id : session.user.id;
      const spaces = await tx<{ id: string; latest: string; members: string[] }[]>`
        select s.id, s.latest, array_agg(everyone.user_id order by everyone.user_id) as members
        from members m
        join spaces s on s.id = m.space_id
        join members everyone on everyone.space_id = s.id
        where m.user_id = ${userId}
        group by s.id
        order by s.id`;
      const lost = await tx<{ id: string; reason: LostReason }[]>`
        select space_id as id, reason from lost_spaces where user_id = ${userId} order by space_id`;
      const server = await requireServerInfo(tx);
      const listed: SpacesAnswer = {
        serverName: server.name,
        history: server.history,
        spaces: spaces.map((space) => ({
          id: space.id,
          latest: Number(space.latest),
          members: space.members,
        })),
        lost: lost.map(({ id, reason }) => ({ id, reason })),
        deletedUntil: session.state === "deleted" ? session.until.toISOString() : null,
      };
      return listed;
    });
    return typeof result === "string" ? refuse(c, result) : c.json(result);
  });

  routes.put("/spaces/:id", async (c) => {
    const space = c.req.param("id");
    const sender = await requireSignedIn(sql, c, now());
    if (sender instanceof Response) return sender;
    const json: unknown = await c.req.json().catch(() => undefined);
    if (!isUuid(space) || !hasExactKeys(json, ["entry"])) return refuse(c, "bad-request");
    const entry = await parseEntry(Reflect.get(json, "entry"));
    if (!entry) return refuse(c, "bad-request");

    const opened = await sql.begin((tx) => openSpace(tx, space, entry, sender, now()));
    return opened === "made" || opened === "resent" ? c.body(null, 204) : refuse(c, opened);
  });

  routes.post("/personal", async (c) => {
    const sender = await requireSignedIn(sql, c, now());
    if (sender instanceof Response) return sender;
    const json: unknown = await c.req.json().catch(() => undefined);
    if (!hasExactKeys(json, ["space", "entry", "records"])) return refuse(c, "bad-request");
    const space: unknown = Reflect.get(json, "space");
    if (!isUuid(space)) return refuse(c, "bad-request");
    const entry = await parseEntry(Reflect.get(json, "entry"));
    const records = await parseSignedRecords(Reflect.get(json, "records"), space, sender);
    if (
      !entry ||
      !records ||
      !records.some((record) => record.document === nameDocument) ||
      records.some((record) => record.kind === "comment" || record.kind === "version")
    ) {
      return refuse(c, "bad-request");
    }

    const kept = await sql
      .begin(async (tx) => {
        // Lock the User row so concurrent POST /personal requests from two Devices serialize and converge (M21).
        await tx`select from users where id = ${sender.id} for update`;
        const [writable] = await tx<{ id: string }[]>`
          select s.id
          from members m
          join spaces s on s.id = m.space_id
          where m.user_id = ${sender.id} and m.role in ('owner', 'editor')
          order by s.created_at, s.id
          limit 1`;
        if (writable) return writable.id;
        const at = now();
        const opened = await openSpace(tx, space, entry, sender, at);
        if (opened !== "made") throw new Refused(opened === "resent" ? "bad-request" : opened);
        const numbered = await numberRecords(tx, space, sender.id, records, at);
        if (typeof numbered === "string") throw new Refused(numbered);
        return space;
      })
      .catch((error: unknown) => {
        if (error instanceof Refused) return error;
        if (isDuplicateRecordId(error)) return new Refused("bad-request");
        throw error;
      });
    if (kept instanceof Refused) return refuse(c, kept.code);
    const answer: PersonalAnswer = { space: kept };
    return c.json(answer);
  });

  routes.post("/spaces/:id/records", async (c) => {
    const space = c.req.param("id");
    const sender = await requireSignedIn(sql, c, now());
    if (sender instanceof Response) return sender;
    const json: unknown = await c.req.json().catch(() => undefined);
    if (!isUuid(space) || !hasExactKeys(json, ["records"])) return refuse(c, "bad-request");
    const records = await parseSignedRecords(Reflect.get(json, "records"), space, sender);
    if (!records) return refuse(c, "bad-request");

    const answer = await sql
      .begin((tx) => numberRecords(tx, space, sender.id, records, now()))
      .catch((error: unknown) => {
        if (isDuplicateRecordId(error)) return "bad-request" as const;
        throw error;
      });
    if (typeof answer === "string") return refuse(c, answer);
    return c.json(answer);
  });

  routes.post("/spaces/:id/erase", async (c) => {
    const space = c.req.param("id");
    const sender = await requireSignedIn(sql, c, now());
    if (sender instanceof Response) return sender;
    const json: unknown = await c.req.json().catch(() => undefined);
    if (!isUuid(space) || !hasExactKeys(json, ["read", "tree", "notes", "attachments"])) {
      return refuse(c, "bad-request");
    }
    const read: unknown = Reflect.get(json, "read");
    const notes = parseUuidList(Reflect.get(json, "notes"));
    const attachments = parseUuidList(Reflect.get(json, "attachments"));
    if (
      typeof read !== "number" ||
      !Number.isSafeInteger(read) ||
      read < 0 ||
      notes === undefined ||
      attachments === undefined
    ) {
      return refuse(c, "bad-request");
    }
    const tree = await parseSignedTreeRecord(Reflect.get(json, "tree"), space, sender, read);
    if (!tree) return refuse(c, "bad-request");

    const erased = await sql
      .begin((tx) => eraseFromSpace(tx, space, sender.id, read, tree, notes, attachments, now()))
      .catch((error: unknown) => {
        if (isDuplicateRecordId(error)) return "bad-request" as const;
        throw error;
      });
    if (typeof erased === "string") return refuse(c, erased);

    if (erased.removedAttachments.length > 0) {
      await withSpaceLock(sql, space, async (tx, lock) => {
        const claimed = new Set(
          (
            await tx<{ attachment_id: string }[]>`
              select attachment_id from attachments
              where space_id = ${space} and attachment_id = any(${erased.removedAttachments}::uuid[])`
          ).map((row) => row.attachment_id),
        );
        for (const attachmentId of erased.removedAttachments) {
          if (!claimed.has(attachmentId)) await volume.remove(lock, attachmentId);
        }
      });
    }
    const answer: EraseAnswer = { number: erased.number };
    return c.json(answer);
  });

  routes.get("/spaces/:id/records", async (c) => {
    const space = c.req.param("id");
    const afterRaw = c.req.query("after") ?? "";
    if (!isUuid(space) || !/^\d+$/.test(afterRaw) || !Number.isSafeInteger(Number(afterRaw))) {
      return refuse(c, "bad-request");
    }
    const after = Number(afterRaw);
    const at = now();

    const page = await sql.begin("isolation level repeatable read, read only", async (tx) => {
      const session = await sessionOf(tx, c, at);
      if (session.state !== "signed-in") return session.state;
      const [log] = await tx<{ latest: string }[]>`
        select s.latest
        from spaces s
        join members m on m.space_id = s.id
        where s.id = ${space} and m.user_id = ${session.user.id}`;
      if (!log) return "not-a-member" as const;
      const entries = await entriesAfter(tx, space, after);
      const records = await tx<RecordRow[]>`
        select number, id, kind, document, key, author, read, sealed, signature, at, thread, erases, origin, created_at,
          saved
        from (
          select *,
            sum(octet_length(sealed)) over (order by number) as total,
            row_number() over (order by number) as pos
          from records
          where space_id = ${space} and number > ${after}
          order by number
          limit ${maxPageRecords}
        ) as page
        where pos = 1 or total <= ${maxPageBytes}
        order by number`;
      return { latest: Number(log.latest), records, entries };
    });
    if (typeof page === "string") return refuse(c, page);

    const items = page.records.map((row) => pageItemToWire(pageItemFrom(row, space)));
    const answer: PageAnswer = { items, entries: page.entries, latest: page.latest };
    return c.json(answer);
  });

  return routes;
}

async function parseSignedRecords(raw: unknown, space: string, sender: SignedIn): Promise<StoredRecord[] | undefined> {
  if (!Array.isArray(raw)) return undefined;
  const records: StoredRecord[] = [];
  for (const item of raw) {
    const record = parseRecord(item);
    if (
      !record ||
      record.kind === "attachment" ||
      record.kind === "erase" ||
      (record.kind === "comment" && record.sealed.byteLength > maxCommentRecordBytes) ||
      (record.kind === "version" && record.sealed.byteLength > maxVersionRecordBytes) ||
      record.space !== space ||
      record.author !== sender.id
    ) {
      return undefined;
    }
    if (!(await isSignedBy(record, sender.signingKey))) return undefined;
    if (record.kind === "comment" || record.kind === "version") {
      records.push(record);
    } else {
      records.push({ ...record, kind: record.kind });
    }
  }
  return records;
}

async function parseSignedTreeRecord(
  raw: unknown,
  space: string,
  sender: SignedIn,
  read: number,
): Promise<StoredRecord | undefined> {
  const record = parseRecord(raw);
  if (
    !record ||
    (record.kind !== "change" && record.kind !== "checkpoint") ||
    record.space !== space ||
    record.author !== sender.id ||
    record.document !== treeDocument ||
    record.read !== read
  ) {
    return undefined;
  }
  if (!(await isSignedBy(record, sender.signingKey))) return undefined;
  return { ...record, kind: record.kind };
}

function parseUuidList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const unique = new Set<string>();
  for (const item of raw) {
    if (!isUuid(item)) return undefined;
    unique.add(item);
  }
  return [...unique];
}

async function eraseFromSpace(
  tx: ISql,
  space: string,
  sender: string,
  read: number,
  tree: StoredRecord,
  notes: readonly string[],
  attachments: readonly string[],
  at: Date,
): Promise<{ number: number; removedAttachments: string[] } | "bad-request" | WriteRefusal | "old-key" | "outdated"> {
  const log = await lockWritableLog(tx, space, sender);
  if (typeof log === "string") return log;

  const [held] = await tx<
    { space_id: string; kind: string; document: string; number: string; signature: Uint8Array }[]
  >`
    select space_id, kind, document, number, signature
    from records
    where id = ${tree.id}`;
  if (held) {
    if (
      held.space_id !== space ||
      held.kind !== tree.kind ||
      held.document !== treeDocument ||
      !sameBytes(held.signature, tree.signature)
    ) {
      return "bad-request";
    }
    let removedAttachments: string[] = [];
    if (attachments.length > 0) {
      const live = await tx<{ document: string }[]>`
        select document from records
        where space_id = ${space} and kind = 'attachment' and document = any(${[...attachments]}::text[])`;
      const liveSet = new Set(live.map((row) => row.document));
      removedAttachments = attachments.filter((id) => !liveSet.has(id));
    }
    return { number: Number(held.number), removedAttachments };
  }

  if (tree.key !== log.key) return "old-key";
  if (read < log.latest) return "outdated";
  if (read > log.latest) return "bad-request";

  const number = log.latest + 1;
  await tx`
    insert into record_ids (id, space_id, document, number, kind)
    values (${tree.id}, ${space}, ${tree.document}, ${number}, ${tree.kind})`;
  await tx`
    insert into records (space_id, number, id, kind, document, key, author, read, sealed, signature, at)
    values (
      ${space}, ${number}, ${tree.id}, ${tree.kind}, ${tree.document},
      ${tree.key}, ${tree.author}, ${tree.read}, ${tree.sealed}, ${tree.signature}, ${at}
    )`;

  if (tree.kind === "checkpoint") {
    await tx`
      delete from records
      where space_id = ${space}
        and document = ${treeDocument}
        and kind in ('change', 'checkpoint')
        and number <= ${tree.read}`;
  }

  if (notes.length > 0) {
    const tombstones = notes.map((noteId) => ({ space_id: space, note_id: noteId, erased_at: at }));
    await tx`insert into erased_notes ${tx(tombstones, ["space_id", "note_id", "erased_at"])} on conflict do nothing`;
    await tx`delete from records where space_id = ${space} and document = any(${[...notes]}::text[])`;
    await tx`delete from comment_threads where space_id = ${space} and document = any(${[...notes]}::text[])`;
    await tx`delete from comment_authors where space_id = ${space} and document = any(${[...notes]}::text[])`;
    await tx`delete from record_ids where space_id = ${space} and document = any(${[...notes]}::text[])`;
  }

  let removedAttachments: string[] = [];
  if (attachments.length > 0) {
    const deleted = await tx<{ document: string }[]>`
      delete from records
      where space_id = ${space} and kind = 'attachment' and document = any(${[...attachments]}::text[])
      returning document`;
    await tx`
      delete from record_ids
      where space_id = ${space} and kind = 'attachment' and document = any(${[...attachments]}::text[])`;
    removedAttachments = deleted.map((row) => row.document);
  }

  await tx`update spaces set latest = ${number} where id = ${space}`;
  await announceSpace(tx, space);
  return { number, removedAttachments };
}

async function numberRecords(
  tx: ISql,
  space: string,
  sender: string,
  records: readonly StoredRecord[],
  at: Date,
): Promise<RecordsAnswer | "bad-request" | WriteRefusal | "old-key" | "erased"> {
  const commentsOnly = records.length > 0 && records.every((record) => record.kind === "comment");
  const log = commentsOnly ? await lockMemberLog(tx, space, sender) : await lockWritableLog(tx, space, sender);
  if (typeof log === "string") return log;
  if (records.length === 0) return { numbers: [], checkpoints: [] };

  const kinds = new Map<string, StoredKind>();
  const docs = new Map<string, string>();
  for (const record of records) {
    const priorKind = kinds.get(record.id);
    const priorDoc = docs.get(record.id);
    if (
      (priorKind !== undefined && priorKind !== record.kind) ||
      (priorDoc !== undefined && priorDoc !== record.document)
    ) {
      return "bad-request";
    }
    kinds.set(record.id, record.kind);
    docs.set(record.id, record.document);
  }
  const recordIds = [...kinds.keys()];
  const reserved = await tx<{ id: string; space_id: string; document: string; kind: string; number: string }[]>`
    select id, space_id, document, kind, number
    from record_ids
    where id = any(${recordIds}::uuid[])`;
  if (
    reserved.some(
      (row) => row.space_id !== space || row.kind !== kinds.get(row.id) || row.document !== docs.get(row.id),
    )
  ) {
    return "bad-request";
  }

  const given = new Map<string, number>(reserved.map((row): [string, number] => [row.id, Number(row.number)]));
  let latest = log.latest;
  const fresh: {
    space_id: string;
    number: number;
    id: string;
    kind: string;
    document: string;
    key: number;
    author: string;
    read: number;
    sealed: Uint8Array;
    signature: Uint8Array;
    at: Date;
    thread: string | null;
    erases: string | null;
    origin: number | null;
    created_at: Date | null;
    saved: number | null;
  }[] = [];
  const freshComments: { number: number; record: Extract<StoredRecord, { kind: "comment" }> }[] = [];
  const numbers: number[] = [];

  for (const record of records) {
    let number = given.get(record.id);
    if (number === undefined) {
      number = ++latest;
      given.set(record.id, number);
      fresh.push({
        space_id: space,
        number,
        id: record.id,
        kind: record.kind,
        document: record.document,
        key: record.key,
        author: record.author,
        read: record.read,
        sealed: record.sealed,
        signature: record.signature,
        at,
        thread: record.kind === "comment" ? record.thread : null,
        erases: record.kind === "comment" ? (record.erases ?? null) : null,
        origin: null,
        created_at: null,
        saved: record.kind === "version" ? record.saved : null,
      });
      if (record.kind === "comment") freshComments.push({ number, record });
    }
    numbers.push(number);
  }

  if (fresh.some((record) => record.key !== log.key)) return "old-key";
  if (fresh.some((record) => record.read >= record.number)) return "bad-request";

  const noteDocs = [...new Set(fresh.map((record) => record.document).filter((doc) => isUuid(doc)))];
  if (noteDocs.length > 0) {
    const [tombstone] = await tx<{ note_id: string }[]>`
      select note_id from erased_notes
      where space_id = ${space} and note_id = any(${noteDocs}::uuid[])
      limit 1`;
    if (tombstone) return "erased";
  }

  const newThreads: { space_id: string; document: string; thread_id: string; creator_id: string; deleted: boolean }[] =
    [];
  const newAuthors: {
    space_id: string;
    document: string;
    thread_id: string;
    comment_id: string;
    author_id: string;
    origin: number;
    created_at: Date;
    deleted: boolean;
  }[] = [];
  const droppedLateIds = new Set<string>();
  const threadsMarkedDeleted = new Set<string>();
  const authorsMarkedDeleted = new Set<string>();
  const originByRecordId = new Map<string, { origin: number; createdAt: Date }>();

  if (freshComments.length > 0) {
    const threadIds = [...new Set(freshComments.map(({ record }) => record.thread))];
    const existingThreads = await tx<{ thread_id: string; document: string; creator_id: string; deleted: boolean }[]>`
      select thread_id, document, creator_id, deleted
      from comment_threads
      where space_id = ${space} and thread_id = any(${threadIds}::uuid[])`;
    const threadMeta = new Map(
      existingThreads.map((row) => [
        row.thread_id,
        { document: row.document, creatorId: row.creator_id, deleted: row.deleted },
      ]),
    );

    const slotIds = [
      ...new Set(
        freshComments.flatMap(({ record }) => {
          const parsed = parseCommentErasureDirective(record.erases);
          if (parsed?.kind === "thread") return [];
          return [parsed === undefined ? record.id : parsed.commentId];
        }),
      ),
    ];
    const existingAuthors =
      slotIds.length === 0
        ? []
        : await tx<
            {
              comment_id: string;
              document: string;
              thread_id: string;
              author_id: string;
              origin: string;
              created_at: Date;
              deleted: boolean;
            }[]
          >`
            select comment_id, document, thread_id, author_id, origin, created_at, deleted
            from comment_authors
            where space_id = ${space} and comment_id = any(${slotIds}::uuid[])`;
    const authorMeta = new Map(
      existingAuthors.map((row) => [
        row.comment_id,
        {
          document: row.document,
          threadId: row.thread_id,
          authorId: row.author_id,
          origin: Number(row.origin),
          createdAt: row.created_at,
          deleted: row.deleted,
        },
      ]),
    );

    for (const { number, record } of freshComments) {
      const parsed = parseCommentErasureDirective(record.erases);
      const existing = threadMeta.get(record.thread);
      if (existing !== undefined) {
        if (existing.document !== record.document) return "bad-request";
        if (parsed?.kind === "thread" && existing.creatorId !== sender) return "bad-request";
        if (existing.deleted) {
          droppedLateIds.add(record.id);
          continue;
        }
        if (parsed?.kind === "thread") {
          existing.deleted = true;
          threadsMarkedDeleted.add(record.thread);
        }
      } else {
        // Only an opening-slot record (`id === thread`, opening `edit`, or thread `delete`) may start a thread (N19).
        const opensThread =
          (record.id === record.thread && parsed === undefined) ||
          (parsed?.kind === "edit" && parsed.commentId === record.thread) ||
          parsed?.kind === "thread";
        if (!opensThread) return "bad-request";
        const deleted = parsed?.kind === "thread";
        threadMeta.set(record.thread, { document: record.document, creatorId: sender, deleted });
        newThreads.push({
          space_id: space,
          document: record.document,
          thread_id: record.thread,
          creator_id: sender,
          deleted,
        });
      }

      if (parsed?.kind !== "thread") {
        const slotId = parsed === undefined ? record.id : parsed.commentId;
        const isSlotDelete = parsed?.kind === "delete";
        const owner = authorMeta.get(slotId);
        if (owner !== undefined) {
          if (owner.authorId !== sender || owner.threadId !== record.thread || owner.document !== record.document) {
            return "bad-request";
          }
          if (owner.deleted || parsed === undefined) {
            // Slot is already deleted or was already established by a newer edit; number without storing old wording.
            droppedLateIds.add(record.id);
            continue;
          }
          if (isSlotDelete) {
            owner.deleted = true;
            authorsMarkedDeleted.add(slotId);
          } else if (parsed?.kind === "edit") {
            originByRecordId.set(record.id, { origin: owner.origin, createdAt: owner.createdAt });
          }
        } else {
          authorMeta.set(slotId, {
            document: record.document,
            threadId: record.thread,
            authorId: sender,
            origin: number,
            createdAt: at,
            deleted: isSlotDelete,
          });
          newAuthors.push({
            space_id: space,
            document: record.document,
            thread_id: record.thread,
            comment_id: slotId,
            author_id: sender,
            origin: number,
            created_at: at,
            deleted: isSlotDelete,
          });
          if (parsed?.kind === "edit") {
            originByRecordId.set(record.id, { origin: number, createdAt: at });
          }
        }
      }
    }
  }

  for (const row of fresh) {
    const meta = originByRecordId.get(row.id);
    if (meta !== undefined) {
      row.origin = meta.origin;
      row.created_at = meta.createdAt;
    }
  }

  const idRows = fresh.map((row) => ({
    id: row.id,
    space_id: row.space_id,
    document: row.document,
    number: row.number,
    kind: row.kind,
  }));
  for (let start = 0; start < idRows.length; start += recordsPerInsert) {
    await tx`
      insert into record_ids ${tx(idRows.slice(start, start + recordsPerInsert), [
        "id",
        "space_id",
        "document",
        "number",
        "kind",
      ])}`;
  }

  const toInsert = droppedLateIds.size === 0 ? fresh : fresh.filter((row) => !droppedLateIds.has(row.id));
  const columns = [
    "space_id",
    "number",
    "id",
    "kind",
    "document",
    "key",
    "author",
    "read",
    "sealed",
    "signature",
    "at",
    "thread",
    "erases",
    "origin",
    "created_at",
    "saved",
  ] as const;
  for (let start = 0; start < toInsert.length; start += recordsPerInsert) {
    await tx`insert into records ${tx(toInsert.slice(start, start + recordsPerInsert), columns)}`;
  }

  if (newThreads.length > 0) {
    await tx`
      insert into comment_threads ${tx(newThreads, ["space_id", "document", "thread_id", "creator_id", "deleted"])}
      on conflict do nothing`;
  }
  if (threadsMarkedDeleted.size > 0) {
    await tx`
      update comment_threads set deleted = true
      where space_id = ${space} and thread_id = any(${[...threadsMarkedDeleted]}::uuid[])`;
  }
  if (newAuthors.length > 0) {
    await tx`
      insert into comment_authors
      ${tx(newAuthors, [
        "space_id",
        "document",
        "thread_id",
        "comment_id",
        "author_id",
        "origin",
        "created_at",
        "deleted",
      ])}
      on conflict do nothing`;
  }
  if (authorsMarkedDeleted.size > 0) {
    await tx`
      update comment_authors set deleted = true
      where space_id = ${space} and comment_id = any(${[...authorsMarkedDeleted]}::uuid[])`;
  }

  for (const record of fresh) {
    if (record.kind !== "checkpoint") continue;
    await tx`
      delete from records
      where space_id = ${space}
        and document = ${record.document}
        and kind in ('change', 'checkpoint')
        and number <= ${record.read}`;
  }

  const freshVersionsByDoc = new Map<string, Set<string>>();
  for (const record of fresh) {
    if (record.kind !== "version") continue;
    const ids = freshVersionsByDoc.get(record.document) ?? new Set<string>();
    ids.add(record.id);
    freshVersionsByDoc.set(record.document, ids);
  }
  for (const [document, freshIds] of freshVersionsByDoc) await thinVersions(tx, space, document, freshIds, at);

  for (const { number, record } of freshComments) {
    const parsed = parseCommentErasureDirective(record.erases);
    if (parsed === undefined || droppedLateIds.has(record.id)) continue;
    if (parsed.kind === "thread") {
      await tx`
        delete from records
        where space_id = ${space}
          and kind = 'comment'
          and document = ${record.document}
          and thread = ${record.thread}
          and number < ${number}`;
    } else {
      const slotId = parsed.commentId;
      const editDirective = editErasure(slotId);
      const deleteDirective = deleteReplyErasure(slotId);
      await tx`
        delete from records
        where space_id = ${space}
          and kind = 'comment'
          and document = ${record.document}
          and thread = ${record.thread}
          and author = ${sender}
          and (id = ${slotId}::uuid or erases = ${editDirective} or erases = ${deleteDirective})
          and number < ${number}`;
    }
  }

  if (fresh.length > 0) {
    await tx`update spaces set latest = ${latest} where id = ${space}`;
    await announceSpace(tx, space);
  }
  return { numbers, checkpoints: await wantedCheckpoints(tx, space, records, numbers) };
}

/**
 * Deletes the Page's Versions `thinnedVersions` drops at `at` (N11). If every fresh Version in this batch is already
 * superseded, only those fresh rows are dropped so existing Versions stay untouched across all Devices. Dropped IDs
 * stay in `record_ids`, so a resent Version still answers its original number (N16) without coming back.
 */
async function thinVersions(
  tx: ISql,
  space: string,
  document: string,
  freshIds: ReadonlySet<string>,
  at: Date,
): Promise<void> {
  const rows = await tx<{ id: string; saved: string; at: Date }[]>`
    select id, saved, at from records where space_id = ${space} and document = ${document} and kind = 'version'`;
  const versions = rows.map((row) => ({ id: row.id, saved: Number(row.saved), filed: row.at.getTime() }));
  const kept = new Set(thinnedVersions(versions, at.getTime()).map((version) => version.id));
  const anyFreshKept = [...freshIds].some((id) => kept.has(id));
  const dropped = anyFreshKept
    ? versions.flatMap((version) => (kept.has(version.id) ? [] : [version.id]))
    : [...freshIds];
  if (dropped.length === 0) return;
  await tx`delete from records where space_id = ${space} and id = any(${dropped}::uuid[])`;
}

/** Runs `run` in a transaction holding the Space row lock (N15), which every change to a Space's placed files needs. */
export async function withSpaceLock<T>(
  sql: Sql,
  space: string,
  run: (tx: ISql, lock: SpaceLock) => Promise<T>,
): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select from spaces where id = ${space} for update`;
    return run(tx, lockOf(space));
  });
}

/** Why `user` cannot write to `space` (N5), without locking; callers that write check again under the lock. */
export async function writeRefusal(sql: ISql, space: string, user: string): Promise<WriteRefusal | undefined> {
  const [member] = await sql<{ role: SpaceRole }[]>`
    select role from members where space_id = ${space} and user_id = ${user}`;
  return writerRefusalFor(member?.role);
}

/** Reads an Attachment's signed log header for a Space member, or returns why it is unavailable (F4). */
export async function readAttachmentHeader(
  sql: ISql,
  space: string,
  attachment: string,
  user: string,
): Promise<AttachmentStub | "not-a-member" | undefined> {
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
    where m.space_id = ${space} and m.user_id = ${user}`;
  if (!row) return "not-a-member";
  if (row.id === null) return undefined;
  return {
    space,
    document: attachment,
    id: row.id,
    key: row.key,
    author: row.author,
    read: Number(row.read),
    number: Number(row.number),
    at: row.at.getTime(),
    signature: row.signature,
  };
}

function writerRefusalFor(role: SpaceRole | undefined): WriteRefusal | undefined {
  if (!role) return "not-a-member";
  if (role === "reader") return "read-only";
  return undefined;
}

function lockOf(space: string): SpaceLock {
  return { space, [spaceLockBrand]: true };
}

/** Locks the Space row (N15), then checks that `sender` is a Member (for comment-only batches under N5). */
async function lockMemberLog(
  tx: ISql,
  space: string,
  sender: string,
): Promise<{ latest: number; key: number; role: SpaceRole; lock: SpaceLock } | "not-a-member"> {
  const [log] = await tx<{ latest: string; key: number }[]>`
    select latest, key from spaces where id = ${space} for update`;
  if (!log) return "not-a-member";
  const [member] = await tx<{ role: SpaceRole }[]>`
    select role from members where space_id = ${space} and user_id = ${sender}`;
  return member ? { latest: Number(log.latest), key: log.key, role: member.role, lock: lockOf(space) } : "not-a-member";
}

/**
 * Locks the Space row (N15), then checks that `sender` may write to its log as Owner or Editor (N5). Their role is
 * read after the lock is held, so a membership change committed while waiting judges this write, as Devices will (N15).
 */
async function lockWritableLog(
  tx: ISql,
  space: string,
  sender: string,
): Promise<{ latest: number; key: number; lock: SpaceLock } | WriteRefusal> {
  const member = await lockMemberLog(tx, space, sender);
  if (typeof member === "string") return member;
  return writerRefusalFor(member.role) ?? { latest: member.latest, key: member.key, lock: member.lock };
}

/**
 * Numbers an Attachment record in its Space log (F3, N12, N14 to N16), then calls `place` while holding the Space lock
 * so the bytes and `attachments` row land in the record's transaction.
 */
export async function fileAttachment(
  sql: Sql,
  record: AttachmentFiling,
  at: Date,
  place: (tx: ISql, number: number, lock: SpaceLock) => Promise<"placed" | "taken">,
): Promise<AttachmentUploadAnswer | "bad-request" | WriteRefusal | "old-key"> {
  const { space, document: attachment } = record;
  return sql
    .begin(async (tx) => {
      const log = await lockWritableLog(tx, space, record.author);
      if (typeof log === "string") return log;

      const [held] = await tx<
        { space_id: string; kind: string; document: string; signature: Uint8Array; number: string; at: Date }[]
      >`
        select space_id, kind, document, signature, number, at from records where id = ${record.id}`;
      if (held) {
        const isRetry =
          held.space_id === space &&
          held.kind === "attachment" &&
          held.document === attachment &&
          sameBytes(held.signature, record.signature);
        return isRetry ? { number: Number(held.number), at: held.at.getTime() } : "bad-request";
      }

      const number = log.latest + 1;
      if (record.key !== log.key) return "old-key";
      if (record.read >= number) return "bad-request";
      await tx`
        insert into record_ids (id, space_id, document, number, kind)
        values (${record.id}, ${space}, ${attachment}, ${number}, 'attachment')`;
      await tx`
        insert into records (space_id, number, id, kind, document, key, author, read, sealed, signature, at)
        values (
          ${space}, ${number}, ${record.id}, 'attachment', ${attachment}, ${record.key}, ${record.author},
          ${record.read}, ${new Uint8Array()}, ${record.signature}, ${at}
        )`;
      await tx`update spaces set latest = ${number} where id = ${space}`;
      await announceSpace(tx, space);
      // Placed last so a failure here leaves nothing after the bytes for `place` to undo.
      if ((await place(tx, number, log.lock)) === "taken") throw new Refused("bad-request");
      return { number, at: at.getTime() };
    })
    .catch((error: unknown) => {
      if (error instanceof Refused || isDuplicateRecordId(error)) return "bad-request" as const;
      throw error;
    });
}

async function wantedCheckpoints(
  tx: ISql,
  space: string,
  records: readonly SealedRecord[],
  numbers: readonly number[],
): Promise<string[]> {
  const documents = [...new Set(records.filter((record) => record.kind === "change").map(({ document }) => document))];
  if (documents.length === 0) return [];
  const wanted = await tx<{ document: string }[]>`
    select wanted.document
    from unnest(${documents}::text[]) as wanted (document)
    left join lateral (
      select number, octet_length(sealed) * 4 / 3 + ${headerBytes} as bytes
      from records
      where space_id = ${space} and document = wanted.document and kind = 'checkpoint'
      order by number desc
      limit 1
    ) as checkpoint on true
    cross join lateral (
      select max(number) as latest, sum(octet_length(sealed) * 4 / 3 + ${headerBytes}) as bytes
      from records
      where space_id = ${space}
        and document = wanted.document
        and kind = 'change'
        and number > coalesce(checkpoint.number, 0)
    ) as since
    where since.latest = any(${numbers}::bigint[])
      and since.bytes > greatest(coalesce(checkpoint.bytes, 0), ${checkpointFloorBytes})
    order by wanted.document`;
  return wanted.map(({ document }) => document);
}

async function entriesAfter(tx: ISql, space: string, after: number): Promise<NumberedWireMembershipEntry[]> {
  const rows = await tx<EntryRow[]>`
    select number, entry, signature
    from membership
    where space_id = ${space} and number > ${after}
    order by number`;
  return Promise.all(
    rows.map(async (row) => {
      const entry = await readEntry(row.entry, row.signature);
      if (!entry) throw new Error(`Entry ${row.number} of Space ${space} is malformed`);
      return numberedEntryToWire({ ...entry, number: Number(row.number) });
    }),
  );
}

/** Whether `error` is Postgres refusing a record ID already used anywhere on this Server (N14). */
function isDuplicateRecordId(error: unknown): boolean {
  return (
    error instanceof postgres.PostgresError &&
    error.code === "23505" &&
    (error.constraint_name === "records_id_key" || error.constraint_name === "record_ids_pkey")
  );
}

/** Attachment rows become stubs; their sealed bytes live on the attachment volume and download separately (F4). */
function pageItemFrom(row: RecordRow, space: string): PageItem {
  const header = {
    space,
    document: row.document,
    id: row.id,
    key: row.key,
    author: row.author,
    read: Number(row.read),
    number: Number(row.number),
    at: row.at.getTime(),
  };
  if (row.kind === "attachment") return { type: "attachment-stub", stub: { ...header, signature: row.signature } };
  if (row.kind === "comment") {
    if (row.thread === null) throw new Error(`Comment record ${row.number} of Space ${space} is missing thread`);
    const erases: CommentErasure | undefined = row.erases ?? undefined;
    const origin = row.origin === null ? undefined : Number(row.origin);
    const createdAt = row.created_at === null ? undefined : row.created_at.getTime();
    return {
      type: "record",
      record: {
        ...header,
        kind: "comment",
        thread: row.thread,
        ...(erases === undefined ? {} : { erases }),
        ...(origin === undefined || createdAt === undefined ? {} : { origin, createdAt }),
        sealed: row.sealed,
        signature: row.signature,
      },
    };
  }
  if (row.kind === "version") {
    if (row.saved === null) throw new Error(`Version record ${row.number} of Space ${space} is missing saved`);
    const saved = Number(row.saved);
    return {
      type: "record",
      record: { ...header, kind: "version", saved, sealed: row.sealed, signature: row.signature },
    };
  }
  return { type: "record", record: { ...header, kind: row.kind, sealed: row.sealed, signature: row.signature } };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

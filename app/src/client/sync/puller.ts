// Paginated Space record puller: verifies membership & records before persisting or advancing readTo.
import type { RefusalCode } from "@jukpo/core";
import { decodeCommentPayload, erasureForCommentPayload, maxCommentRecordBytes } from "@jukpo/core/comments";
import { nameDocument, openRecord, treeDocument } from "@jukpo/core/record";
import type { AttachmentFile, ErasedNoteFallback, Store } from "../store";
import type { SyncHttp } from "./http";
import { loadSpaceKeys, verifyAndAppendMembership, type SyncAccountContext } from "./keys";

export type PullResult =
  { ok: true; latest: number; applied: number } | { ok: false; refusal?: RefusalCode; status: number };

export type PullSpaceFn = (account: SyncAccountContext, spaceId: string, options?: PullOptions) => Promise<PullResult>;

export type PullOptions = {
  shouldStop?: () => boolean;
  /** Receives each Note update right after it is merged into the store, so open editors can apply it live. */
  onNoteUpdated?: (noteId: string, update: Uint8Array) => void;
  /** Called with each Page whose comment threads a pulled comment event may have changed. */
  onCommentsUpdated?: (noteId: string) => void;
  /** Called with each Page whose Versions a pulled `version` record may have changed. */
  onVersionsUpdated?: (noteId: string) => void;
  /** Called with Attachment files whose metadata rows were removed after remote Page erasures. */
  onAttachmentsRemoved?: (files: readonly AttachmentFile[]) => Promise<void> | void;
  /** Pre-revert Page states for other local Accounts' pending edits, preserved if a tree erasure lands during pull. */
  erasedFallbacks?: ReadonlyMap<string, ErasedNoteFallback>;
};

export async function pullSpace(
  store: Store,
  http: Pick<SyncHttp, "getRecords">,
  account: SyncAccountContext,
  spaceId: string,
  {
    shouldStop,
    onNoteUpdated,
    onCommentsUpdated,
    onVersionsUpdated,
    onAttachmentsRemoved,
    erasedFallbacks,
  }: PullOptions = {},
): Promise<PullResult> {
  if (shouldStop?.()) return { ok: false, status: 0 };
  const existingSpace = await store.spaces.get(spaceId);
  let cursor = existingSpace?.readTo ?? 0;
  let applied = 0;
  const unreferencedCandidates = new Set<string>();

  const sweepCaughtUp = async (): Promise<void> => {
    if (unreferencedCandidates.size > 0) {
      const removed = await store.attachments.removeUnreferenced(spaceId, [...unreferencedCandidates]);
      if (removed.length > 0) await onAttachmentsRemoved?.(removed);
    }
    await store.comments.dropOrphanedConfirmed(spaceId);
  };

  for (;;) {
    if (shouldStop?.()) return { ok: false, status: 0 };
    const res = await http.getRecords(account.serverOrigin, account.token, spaceId, cursor);
    if (shouldStop?.()) return { ok: false, status: 0 };
    if (!res.ok) {
      return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };
    }
    const page = res.data;

    if (page.entries.length > 0) {
      const validMembership = await verifyAndAppendMembership(store, account, spaceId, page.entries);
      if (shouldStop?.()) return { ok: false, status: 0 };
      if (!validMembership) {
        return { ok: false, status: 502 };
      }
      applied += page.entries.length;
    }

    const keyState = page.items.length > 0 ? await loadSpaceKeys(store, account, spaceId) : undefined;
    if (shouldStop?.()) return { ok: false, status: 0 };
    if (page.items.length > 0 && !keyState) {
      return { ok: false, status: 502 };
    }

    let highestEntry = cursor;
    for (const entry of page.entries) {
      if (entry.number > highestEntry) highestEntry = entry.number;
    }

    let highestItem = cursor;
    for (const item of page.items) {
      if (shouldStop?.()) return { ok: false, status: 0 };
      if (item.type === "attachment-stub") {
        if (item.stub.number > highestItem) highestItem = item.stub.number;
        if (item.stub.space !== spaceId) return { ok: false, status: 502 };
        // F4: bytes stay on the Server until something asks for them (see file-lane.ts).
        await store.attachments.recordRemoteStub(spaceId, item.stub);
        applied++;
        continue;
      }
      const record = item.record;
      if (record.number > highestItem) highestItem = record.number;
      if (!keyState) return { ok: false, status: 502 };

      const opened = await openRecord(record, keyState.reader);
      if (shouldStop?.()) return { ok: false, status: 0 };
      if (!opened.ok) {
        // A signed Member (including a Reader) may post corrupt comment ciphertext; apply any signed erasure header
        // the Server already acted on, then skip the corrupt body so sync never stalls.
        if (record.kind === "comment" && opened.reason === "corrupt-ciphertext") {
          if (record.erases !== undefined) {
            const pruned = await store.comments.applyConfirmedErasure({
              spaceId,
              noteId: record.document,
              threadId: record.thread,
              erases: record.erases,
              id: record.id,
              recordNumber: record.number,
              author: record.author,
              at: record.at,
            });
            if (pruned) onCommentsUpdated?.(record.document);
          }
          applied++;
          continue;
        }
        return { ok: false, status: 502 };
      }

      if (record.kind === "comment") {
        // Ignore oversized comment records (N5) or records whose encrypted payload mismatches the signed header,
        // while still applying any authenticated erasure directive the Server already acted on.
        const decoded = decodeCommentPayload(opened.content);
        const headerMatches =
          decoded === undefined ||
          (decoded.threadId === record.thread &&
            record.erases === erasureForCommentPayload(decoded) &&
            (decoded.op !== "create" || record.id === decoded.threadId) &&
            (decoded.op !== "edit" || (decoded.anchor !== undefined) === (decoded.commentId === decoded.threadId)));
        if (record.sealed.byteLength <= maxCommentRecordBytes && headerMatches) {
          // Kept even when this App cannot read its payload, so a later version can replay it without pulling again.
          const kept = await store.comments.upsertConfirmed({
            spaceId,
            noteId: record.document,
            threadId: record.thread,
            ...(record.erases === undefined ? {} : { erases: record.erases }),
            ...(record.origin === undefined ? {} : { origin: record.origin }),
            ...(record.createdAt === undefined ? {} : { createdAt: record.createdAt }),
            id: record.id,
            recordNumber: record.number,
            author: record.author,
            authorRole: opened.role,
            at: record.at,
            payload: opened.content,
          });
          if (kept) onCommentsUpdated?.(record.document);
        } else if (record.erases !== undefined) {
          const pruned = await store.comments.applyConfirmedErasure({
            spaceId,
            noteId: record.document,
            threadId: record.thread,
            erases: record.erases,
            id: record.id,
            recordNumber: record.number,
            author: record.author,
            at: record.at,
          });
          if (pruned) onCommentsUpdated?.(record.document);
        }
      } else if (record.kind === "version") {
        const kept = await store.versions.upsertConfirmed({
          spaceId,
          noteId: record.document,
          id: record.id,
          recordNumber: record.number,
          savedAt: record.saved,
          filedAt: record.at,
          author: record.author,
          payload: opened.content,
        });
        if (kept) onVersionsUpdated?.(record.document);
      } else if (record.document === nameDocument) {
        await store.spaces.applyRemoteNameUpdate(spaceId, opened.content, record.at);
      } else if (record.document === treeDocument) {
        const { unreferencedAttachments } = await store.notes.applyRemoteTreeUpdate(
          spaceId,
          opened.content,
          record.at,
          record.kind === "change" ? record.author : undefined,
          erasedFallbacks,
        );
        for (const id of unreferencedAttachments) unreferencedCandidates.add(id);
      } else {
        await store.notes.applyRemoteNoteUpdate(
          spaceId,
          record.document,
          opened.content,
          record.at,
          record.author,
          record.kind === "checkpoint" ? "checkpoint" : "change",
        );
        onNoteUpdated?.(record.document, opened.content);
      }
      applied++;
    }

    if (shouldStop?.()) return { ok: false, status: 0 };

    // Membership entries are unbounded per page while record items are capped (500 / 4 MB),
    // so advance cursor only to highestItem when items are present to avoid skipping later pages.
    if (page.items.length > 0) {
      if (highestItem <= cursor) return { ok: false, status: 502 };
      await store.spaces.setReadTo(spaceId, highestItem, account.accountId);
      cursor = highestItem;
      if (cursor >= page.latest) {
        await sweepCaughtUp();
        return { ok: true, latest: page.latest, applied };
      }
      continue;
    }

    if (page.entries.length > 0 && highestEntry <= cursor) {
      return { ok: false, status: 502 };
    }
    const nextCursor = Math.max(highestEntry, page.latest);
    if (nextCursor > cursor) {
      await store.spaces.setReadTo(spaceId, nextCursor, account.accountId);
    }
    await sweepCaughtUp();
    return { ok: true, latest: page.latest, applied };
  }
}

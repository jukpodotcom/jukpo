// Paginated Space record puller: verifies membership & records before persisting or advancing readTo.
import type { RefusalCode } from "@jukpo/core";
import { mergeDocumentUpdates } from "@jukpo/core/note-doc";
import { nameDocument, openRecord, treeDocument } from "@jukpo/core/record";
import type { Store } from "../store";
import type { SyncHttp } from "./http";
import { loadSpaceKeys, verifyAndAppendMembership, type SyncAccountContext } from "./keys";

export type PullResult =
  { ok: true; latest: number; applied: number } | { ok: false; refusal?: RefusalCode; status: number };

export type PullOptions = {
  shouldStop?: () => boolean;
  /** Called once per page and Note with that page's stored updates merged into one. */
  onNoteUpdated?: (noteId: string, update: Uint8Array) => void;
};

export async function pullSpace(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  { shouldStop, onNoteUpdated }: PullOptions = {},
): Promise<PullResult> {
  if (shouldStop?.()) return { ok: false, status: 0 };
  const existingSpace = await store.spaces.get(spaceId);
  let cursor = existingSpace?.readTo ?? 0;
  let applied = 0;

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
    // Stored Note updates are reported even when a later item fails, so open editors never miss them.
    const noteUpdates = new Map<string, Uint8Array[]>();
    try {
      for (const item of page.items) {
        if (shouldStop?.()) return { ok: false, status: 0 };
        if (item.type === "attachment-stub") {
          if (item.stub.number > highestItem) highestItem = item.stub.number;
          continue;
        }
        const record = item.record;
        if (record.number > highestItem) highestItem = record.number;
        if (!keyState) return { ok: false, status: 502 };

        const opened = await openRecord(record, keyState.reader);
        if (shouldStop?.()) return { ok: false, status: 0 };
        if (!opened.ok) {
          return { ok: false, status: 502 };
        }

        if (record.document === nameDocument) {
          await store.spaces.applyRemoteNameUpdate(spaceId, opened.content, record.at);
        } else if (record.document === treeDocument) {
          await store.notes.applyRemoteTreeUpdate(spaceId, opened.content, record.at);
        } else {
          const saved = await store.notes.applyRemoteNoteUpdate(spaceId, record.document, opened.content, record.at);
          if (!saved.erased && onNoteUpdated !== undefined) {
            const list = noteUpdates.get(record.document);
            if (list !== undefined) list.push(opened.content);
            else noteUpdates.set(record.document, [opened.content]);
          }
        }
        applied++;
      }
    } finally {
      if (onNoteUpdated !== undefined) {
        for (const [noteId, updates] of noteUpdates) onNoteUpdated(noteId, mergeDocumentUpdates(updates));
      }
    }

    if (shouldStop?.()) return { ok: false, status: 0 };

    // Membership entries are unbounded per page while record items are capped (500 / 4 MB),
    // so advance cursor only to highestItem when items are present to avoid skipping later pages.
    if (page.items.length > 0) {
      if (highestItem <= cursor) return { ok: false, status: 502 };
      await store.spaces.setReadTo(spaceId, highestItem, account.accountId);
      cursor = highestItem;
      if (cursor >= page.latest) {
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
    return { ok: true, latest: page.latest, applied };
  }
}

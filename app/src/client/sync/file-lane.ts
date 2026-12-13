// Attachment sync kept apart from Note text: a serial per-Space upload queue and deduplicated on-demand downloads.
// Hides sealing, the old-key retry, and verifying before caching, so callers only schedule uploads or ask for bytes.
import type { RefusalCode } from "@jukpo/core";
import { openAttachment, sealAttachment, type NumberedAttachment, type OpenedAttachment } from "@jukpo/core/attachment";
import type { OpenRecordFailure } from "@jukpo/core/record";
import type { AttachmentStore } from "../ports";
import type { PendingUpload, StoredAttachment, Store } from "../store";
import type { SyncHttp } from "./http";
import { loadSpaceKeys, type SyncAccountContext } from "./keys";
import { pullSpace } from "./puller";

export type UploadResult = { ok: true; uploaded: number } | { ok: false; refusal?: RefusalCode; status: number };

/** A failed download names the Server's refusal or, for bytes that failed verification, why they were rejected. */
export type DownloadResult =
  | { ok: true; attachment: StoredAttachment }
  | { ok: false; status: number; refusal?: RefusalCode; rejected?: OpenRecordFailure | "corrupt-attachment" };

export type FileLane = {
  /** Starts uploading the Space's pending Attachments unless an upload run is already going. */
  scheduleUpload(account: SyncAccountContext, spaceId: string): void;
  flushUploads(account: SyncAccountContext, spaceId: string): Promise<UploadResult>;
  /** Resolves once the Attachment's verified, decrypted bytes are in the AttachmentStore. */
  ensureDownloaded(account: SyncAccountContext, spaceId: string, attachmentId: string): Promise<DownloadResult>;
  stop(accountId: string): void;
  stopAll(): void;
};

export type FileLaneCallbacks = {
  onSpaceUpdated?: (accountId: string, spaceId: string) => void;
  onNoteUpdated?: (accountId: string, spaceId: string, noteId: string, update: Uint8Array) => void;
  onError?: (accountId: string, spaceId: string, error: unknown) => void;
};

const cancelled = { ok: false, status: 0 } as const;

export function createFileLane(
  store: Store,
  files: AttachmentStore,
  http: SyncHttp,
  callbacks: FileLaneCallbacks = {},
): FileLane {
  const uploads = new Map<string, Promise<UploadResult>>();
  const dirtyUploads = new Set<string>();
  const downloads = new Map<string, Promise<DownloadResult>>();
  const generations = new Map<string, number>();

  const generationOf = (accountId: string): number => generations.get(accountId) ?? 0;
  const cancellation = (accountId: string): (() => boolean) => {
    const generation = generationOf(accountId);
    return () => generationOf(accountId) !== generation;
  };

  async function pullUpdates(account: SyncAccountContext, spaceId: string): Promise<boolean> {
    const pulled = await pullSpace(store, http, account, spaceId, {
      onNoteUpdated: (noteId, update) => callbacks.onNoteUpdated?.(account.accountId, spaceId, noteId, update),
    });
    if (pulled.ok && pulled.applied > 0) callbacks.onSpaceUpdated?.(account.accountId, spaceId);
    return pulled.ok;
  }

  async function uploadOne(
    account: SyncAccountContext,
    spaceId: string,
    pending: PendingUpload,
    data: Uint8Array,
  ): Promise<UploadResult> {
    let retriedOldKey = false;
    for (;;) {
      const keyState = await loadSpaceKeys(store, account, spaceId);
      if (!keyState) return { ok: false, status: 409 };
      const space = await store.spaces.get(spaceId);
      const sealed = await sealAttachment(
        {
          space: spaceId,
          document: pending.id,
          id: pending.recordId,
          key: keyState.membership.key,
          author: account.userId,
          read: space?.readTo ?? 0,
        },
        { name: pending.name, mime: pending.mime, data },
        keyState.currentKey,
        account.keys.signing,
      );
      const res = await http.putAttachment(account.serverOrigin, account.token, sealed);
      if (res.ok) {
        await store.attachments.markUploaded(spaceId, pending.id, res.data.number);
        return { ok: true, uploaded: 1 };
      }
      if (res.refusal === "old-key" && !retriedOldKey && (await pullUpdates(account, spaceId))) {
        retriedOldKey = true;
        continue;
      }
      // A re-sealed retry carries a new signature, so the Server refuses it once an earlier try was filed (F3);
      // pulling the log finds that filing and marks the upload done.
      if (res.refusal === "bad-request" && (await pullUpdates(account, spaceId))) {
        const filed = await store.attachments.get(spaceId, pending.id);
        if (filed?.state === "ready") return { ok: true, uploaded: 1 };
      }
      return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };
    }
  }

  async function drainUploads(
    account: SyncAccountContext,
    spaceId: string,
    isCancelled: () => boolean,
  ): Promise<UploadResult> {
    let uploaded = 0;
    for (;;) {
      if (isCancelled()) return cancelled;
      const [next] = await store.attachments.listPendingUploads(spaceId);
      if (next === undefined) return { ok: true, uploaded };
      const data = await files.read(spaceId, next.id);
      if (isCancelled()) return cancelled;
      if (data === undefined) {
        // Bytes are written before their row, so missing bytes were deleted outside the App and can never upload.
        await store.attachments.remove(spaceId, next.id);
        continue;
      }
      const result = await uploadOne(account, spaceId, next, data);
      if (!result.ok) return result;
      uploaded += result.uploaded;
    }
  }

  function flushUploads(account: SyncAccountContext, spaceId: string): Promise<UploadResult> {
    const key = `${account.accountId}:${spaceId}`;
    const active = uploads.get(key);
    if (active) {
      dirtyUploads.add(key);
      return active;
    }
    const isCancelled = cancellation(account.accountId);
    const run = (async (): Promise<UploadResult> => {
      let uploaded = 0;
      do {
        dirtyUploads.delete(key);
        const result = await drainUploads(account, spaceId, isCancelled);
        if (!result.ok) return result;
        uploaded += result.uploaded;
      } while (dirtyUploads.has(key) && !isCancelled());
      return isCancelled() ? cancelled : { ok: true, uploaded };
    })();
    const forget = (): void => {
      if (uploads.get(key) !== run) return;
      uploads.delete(key);
      dirtyUploads.delete(key);
    };
    run.then(forget, forget);
    uploads.set(key, run);
    return run;
  }

  async function openDownloaded(
    account: SyncAccountContext,
    spaceId: string,
    record: NumberedAttachment,
  ): Promise<OpenedAttachment> {
    const keyState = await loadSpaceKeys(store, account, spaceId);
    if (!keyState) return { ok: false, reason: "unknown-key" };
    return openAttachment(record, keyState.reader);
  }

  async function download(
    account: SyncAccountContext,
    spaceId: string,
    attachmentId: string,
    isCancelled: () => boolean,
  ): Promise<DownloadResult> {
    const known = await store.attachments.get(spaceId, attachmentId);
    if (known !== undefined && known.state !== "remote") {
      if (await files.has(spaceId, attachmentId)) return { ok: true, attachment: known };
      if (known.state === "pending-upload") return { ok: false, status: 404 };
    }
    const res = await http.getAttachment(account.serverOrigin, account.token, spaceId, attachmentId);
    if (isCancelled()) return cancelled;
    if (!res.ok) return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };

    let opened = await openDownloaded(account, spaceId, res.data);
    // A newer key or writer may be in membership entries this Device has not pulled yet.
    const staleMembership = !opened.ok && (opened.reason === "unknown-key" || opened.reason === "not-a-writer");
    if (staleMembership && (await pullUpdates(account, spaceId))) {
      opened = await openDownloaded(account, spaceId, res.data);
    }
    if (isCancelled()) return cancelled;
    if (!opened.ok) return { ok: false, status: 502, rejected: opened.reason };

    const { name, mime, data } = opened.attachment;
    await files.write(spaceId, attachmentId, data);
    const attachment = await store.attachments.markDownloaded(spaceId, attachmentId, {
      recordId: res.data.id,
      number: res.data.number,
      at: res.data.at,
      name,
      mime,
      size: data.length,
    });
    return { ok: true, attachment };
  }

  function stop(accountId: string): void {
    generations.set(accountId, generationOf(accountId) + 1);
    const prefix = `${accountId}:`;
    for (const key of [...uploads.keys(), ...downloads.keys()]) {
      if (!key.startsWith(prefix)) continue;
      uploads.delete(key);
      downloads.delete(key);
      dirtyUploads.delete(key);
    }
  }

  return {
    scheduleUpload(account, spaceId) {
      void flushUploads(account, spaceId).catch((error: unknown) => {
        callbacks.onError?.(account.accountId, spaceId, error);
      });
    },

    flushUploads,

    ensureDownloaded(account, spaceId, attachmentId) {
      const key = `${account.accountId}:${spaceId}:${attachmentId}`;
      const active = downloads.get(key);
      if (active) return active;
      const run = download(account, spaceId, attachmentId, cancellation(account.accountId));
      const forget = (): void => {
        if (downloads.get(key) === run) downloads.delete(key);
      };
      run.then(forget, forget);
      downloads.set(key, run);
      return run;
    },

    stop,

    stopAll() {
      const accountIds = new Set([...generations.keys()]);
      for (const key of [...uploads.keys(), ...downloads.keys()]) {
        const [accountId] = key.split(":");
        if (accountId !== undefined) accountIds.add(accountId);
      }
      for (const accountId of accountIds) stop(accountId);
    },
  };
}

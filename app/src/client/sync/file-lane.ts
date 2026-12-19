// Attachment sync kept apart from Note text: a serial per-Space upload queue and deduplicated on-demand downloads.
// Hides sealing, the old-key retry, lost-answer recovery, and verifying before caching, so callers only schedule
// uploads or ask for bytes.
import type { RefusalCode } from "@jukpo/core";
import { openAttachment, sealAttachment, type NumberedAttachment, type OpenedAttachment } from "@jukpo/core/attachment";
import type { OpenRecordFailure } from "@jukpo/core/record";
import type { AttachmentStore } from "../ports";
import type { PendingUpload, StoredAttachment, Store } from "../store";
import type { SyncHttp, SyncHttpResult } from "./http";
import { loadSpaceKeys, type SyncAccountContext } from "./keys";
import type { PullResult, PullSpaceFn } from "./puller";

export type UploadResult = { ok: true; uploaded: number } | { ok: false; refusal?: RefusalCode; status: number };

/** A failed download names the Server's refusal or, for bytes that failed verification, why they were rejected. */
export type DownloadResult =
  | { ok: true; attachment: StoredAttachment }
  | { ok: false; status: number; refusal?: RefusalCode; rejected?: OpenRecordFailure | "corrupt-attachment" };

export type FileLane = {
  /**
   * Starts uploading the Account's pending Attachments in the Space. A request during a run gets one more pass once
   * that run ends, even if it failed, since the request may follow what fixed the failure.
   */
  scheduleUpload(account: SyncAccountContext, spaceId: string): void;
  /**
   * Uploads the Account's pending Attachments in the Space, one run per Space at a time. An Attachment the Server
   * refuses on its own merits (too large, malformed) goes to `onError` and is skipped for the rest of the run.
   */
  flushUploads(account: SyncAccountContext, spaceId: string): Promise<UploadResult>;
  /** Resolves once the Attachment's verified, decrypted bytes are in the AttachmentStore. */
  ensureDownloaded(account: SyncAccountContext, spaceId: string, attachmentId: string): Promise<DownloadResult>;
  /** Aborts the Account's transfers; none of them touches the store or reports success afterwards. */
  stop(accountId: string): void;
  stopAll(): void;
};

export type FileLaneCallbacks = {
  pullSpace: PullSpaceFn;
  onSpaceUpdated?: (accountId: string, spaceId: string) => void;
  /** The Server refused the Account's uploads to the Space because it became a Reader or lost the Space (N13). */
  onRefused?: (accountId: string, spaceId: string, refusal: "read-only" | "not-a-member") => Promise<void> | void;
  onNoteUpdated?: (accountId: string, spaceId: string, noteId: string, update: Uint8Array) => void;
  onError?: (accountId: string, spaceId: string, error: unknown) => void;
};

type UploadFailure = Extract<UploadResult, { ok: false }>;

/** `refused` blocks only this Attachment; `stopped` blocks every later one in the Space until its cause clears. */
type AttachmentUpload = { kind: "uploaded" } | { kind: "refused" | "stopped"; failure: UploadFailure };

const cancelled = { ok: false, status: 0 } as const;
/** Rotations an upload follows before giving up for this run, re-sealing under the newest key each time (N12). */
const maxKeyRetries = 3;
const uploaded: AttachmentUpload = { kind: "uploaded" };
const stoppedByCancel: AttachmentUpload = { kind: "stopped", failure: cancelled };

const failureOf = (res: { status: number; refusal?: RefusalCode }): UploadFailure => ({
  ok: false,
  status: res.status,
  ...(res.refusal ? { refusal: res.refusal } : {}),
});

export function createFileLane(
  store: Store,
  files: AttachmentStore,
  http: Pick<SyncHttp, "getRecords" | "getAttachment" | "putAttachment">,
  callbacks: FileLaneCallbacks,
): FileLane {
  const uploads = new Map<string, Promise<UploadResult>>();
  const dirtyUploads = new Set<string>();
  /** Settles when the latest upload run per Space ends, so a stopped run finishes before a new one seals its rows. */
  const spaceUploads = new Map<string, Promise<void>>();
  const downloads = new Map<string, Promise<DownloadResult>>();
  const lifetimes = new Map<string, AbortController>();

  const signalOf = (accountId: string): AbortSignal => {
    const lifetime = lifetimes.get(accountId) ?? new AbortController();
    lifetimes.set(accountId, lifetime);
    return lifetime.signal;
  };

  async function pullUpdates(account: SyncAccountContext, spaceId: string, signal: AbortSignal): Promise<PullResult> {
    const pulled = await callbacks.pullSpace(account, spaceId, {
      shouldStop: () => signal.aborted,
      onNoteUpdated: (noteId, update) => callbacks.onNoteUpdated?.(account.accountId, spaceId, noteId, update),
    });
    if (signal.aborted) return cancelled;
    if (pulled.ok && pulled.applied > 0) callbacks.onSpaceUpdated?.(account.accountId, spaceId);
    return pulled;
  }

  /** Pulls the Space log, where a stub carrying this upload's record ID proves the Server filed it (F3). */
  async function wasFiled(
    account: SyncAccountContext,
    spaceId: string,
    pending: PendingUpload,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (!(await pullUpdates(account, spaceId, signal)).ok) return false;
    const filed = await store.attachments.get(spaceId, pending.id);
    return !signal.aborted && filed?.state === "ready";
  }

  async function uploadOne(
    account: SyncAccountContext,
    spaceId: string,
    pending: PendingUpload,
    data: Uint8Array,
    signal: AbortSignal,
  ): Promise<AttachmentUpload> {
    let keyRetries = 0;
    for (;;) {
      const keyState = await loadSpaceKeys(store, account, spaceId);
      if (signal.aborted) return stoppedByCancel;
      if (!keyState) return { kind: "stopped", failure: { ok: false, status: 409 } };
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
      if (signal.aborted) return stoppedByCancel;

      let res: SyncHttpResult<{ number: number; at: number }>;
      try {
        res = await http.putAttachment(account.serverOrigin, account.token, sealed, signal);
      } catch (error) {
        if (signal.aborted) return stoppedByCancel;
        // The connection may have dropped after the Server filed the upload.
        if (await wasFiled(account, spaceId, pending, signal)) return uploaded;
        if (signal.aborted) return stoppedByCancel;
        throw error;
      }
      if (signal.aborted) return stoppedByCancel;
      if (res.ok) {
        await store.attachments.markUploaded(spaceId, pending.id, res.data.number);
        return signal.aborted ? stoppedByCancel : uploaded;
      }
      if (res.refusal === "old-key" && keyRetries < maxKeyRetries && (await pullUpdates(account, spaceId, signal)).ok) {
        keyRetries++;
        continue;
      }
      if (signal.aborted) return stoppedByCancel;
      if (res.refusal === "too-large") return { kind: "refused", failure: failureOf(res) };
      if (res.refusal !== "bad-request") return { kind: "stopped", failure: failureOf(res) };
      // A re-sealed retry carries a new signature, so the Server refuses it once an earlier try was filed (F3).
      if (await wasFiled(account, spaceId, pending, signal)) return uploaded;
      return signal.aborted ? stoppedByCancel : { kind: "refused", failure: failureOf(res) };
    }
  }

  async function drainUploads(
    account: SyncAccountContext,
    spaceId: string,
    refused: Set<string>,
    signal: AbortSignal,
  ): Promise<UploadResult> {
    let count = 0;
    for (;;) {
      if (signal.aborted) return cancelled;
      const pending = await store.attachments.listPendingUploads(account.accountId, spaceId);
      const next = pending.find((upload) => !refused.has(upload.id));
      if (next === undefined) return { ok: true, uploaded: count };
      // Uploads the Server refused, or a Space it holds, wait for the User or Undo rather than being sent again.
      const hold = await store.spaces.getForAccount(account.accountId, spaceId);
      if (hold === undefined || hold.access !== "live" || hold.refusal !== null) return { ok: true, uploaded: count };
      const data = await files.read(spaceId, next.id);
      if (signal.aborted) return cancelled;
      if (data === undefined) {
        // Bytes are written before their row, so missing bytes were deleted outside the App and can never upload.
        await store.attachments.remove(spaceId, next.id);
        continue;
      }
      const outcome = await uploadOne(account, spaceId, next, data, signal);
      if (outcome.kind === "stopped") {
        const { refusal } = outcome.failure;
        if (refusal === "read-only" || refusal === "not-a-member") {
          await callbacks.onRefused?.(account.accountId, spaceId, refusal);
        }
        return outcome.failure;
      }
      if (outcome.kind === "refused") {
        refused.add(next.id);
        const reason = outcome.failure.refusal ?? `status ${outcome.failure.status}`;
        callbacks.onError?.(
          account.accountId,
          spaceId,
          new Error(`The Server refused Attachment ${next.id}: ${reason}`),
        );
        continue;
      }
      count++;
    }
  }

  function scheduleUpload(account: SyncAccountContext, spaceId: string): void {
    void flushUploads(account, spaceId).catch((error: unknown) => {
      callbacks.onError?.(account.accountId, spaceId, error);
    });
  }

  function flushUploads(account: SyncAccountContext, spaceId: string): Promise<UploadResult> {
    const key = `${account.accountId}:${spaceId}`;
    const active = uploads.get(key);
    if (active) {
      dirtyUploads.add(key);
      return active;
    }
    const signal = signalOf(account.accountId);
    const previous = spaceUploads.get(spaceId);
    const settled = Promise.withResolvers<void>();
    spaceUploads.set(spaceId, settled.promise);
    const run = (async (): Promise<UploadResult> => {
      try {
        await previous;
        const refused = new Set<string>();
        let total = 0;
        for (;;) {
          if (signal.aborted) return cancelled;
          dirtyUploads.delete(key);
          const result = await drainUploads(account, spaceId, refused, signal);
          if (!result.ok) return result;
          total += result.uploaded;
          if (!dirtyUploads.has(key)) return signal.aborted ? cancelled : { ok: true, uploaded: total };
        }
      } finally {
        // A run that ends early, by a failure or a refusal, still owes a pass to requests made while it ran.
        const owed = !signal.aborted && dirtyUploads.has(key);
        // A stopped run's entries were already cleared and may now belong to a newer run.
        if (!signal.aborted) {
          uploads.delete(key);
          dirtyUploads.delete(key);
        }
        if (spaceUploads.get(spaceId) === settled.promise) spaceUploads.delete(spaceId);
        settled.resolve();
        if (owed) scheduleUpload(account, spaceId);
      }
    })();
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
    signal: AbortSignal,
  ): Promise<DownloadResult> {
    const known = await store.attachments.get(spaceId, attachmentId);
    if (signal.aborted) return cancelled;
    if (known !== undefined && known.state !== "remote") {
      const held = await files.has(spaceId, attachmentId);
      if (signal.aborted) return cancelled;
      if (held) return { ok: true, attachment: known };
      if (known.state === "pending-upload") return { ok: false, status: 404 };
    }
    let res: SyncHttpResult<NumberedAttachment>;
    try {
      res = await http.getAttachment(account.serverOrigin, account.token, spaceId, attachmentId, signal);
    } catch (error) {
      if (signal.aborted) return cancelled;
      throw error;
    }
    if (signal.aborted) return cancelled;
    if (!res.ok) return failureOf(res);

    // Its author is judged by every membership entry numbered below it, which a pull from `readTo` brings in (N1).
    const readTo = (await store.spaces.get(spaceId))?.readTo ?? 0;
    if (res.data.number > readTo) {
      const pulled = await pullUpdates(account, spaceId, signal);
      if (!pulled.ok) return failureOf(pulled);
    }
    const opened = await openDownloaded(account, spaceId, res.data);
    if (signal.aborted) return cancelled;
    if (!opened.ok) return { ok: false, status: 502, rejected: opened.reason };

    const { name, mime, data } = opened.attachment;
    await files.write(spaceId, attachmentId, data);
    if (signal.aborted) return cancelled;
    const attachment = await store.attachments.markDownloaded(spaceId, attachmentId, {
      recordId: res.data.id,
      number: res.data.number,
      at: res.data.at,
      name,
      mime,
      size: data.length,
    });
    return signal.aborted ? cancelled : { ok: true, attachment };
  }

  function stop(accountId: string): void {
    lifetimes.get(accountId)?.abort();
    lifetimes.delete(accountId);
    const prefix = `${accountId}:`;
    for (const key of [...uploads.keys(), ...downloads.keys()]) {
      if (!key.startsWith(prefix)) continue;
      uploads.delete(key);
      downloads.delete(key);
      dirtyUploads.delete(key);
    }
  }

  return {
    scheduleUpload,

    flushUploads,

    ensureDownloaded(account, spaceId, attachmentId) {
      const key = `${account.accountId}:${spaceId}:${attachmentId}`;
      const active = downloads.get(key);
      if (active) return active;
      const signal = signalOf(account.accountId);
      const run = (async (): Promise<DownloadResult> => {
        try {
          return await download(account, spaceId, attachmentId, signal);
        } finally {
          if (!signal.aborted) downloads.delete(key);
        }
      })();
      downloads.set(key, run);
      return run;
    },

    stop,

    stopAll() {
      for (const accountId of [...lifetimes.keys()]) stop(accountId);
    },
  };
}

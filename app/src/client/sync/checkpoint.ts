// Checkpoint sender (N17): uploads full-state checkpoints only when a requested document has no unsent outbox entries.
import { recordToWire, sealRecord } from "@jukpo/core/record";
import type { Store } from "../store";
import type { SyncHttp } from "./http";
import { loadSpaceKeys, type SyncAccountContext } from "./keys";

export async function sendCheckpoints(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  documents: readonly string[],
): Promise<number> {
  if (documents.length === 0) return 0;

  const keyState = await loadSpaceKeys(store, account, spaceId);
  if (!keyState) return 0;

  const pending = await store.outbox.listPending(account.accountId, spaceId);
  const pendingDocs = new Set(pending.map((item) => item.document));

  let sent = 0;
  for (const document of documents) {
    // N17: only send a checkpoint when this document has no unsent outbox entries.
    if (pendingDocs.has(document)) continue;

    const snapshot = await store.spaces.readDocumentState(spaceId, document);
    if (!snapshot) continue;

    const sealed = await sealRecord(
      {
        space: spaceId,
        kind: "checkpoint",
        document,
        id: crypto.randomUUID(),
        key: keyState.membership.key,
        author: account.userId,
        read: snapshot.readTo,
      },
      snapshot.state,
      keyState.currentKey,
      account.keys.signing,
    );

    const res = await http.postRecords(account.serverOrigin, account.token, spaceId, [recordToWire(sealed)]);
    if (res.ok) {
      // Do not advance readTo here: pullSpace is the sole owner of readTo, so interleaved remote records are
      // never skipped.
      sent++;
    }
  }

  return sent;
}

// Personal Space bootstrap (M20, M21) and retry-safe local Space upload via PUT /spaces/:id.
import type { RefusalCode } from "@jukpo/core";
import { entryToWire, readEntry, writeOpenEntry } from "@jukpo/core/membership";
import { nameDocument, recordToWire, sealRecord } from "@jukpo/core/record";
import { emptyNameAndLook, SpaceNameAndLook } from "@jukpo/core/space-name";
import type { Store } from "../store";
import type { SyncHttp } from "./http";
import type { SyncAccountContext } from "./keys";
import type { PullSpaceFn } from "./puller";

export type BootstrapResult = { ok: true; spaceId: string } | { ok: false; refusal?: RefusalCode; status: number };

/** Creates a Personal Space via POST /personal; concurrent Devices converge on the Server's chosen Space (M21). */
export async function bootstrapPersonalSpace(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  pull: PullSpaceFn,
  defaultName = "Personal",
): Promise<BootstrapResult> {
  const candidateId = crypto.randomUUID();
  const { entry, key } = await writeOpenEntry(candidateId, {
    id: account.userId,
    username: account.username,
    keys: account.keys,
  });

  const nameDoc = new SpaceNameAndLook(emptyNameAndLook);
  let nameDelta: Uint8Array;
  try {
    nameDelta = nameDoc.update({ name: defaultName, color: null, icon: null }) ?? nameDoc.state;
  } finally {
    nameDoc.destroy();
  }

  const nameRecord = await sealRecord(
    {
      space: candidateId,
      kind: "change",
      document: nameDocument,
      id: crypto.randomUUID(),
      key: 1,
      author: account.userId,
      read: 0,
    },
    nameDelta,
    key,
    account.keys.signing,
  );

  const res = await http.createPersonal(account.serverOrigin, account.token, {
    space: candidateId,
    entry: entryToWire(entry),
    records: [recordToWire(nameRecord)],
  });
  if (!res.ok) {
    return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };
  }

  const keptSpaceId = res.data.space;
  await store.spaces.ensureRemote({
    id: keptSpaceId,
    accountId: account.accountId,
    serverOrigin: account.serverOrigin,
    role: "owner",
  });
  const pulled = await pull(account, keptSpaceId);
  if (!pulled.ok) {
    return pulled;
  }
  return { ok: true, spaceId: keptSpaceId };
}

/**
 * Uploads a locally-created Space via PUT /spaces/:id, persisting its opening entry first so retries reuse the same
 * SpaceKey.
 */
export async function uploadLocalSpace(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
): Promise<{ ok: true } | { ok: false; refusal?: RefusalCode; status: number }> {
  const existing = await store.membership.list(spaceId);
  let wireEntry;

  if (existing.length === 0) {
    const { entry } = await writeOpenEntry(spaceId, {
      id: account.userId,
      username: account.username,
      keys: account.keys,
    });
    // Persist before PUT so a lost response + retry resends the identical opening entry and SpaceKey.
    await store.membership.append(spaceId, [{ number: 1, entry: entry.bytes, signature: entry.signature }]);
    wireEntry = entryToWire(entry);
  } else {
    const first = existing[0];
    if (!first) return { ok: false, status: 400 };
    const parsed = await readEntry(first.entry, first.signature);
    if (!parsed) return { ok: false, status: 400 };
    wireEntry = entryToWire(parsed);
  }

  const res = await http.putSpace(account.serverOrigin, account.token, spaceId, wireEntry);
  if (!res.ok) {
    return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };
  }

  await store.spaces.setReadTo(spaceId, 1, account.accountId);
  return { ok: true };
}

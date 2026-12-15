// Typing-session overhead benchmark: server record/byte overhead for 2,000 typed characters pushed every 250 ms.
import { randomBytes, randomUUID } from "node:crypto";
import { encodeBase64, newUserKeys, parseSessionAnswer, type NewUserBody } from "@jukpo/core";
import { NoteDoc } from "@jukpo/core/note-doc";
import { expect } from "vitest";
import { createMemoryAttachmentStore } from "../app/src/client/memory-attachment-store";
import type { HttpClient } from "../app/src/client/ports";
import { openStore } from "../app/src/client/store";
import { createSyncEngine, type SyncAccountContext } from "../app/src/client/sync";
import { createDesktopSqlDriver } from "../app/src/desktop/sql-driver";
import { test, type TestServer } from "../server/src/test-app";

const totalCharacters = 2_000;
const charsPerSend = 40;

function fetchToServer(server: TestServer): {
  fetch: HttpClient;
  sent: { changeRecords: number; changeBytes: number; checkpointRecords: number; checkpointBytes: number };
} {
  const sent = { changeRecords: 0, changeBytes: 0, checkpointRecords: 0, checkpointBytes: 0 };
  const fetch: HttpClient = async (url, init) => {
    const parsed = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    if (init.method === "POST" && parsed.pathname.endsWith("/records") && typeof body === "object" && body !== null) {
      const records: unknown = Reflect.get(body, "records");
      if (Array.isArray(records)) {
        for (const record of records) {
          const size = JSON.stringify(record).length;
          if (typeof record === "object" && record !== null && Reflect.get(record, "kind") === "checkpoint") {
            sent.checkpointRecords++;
            sent.checkpointBytes += size;
          } else {
            sent.changeRecords++;
            sent.changeBytes += size;
          }
        }
      }
    }
    return server.request(`${parsed.pathname}${parsed.search}`, {
      method: init.method ?? "GET",
      headers,
      body,
      protocol: null,
    });
  };
  return { fetch, sent };
}

test(
  "typing-session sync overhead (2,000 characters with automatic checkpointing)",
  { timeout: 60_000 },
  async ({ server, sql, annotate }) => {
    const keys = await newUserKeys();
    const code = (await server.setupCode()) ?? "";
    const user: NewUserBody = {
      username: "alex",
      displayName: "Alex",
      salt: encodeBase64(randomBytes(16)),
      proof: encodeBase64(randomBytes(32)),
      wrappedKeys: encodeBase64(randomBytes(105)),
      recoveryProof: encodeBase64(randomBytes(32)),
      recoveryWrappedKeys: encodeBase64(randomBytes(105)),
      encryptionKey: encodeBase64(keys.encryption.publicKey),
      signingKey: encodeBase64(keys.signing.publicKey),
    };
    const setupRes = await server.request("/setup", {
      method: "POST",
      body: { setupCode: code, serverName: "Bench", ...user },
    });
    const session = parseSessionAnswer(await setupRes.json());
    if (!session) throw new Error("Expected setup session");

    const origin = "https://bench.example";
    const network = fetchToServer(server);
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    const storedAccount = await store.accounts.upsert({
      id: randomUUID(),
      serverOrigin: origin,
      serverName: "Bench",
      userId: session.userId,
      username: "alex",
      displayName: "Alex",
      role: "admin",
    });
    const account: SyncAccountContext = {
      accountId: storedAccount.id,
      serverOrigin: origin,
      userId: session.userId,
      username: "alex",
      token: session.token,
      keys,
    };
    const sync = createSyncEngine({ store, attachments: createMemoryAttachmentStore(), fetch: network.fetch });

    try {
      await sync.follow(account);
      const spaceId = (await store.spaces.listForAccount(account.accountId))[0]?.id ?? "";
      const note = await store.notes.create(account.accountId, spaceId, { title: "Draft" });
      await sync.flushSpace(account.accountId, spaceId);

      const doc = new NoteDoc(note.state);
      let pending: Uint8Array[] = [];
      doc.onEdit((u) => pending.push(u));

      let text = "";
      for (let offset = 0; offset < totalCharacters; offset += charsPerSend) {
        text += "a".repeat(charsPerSend);
        doc.blocks = [{ type: "paragraph", content: [{ type: "text", text }] }];
        for (const delta of pending) {
          await store.notes.saveLocalUpdate(account.accountId, spaceId, note.id, delta);
        }
        pending = [];
        await sync.flushSpace(account.accountId, spaceId);
      }
      const finalStateBytes = doc.state.byteLength;
      doc.destroy();

      const [kept] = await sql<{ records: number; checkpoints: number; bytes: number }[]>`
      select
        count(*)::int as records,
        (count(*) filter (where kind = 'checkpoint'))::int as checkpoints,
        coalesce(sum(octet_length(sealed)), 0)::int as bytes
      from records
      where space_id = ${spaceId} and document = ${note.id}`;

      expect(kept?.checkpoints ?? 0).toBeGreaterThanOrEqual(1);

      // Fresh Device syncs from scratch and matches the full typed text.
      const tabletStore = await openStore(createDesktopSqlDriver(":memory:"));
      const tabletAccount = await tabletStore.accounts.upsert({
        id: randomUUID(),
        serverOrigin: origin,
        serverName: "Bench",
        userId: session.userId,
        username: "alex",
        displayName: "Alex",
        role: "admin",
      });
      const tabletSync = createSyncEngine({
        store: tabletStore,
        attachments: createMemoryAttachmentStore(),
        fetch: fetchToServer(server).fetch,
      });
      try {
        await tabletSync.follow({ ...account, accountId: tabletAccount.id });
        const tabletNote = await tabletStore.notes.get(spaceId, note.id);
        const tabletDoc = new NoteDoc(tabletNote?.state ?? new Uint8Array());
        expect(tabletDoc.blocks).toEqual([{ type: "paragraph", content: [{ type: "text", text }] }]);
        tabletDoc.destroy();
      } finally {
        tabletSync.stopAll();
        await tabletStore.close();
      }

      const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
      await annotate(
        `Typing session (${totalCharacters} chars): ` +
          `sent ${network.sent.changeRecords} changes (${kb(network.sent.changeBytes)}), ` +
          `${network.sent.checkpointRecords} checkpoints (${kb(network.sent.checkpointBytes)}); ` +
          `final Note state ${kb(finalStateBytes)}; ` +
          `Server kept ${kept?.records ?? 0} records (${kb(kept?.bytes ?? 0)} sealed).`,
      );
    } finally {
      sync.stopAll();
      await store.close();
    }
  },
);

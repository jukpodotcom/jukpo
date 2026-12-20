import { randomUUID } from "node:crypto";
import { emptyNoteState, NoteDoc } from "@jukpo/core/note-doc";
import { treeDocument } from "@jukpo/core/record";
import { SpaceTree } from "@jukpo/core/space-tree";
import { encodeVersionPayload, type VersionSnapshot } from "@jukpo/core/versions";
import { describe, expect, it } from "vitest";
import { openStore, type Store } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

const origin = "https://notes.example";
const hour = 60 * 60 * 1000;
const day = 24 * hour;

type Account = { id: string; userId: string };

async function addAccount(store: Store, username: string, displayName = username): Promise<Account> {
  const userId = randomUUID();
  const account = await store.accounts.upsert({
    id: randomUUID(),
    serverOrigin: origin,
    serverName: "The House",
    userId,
    username,
    displayName,
    role: "user",
  });
  return { id: account.id, userId };
}

/** A Space Alex owns with one filed Page, and Sam's Account holding it as an Editor on the same Device. */
async function seed(store: Store) {
  const alex = await addAccount(store, "alex", "Alex A");
  const sam = await addAccount(store, "sam");
  const spaceId = randomUUID();
  await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: origin, name: "Team" });
  await store.spaces.attachAccount(sam.id, spaceId, "editor");
  const note = await store.notes.create(alex.id, spaceId, { title: "Plan" });
  const initialOutbox = await store.outbox.listPending(alex.id, spaceId);
  await store.outbox.acknowledge(initialOutbox.map((item) => item.id));
  return { alex, sam, spaceId, noteId: note.id };
}

function payloadOf(title: string): Uint8Array {
  const snapshot: VersionSnapshot = { title, blocks: [], properties: [] };
  const payload = encodeVersionPayload(snapshot);
  if (payload === undefined) throw new Error("Expected a payload");
  return payload;
}

async function withStore(run: (store: Store) => Promise<void>): Promise<void> {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
  try {
    await run(store);
  } finally {
    await store.close();
  }
}

const titles = async (store: Store, spaceId: string, noteId: string) =>
  (await store.versions.list(spaceId, noteId)).map((version) => version.title);

describe("versions store", () => {
  it("keeps a Version by the Account's User, skips one repeating the newest, and refuses missing Pages", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const now = Date.now();
      const first = await store.versions.recordLocal(alex.id, spaceId, noteId, now - 2 * hour, payloadOf("One"));
      expect(first).toMatchObject({
        noteId,
        savedAt: now - 2 * hour,
        pending: true,
        author: { userId: alex.userId, username: "alex", displayName: "Alex A" },
        snapshot: { title: "One" },
      });
      // Same Account deduplicates against its own pending Version, while another Account saves its own.
      expect(await store.versions.recordLocal(alex.id, spaceId, noteId, now - hour, payloadOf("One"))).toBeNull();
      const samSame = await store.versions.recordLocal(sam.id, spaceId, noteId, now - hour, payloadOf("One"));
      expect(samSame?.author.userId).toBe(sam.userId);
      const second = await store.versions.recordLocal(sam.id, spaceId, noteId, now, payloadOf("Two"));
      expect(second?.author.userId).toBe(sam.userId);
      expect(await titles(store, spaceId, noteId)).toEqual(["Two", "One", "One"]);
      expect((await store.versions.get(spaceId, noteId, first?.id ?? ""))?.snapshot.title).toBe("One");

      await expect(store.versions.recordLocal(alex.id, spaceId, randomUUID(), now, payloadOf("X"))).rejects.toThrow(
        "no longer exists",
      );
    });
  });

  it("thins the Page's Versions as each one is kept, filed ones at the time the Server filed them", async () => {
    await withStore(async (store) => {
      const { alex, spaceId, noteId } = await seed(store);
      const now = Date.now();
      const dayStart = Math.floor((now - 3 * day) / day) * day;
      await store.versions.upsertConfirmed({
        spaceId,
        noteId,
        id: randomUUID(),
        recordNumber: 8,
        savedAt: dayStart + hour,
        filedAt: dayStart + 2 * hour,
        author: alex.userId,
        payload: payloadOf("Morning"),
      });
      await store.versions.upsertConfirmed({
        spaceId,
        noteId,
        id: randomUUID(),
        recordNumber: 9,
        savedAt: dayStart + 12 * hour,
        filedAt: now,
        author: alex.userId,
        payload: payloadOf("Noon"),
      });
      expect(await titles(store, spaceId, noteId)).toEqual(["Noon"]);
      await store.versions.recordLocal(alex.id, spaceId, noteId, now, payloadOf("Now"));
      expect(await titles(store, spaceId, noteId)).toEqual(["Now", "Noon"]);
    });
  });

  it("sends pending Versions oldest first once their Page is filed, and files each once", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const draft = await store.notes.create(alex.id, spaceId, { title: "Draft" });
      const now = Date.now();
      const older = await store.versions.recordLocal(alex.id, spaceId, noteId, now - hour, payloadOf("Older"));
      const newer = await store.versions.recordLocal(alex.id, spaceId, noteId, now, payloadOf("Newer"));
      await store.versions.recordLocal(alex.id, spaceId, draft.id, now, payloadOf("Draft"));
      await store.versions.recordLocal(sam.id, spaceId, noteId, now + 1, payloadOf("Sam's"));
      const sendable = await store.versions.nextSendable(alex.id, spaceId);
      expect(sendable.map((version) => version.id)).toEqual([older?.id, newer?.id]);
      expect(sendable[0]?.readTo).toBe(0);

      // A pull files the newer one first, holding the Server's copy.
      await store.versions.upsertConfirmed({
        spaceId,
        noteId,
        id: newer?.id ?? "",
        recordNumber: 7,
        savedAt: now,
        filedAt: now,
        author: alex.userId,
        payload: payloadOf("Newer"),
      });
      const ids = [older?.id ?? "", newer?.id ?? ""];
      // After pull confirmed `newer` and left `older` pending (thinned by Server), dropSupersededPending drops `older`.
      expect(await store.versions.dropSupersededPending(spaceId, ids)).toEqual([noteId]);
      expect(await store.versions.dropSupersededPending(spaceId, ids)).toEqual([]);
      expect((await store.versions.nextSendable(alex.id, spaceId)).map((version) => version.noteId)).toEqual([]);
      // The Draft's Version still waits for its Page to be filed.
      expect(await store.versions.hasPending(alex.id, spaceId)).toBe(true);
      expect(await store.versions.hasPending(sam.id, spaceId)).toBe(true);
      const listed = await store.versions.list(spaceId, noteId);
      expect(listed.map(({ title, pending }) => [title, pending])).toEqual([
        ["Sam's", true],
        ["Newer", false],
      ]);
    });
  });

  it("keeps unsent Versions through a revert (N13) and drops only the detached Account's", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const now = Date.now();
      await store.versions.upsertConfirmed({
        spaceId,
        noteId,
        id: randomUUID(),
        recordNumber: 4,
        savedAt: now - hour,
        filedAt: now,
        author: alex.userId,
        payload: payloadOf("Filed"),
      });
      await store.versions.recordLocal(alex.id, spaceId, noteId, now - 2, payloadOf("Alex unsent"));
      await store.versions.recordLocal(sam.id, spaceId, noteId, now - 1, payloadOf("Sam unsent"));

      await store.refusedEdits.revert(alex.id, spaceId);
      expect(await titles(store, spaceId, noteId)).toEqual(["Sam unsent", "Alex unsent"]);
      // The reset Space copy no longer holds the Page until a pull brings it back.
      expect(await store.versions.nextSendable(alex.id, spaceId)).toEqual([]);

      await store.spaces.detachAccount(sam.id, spaceId);
      expect(await titles(store, spaceId, noteId)).toEqual(["Alex unsent"]);
    });
  });

  it("drops a Page's Versions when a pulled tree erases it, and skips Versions filed for it afterwards", async () => {
    await withStore(async (store) => {
      const { alex, spaceId, noteId } = await seed(store);
      await store.versions.recordLocal(alex.id, spaceId, noteId, Date.now(), payloadOf("Gone soon"));
      const stored = await store.spaces.readDocumentState(spaceId, treeDocument);
      const note = await store.notes.get(spaceId, noteId);
      if (stored === undefined || note?.state === undefined) throw new Error("Expected the Space and its Page");
      const states = (id: string) => (id === noteId ? note.state : undefined);
      const tree = new SpaceTree(stored.state, 77);
      tree.edit({ type: "delete", item: { kind: "note", id: noteId }, at: 10 }, states);
      tree.edit({ type: "erase", item: { kind: "note", id: noteId } }, states);
      const erased = tree.state;
      tree.destroy();

      await store.notes.applyRemoteTreeUpdate(spaceId, erased, 20, alex.userId);
      expect(await store.versions.list(spaceId, noteId)).toEqual([]);
      const late = {
        spaceId,
        noteId,
        id: randomUUID(),
        recordNumber: 30,
        savedAt: 1,
        filedAt: 2,
        author: alex.userId,
        payload: payloadOf("Late"),
      };
      expect(await store.versions.upsertConfirmed(late)).toBe(false);
      expect(await store.versions.list(spaceId, noteId)).toEqual([]);
    });
  });

  it("keeps a filed Version it cannot read without listing it", async () => {
    await withStore(async (store) => {
      const { alex, spaceId, noteId } = await seed(store);
      const unreadable = new TextEncoder().encode(JSON.stringify({ v: 2, title: "Later" }));
      const version = {
        spaceId,
        noteId,
        id: randomUUID(),
        recordNumber: 5,
        savedAt: Date.now(),
        filedAt: Date.now(),
        author: alex.userId,
        payload: unreadable,
      };
      expect(await store.versions.upsertConfirmed(version)).toBe(true);
      expect(await store.versions.list(spaceId, noteId)).toEqual([]);
      expect(await store.versions.get(spaceId, noteId, version.id)).toBeUndefined();
    });
  });

  it("isolates pending and confirmed thinning across N13 reverts and holds behind sibling outbox", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const dayStart = Date.UTC(2026, 5, 1);
      const now = dayStart + 5 * day;

      // Confirmed morning + pending noon in same UTC day: recording pending must NOT delete confirmed locally.
      await store.versions.upsertConfirmed({
        spaceId,
        noteId,
        id: randomUUID(),
        recordNumber: 4,
        savedAt: dayStart + 8 * hour,
        filedAt: dayStart + 10 * hour,
        author: alex.userId,
        payload: payloadOf("Confirmed morning"),
      });
      await store.versions.recordLocal(alex.id, spaceId, noteId, dayStart + 12 * hour, payloadOf("Alex pending noon"));
      expect(await titles(store, spaceId, noteId)).toEqual(["Alex pending noon", "Confirmed morning"]);

      // Replaying a newer confirmed Version after N13 revert must NOT delete Alex's older pending Version.
      await store.refusedEdits.revert(alex.id, spaceId);
      await store.notes.applyRemoteNoteUpdate(spaceId, noteId, emptyNoteState, now, alex.userId, "change");
      await store.versions.upsertConfirmed({
        spaceId,
        noteId,
        id: randomUUID(),
        recordNumber: 5,
        savedAt: dayStart + 16 * hour,
        filedAt: now,
        author: sam.userId,
        payload: payloadOf("Confirmed evening"),
      });
      expect(await titles(store, spaceId, noteId)).toEqual(["Confirmed evening", "Alex pending noon"]);

      // Dropping a sent Version that was still pending after post-push pull removes only that late Version.
      const late = await store.versions.recordLocal(sam.id, spaceId, noteId, dayStart + 6 * hour, payloadOf("Late"));
      if (late === null) throw new Error("Expected late pending Version");
      await store.versions.dropSupersededPending(spaceId, [late.id]);
      expect(await titles(store, spaceId, noteId)).toEqual(["Confirmed evening", "Alex pending noon"]);

      // Holding back Sam's pending Version while Alex has a pending outbox edit on the same Page.
      await store.versions.recordLocal(sam.id, spaceId, noteId, now, payloadOf("Sam draft"));
      expect((await store.versions.nextSendable(sam.id, spaceId)).map((v) => v.savedAt)).toEqual([now]);
      const editedDoc = new NoteDoc(emptyNoteState);
      editedDoc.title = "Alex unsent edit";
      const delta = editedDoc.state;
      editedDoc.destroy();
      await store.notes.saveLocalUpdate(alex.id, spaceId, noteId, delta);
      expect(await store.versions.nextSendable(sam.id, spaceId)).toEqual([]);
    });
  });

  it("drops pending Versions for unfiled Pages when refused edits are reverted (N13)", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId } = await seed(store);
      const unfiled = await store.notes.create(alex.id, spaceId, { title: "Offline Draft" });
      await store.versions.recordLocal(alex.id, spaceId, unfiled.id, Date.now(), payloadOf("Offline Draft"));
      await store.versions.recordLocal(sam.id, spaceId, unfiled.id, Date.now() + 1, payloadOf("Sam Draft"));
      expect(await store.versions.hasPending(alex.id, spaceId)).toBe(true);
      expect(await store.versions.hasPending(sam.id, spaceId)).toBe(true);

      await store.refusedEdits.revert(alex.id, spaceId);
      expect(await store.versions.list(spaceId, unfiled.id)).toEqual([]);
      expect(await store.versions.hasPending(alex.id, spaceId)).toBe(false);
      expect(await store.versions.hasPending(sam.id, spaceId)).toBe(false);
    });
  });

  it("keeps an Attachment referenced by another Page's saved Version when erasing a Page", async () => {
    await withStore(async (store) => {
      const { alex, spaceId, noteId } = await seed(store);
      const attId = randomUUID();
      const withFile = encodeVersionPayload({
        title: "With file",
        blocks: [{ type: "file", attrs: { attachment: attId, name: "spec.pdf" } }],
        properties: [],
      });
      if (withFile === undefined) throw new Error("Expected payload");
      await store.versions.recordLocal(alex.id, spaceId, noteId, Date.now(), withFile);

      const futureAttId = randomUUID();
      await store.versions.upsertConfirmed({
        spaceId,
        noteId,
        id: randomUUID(),
        recordNumber: 9,
        savedAt: Date.now(),
        filedAt: Date.now(),
        author: alex.userId,
        payload: new TextEncoder().encode(JSON.stringify({ v: 99, future: futureAttId })),
      });

      const other = await store.notes.create(alex.id, spaceId, { title: "Other" });
      const unusedAttId = randomUUID();
      const doc = new NoteDoc(emptyNoteState);
      doc.blocks = [
        { type: "file", attrs: { attachment: attId, name: "spec.pdf" } },
        { type: "file", attrs: { attachment: futureAttId, name: "future.pdf" } },
        { type: "image", attrs: { attachment: unusedAttId, alt: "gone" } },
      ];
      const delta = doc.state;
      doc.destroy();
      await store.notes.saveLocalUpdate(alex.id, spaceId, other.id, delta);

      const stored = await store.spaces.readDocumentState(spaceId, treeDocument);
      const otherNote = await store.notes.get(spaceId, other.id);
      if (stored === undefined || otherNote?.state === undefined) throw new Error("Expected Space and Page");
      const states = (id: string) => (id === other.id ? otherNote.state : undefined);
      const tree = new SpaceTree(stored.state, 77);
      tree.edit({ type: "delete", item: { kind: "note", id: other.id }, at: 10 }, states);
      tree.edit({ type: "erase", item: { kind: "note", id: other.id } }, states);
      const erased = tree.state;
      tree.destroy();

      const { unreferencedAttachments } = await store.notes.applyRemoteTreeUpdate(spaceId, erased, Date.now());
      expect(unreferencedAttachments).toEqual([unusedAttId]);

      // Later erasing the Page holding the last Version reference releases `attId` for deletion.
      const storedAfter = await store.spaces.readDocumentState(spaceId, treeDocument);
      const firstNote = await store.notes.get(spaceId, noteId);
      if (storedAfter === undefined || firstNote?.state === undefined) throw new Error("Expected first Page");
      const firstStates = (id: string) => (id === noteId ? firstNote.state : undefined);
      const tree2 = new SpaceTree(storedAfter.state, 78);
      tree2.edit({ type: "delete", item: { kind: "note", id: noteId }, at: 20 }, firstStates);
      tree2.edit({ type: "erase", item: { kind: "note", id: noteId } }, firstStates);
      const erased2 = tree2.state;
      tree2.destroy();
      const secondErase = await store.notes.applyRemoteTreeUpdate(spaceId, erased2, Date.now());
      expect(secondErase.unreferencedAttachments).toEqual([attId]);
    });
  });

  it("caps pending Versions at 64 per Page per Account and preserves a back-dated new save", async () => {
    await withStore(async (store) => {
      const { alex, spaceId, noteId } = await seed(store);
      const base = Date.now();
      for (let i = 0; i < 65; i++) {
        await store.versions.recordLocal(alex.id, spaceId, noteId, base + i * 1000, payloadOf(`V${i}`));
      }
      expect(await store.versions.list(spaceId, noteId)).toHaveLength(64);
      // Backward clock jump: the just-saved Version must still be returned and retained.
      const backDated = await store.versions.recordLocal(alex.id, spaceId, noteId, base - 10_000, payloadOf("Back"));
      expect(backDated?.title).toBe("Back");
      const listed = await store.versions.list(spaceId, noteId);
      expect(listed).toHaveLength(64);
      expect(listed.some((v) => v.id === backDated?.id)).toBe(true);
    });
  });

  it("drops unfiled-Page pending Versions when detachAndResetIfShared runs", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId } = await seed(store);
      const unfiled = await store.notes.create(alex.id, spaceId, { title: "Detached Draft" });
      await store.versions.recordLocal(sam.id, spaceId, unfiled.id, Date.now(), payloadOf("Sam Draft"));
      expect(await store.versions.hasPending(sam.id, spaceId)).toBe(true);

      await store.refusedEdits.detachAndResetIfShared(alex.id, spaceId);
      expect(await store.versions.hasPending(sam.id, spaceId)).toBe(false);
    });
  });
});

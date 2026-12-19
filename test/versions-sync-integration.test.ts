import { encodeBase64 } from "@jukpo/core";
import type { CommentAnchor } from "@jukpo/core/comments";
import { NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect } from "vitest";
import type { VersionSummary } from "../app/src/bridge";
import { test, type TestServer } from "../server/src/test-app";
import { joinUser, setupAdmin, type TestUser } from "../server/src/test-members";
import { deviceOf, shareSpace, waitFor, type Device } from "./devices";

const hour = 60 * 60 * 1000;
const day = 24 * hour;

const anchor: CommentAnchor = {
  fromRel: encodeBase64(Uint8Array.of(1, 2, 3)),
  toRel: encodeBase64(Uint8Array.of(4, 5, 6)),
  prefix: "The ",
  quote: "plan",
  suffix: " for spring",
};

/** A Device whose clock is the Server's, so Versions are saved and thinned on one timeline. */
const deviceOnServerTime = (server: TestServer, users: readonly TestUser[]) =>
  deviceOf(server, users, { now: () => server.now().getTime() });

/** Writes `text` as the Page's only paragraph through the Device's editor path. */
async function write(device: Device, username: string, spaceId: string, noteId: string, text: string): Promise<void> {
  const loaded = await device.bridge.notes.load(spaceId, noteId);
  if (loaded === undefined) throw new Error("Expected the Page");
  const doc = new NoteDoc(loaded.state);
  const deltas: Uint8Array[] = [];
  doc.onEdit((delta) => deltas.push(delta));
  doc.blocks = [{ type: "paragraph", content: [{ type: "text", text }] }];
  doc.destroy();
  const [delta] = deltas;
  if (delta === undefined) throw new Error("Expected a Page edit");
  await device.bridge.notes.saveUpdate(device.accountOf(username), spaceId, noteId, delta);
}

/** The Page's paragraph text as the Device holds it. */
async function textOn(device: Device, spaceId: string, noteId: string): Promise<string> {
  const loaded = await device.bridge.notes.load(spaceId, noteId);
  if (loaded === undefined) return "";
  const doc = new NoteDoc(loaded.state);
  const text = doc.snapshot.blocks.map((block) => block.content?.map((inline) => inline.text ?? "").join("")).join();
  doc.destroy();
  return text;
}

/** Waits until each Device holds the Page. */
async function waitForPage(devices: readonly Device[], spaceId: string, noteId: string): Promise<void> {
  for (const device of devices)
    await waitFor(async () => (await device.store.notes.get(spaceId, noteId)) !== undefined);
}

async function versionsOn(device: Device, username: string, spaceId: string, noteId: string) {
  return device.bridge.versions.list(device.accountOf(username), spaceId, noteId);
}

/** Waits until the Device lists exactly `ids`, newest first, all filed, and answers the list. */
async function waitForFiled(
  device: Device,
  username: string,
  spaceId: string,
  noteId: string,
  ids: readonly string[],
): Promise<VersionSummary[]> {
  let listed: VersionSummary[] = [];
  await waitFor(async () => {
    listed = await versionsOn(device, username, spaceId, noteId);
    const same = listed.length === ids.length && listed.every((version, index) => version.id === ids[index]);
    return same && listed.every((version) => !version.pending);
  });
  return listed;
}

async function saved(device: Device, username: string, spaceId: string, noteId: string): Promise<VersionSummary> {
  const version = await device.bridge.versions.save(device.accountOf(username), spaceId, noteId);
  if (version === null) throw new Error("Expected a new Version");
  return version;
}

describe("Page Versions against a real Server", () => {
  test("syncs Versions saved on two Devices, restores one everywhere, and lets Readers only look", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const laptop = await deviceOnServerTime(server, [alex]);
    const samPhone = await deviceOnServerTime(server, [sam]);
    const kimPhone = await deviceOnServerTime(server, [kim]);
    try {
      const alexId = laptop.accountOf("alex");
      const kimId = kimPhone.accountOf("kim");
      const teamId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "sam", role: "editor" },
        { kind: "grant", username: "kim", role: "reader" },
      ]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Plan");
      await waitForPage([samPhone, kimPhone], teamId, note.id);
      await write(laptop, "alex", teamId, note.id, "Spring launch");
      const first = await saved(laptop, "alex", teamId, note.id);
      expect(first).toMatchObject({ pending: true, title: "Plan", author: { userId: alex.id, username: "alex" } });
      expect(await laptop.bridge.versions.save(alexId, teamId, note.id)).toBeNull();

      // An Editor's Version files alongside the Owner's, in the order each Device saved them.
      await waitFor(async () => (await textOn(samPhone, teamId, note.id)) === "Spring launch");
      await waitForFiled(samPhone, "sam", teamId, note.id, [first.id]);
      server.wait(hour);
      await write(samPhone, "sam", teamId, note.id, "Summer launch");
      const second = await saved(samPhone, "sam", teamId, note.id);
      const both = [second.id, first.id];
      const onLaptop = await waitForFiled(laptop, "alex", teamId, note.id, both);
      expect(onLaptop.map(({ author, title }) => [author.username, title])).toEqual([
        ["sam", "Plan"],
        ["alex", "Plan"],
      ]);
      const detail = await laptop.bridge.versions.read(alexId, teamId, note.id, first.id);
      expect(detail?.snapshot.title).toBe("Plan");
      expect(detail?.diff.title.changed).toBe(false);

      // A Reader lists and reads Versions but neither saves nor restores one.
      await waitForFiled(kimPhone, "kim", teamId, note.id, both);
      expect(await kimPhone.bridge.versions.read(kimId, teamId, note.id, second.id)).toMatchObject({ id: second.id });
      expect(await kimPhone.bridge.versions.save(kimId, teamId, note.id)).toBeNull();
      await expect(kimPhone.bridge.versions.restore(kimId, teamId, note.id, first.id)).rejects.toThrow();

      // Restoring is one ordinary edit that syncs; the Page as it was is already the newest Version, so none is added.
      await waitFor(async () => (await textOn(laptop, teamId, note.id)) === "Summer launch");
      await laptop.bridge.versions.restore(alexId, teamId, note.id, first.id);
      expect(await textOn(laptop, teamId, note.id)).toBe("Spring launch");
      await waitFor(async () => (await textOn(samPhone, teamId, note.id)) === "Spring launch");
      await waitFor(async () => (await textOn(kimPhone, teamId, note.id)) === "Spring launch");
      expect((await versionsOn(laptop, "alex", teamId, note.id)).map((version) => version.id)).toEqual(both);
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop(), kimPhone.stop()]);
    }
  });

  test("thins Versions on the Server and every Device alike as time passes (N11, N16)", async ({ server, sql }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOnServerTime(server, [alex]);
    const samPhone = await deviceOnServerTime(server, [sam]);
    try {
      const alexId = laptop.accountOf("alex");
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Plan");
      await waitForPage([samPhone], teamId, note.id);
      await write(laptop, "alex", teamId, note.id, "Morning");
      const morning = await saved(laptop, "alex", teamId, note.id);
      server.wait(hour);
      await write(laptop, "alex", teamId, note.id, "Afternoon");
      const afternoon = await saved(laptop, "alex", teamId, note.id);
      await waitForFiled(samPhone, "sam", teamId, note.id, [afternoon.id, morning.id]);

      // Three days on, only the newest Version of that day is kept, by the Server and both Devices.
      server.wait(3 * day);
      await write(laptop, "alex", teamId, note.id, "Later");
      const later = await saved(laptop, "alex", teamId, note.id);
      const kept = [later.id, afternoon.id];
      await waitForFiled(laptop, "alex", teamId, note.id, kept);
      await waitForFiled(samPhone, "sam", teamId, note.id, kept);
      const filed = await sql<{ id: string }[]>`
        select id from records where space_id = ${teamId} and kind = 'version' order by saved desc`;
      expect(filed.map((row) => row.id)).toEqual(kept);
      const seen = await sql<{ id: string }[]>`select id from record_ids where id = ${morning.id}`;
      expect(seen).toHaveLength(1);

      // A Device that joins later pulls only what is kept.
      const tablet = await deviceOnServerTime(server, [sam]);
      try {
        await waitForPage([tablet], teamId, note.id);
        await waitForFiled(tablet, "sam", teamId, note.id, kept);
      } finally {
        await tablet.stop();
      }
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("saves a closing Page's Version offline and files it once back online", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOnServerTime(server, [alex]);
    const samPhone = await deviceOnServerTime(server, [sam]);
    try {
      const alexId = laptop.accountOf("alex");
      const samId = samPhone.accountOf("sam");
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Plan");
      await waitForPage([samPhone], teamId, note.id);

      samPhone.setOffline(true);
      await samPhone.bridge.versions.flush(samId, teamId, note.id);
      expect(await versionsOn(samPhone, "sam", teamId, note.id)).toEqual([]);
      await write(samPhone, "sam", teamId, note.id, "Written on the train");
      await samPhone.bridge.versions.flush(samId, teamId, note.id);
      const [offline] = await versionsOn(samPhone, "sam", teamId, note.id);
      expect(offline).toMatchObject({ pending: true, author: { username: "sam" } });

      samPhone.setOffline(false);
      expect(await samPhone.sync.flushSpace(samId, teamId)).toMatchObject({ ok: true });
      await waitForFiled(samPhone, "sam", teamId, note.id, [offline?.id ?? ""]);
      const [onLaptop] = await waitForFiled(laptop, "alex", teamId, note.id, [offline?.id ?? ""]);
      const detail = await laptop.bridge.versions.read(alexId, teamId, note.id, onLaptop?.id ?? "");
      expect(detail?.snapshot.blocks).toMatchObject([{ content: [{ text: "Written on the train" }] }]);
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("holds a demoted Editor's Versions without blocking comments, and files them when Editor again", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOnServerTime(server, [alex]);
    const samPhone = await deviceOnServerTime(server, [sam]);
    try {
      const alexId = laptop.accountOf("alex");
      const samId = samPhone.accountOf("sam");
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Plan");
      await waitForPage([samPhone], teamId, note.id);

      // Offline, Sam saves a Version and comments while the Owner makes them a Reader.
      samPhone.setOffline(true);
      const held = await saved(samPhone, "sam", teamId, note.id);
      const thread = await samPhone.bridge.comments.create(samId, teamId, note.id, anchor, "Still allowed");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "reader" }]);

      samPhone.setOffline(false);
      expect(await samPhone.sync.flushSpace(samId, teamId)).toMatchObject({ ok: true });
      expect(samPhone.refusals).toContain(`POST /spaces/${teamId}/records read-only`);
      expect(await samPhone.store.spaces.getForAccount(samId, teamId)).toMatchObject({ role: "reader", refusal: null });
      await waitFor(async () => {
        const threads = await laptop.bridge.comments.list(alexId, teamId, note.id);
        return threads.some((item) => item.id === thread.id);
      });
      expect(await versionsOn(samPhone, "sam", teamId, note.id)).toMatchObject([{ id: held.id, pending: true }]);
      expect(await versionsOn(laptop, "alex", teamId, note.id)).toEqual([]);

      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "editor" }]);
      await waitForFiled(laptop, "alex", teamId, note.id, [held.id]);
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("keeps unsent Versions through a revert of refused edits and files them later (N13)", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOnServerTime(server, [alex]);
    const samPhone = await deviceOnServerTime(server, [sam]);
    try {
      const alexId = laptop.accountOf("alex");
      const samId = samPhone.accountOf("sam");
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Plan");
      await waitForPage([samPhone], teamId, note.id);

      samPhone.setOffline(true);
      await write(samPhone, "sam", teamId, note.id, "Sam's offline draft");
      const draft = await saved(samPhone, "sam", teamId, note.id);
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "reader" }]);
      samPhone.setOffline(false);
      expect(await samPhone.sync.flushSpace(samId, teamId)).toMatchObject({ ok: false, refusal: "read-only" });

      // Dropping the refused edit reverts the Page, but the Version still holds Sam's draft.
      await samPhone.bridge.spaces.dropRefusedEdits(samId, teamId);
      expect(await textOn(samPhone, teamId, note.id)).toBe("");
      const [kept] = await versionsOn(samPhone, "sam", teamId, note.id);
      expect(kept).toMatchObject({ id: draft.id, pending: true });
      const detail = await samPhone.bridge.versions.read(samId, teamId, note.id, draft.id);
      expect(detail?.snapshot.blocks).toMatchObject([{ content: [{ text: "Sam's offline draft" }] }]);

      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "editor" }]);
      await waitForFiled(laptop, "alex", teamId, note.id, [draft.id]);
      await laptop.bridge.versions.restore(alexId, teamId, note.id, draft.id);
      await waitFor(async () => (await textOn(samPhone, teamId, note.id)) === "Sam's offline draft");
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });
});

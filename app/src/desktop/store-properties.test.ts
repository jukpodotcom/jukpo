import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyNoteState, mergeDocumentUpdates, NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect, test } from "vitest";
import { openStore, STORE_SCHEMA_VERSION } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

async function seedSpace(store: Awaited<ReturnType<typeof openStore>>) {
  const account = await store.accounts.upsert({
    id: "a1",
    serverOrigin: "https://notes.example",
    serverName: "Field Notes",
    userId: "u1",
    username: "ada",
    displayName: "Ada",
    role: "admin",
  });
  const spaceId = "s1";
  await store.spaces.create({
    id: spaceId,
    accountId: account.id,
    serverOrigin: "https://notes.example",
    name: "Personal",
    color: null,
    icon: null,
  });
  return { accountId: account.id, spaceId };
}

function editNote(state: Uint8Array, mutate: (doc: NoteDoc) => void): Uint8Array {
  const doc = new NoteDoc(state);
  const updates: Uint8Array[] = [];
  doc.onEdit((update) => {
    updates.push(update);
  });
  try {
    mutate(doc);
  } finally {
    doc.destroy();
  }
  return mergeDocumentUpdates(updates);
}

describe("note_properties SQLite projection", () => {
  test("projects all 7 property types, diffs changes, tracks page links, and drops on erase", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId, spaceId } = await seedSpace(store);
      const target = await store.notes.create(accountId, spaceId, { title: "Target" });
      const page = await store.notes.create(accountId, spaceId, { title: "Spec" });

      const delta1 = editNote(page.state ?? emptyNoteState, (doc) => {
        doc.setProperty("status", { type: "text", value: "Review" });
        doc.setProperty("score", { type: "number", value: 4.5 });
        doc.setProperty("ready", { type: "checkbox", value: true });
        doc.setProperty("due", { type: "date", value: "2026-12-25" });
        doc.setProperty("owners", { type: "list", value: ["Ada", "Grace"] });
        doc.setProperty("tags", { type: "tags", value: ["fieldwork", "priority"] });
        doc.setProperty("related", { type: "page", value: target.id });
      });
      await store.notes.saveLocalUpdate(accountId, spaceId, page.id, delta1);

      expect(await store.notes.properties(spaceId)).toEqual([
        { noteId: page.id, key: "due", type: "date", value: "2026-12-25" },
        { noteId: page.id, key: "owners", type: "list", value: ["Ada", "Grace"] },
        { noteId: page.id, key: "ready", type: "checkbox", value: true },
        { noteId: page.id, key: "related", type: "page", value: target.id },
        { noteId: page.id, key: "score", type: "number", value: 4.5 },
        { noteId: page.id, key: "status", type: "text", value: "Review" },
        { noteId: page.id, key: "tags", type: "tags", value: ["fieldwork", "priority"] },
      ]);

      // Page-link property is also indexed in backlinks (`note_links`).
      expect((await store.notes.linkedFrom(spaceId, target.id)).map((n) => n.id)).toEqual([page.id]);

      // Space-wide property key suggestions return distinct keys and their types.
      expect(await store.notes.propertyKeys(spaceId)).toEqual([
        { key: "due", type: "date" },
        { key: "owners", type: "list" },
        { key: "ready", type: "checkbox" },
        { key: "related", type: "page" },
        { key: "score", type: "number" },
        { key: "status", type: "text" },
        { key: "tags", type: "tags" },
      ]);

      // Updating one key and deleting another updates only those keys.
      const loaded = await store.notes.get(spaceId, page.id);
      const delta2 = editNote(loaded?.state ?? emptyNoteState, (doc) => {
        doc.setProperty("status", { type: "text", value: "Done" });
        doc.deleteProperty("score");
        doc.renameProperty("ready", "shipped");
      });
      await store.notes.applyRemoteNoteUpdate(spaceId, page.id, delta2);

      expect(await store.notes.properties(spaceId)).toEqual([
        { noteId: page.id, key: "due", type: "date", value: "2026-12-25" },
        { noteId: page.id, key: "owners", type: "list", value: ["Ada", "Grace"] },
        { noteId: page.id, key: "related", type: "page", value: target.id },
        { noteId: page.id, key: "shipped", type: "checkbox", value: true },
        { noteId: page.id, key: "status", type: "text", value: "Done" },
        { noteId: page.id, key: "tags", type: "tags", value: ["fieldwork", "priority"] },
      ]);

      // Soft-deleted Pages are excluded from Space property queries; restoring brings them back.
      await store.notes.delete(accountId, spaceId, page.id);
      expect(await store.notes.properties(spaceId)).toEqual([]);
      await store.notes.restore(accountId, spaceId, page.id);
      expect(await store.notes.properties(spaceId)).toHaveLength(6);

      // Remote note updates also project into note_properties.
      const remoteDelta = editNote((await store.notes.get(spaceId, page.id))?.state ?? emptyNoteState, (doc) => {
        doc.setProperty("remote", { type: "text", value: "synced" });
      });
      await store.notes.applyRemoteNoteUpdate(spaceId, page.id, remoteDelta, 200, "u2");
      expect(await store.notes.properties(spaceId)).toContainEqual({
        noteId: page.id,
        key: "remote",
        type: "text",
        value: "synced",
      });

      // Erasing drops the projected rows.
      await store.notes.markErased(spaceId, page.id);
      expect(await store.notes.properties(spaceId)).toEqual([]);
    } finally {
      await store.close();
    }
  });

  test("backfills note_properties and page-property backlinks when migrating from v7 to v8", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jukpo-props-mig-"));
    const dbPath = join(dir, "jukpo.sqlite");
    try {
      const store = await openStore(createDesktopSqlDriver(dbPath));
      const { accountId, spaceId } = await seedSpace(store);
      const target = await store.notes.create(accountId, spaceId, { title: "Target" });
      const page = await store.notes.create(accountId, spaceId, { title: "Migrated" });
      const delta = editNote(page.state ?? emptyNoteState, (doc) => {
        doc.setProperty("tags", { type: "tags", value: ["legacy"] });
        doc.setProperty("count", { type: "number", value: 7 });
        doc.setProperty("related", { type: "page", value: target.id });
      });
      await store.notes.saveLocalUpdate(accountId, spaceId, page.id, delta);
      await store.close();

      // Simulate a v7 database without note_properties or page-property note_links.
      const raw = createDesktopSqlDriver(dbPath);
      await raw.execute("drop table note_properties");
      await raw.execute("delete from note_links");
      await raw.execute("pragma user_version = 7");
      await raw.close();

      const upgraded = await openStore(createDesktopSqlDriver(dbPath));
      try {
        expect(STORE_SCHEMA_VERSION).toBe(10);
        expect(await upgraded.notes.properties(spaceId)).toEqual([
          { noteId: page.id, key: "count", type: "number", value: 7 },
          { noteId: page.id, key: "related", type: "page", value: target.id },
          { noteId: page.id, key: "tags", type: "tags", value: ["legacy"] },
        ]);
        expect((await upgraded.notes.linkedFrom(spaceId, target.id)).map((note) => note.id)).toEqual([page.id]);
      } finally {
        await upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("aggregates Space property key suggestions across Unicode case variants and total uses", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId, spaceId } = await seedSpace(store);
      const make = async (title: string, fn: (doc: NoteDoc) => void) => {
        const page = await store.notes.create(accountId, spaceId, { title });
        await store.notes.saveLocalUpdate(accountId, spaceId, page.id, editNote(page.state ?? emptyNoteState, fn));
      };
      // État: 3 number + 2 État text + 2 état text => 7 total uses, winning type text.
      // beta: 3 text uses => ranked after État.
      await make("P1", (d) => {
        d.setProperty("État", { type: "number", value: 1 });
        d.setProperty("beta", { type: "text", value: "a" });
      });
      await make("P2", (d) => {
        d.setProperty("État", { type: "number", value: 2 });
        d.setProperty("beta", { type: "text", value: "b" });
      });
      await make("P3", (d) => {
        d.setProperty("État", { type: "number", value: 3 });
        d.setProperty("beta", { type: "text", value: "c" });
      });
      await make("P4", (d) => d.setProperty("État", { type: "text", value: "d" }));
      await make("P5", (d) => d.setProperty("État", { type: "text", value: "e" }));
      await make("P6", (d) => d.setProperty("état", { type: "text", value: "f" }));
      await make("P7", (d) => d.setProperty("état", { type: "text", value: "g" }));

      expect(await store.notes.propertyKeys(spaceId)).toEqual([
        { key: "État", type: "text" },
        { key: "beta", type: "text" },
      ]);
    } finally {
      await store.close();
    }
  });
});

describe("note_tags SQLite projection", () => {
  test("indexes combined frontmatter and inline #tags and backfills note_tags on v8 -> v9 migration", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jukpo-tags-mig-"));
    const dbPath = join(dir, "jukpo.sqlite");
    try {
      const store = await openStore(createDesktopSqlDriver(dbPath));
      const { accountId, spaceId } = await seedSpace(store);
      const p1 = await store.notes.create(accountId, spaceId, { title: "One" });
      await store.notes.saveLocalUpdate(
        accountId,
        spaceId,
        p1.id,
        editNote(p1.state ?? emptyNoteState, (doc) => {
          doc.setProperty("tags", { type: "tags", value: ["Fieldwork"] });
          doc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Plan #todo and #alpine" }] }];
        }),
      );
      const p2 = await store.notes.create(accountId, spaceId, { title: "Two" });
      await store.notes.saveLocalUpdate(
        accountId,
        spaceId,
        p2.id,
        editNote(p2.state ?? emptyNoteState, (doc) => {
          doc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Also #todo and #fieldwork" }] }];
        }),
      );
      expect(await store.notes.tags(spaceId)).toEqual(["Fieldwork", "todo", "alpine"]);
      expect(await store.notes.tags(spaceId, p1.id)).toEqual(["fieldwork", "todo"]);
      await store.close();

      // Simulate a v8 database without note_tags.
      const raw = createDesktopSqlDriver(dbPath);
      await raw.execute("drop table note_tags");
      await raw.execute("pragma user_version = 8");
      await raw.close();

      const upgraded = await openStore(createDesktopSqlDriver(dbPath));
      try {
        expect(await upgraded.notes.tags(spaceId)).toEqual(["Fieldwork", "todo", "alpine"]);
      } finally {
        await upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

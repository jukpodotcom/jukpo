import { emptyNoteState, mergeDocumentUpdates, NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect, test } from "vitest";
import { openStore } from "../client/store";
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

describe("BasesStore SQLite query runner", () => {
  test("queries properties, nested folders, inline+property tags, links, formulas, and this host context", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId, spaceId } = await seedSpace(store);
      const projects = await store.folders.create(accountId, spaceId, { name: "Projects" });
      const activeFolder = await store.folders.create(accountId, spaceId, { name: "2026", parentId: projects.id });

      const hub = await store.notes.create(accountId, spaceId, { title: "Alpha Hub", parentId: projects.id });
      const alpha = await store.notes.create(accountId, spaceId, { title: "Alpha Spec", parentId: activeFolder.id });
      const beta = await store.notes.create(accountId, spaceId, { title: "Beta Spec", parentId: activeFolder.id });
      const trashed = await store.notes.create(accountId, spaceId, { title: "Old Spec", parentId: activeFolder.id });

      await store.notes.saveLocalUpdate(
        accountId,
        spaceId,
        hub.id,
        editNote(hub.state ?? emptyNoteState, (doc) => {
          doc.setProperty("project", { type: "text", value: "Alpha" });
        }),
      );

      await store.notes.saveLocalUpdate(
        accountId,
        spaceId,
        alpha.id,
        editNote(alpha.state ?? emptyNoteState, (doc) => {
          doc.setProperty("project", { type: "text", value: "Alpha" });
          doc.setProperty("priority", { type: "number", value: 3 });
          doc.setProperty("tags", { type: "tags", value: ["spec/v1"] });
          doc.setProperty("hub", { type: "page", value: hub.id });
        }),
      );

      await store.notes.saveLocalUpdate(
        accountId,
        spaceId,
        beta.id,
        editNote(beta.state ?? emptyNoteState, (doc) => {
          doc.setProperty("project", { type: "text", value: "Beta" });
          doc.setProperty("priority", { type: "number", value: 1 });
          doc.setProperty("tags", { type: "tags", value: ["spec"] });
        }),
      );

      await store.notes.saveLocalUpdate(
        accountId,
        spaceId,
        trashed.id,
        editNote(trashed.state ?? emptyNoteState, (doc) => {
          doc.setProperty("project", { type: "text", value: "Alpha" });
          doc.setProperty("tags", { type: "tags", value: ["spec"] });
        }),
      );
      await store.notes.delete(accountId, spaceId, trashed.id);

      const yaml = `
filters:
  and:
    - 'file.inFolder("Projects/2026")'
    - 'file.hasTag("spec")'
    - 'project == this.project'
formulas:
  score: 'priority * 10'
  hub_name: 'hub.asFile().name'
views:
  - type: table
    name: Project Specs
    order: [file.name, file.folder, formula.score, formula.hub_name]
    sort:
      - property: priority
        direction: DESC
`;

      const res = await store.bases.queryYaml(spaceId, yaml, { hostNoteId: hub.id });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.result.totalMatched).toBe(1);
      expect(res.result.rows[0]?.record.id).toBe(alpha.id);
      expect(res.result.rows[0]?.values["file.folder"]).toBe("Projects/2026");
      expect(res.result.rows[0]?.values["formula.score"]).toBe(30);
      expect(res.result.rows[0]?.values["formula.hub_name"]).toBe("Alpha Hub");

      // Standalone Base documents carry kind="base", store starter YAML, and are excluded from Page Base rows.
      const standalone = await store.notes.create(accountId, spaceId, {
        title: "All Projects",
        kind: "base",
      });
      expect(standalone.kind).toBe("base");
      const baseDoc = new NoteDoc(standalone.state);
      try {
        expect(baseDoc.kind).toBe("base");
        expect(baseDoc.baseYaml).toContain("type: table");
      } finally {
        baseDoc.destroy();
      }
      const listed = await store.bases.loadRecords(spaceId);
      expect(listed.some((r) => r.id === standalone.id)).toBe(false);
    } finally {
      await store.close();
    }
  });

  test("queries 5,000 indexed Pages offline within budget without decoding NoteDoc blobs", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const { spaceId } = await seedSpace(store);
      const now = Date.UTC(2026, 5, 1);

      await driver.transaction(async (tx) => {
        await tx.execute(
          `insert into folders (space_id, id, parent_id, name, icon, created_at, deleted_at)
           values (?, 'f-work', null, 'Work', null, ?, null)`,
          [spaceId, now],
        );
        for (let i = 0; i < 5_000; i++) {
          const id = `n-${String(i).padStart(4, "0")}`;
          const status = i % 5 === 0 ? "active" : "backlog";
          const priority = (i % 7) + 1;
          await tx.execute(
            `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased)
             values (?, ?, null, ?, 'f-work', null, ?, ?, null, 0)`,
            [spaceId, id, `Page ${i}`, now, now + i],
          );
          await tx.execute(
            `insert into note_properties
               (space_id, note_id, key, type, text_value, number_value, bool_value, json_value)
             values (?, ?, 'status', 'text', ?, null, null, null)`,
            [spaceId, id, status],
          );
          await tx.execute(
            `insert into note_properties
               (space_id, note_id, key, type, text_value, number_value, bool_value, json_value)
             values (?, ?, 'priority', 'number', null, ?, null, null)`,
            [spaceId, id, priority],
          );
          if (i % 2 === 0) {
            await tx.execute(`insert into note_tags (space_id, note_id, tag) values (?, ?, 'project')`, [spaceId, id]);
          }
        }
      });

      const yaml = `
filters:
  and:
    - 'file.inFolder("Work")'
    - 'file.hasTag("project")'
    - 'status == "active"'
    - 'priority >= 5'
formulas:
  rank: 'priority * 2'
views:
  - type: table
    name: High Priority
    order: [file.name, priority, formula.rank]
    sort:
      - property: priority
        direction: DESC
      - property: file.name
        direction: ASC
    limit: 50
`;

      const start = performance.now();
      const res = await store.bases.queryYaml(spaceId, yaml);
      const elapsedMs = performance.now() - start;

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.result.totalMatched).toBeGreaterThan(200);
      expect(res.result.rows).toHaveLength(50);
      expect(res.result.rows[0]?.values["priority"]).toBe(7);
      expect(res.result.rows[0]?.values["formula.rank"]).toBe(14);
      expect(elapsedMs).toBeLessThan(1_000);
    } finally {
      await store.close();
    }
  });
});

// 5,000-Page offline Obsidian Base query benchmark over local SQLite `note_properties` and `note_tags`.
import { parseBase } from "@jukpo/core/bases";
import { expect, test } from "vitest";
import { openStore } from "../app/src/client/store";
import { createDesktopSqlDriver } from "../app/src/desktop/sql-driver";

const baseSource = `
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

test("Bases 5,000-Page SQLite query", async ({ annotate, bench }) => {
  const parsed = parseBase(baseSource);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const definition = parsed.definition;

  const driver = createDesktopSqlDriver(":memory:");
  const store = await openStore(driver);
  const spaceId = "bench-space";

  try {
    const account = await store.accounts.upsert({
      id: "a1",
      serverOrigin: "https://notes.example",
      serverName: "Bench",
      userId: "u1",
      username: "ada",
      displayName: "Ada",
      role: "admin",
    });
    await store.spaces.create({
      id: spaceId,
      accountId: account.id,
      serverOrigin: "https://notes.example",
      name: "Bench",
      color: null,
      icon: null,
    });
    const now = Date.UTC(2026, 5, 1);
    await driver.transaction(async (tx) => {
      await tx.execute(
        `insert into folders (space_id, id, parent_id, name, icon, created_at, deleted_at)
         values (?, 'f-work', null, 'Work', null, ?, null)`,
        [spaceId, now],
      );
      for (let i = 0; i < 5_000; i++) {
        const id = `n-${String(i).padStart(4, "0")}`;
        await tx.execute(
          `insert into notes (space_id, id, state, title, parent_id, icon, created_at, updated_at, deleted_at, erased)
           values (?, ?, null, ?, 'f-work', null, ?, ?, null, 0)`,
          [spaceId, id, `Page ${i}`, now, now + i],
        );
        await tx.execute(
          `insert into note_properties
             (space_id, note_id, key, type, text_value, number_value, bool_value, json_value)
           values (?, ?, 'status', 'text', ?, null, null, null)`,
          [spaceId, id, i % 5 === 0 ? "active" : "backlog"],
        );
        await tx.execute(
          `insert into note_properties
             (space_id, note_id, key, type, text_value, number_value, bool_value, json_value)
           values (?, ?, 'priority', 'number', null, ?, null, null)`,
          [spaceId, id, (i % 7) + 1],
        );
        if (i % 2 === 0) {
          await tx.execute(`insert into note_tags (space_id, note_id, tag) values (?, ?, 'project')`, [spaceId, id]);
        }
      }
    });

    const { latency } = await bench("query 5,000 Pages", async () => {
      const res = await store.bases.query(spaceId, definition);
      expect(res.rows).toHaveLength(50);
    }).run({ iterations: 10, warmupIterations: 2, throws: true });

    const ms = (value: number) => value.toFixed(1);
    await annotate(
      `5,000-Page Base query: median ${ms(latency.p50)} ms (${ms(latency.min)} to ${ms(latency.max)}) ` +
        `over ${latency.samplesCount} runs`,
    );
  } finally {
    await store.close();
  }
});

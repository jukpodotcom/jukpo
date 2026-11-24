import { describe, expect, it } from "vitest";
import { dayOf } from "./calendar";
import { fakePort } from "../testing/fake-port";
import { activityGrid, activityOf, groupByDay, historyOf } from "./history";
import { openRecord } from "./record";
import { ev, tid } from "../testing/testkit";

const DAY = 86_400_000;

describe("dayOf", () => {
  it("is the calendar day in UTC, or in the writer's own offset", () => {
    expect(dayOf(Date.UTC(2026, 10, 22, 23, 30))).toBe("2026-11-22");
    expect(dayOf(Date.UTC(2026, 10, 22, 23, 30), 120)).toBe("2026-11-23");
    expect(dayOf(Date.UTC(2026, 0, 1, 2, 0), -240)).toBe("2025-12-31");
    expect(dayOf(Date.UTC(2028, 1, 29, 12))).toBe("2028-02-29");
  });
});

describe("History of a Space", () => {
  it("reads as lines a person would say: made, areas added, an area opened, renames, removals, in order", async () => {
    const port = fakePort({}, { now: Date.UTC(2026, 10, 20, 9) });
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Plants" });
    const space = record.space(id);
    const light = await space.addArea({ title: "Light reactions", by: "model" });
    await space.addArea({ title: "Calvin cycle", by: "model" });
    port.time.now = Date.UTC(2026, 10, 21, 9);
    for (const title of ["Chloroplast", "Photosystem II", "Gradient"]) {
      const idea = await space.addIdea(light, { title, kind: "concept", by: "model" });
      await space.addKeyPoint(idea, "a point", { by: "model" });
    }
    port.time.now = Date.UTC(2026, 10, 22, 9);
    await space.set(id, { title: "Photosynthesis" });
    await space.set(id, { icon: "leaf", colour: "sage" });
    await space.set(light, { title: "The light reactions" });
    const extra = await space.addIdea(light, { title: "My own idea", kind: "fact" });
    await space.remove(extra);

    const history = await space.history();
    expect(history.map((h) => h.text)).toEqual([
      "Space created: “Plants”",
      "Added 2 areas: “Light reactions”, “Calvin cycle”",
      "Opened “Light reactions”: 3 ideas drafted",
      "Space renamed from “Plants” to “Photosynthesis”",
      "Changed the Space's icon and colour",
      "Area renamed from “Light reactions” to “The light reactions”",
      "Added the idea “My own idea” to “The light reactions”",
      "Removed the idea “My own idea”",
    ]);
    expect(history.map((h) => h.kind)).toEqual(["created", "area", "opened", "renamed", "style", "renamed", "idea", "removed"]);

    const days = groupByDay(history);
    expect(days.map((d) => d.day)).toEqual(["2026-11-22", "2026-11-21", "2026-11-20"]);
    expect(days[0]!.entries[0]!.text).toBe("Removed the idea “My own idea”");
    expect(days[2]!.entries.map((e) => e.kind)).toEqual(["area", "created"]);
  });

  it("names things as they were called then, and says merges, splits and deletes", () => {
    const s = tid("s", 1);
    const [a1, a2, a3] = [tid("a", 1), tid("a", 2), tid("a", 3)];
    const events = [
      ev({ kind: "space.create", space: s, title: "T" }, { h: 1 }),
      ev({ kind: "area.create", area: a1, space: s, pos: "a", title: "One", afterThis: "", by: "learner" }, { h: 2 }),
      ev({ kind: "area.create", area: a2, space: s, pos: "b", title: "Two", afterThis: "", by: "model" }, { h: 3 }),
      ev({ kind: "area.set", area: a1, set: { title: "Uno" } }, { h: 4 }),
      ev({ kind: "area.merge", from: [a2], into: a1, ideas: [] }, { h: 5 }),
      ev({ kind: "area.split", from: a1, into: [{ area: a3, pos: "c", title: "Tres", afterThis: "", ideas: [] }] }, { h: 6 }),
      ev({ kind: "area.delete", area: a3 }, { h: 7 }),
      ev({ kind: "space.delete", space: s }, { h: 8 }),
    ];
    expect(historyOf(events).map((h) => h.text)).toEqual([
      "Space created: “T”",
      "Added the area “One”",
      "Added the area “Two”",
      "Area renamed from “One” to “Uno”",
      "Merged “Two” into “Uno”",
      "Split “Uno” into “Tres”",
      "Removed the area “Tres”",
      "Space deleted",
    ]);
  });

  it("puts an event on the writer's own day", () => {
    const s = tid("s", 1);
    const late = Date.UTC(2026, 10, 22, 23, 30);
    const e = { ...ev({ kind: "space.create", space: s, title: "T" }, { h: late }), tz: 120 };
    expect(historyOf([e])[0]!.day).toBe("2026-11-23");
  });
});

describe("activity", () => {
  it("counts events per day across the live Spaces and the archived ones, oldest day first; an erased Space's days are gone", async () => {
    const port = fakePort({}, { now: Date.UTC(2026, 10, 1, 9) });
    const record = await openRecord(port);
    const a = await record.createSpace({ title: "A" });
    port.time.now += 2 * DAY;
    const b = await record.createSpace({ title: "B" });
    await record.space(b).addArea({ title: "x" });
    port.time.now += DAY;
    const gone = await record.createSpace({ title: "Gone" });
    // Archived, it can come back, so its days still count (archiving is itself an event of that day).
    await record.archiveSpace(gone);
    void a;
    expect(await record.activity()).toEqual([{ day: "2026-11-01", count: 1 }, { day: "2026-11-03", count: 2 }, { day: "2026-11-04", count: 2 }]);
    // Erased, its days go with it: no anonymous tally is kept.
    await record.eraseSpace(gone);
    expect(await record.activity()).toEqual([{ day: "2026-11-01", count: 1 }, { day: "2026-11-03", count: 2 }]);
    expect(activityOf([{ at: 0, tz: 0 }, { at: 1, tz: 0 }])).toEqual([{ day: "1970-01-01", count: 2 }]);
  });

  it("is kept until a Space's logs change: a second read reads no log, and a change is seen", async () => {
    const port = fakePort({}, { now: Date.UTC(2026, 10, 1, 9) });
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "A" });
    expect(await record.activity()).toEqual([{ day: "2026-11-01", count: 1 }]);
    const reads: string[] = [];
    const real = port.record.readText.bind(port.record);
    port.record.readText = async (p: string) => (reads.push(p), real(p));
    expect(await record.activity()).toEqual([{ day: "2026-11-01", count: 1 }]);
    expect(reads.filter((p) => p.includes("/log/"))).toEqual([]);
    await record.space(id).addArea({ title: "x" });
    expect(await record.activity()).toEqual([{ day: "2026-11-01", count: 2 }]);
  });

  it("is a grid of whole weeks, Monday first, ending with this week, the rest of it marked future", () => {
    // 2026-11-22 is a Sunday.
    const grid = activityGrid([{ day: "2026-11-22", count: 3 }, { day: "2026-11-16", count: 1 }], "2026-11-22", 3);
    expect(grid).toHaveLength(21);
    // Weeks run Sunday to Saturday: today (a Sunday) opens the last week, whose other days are still to come.
    expect(grid[0]!.day).toBe("2026-11-08");
    expect(grid[14]).toEqual({ day: "2026-11-22", count: 3, future: false });
    expect(grid.find((c) => c.day === "2026-11-16")!.count).toBe(1);
    expect(grid.map((c) => c.future)).toEqual([...Array(15).fill(false), ...Array(6).fill(true)]);
    const midweek = activityGrid([], "2026-11-18", 1); // a Wednesday
    expect(midweek.map((c) => c.future)).toEqual([false, false, false, false, true, true, true]);
    expect(midweek[0]!.day).toBe("2026-11-15");
  });
});

describe("answers in History", () => {
  it("an answer is a line with its prompt, its mark and whether it counted", () => {
    const e = { id: "e_000000000001", at: 1, tz: 0, kind: "attempt", prompt: "Which moves?", counts: "practice", grades: [{ by: { kind: "code" }, points: { k_000000000001: { mark: "mostly" } } }] } as never;
    const line = historyOf([e])[0]!;
    expect(line.kind).toBe("answer");
    expect(line.text).toBe("Answered “Which moves?” · Mostly · practice");
  });
});

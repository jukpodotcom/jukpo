import { describe, expect, it } from "vitest";
import { dayOf } from "./calendar";
import { fakePort } from "../testing/fake-port";
import { activityGrid, activityOf, activityWords, groupByDay, historyOf } from "./history";
import { openRecord } from "./record";
import { ev, tid } from "../testing/testkit";
import type { Draft, Event } from "./events";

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
    const light = await space.outline.addArea({ title: "Light reactions", by: "model" });
    await space.outline.addArea({ title: "Calvin cycle", by: "model" });
    port.time.now = Date.UTC(2026, 10, 21, 9);
    for (const title of ["Chloroplast", "Photosystem II", "Gradient"]) {
      const idea = await space.outline.addIdea(light, { title, kind: "concept", by: "model" });
      await space.outline.addKeyPoint(idea, "a point", { by: "model" });
    }
    port.time.now = Date.UTC(2026, 10, 22, 9);
    await space.outline.set(id, { title: "Photosynthesis" });
    await space.outline.set(id, { icon: "leaf", colour: "sage" });
    await space.outline.set(light, { title: "The light reactions" });
    const extra = await space.outline.addIdea(light, { title: "My own idea", kind: "fact" });
    await space.outline.remove(extra);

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
    expect(history.map((h) => h.kind)).toEqual([
      "created",
      "area",
      "opened",
      "renamed",
      "style",
      "renamed",
      "idea",
      "removed",
    ]);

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
      ev(
        { kind: "area.split", from: a1, into: [{ area: a3, pos: "c", title: "Tres", afterThis: "", ideas: [] }] },
        { h: 6 },
      ),
      ev({ kind: "area.delete", area: a3 }, { h: 7 }),
      ev({ kind: "space.delete", space: s }, { h: 8 }),
    ];
    expect(historyOf(events, { space: s }).map((h) => h.text)).toEqual([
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
    expect(historyOf([e], { space: s })[0]!.day).toBe("2026-11-23");
  });
});

describe("activity", () => {
  it(
    "counts History's lines per day, answers apart from changes, across the live " +
      "Spaces and the archived ones, oldest day first; an erased Space's days are gone",
    async () => {
      const port = fakePort({}, { now: Date.UTC(2026, 10, 1, 9) });
      const record = await openRecord(port);
      const a = await record.createSpace({ title: "A" });
      port.time.now += 2 * DAY;
      const b = await record.createSpace({ title: "B" });
      await record.space(b).outline.addArea({ title: "x" });
      port.time.now += DAY;
      const gone = await record.createSpace({ title: "Gone" });
      // Archived, it can come back, so its days still count (archiving is itself a change of that day).
      await record.archiveSpace(gone);
      expect(await (await record.read()).activity()).toEqual([
        { day: "2026-11-01", answers: 0, changes: 1 },
        { day: "2026-11-03", answers: 0, changes: 2 },
        { day: "2026-11-04", answers: 0, changes: 2 },
      ]);
      expect(await (await record.read()).activity(a)).toEqual([{ day: "2026-11-01", answers: 0, changes: 1 }]);
      // Erased, its days go with it: no anonymous tally is kept.
      await record.eraseSpace(gone);
      expect(await (await record.read()).activity()).toEqual([
        { day: "2026-11-01", answers: 0, changes: 1 },
        { day: "2026-11-03", answers: 0, changes: 2 },
      ]);
    },
  );

  it("counts a line, not an event: a run of drafted ideas is one change, and a key point is none", () => {
    const s = tid("s", 1);
    const a1 = tid("a", 1);
    const events = [
      ev({ kind: "space.create", space: s, title: "T" }, { h: 1 }),
      ev({ kind: "area.create", area: a1, space: s, pos: "a", title: "One", afterThis: "", by: "model" }, { h: 2 }),
      ev(
        {
          kind: "idea.create",
          idea: tid("i", 1),
          area: a1,
          pos: "a",
          title: "I1",
          ideaKind: "concept",
          afterThis: "",
          by: "model",
        },
        { h: 3 },
      ),
      ev(
        {
          kind: "idea.create",
          idea: tid("i", 2),
          area: a1,
          pos: "b",
          title: "I2",
          ideaKind: "concept",
          afterThis: "",
          by: "model",
        },
        { h: 4 },
      ),
      ev(
        { kind: "keyPoint.create", keyPoint: tid("k", 1), idea: tid("i", 1), pos: "a", text: "p", by: "model" },
        { h: 5 },
      ),
    ];
    expect(activityOf(historyOf(events, { space: s }))).toEqual([{ day: "1970-01-01", answers: 0, changes: 3 }]);
  });

  it("says what a day had in words", () => {
    expect(activityWords({ answers: 12, changes: 3 })).toBe("12 answers, 3 changes");
    expect(activityWords({ answers: 1, changes: 0 })).toBe("1 answer");
    expect(activityWords({ answers: 0, changes: 1 })).toBe("1 change");
    expect(activityWords({ answers: 0, changes: 0 })).toBe("Nothing");
  });

  it("is kept until a Space's logs change: a second read reads no log, and a change is seen", async () => {
    const port = fakePort({}, { now: Date.UTC(2026, 10, 1, 9) });
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "A" });
    expect(await (await record.read()).activity()).toEqual([{ day: "2026-11-01", answers: 0, changes: 1 }]);
    const reads: string[] = [];
    const real = port.record.readText.bind(port.record);
    port.record.readText = async (p: string) => (reads.push(p), real(p));
    expect(await (await record.read()).activity()).toEqual([{ day: "2026-11-01", answers: 0, changes: 1 }]);
    expect(reads.filter((p) => p.includes("/log/"))).toEqual([]);
    await record.space(id).outline.addArea({ title: "x" });
    expect(await (await record.read()).activity()).toEqual([{ day: "2026-11-01", answers: 0, changes: 2 }]);
  });

  it("is a grid of whole weeks, Sunday first, ending with this week, the rest of it marked future", () => {
    // 2026-11-22 is a Sunday.
    const grid = activityGrid(
      [
        { day: "2026-11-22", answers: 2, changes: 1 },
        { day: "2026-11-16", answers: 0, changes: 1 },
      ],
      "2026-11-22",
      3,
    );
    expect(grid).toHaveLength(21);
    // Weeks run Sunday to Saturday: today (a Sunday) opens the last week, whose other days are still to come.
    expect(grid[0]!.day).toBe("2026-11-08");
    expect(grid[14]).toEqual({ day: "2026-11-22", answers: 2, changes: 1, count: 3, future: false });
    expect(grid.find((c) => c.day === "2026-11-16")!.count).toBe(1);
    expect(grid.map((c) => c.future)).toEqual([...Array(15).fill(false), ...Array(6).fill(true)]);
    const midweek = activityGrid([], "2026-11-18", 1); // a Wednesday
    expect(midweek.map((c) => c.future)).toEqual([false, false, false, false, true, true, true]);
    expect(midweek[0]!.day).toBe("2026-11-15");
  });
});

describe("answers in History", () => {
  const s = tid("s", 1);
  const area = tid("a", 1);
  const [i1, i2] = [tid("i", 1), tid("i", 2)];
  const [k1, k2] = [tid("k", 1), tid("k", 2)];
  const BY = { provider: "claude-code", model: "m" } as const;
  const question = (n: number, type: "recall" | "apply" | "transfer") =>
    ev(
      {
        kind: "question.add",
        by: BY,
        question: {
          id: tid("q", n),
          keyPoints: [k1],
          type,
          taughtBy: { sentence: "s" },
          form: "typed",
          prompt: `q${n}`,
          reference: "r",
        },
      } as Draft,
      { h: 3 },
    );
  const made = [
    ev({ kind: "space.create", space: s, title: "Optics" }, { h: 1 }),
    ev({ kind: "area.create", area, space: s, pos: "a", title: "Light", afterThis: "", by: "learner" }, { h: 1 }),
    ev(
      {
        kind: "idea.create",
        idea: i1,
        area,
        pos: "a",
        title: "Refraction",
        ideaKind: "concept",
        afterThis: "",
        by: "learner",
      },
      { h: 2 },
    ),
    ev(
      {
        kind: "idea.create",
        idea: i2,
        area,
        pos: "b",
        title: "Reflection",
        ideaKind: "concept",
        afterThis: "",
        by: "learner",
      },
      { h: 2 },
    ),
    question(1, "recall"),
    question(2, "apply"),
    question(3, "transfer"),
  ];
  type Attempt = Extract<Draft, { kind: "attempt" }>;
  const attempt = (n: number, over: Partial<Attempt>, h = 10) =>
    ev(
      {
        kind: "attempt",
        idea: i1,
        keyPoints: [k1],
        question: tid("q", 1),
        prompt: "Why does light bend?",
        form: "typed",
        answer: { text: "It slows down." },
        counts: "cold",
        via: "sitting",
        grades: [],
        ...over,
      } as Draft,
      { h, id: `a${n}` },
    );
  const rows = (events: Event[], opens?: (idea: string) => boolean) =>
    historyOf([...made, ...events], { space: s, ...(opens ? { opens } : {}) })
      .filter((e) => e.kind === "answer")
      .map((e) => e.answer!);
  const code = (marks: Record<string, "gotIt" | "mostly" | "partly" | "notYet" | "untested">) => [
    {
      by: { kind: "code" as const },
      points: Object.fromEntries(Object.entries(marks).map(([k, mark]) => [k, { mark }])),
    },
  ];

  it(
    "names the idea as it was called then, the kind of question in the learner's " +
      "words, and the learner's own words",
    () => {
      const events = [
        attempt(1, { grades: code({ [k1]: "gotIt" }) }),
        ev({ kind: "idea.set", idea: i1, set: { title: "Bending light" } }, { h: 11 }),
      ];
      const [row] = rows(events);
      expect(row).toEqual({
        idea: null,
        title: "Refraction",
        asked: "Recall",
        result: "Correct",
        words: "It slows down.",
      });
    },
  );

  it(
    "says what kind of question each was: a lesson's check, a proof run, a problem, a " +
      "transfer, a recall, practice",
    () => {
      const asked = rows([
        attempt(1, { via: "lesson", counts: "practice" }),
        attempt(2, { why: "inLesson", counts: "practice" }),
        attempt(3, { via: "knowIt", sitting: tid("t", 1) }),
        attempt(4, { question: tid("q", 2) }),
        attempt(5, { question: tid("q", 3), counts: "practice" }),
        attempt(6, {}),
        attempt(7, { counts: "practice" }),
      ]).map((r) => r.asked);
      expect(asked).toEqual(["Check", "Check", "Prove it", "Problem", "Transfer", "Recall", "Practice"]);
    },
  );

  it("says how it went, never as a score: correct, partly right, not yet, disputed, or not graded yet", () => {
    const tap = { form: "tap" as const, answer: { options: [tid("o", 1)] } };
    const result = rows([
      attempt(1, { ...tap, grades: code({ [k1]: "mostly" }) }),
      attempt(2, { ...tap, keyPoints: [k1, k2], grades: code({ [k1]: "gotIt", [k2]: "notYet" }) }),
      attempt(3, { ...tap, grades: code({ [k1]: "notYet" }) }),
      // Typed, and no grade yet: it waits.
      attempt(4, {}),
      // The learner's mark and a later model grade: the lower stands.
      attempt(5, { grades: [{ by: { kind: "learner" }, points: { [k1]: { mark: "gotIt" } } }] }),
      ev(
        {
          kind: "grade",
          attempt: tid("e", "a5"),
          grade: { by: { kind: "model", ...BY }, points: { [k1]: { mark: "partly" } } },
        },
        { h: 12 },
      ),
      // Disputed later ("I did say that").
      attempt(6, { grades: [{ by: { kind: "learner" }, points: { [k1]: { mark: "gotIt" } } }] }),
      ev(
        {
          kind: "grade",
          attempt: tid("e", "a6"),
          grade: { by: { kind: "model", ...BY }, points: { [k1]: { mark: "notYet" } } },
        },
        { h: 12 },
      ),
      ev({ kind: "dispute", attempt: tid("e", "a6") }, { h: 13 }),
      // A choice with a reason, before the grader has read it.
      attempt(7, {
        form: "tap",
        answer: { options: [tid("o", 1)], reason: "Because it slows" },
        grades: code({ [k1]: "gotIt" }),
      }),
      // Every grade left the point out: nothing to say.
      attempt(8, { ...tap, grades: code({ [k1]: "untested" }) }),
    ]).map((r) => r.result);
    expect(result).toEqual([
      "Correct",
      "Partly right",
      "Not yet",
      "Not graded yet",
      "Partly right",
      "Disputed",
      "Not graded yet",
      null,
    ]);
  });

  it("keeps the learner's typed words: a typed answer, a choice's reason, the gaps filled; none for a pick", () => {
    const words = rows([
      attempt(1, { answer: { text: "  Light slows in glass.\nSo it bends.  " } }),
      attempt(2, { form: "tap", answer: { options: [tid("o", 1)], reason: "It slows" } }),
      attempt(3, { form: "tap", answer: { gaps: ["glass", "", "slower"] } }),
      attempt(4, { form: "tap", answer: { options: [tid("o", 1)] } }),
    ]).map((r) => r.words);
    expect(words).toEqual(["Light slows in glass.\nSo it bends.", "It slows", "glass · slower", ""]);
  });

  it("offers to open the idea only when it can be opened now", () => {
    const opened = rows([attempt(1, {}), attempt(2, { idea: i2 })], (idea) => idea === i1).map((r) => r.idea);
    expect(opened).toEqual([i1, null]);
  });

  it("puts an answer on the day it was for the learner who gave it, in the Space it was read for", () => {
    const late = Date.UTC(2026, 10, 23, 23, 30);
    const west = { ...attempt(1, {}, late), tz: -300 };
    const east = { ...west, tz: 60 };
    const dayIn = (a: Event) => historyOf([...made, a], { space: s }).find((e) => e.kind === "answer")!;
    expect(dayIn(west).day).toBe("2026-11-23");
    expect(dayIn(east).day).toBe("2026-11-24");
    expect(dayIn(west).space).toBe(s);
  });
});

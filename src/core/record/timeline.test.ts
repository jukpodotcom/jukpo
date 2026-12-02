import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "./history";
import { HISTORY_PAGE_DAYS, timelineOf } from "./timeline";
import { tid } from "../testing/testkit";

const S1 = tid("s", 1);
const S2 = tid("s", 2);
let n = 0;
/** A line on `day` at `hour` UTC, written in UTC. */
const line = (
  day: string,
  hour: number,
  kind: HistoryEntry["kind"] = "renamed",
  space = S1,
  id = tid("e", ++n),
): HistoryEntry => ({
  id,
  space,
  at: Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`),
  tz: 0,
  day,
  kind,
  text: `${kind} ${day} ${hour}`,
  by: null,
});
const days = (t: ReturnType<typeof timelineOf>) => t.months.flatMap((m) => m.days.map((d) => d.day));
const ALL = { show: "all", day: null, pages: 1 } as const;

describe("History's page", () => {
  it("shows the newest day first and the newest line first within it, whichever Space was read first", () => {
    const a = line("2026-11-20", 9, "renamed", S1);
    const b = line("2026-11-20", 15, "answer", S2);
    const c = line("2026-11-22", 8, "area", S2);
    const t = timelineOf([a, c, b], ALL);
    expect(days(t)).toEqual(["2026-11-22", "2026-11-20"]);
    expect(t.months[0]!.days[1]!.entries.map((e) => e.id)).toEqual([b.id, a.id]);
    expect(timelineOf([b, c, a], ALL)).toEqual(t);
  });

  it("shows an event read through two Spaces once", () => {
    const a = line("2026-11-20", 9, "split", S1, tid("e", "shared"));
    const t = timelineOf([a, { ...a, space: S2 }], ALL);
    expect(t.months[0]!.days[0]!.entries).toHaveLength(1);
  });

  it("switches between every line, the answers and the changes", () => {
    const entries = [
      line("2026-11-20", 9, "answer"),
      line("2026-11-20", 10, "renamed"),
      line("2026-11-21", 9, "created"),
    ];
    const kinds = (show: "all" | "answers" | "changes") =>
      timelineOf(entries, { ...ALL, show }).months.flatMap((m) => m.days.flatMap((d) => d.entries.map((e) => e.kind)));
    expect(kinds("all")).toEqual(["created", "renamed", "answer"]);
    expect(kinds("answers")).toEqual(["answer"]);
    expect(kinds("changes")).toEqual(["created", "renamed"]);
    // A switch that leaves nothing says so: there is nothing here, not more to show.
    const none = timelineOf([line("2026-11-20", 9, "renamed")], { ...ALL, show: "answers" });
    expect(none).toEqual({ months: [], more: false, any: false });
  });

  it("shows one picked day alone, with the switch still applied; a day with nothing is an empty page", () => {
    const entries = [
      line("2026-11-20", 9, "answer"),
      line("2026-11-21", 9, "answer"),
      line("2026-11-21", 10, "renamed"),
    ];
    expect(days(timelineOf(entries, { ...ALL, day: "2026-11-21" }))).toEqual(["2026-11-21"]);
    expect(
      timelineOf(entries, { show: "answers", day: "2026-11-21", pages: 1 }).months[0]!.days[0]!.entries,
    ).toHaveLength(1);
    expect(timelineOf(entries, { ...ALL, day: "2026-10-01" })).toEqual({ months: [], more: false, any: false });
  });

  it(
    "pages by days that had something, never cutting a day in two: exactly a page has " + "no more, one day over has",
    () => {
      const span = (count: number) =>
        Array.from({ length: count }, (_, i) => [
          line(`2026-10-${String(i + 1).padStart(2, "0")}`, 9),
          line(`2026-10-${String(i + 1).padStart(2, "0")}`, 10),
        ]).flat();
      const exactly = timelineOf(span(HISTORY_PAGE_DAYS), ALL);
      expect(days(exactly)).toHaveLength(HISTORY_PAGE_DAYS);
      expect(exactly.more).toBe(false);
      const over = timelineOf(span(HISTORY_PAGE_DAYS + 1), ALL);
      expect(days(over)).toHaveLength(HISTORY_PAGE_DAYS);
      expect(over.more).toBe(true);
      expect(days(over)[0]).toBe(`2026-10-${HISTORY_PAGE_DAYS + 1}`);
      expect(over.months[0]!.days.every((d) => d.entries.length === 2)).toBe(true);
      const both = timelineOf(span(HISTORY_PAGE_DAYS + 1), { ...ALL, pages: 2 });
      expect(days(both)).toHaveLength(HISTORY_PAGE_DAYS + 1);
      expect(both.more).toBe(false);
      // Days with nothing between them do not count toward a page.
      expect(days(timelineOf([line("2026-01-01", 9), line("2026-11-01", 9)], ALL))).toEqual([
        "2026-11-01",
        "2026-01-01",
      ]);
    },
  );

  it("heads each month where it begins, newest first, across a year's end", () => {
    const t = timelineOf(
      [line("2025-12-31", 9), line("2026-01-01", 9), line("2026-01-15", 9), line("2026-03-02", 9)],
      ALL,
    );
    expect(t.months.map((m) => [m.month, m.days.map((d) => d.day)])).toEqual([
      ["2026-03", ["2026-03-02"]],
      ["2026-01", ["2026-01-15", "2026-01-01"]],
      ["2025-12", ["2025-12-31"]],
    ]);
  });

  it("puts a line in the month of the writer's own day, not UTC's", () => {
    // 23:30 UTC on 30 November is 1 December for a writer an hour east.
    const at = Date.UTC(2026, 10, 30, 23, 30);
    const e: HistoryEntry = { ...line("2026-12-01", 0), at, tz: 60 };
    expect(timelineOf([e], ALL).months.map((m) => m.month)).toEqual(["2026-12"]);
  });
});

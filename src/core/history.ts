/**
 * History: a Space's events as a readable timeline, and the days they happened
 * on (for the activity grid on Home).
 *
 * Hides: which events a learner cares to read about (made, areas and ideas
 * added, opened, renamed, removed, merged, split, restyled; not each key point
 * or attempt), how a run of the same thing becomes one line ("Opened Light
 * reactions: 5 ideas drafted"), and how a line names things: by the title they
 * had when the event happened, from the events themselves, so a rename later
 * does not rewrite what was said then.
 *
 * What a caller may rely on: `historyOf` is a pure function of the events it
 * is given, which are in the order of events; its entries are oldest first; an
 * entry's day is the calendar day for whoever wrote the event (its own offset
 * from UTC). `groupByDay` gives the newest day first, and the newest entry
 * first within it.
 */
import { dayOf } from "./calendar";
import type { Event } from "./events";
import type { EventId } from "./ids";
import type { By } from "./types";
import { MARK_WORDS } from "./learning/marks";

export type HistoryKind = "created" | "renamed" | "style" | "area" | "opened" | "idea" | "removed" | "merged" | "split" | "deleted" | "trashed" | "restored" | "answer";

export interface HistoryEntry {
  readonly id: EventId;
  readonly at: number;
  /** The writer's offset from UTC, minutes east. */
  readonly tz: number;
  /** The calendar day it was for the writer: "2026-11-22". */
  readonly day: string;
  readonly kind: HistoryKind;
  readonly text: string;
  readonly by: By | null;
}

export interface HistoryDay {
  readonly day: string;
  readonly entries: readonly HistoryEntry[];
}

const quoted = (title: string | undefined) => (title ? `“${title}”` : "something");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a line that grows is counting, kept beside it while it grows. */
type Run = { area: string; by: By; count: number; titles: string[] } | { areas: number; by: By; titles: string[] };
type Line = { -readonly [K in keyof HistoryEntry]: HistoryEntry[K] };

export function historyOf(events: readonly Event[]): HistoryEntry[] {
  const names = new Map<string, string>(); // id -> the title it has had, so far
  const out: Line[] = [];
  const runs = new Map<Line, Run>();

  const push = (e: Event, kind: HistoryKind, text: string, by: By | null = null, run?: Run) => {
    const line: Line = { id: e.id, at: e.at, tz: e.tz, day: dayOf(e.at, e.tz), kind, text, by };
    out.push(line);
    if (run) runs.set(line, run);
  };
  /** The last line, and its run, if it is one this event continues. */
  const continued = <R extends Run>(test: (run: Run) => run is R): { line: Line; run: R } | null => {
    const line = out[out.length - 1];
    const run = line && runs.get(line);
    return line && run && test(run) ? { line, run } : null;
  };

  for (const e of events) {
    switch (e.kind) {
      case "space.create":
        names.set(e.space, e.title);
        push(e, "created", `Space created: ${quoted(e.title)}`);
        break;
      case "space.set": {
        const { title, icon, colour } = e.set;
        if (title !== undefined) {
          push(e, "renamed", `Space renamed from ${quoted(names.get(e.space))} to ${quoted(title)}`);
          names.set(e.space, title);
        }
        if (icon !== undefined || colour !== undefined) push(e, "style", `Changed the Space's ${icon !== undefined && colour !== undefined ? "icon and colour" : icon !== undefined ? "icon" : "colour"}`);
        break;
      }
      case "area.create": {
        names.set(e.area, e.title);
        const more = continued((r): r is Extract<Run, { areas: number }> => "areas" in r && r.by === e.by);
        if (more) {
          more.run.areas += 1;
          more.run.titles.push(e.title);
          more.line.text = `Added ${plural(more.run.areas, "area")}: ${more.run.titles.map(quoted).join(", ")}`;
        } else push(e, "area", `Added the area ${quoted(e.title)}`, e.by, { areas: 1, by: e.by, titles: [e.title] });
        break;
      }
      case "idea.create": {
        names.set(e.idea, e.title);
        const area = quoted(names.get(e.area));
        const more = continued((r): r is Extract<Run, { area: string }> => "area" in r && r.area === e.area && r.by === e.by);
        if (more) {
          more.run.count += 1;
          more.run.titles.push(e.title);
          more.line.text = e.by === "model" ? `Opened ${area}: ${plural(more.run.count, "idea")} drafted` : `Added ${plural(more.run.count, "idea")} to ${area}: ${more.run.titles.map(quoted).join(", ")}`;
        } else {
          const text = e.by === "model" ? `Opened ${area}: 1 idea drafted` : `Added the idea ${quoted(e.title)} to ${area}`;
          push(e, e.by === "model" ? "opened" : "idea", text, e.by, { area: e.area, by: e.by, count: 1, titles: [e.title] });
        }
        break;
      }
      case "area.set":
      case "idea.set": {
        const id = e.kind === "area.set" ? e.area : e.idea;
        if (e.set.title !== undefined) {
          push(e, "renamed", `${e.kind === "area.set" ? "Area" : "Idea"} renamed from ${quoted(names.get(id))} to ${quoted(e.set.title)}`);
          names.set(id, e.set.title);
        }
        break;
      }
      case "area.delete":
        push(e, "removed", `Removed the area ${quoted(names.get(e.area))}`);
        break;
      case "idea.delete":
        push(e, "removed", `Removed the idea ${quoted(names.get(e.idea))}`);
        break;
      case "area.merge":
        push(e, "merged", `Merged ${e.from.map((a) => quoted(names.get(a))).join(", ")} into ${quoted(names.get(e.into))}`);
        break;
      case "idea.merge":
        push(e, "merged", `Merged ${e.from.map((a) => quoted(names.get(a))).join(", ")} into ${quoted(names.get(e.into))}`);
        break;
      case "area.split":
      case "idea.split": {
        const parts = e.into.map((p) => ("area" in p ? p.area : p.idea));
        e.into.forEach((p, i) => names.set(parts[i]!, p.title));
        push(e, "split", `Split ${quoted(names.get(e.from))} into ${e.into.map((p) => quoted(p.title)).join(", ")}`);
        break;
      }
      case "space.split":
        for (const p of e.into) names.set(p.space, p.title);
        push(e, "split", `Split this Space into ${e.into.map((p) => quoted(p.title)).join(", ")}`);
        break;
      case "space.merge":
        push(e, "merged", `Merged ${e.from.filter((s) => s !== e.into).map((s) => quoted(names.get(s))).join(", ") || "other Spaces"} into ${quoted(names.get(e.into))}`);
        break;
      case "attempt": {
        // What was asked, what it earned, and whether the device counted it (replay may correct that: this is the line as it was given).
        const marks = e.grades.flatMap((g) => Object.values(g.points).flatMap((p) => (!p || p.mark === "untested" ? [] : [p.mark])));
        const worst = (["notYet", "partly", "mostly", "gotIt"] as const).find((m) => marks.includes(m));
        const prompt = e.prompt.length > 80 ? `${e.prompt.slice(0, 79)}…` : e.prompt;
        push(e, "answer", `Answered ${quoted(prompt)}${worst ? ` · ${MARK_WORDS[worst]}` : ""} · ${e.counts === "cold" ? "recall" : "practice"}`);
        break;
      }
      case "space.delete":
        push(e, "deleted", "Space deleted");
        break;
      case "space.trash":
        push(e, "trashed", "Moved to Recently deleted");
        break;
      case "space.untrash":
        push(e, "restored", "Restored from Recently deleted");
        break;
      default:
        break;
    }
  }
  return out;
}

/** Entries grouped by day, the newest day first and the newest entry first within it. */
export function groupByDay(entries: readonly HistoryEntry[]): HistoryDay[] {
  const days = new Map<string, HistoryEntry[]>();
  for (const e of [...entries].reverse()) days.set(e.day, [...(days.get(e.day) ?? []), e]);
  return [...days].sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0)).map(([day, list]) => ({ day, entries: list }));
}

/** How many events there were on each day, oldest first. Every event counts: an answer is activity too. */
export function activityOf(events: readonly Pick<Event, "at" | "tz">[]): { day: string; count: number }[] {
  const days = new Map<string, number>();
  for (const e of events) {
    const day = dayOf(e.at, e.tz);
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  return [...days].map(([day, count]) => ({ day, count })).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/**
 * A grid of the last `weeks` weeks for the activity view: one cell per day,
 * oldest first, in columns of seven (Sunday first), ending with the week that
 * holds `today`. Days after `today` are `future` and have no count.
 */
export function activityGrid(counts: readonly { day: string; count: number }[], today: string, weeks: number): { day: string; count: number; future: boolean }[] {
  const byDay = new Map(counts.map((c) => [c.day, c.count]));
  const todayNumber = dayNumber(today);
  const weekday = (todayNumber + 4) % 7; // 1970-01-01 was a Thursday: Sunday is 0
  const start = todayNumber - weekday - (weeks - 1) * 7;
  const out: { day: string; count: number; future: boolean }[] = [];
  for (let n = start; n < start + weeks * 7; n++) {
    const day = dayOf(n * 86_400_000);
    out.push({ day, count: byDay.get(day) ?? 0, future: n > todayNumber });
  }
  return out;
}

const dayNumber = (day: string) => Math.floor(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000);

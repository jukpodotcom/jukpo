/**
 * What History's page shows of the lines history.ts says: which of them (all,
 * the answers, or the changes; every day or one picked day), how many days at a
 * time, and where the months begin.
 *
 * Hides: that lines read through several Spaces are put in one order (newest
 * first, by when they happened, then by id, so two reads show the same order)
 * and that an event read through two Spaces (the logs a split or a merge
 * shares) is shown once; that a page is a number of days that had something to
 * show, not a number of lines, so a busy day is never cut in two; and that a
 * month heading falls where a month begins, from the days' own dates (the
 * writer's calendar, as history.ts gives it), never from this computer's.
 *
 * What a caller may rely on: `timelineOf` is pure; its months are newest first
 * and each holds at least one day; `more` is true exactly when there are
 * earlier days the page did not show; a picked day with nothing in it is an
 * empty page, never an error.
 */
import type { HistoryDay, HistoryEntry } from "./history";
import { groupByDay } from "./history";

/** Which lines History shows: every one, only the answers, or only the changes (everything that is not an answer). */
export type HistoryShow = "all" | "answers" | "changes";
export const HISTORY_SHOWS: readonly HistoryShow[] = ["all", "answers", "changes"];

/** How many days with something in them a page of History shows; "Show earlier" adds as many again. */
export const HISTORY_PAGE_DAYS = 14;

export interface TimelineAsk {
  readonly show: HistoryShow;
  /** One day ("2026-11-24") or every day (null). */
  readonly day: string | null;
  /** How many pages have been asked for: 1, then one more for each "Show earlier". */
  readonly pages: number;
}

export interface TimelineMonth {
  /** "2026-11". */
  readonly month: string;
  readonly days: readonly HistoryDay[];
}

export interface Timeline {
  readonly months: readonly TimelineMonth[];
  /** Earlier days that this page leaves out. */
  readonly more: boolean;
  /** Whether anything at all passed the switch and the day: false says "nothing here", not "nothing yet". */
  readonly any: boolean;
}

const shows = (show: HistoryShow, e: HistoryEntry): boolean => show === "all" || (show === "answers") === (e.kind === "answer");

export function timelineOf(entries: readonly HistoryEntry[], ask: TimelineAsk): Timeline {
  const seen = new Set<string>();
  const once = entries.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)));
  // Oldest first, as groupByDay expects (it reverses): by when, then by id, so the order never depends on which Space was read first.
  const ordered = once.filter((e) => shows(ask.show, e) && (ask.day === null || e.day === ask.day)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const days = groupByDay(ordered);
  const shown = days.slice(0, Math.max(1, ask.pages) * HISTORY_PAGE_DAYS);
  const months: { month: string; days: HistoryDay[] }[] = [];
  for (const d of shown) {
    const month = d.day.slice(0, 7);
    const last = months[months.length - 1];
    if (last && last.month === month) last.days.push(d);
    else months.push({ month, days: [d] });
  }
  return { months, more: shown.length < days.length, any: days.length > 0 };
}

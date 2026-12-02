/**
 * History: a Space's events as a readable timeline, and the days they happened
 * on (for the activity grids).
 *
 * Hides: which events a learner cares to read about (made, areas and ideas
 * added, opened, renamed, removed, merged, split, restyled, and each answer;
 * not each key point), how a run of the same thing becomes one line ("Opened
 * Light reactions: 5 ideas drafted"), and how a line names things: by the
 * title they had when the event happened, from the events themselves, so a
 * rename later does not rewrite what was said then. For an answer it hides the
 * words a learner reads about it: what kind of question it was (`ASKED_WORDS`:
 * Recall, Check, Problem, Practice, Transfer, Prove it) and how it went
 * (`RESULT_WORDS`: Correct, Partly right, Not yet, Disputed, Not graded yet),
 * read from the attempt, the grades that came after it and any dispute, by
 * the same rule a level is (evidence.ts). There is no score and no count of
 * right answers: a row says how one answer went, nothing more.
 *
 * What a caller may rely on: `historyOf` is a pure function of the events it
 * is given, which are in the order of events; its entries are oldest first; an
 * entry's day is the calendar day for whoever wrote the event (its own offset
 * from UTC). An answer's `idea` is set only when `opens` says the idea can be
 * opened now, so a row that offers to open it never leads nowhere. `activityOf`
 * counts the lines History shows (answers and changes), so a day the grid
 * colours is a day History has lines for. `groupByDay` gives the newest day
 * first, and the newest entry first within it.
 */
import { dayOf } from "./calendar";
import { plural } from "../counts";
import type { Event, EventOf } from "./events";
import type { EventId, IdeaId, QuestionId, SpaceId } from "../ids";
import type { By, Grade, Question } from "../types";
import { readAnswer, succeeded, wordsOf } from "../learning/evidence";

export type HistoryKind =
  | "created"
  | "renamed"
  | "style"
  | "area"
  | "opened"
  | "idea"
  | "removed"
  | "merged"
  | "split"
  | "deleted"
  | "archived"
  | "unarchived"
  | "answer";

/** What kind of question an answer was to, in the learner's words. */
export const ASKED_WORDS = {
  check: "Check",
  prove: "Prove it",
  transfer: "Transfer",
  problem: "Problem",
  recall: "Recall",
  practice: "Practice",
} as const;
/** How an answer went, in the learner's words; never a score. */
const RESULT_WORDS = {
  correct: "Correct",
  partly: "Partly right",
  notYet: "Not yet",
  disputed: "Disputed",
  pending: "Not graded yet",
} as const;
export type AskedWord = (typeof ASKED_WORDS)[keyof typeof ASKED_WORDS];
type ResultWord = (typeof RESULT_WORDS)[keyof typeof RESULT_WORDS];

/** One answer, as its row shows it. */
interface AnswerLine {
  /** The idea to open from the row; null when it cannot be opened now (removed, merged away, or its Space archived). */
  readonly idea: IdeaId | null;
  /** The idea's title when the answer was given. */
  readonly title: string;
  readonly asked: AskedWord;
  /** Null when every grade left the answer's points out: nothing to say. */
  readonly result: ResultWord | null;
  /** What the learner typed (the answer, a choice's reason, the gaps filled); "" for an answer that was only picked. */
  readonly words: string;
}

export interface HistoryEntry {
  readonly id: EventId;
  /** The Space whose History this line is in. */
  readonly space: SpaceId;
  readonly at: number;
  /** The writer's offset from UTC, minutes east. */
  readonly tz: number;
  /** The calendar day it was for the writer: "2026-11-22". */
  readonly day: string;
  readonly kind: HistoryKind;
  readonly text: string;
  readonly by: By | null;
  /** Set on an answer (kind "answer") and on nothing else. */
  readonly answer?: AnswerLine;
}

export interface HistoryDay {
  readonly day: string;
  readonly entries: readonly HistoryEntry[];
}

const quoted = (title: string | undefined) => (title ? `“${title}”` : "something");

/** What a line that grows is counting, kept beside it while it grows. */
type Run = { area: string; by: By; count: number; titles: string[] } | { areas: number; by: By; titles: string[] };
type Line = { -readonly [K in keyof HistoryEntry]: HistoryEntry[K] };

/** Where the lines are read for: the Space, and which ideas can be opened now (none, if not said). */
interface HistoryOf {
  readonly space: SpaceId;
  opens?(idea: IdeaId): boolean;
}

export function historyOf(events: readonly Event[], where: HistoryOf): HistoryEntry[] {
  const { space, opens = () => false } = where;
  const names = new Map<string, string>(); // id -> the title it has had, so far
  const out: Line[] = [];
  const runs = new Map<Line, Run>();
  const later = afterAttempts(events);

  const push = (e: Event, kind: HistoryKind, text: string, by: By | null = null, run?: Run, answer?: AnswerLine) => {
    const line: Line = {
      id: e.id,
      space,
      at: e.at,
      tz: e.tz,
      day: dayOf(e.at, e.tz),
      kind,
      text,
      by,
      ...(answer ? { answer } : {}),
    };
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
        if (icon !== undefined || colour !== undefined)
          push(
            e,
            "style",
            `Changed the Space's ${icon !== undefined && colour !== undefined ? "icon and colour" : icon !== undefined ? "icon" : "colour"}`,
          );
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
        const more = continued(
          (r): r is Extract<Run, { area: string }> => "area" in r && r.area === e.area && r.by === e.by,
        );
        if (more) {
          more.run.count += 1;
          more.run.titles.push(e.title);
          more.line.text =
            e.by === "model"
              ? `Opened ${area}: ${plural(more.run.count, "idea")} drafted`
              : `Added ${plural(more.run.count, "idea")} to ${area}: ${more.run.titles.map(quoted).join(", ")}`;
        } else {
          const text =
            e.by === "model" ? `Opened ${area}: 1 idea drafted` : `Added the idea ${quoted(e.title)} to ${area}`;
          push(e, e.by === "model" ? "opened" : "idea", text, e.by, {
            area: e.area,
            by: e.by,
            count: 1,
            titles: [e.title],
          });
        }
        break;
      }
      case "area.set":
      case "idea.set": {
        const id = e.kind === "area.set" ? e.area : e.idea;
        if (e.set.title !== undefined) {
          push(
            e,
            "renamed",
            `${e.kind === "area.set" ? "Area" : "Idea"} renamed from ${quoted(names.get(id))} to ${quoted(e.set.title)}`,
          );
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
        push(
          e,
          "merged",
          `Merged ${e.from.map((a) => quoted(names.get(a))).join(", ")} into ${quoted(names.get(e.into))}`,
        );
        break;
      case "idea.merge":
        push(
          e,
          "merged",
          `Merged ${e.from.map((a) => quoted(names.get(a))).join(", ")} into ${quoted(names.get(e.into))}`,
        );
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
        push(
          e,
          "merged",
          `Merged ${
            e.from
              .filter((s) => s !== e.into)
              .map((s) => quoted(names.get(s)))
              .join(", ") || "other Spaces"
          } into ${quoted(names.get(e.into))}`,
        );
        break;
      case "attempt": {
        const title = names.get(e.idea) ?? "An idea";
        const answer: AnswerLine = {
          idea: opens(e.idea) ? e.idea : null,
          title,
          asked: askedOf(e, later.questions.get(e.question)),
          result: resultOf(e, later),
          words: answerWords(e),
        };
        push(
          e,
          "answer",
          `${answer.asked}: ${quoted(title)}${answer.result ? ` · ${answer.result}` : ""}`,
          null,
          undefined,
          answer,
        );
        break;
      }
      case "space.delete":
        push(e, "deleted", "Space deleted");
        break;
      case "space.archive":
        push(e, "archived", "Archived");
        break;
      case "space.unarchive":
        push(e, "unarchived", "Unarchived");
        break;
      default:
        break;
    }
  }
  return out;
}

/** What came after the attempts, or beside them, that a row needs: each attempt's later grades and disputes, and each question's type. */
interface Later {
  readonly grades: Map<EventId, Grade[]>;
  readonly disputed: Set<EventId>;
  readonly questions: Map<QuestionId, Pick<Question, "type">>;
}
function afterAttempts(events: readonly Event[]): Later {
  const later: Later = { grades: new Map(), disputed: new Set(), questions: new Map() };
  for (const e of events) {
    if (e.kind === "grade") later.grades.set(e.attempt, [...(later.grades.get(e.attempt) ?? []), e.grade]);
    else if (e.kind === "dispute") later.disputed.add(e.attempt);
    else if (e.kind === "question.add") later.questions.set(e.question.id, e.question);
  }
  return later;
}

/** The kind of question, in the learner's words: where it was asked first (a lesson's check, an "I already know this" run), then what it asked for, then whether it was a recall. */
function askedOf(a: EventOf<"attempt">, question: Pick<Question, "type"> | undefined): AskedWord {
  if (a.via === "lesson" || a.why === "inLesson") return ASKED_WORDS.check;
  if (a.via === "knowIt") return ASKED_WORDS.prove;
  if (question?.type === "transfer") return ASKED_WORDS.transfer;
  if (question?.type === "apply") return ASKED_WORDS.problem;
  return a.counts === "cold" ? ASKED_WORDS.recall : ASKED_WORDS.practice;
}

/** How the answer went, over its key points, by evidence.ts's rule: disputed, else waiting for a grade, else all succeeded, none did, or some. */
function resultOf(a: EventOf<"attempt">, later: Later): ResultWord | null {
  if (later.disputed.has(a.id)) return RESULT_WORDS.disputed;
  const grades = [...a.grades, ...(later.grades.get(a.id) ?? [])];
  const read = [...new Set(a.keyPoints)].map((kp) =>
    readAnswer({ form: a.form, answer: a.answer, grades, disputed: false }, kp),
  );
  if (read.some((r) => r.outcome?.pending || (r.outcome === null && !r.leftOut))) return RESULT_WORDS.pending;
  const marks = read.flatMap((r) => (r.outcome ? [r.outcome.mark] : []));
  if (marks.length === 0) return null;
  if (marks.every(succeeded)) return RESULT_WORDS.correct;
  return marks.every((m) => m === "notYet") ? RESULT_WORDS.notYet : RESULT_WORDS.partly;
}

/** The learner's own words in an answer: what they typed, a choice's reason, or the gaps they filled. */
const answerWords = (a: EventOf<"attempt">): string =>
  ("gaps" in a.answer ? a.answer.gaps.filter((g) => g.trim() !== "").join(" · ") : wordsOf(a.answer)).trim();

/** Entries grouped by day, the newest day first and the newest entry first within it. */
export function groupByDay(entries: readonly HistoryEntry[]): HistoryDay[] {
  const days = new Map<string, HistoryEntry[]>();
  for (const e of [...entries].reverse()) days.set(e.day, [...(days.get(e.day) ?? []), e]);
  return [...days].sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0)).map(([day, list]) => ({ day, entries: list }));
}

/** One day of activity: how many of History's lines were answers and how many were changes. */
export interface ActivityDay {
  readonly day: string;
  readonly answers: number;
  readonly changes: number;
}

/** History's lines counted by day, oldest first. */
export function activityOf(entries: readonly Pick<HistoryEntry, "day" | "kind">[]): ActivityDay[] {
  const days = new Map<string, { answers: number; changes: number }>();
  for (const e of entries) {
    const d = days.get(e.day) ?? { answers: 0, changes: 0 };
    if (e.kind === "answer") d.answers += 1;
    else d.changes += 1;
    days.set(e.day, d);
  }
  return [...days].map(([day, d]) => ({ day, ...d })).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** Several lists of activity added up by day, oldest first (Home's grid: every Space's). */
export function addActivity(lists: readonly (readonly ActivityDay[])[]): ActivityDay[] {
  const days = new Map<string, { answers: number; changes: number }>();
  for (const d of lists.flat()) {
    const had = days.get(d.day) ?? { answers: 0, changes: 0 };
    days.set(d.day, { answers: had.answers + d.answers, changes: had.changes + d.changes });
  }
  return [...days].map(([day, d]) => ({ day, ...d })).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** What happened on a day, in words: "12 answers, 3 changes", "1 answer", "Nothing". */
export function activityWords(d: Pick<ActivityDay, "answers" | "changes">): string {
  const parts = [
    d.answers > 0 ? plural(d.answers, "answer") : "",
    d.changes > 0 ? plural(d.changes, "change") : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "Nothing";
}

interface ActivityCell extends ActivityDay {
  /** Answers and changes together: how strongly the cell is coloured. */
  readonly count: number;
  readonly future: boolean;
}

/**
 * A grid of the last `weeks` weeks for the activity view: one cell per day,
 * oldest first, in columns of seven (Sunday first), ending with the week that
 * holds `today`. Days after `today` are `future` and have no count.
 */
export function activityGrid(days: readonly ActivityDay[], today: string, weeks: number): ActivityCell[] {
  const byDay = new Map(days.map((c) => [c.day, c]));
  const todayNumber = dayNumber(today);
  const weekday = (todayNumber + 4) % 7; // 1970-01-01 was a Thursday: Sunday is 0
  const start = todayNumber - weekday - (weeks - 1) * 7;
  const out: ActivityCell[] = [];
  for (let n = start; n < start + weeks * 7; n++) {
    const day = dayOf(n * 86_400_000);
    const d = n > todayNumber ? undefined : byDay.get(day);
    const answers = d?.answers ?? 0;
    const changes = d?.changes ?? 0;
    out.push({ day, answers, changes, count: answers + changes, future: n > todayNumber });
  }
  return out;
}

const dayNumber = (day: string) =>
  Math.floor(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000);

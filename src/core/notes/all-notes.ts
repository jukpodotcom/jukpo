/**
 * All notes: what the page that holds every note lists, and how. Pure: a function of each Space as the
 * workspace read it (its state and learning) and its notebook's cards (notebook.ts), which are the very notes
 * the panel beside a Space's pages shows, drafts included, so the page and the panel cannot disagree.
 *
 * Responsible for:
 * - **By Space** (`bySpace`): each Space, its notebook first (always: a Space has one even before anything is
 *   written in it), then its ideas' notes under their areas in the Space's order, then notes of removed ideas;
 *   the ideas that have no note, counted and listed apart ("Ideas without notes"), never mixed in;
 * - **Recent** (`recent`): every note that has a file, newest first, under Today, Yesterday, Last 7 days and
 *   Earlier, by the learner's own days;
 * - **search** (`findNotes`): grouped by note, the lines of its text and the highlights of its idea that hold
 *   what was typed, with the ranges to mark, and the count the list heads with;
 * - an idea's highlights with the lesson card each was kept on (`keptOf`), and a Space's, grouped by idea, for
 *   its notebook (`spaceHighlights`);
 * - whether there is nothing yet to show (`nothingYet`) and what the empty page offers each Space.
 *
 * Hides: that a due note is the one rule of notes-cover.ts (`dueCover`), asked here once per row so every view
 * agrees which words are covered; how a match is found and marked (search.ts's folding, the window's search's
 * own); and the day buckets' edges.
 *
 * What a caller may rely on: a row's `key` is one `Notebook.show` takes; a row is in one group only; a Space
 * filter keeps only that Space; nothing here reads a file or the clock.
 */
import type { IdeaId, SpaceId } from "../ids";
import type { SpaceLearning } from "../learning";
import { dayOf } from "../record/calendar";
import { UNSORTED, ideaIn, type IdeaView, type SpaceState } from "../record/replay";
import { highlights as marksIn, snippet, words } from "../spaces/search";
import { bodyOf } from "./note-text";
import type { CardView } from "./notebook";
import { dueCover } from "./notes-cover";
import { SPACE_NOTEBOOK, SPACE_NOTEBOOK_TITLE } from "./notes";

/** What the page needs of a card: the notebook's view of it. */
export type ListedCard = Pick<CardView, "key" | "kind" | "title" | "area" | "text" | "firstLine" | "edited" | "ready">;

/** One Space as the page reads it. */
export interface NotesSpace {
  readonly id: SpaceId;
  readonly title: string;
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
  /** Its notebook's cards (an empty list while the notebook is still being read). */
  readonly cards: readonly ListedCard[];
}

export interface NoteRow {
  readonly space: SpaceId;
  readonly spaceTitle: string;
  /** The notebook's key: `SPACE_NOTEBOOK` or the idea's id. */
  readonly key: string;
  readonly kind: CardView["kind"];
  /** `SPACE_NOTEBOOK_TITLE`, the idea's name, or "Notes from …". */
  readonly title: string;
  readonly area: string | null;
  /** The first line written under the title; "" when nothing is. */
  readonly firstLine: string;
  readonly edited: number | null;
  /** The idea, for its mark: null for the notebook and a removed idea's note. */
  readonly idea: IdeaId | null;
  /** Its words are covered: the idea's recall is due (notes-cover.ts). */
  readonly due: boolean;
}

/**
 * Whether an idea's material was read within the rules' window (the workspace's `notes.recentRead`): what `dueCover`
 * asks.
 */
export type ReadLately = (space: SpaceId, idea: IdeaId) => boolean;

/** A Space's rows with its notebook's among them; a notebook not read yet is a row with nothing in it. */
function rowsOf(s: NotesSpace, readLately: ReadLately): { readonly rows: NoteRow[]; readonly notebook: NoteRow } {
  const rows: NoteRow[] = s.cards.map((c) => {
    const idea = c.kind === "idea" ? (ideaIn(s.state, c.key)?.id ?? null) : null;
    return {
      space: s.id,
      spaceTitle: s.title,
      key: c.key,
      kind: c.kind,
      title: c.title,
      area: c.area,
      firstLine: c.firstLine,
      edited: c.edited,
      idea,
      due: dueCover(c, idea !== null && readLately(s.id, idea)),
    };
  });
  // Read before its notebook is: the notebook is there all the same, with nothing in it yet.
  const read = rows.find((r) => r.key === SPACE_NOTEBOOK);
  if (read) return { rows, notebook: read };
  const notebook: NoteRow = {
    space: s.id,
    spaceTitle: s.title,
    key: SPACE_NOTEBOOK,
    kind: "space",
    title: SPACE_NOTEBOOK_TITLE,
    area: null,
    firstLine: "",
    edited: null,
    idea: null,
    due: false,
  };
  if (!rows.some((r) => r.kind === "space")) rows.unshift(notebook);
  return { rows, notebook };
}

/**
 * A row by its Space and key, as the page shows it now (null when the note is not there, as for an idea with no note
 * yet).
 */
export function rowOf(
  spaces: readonly NotesSpace[],
  space: SpaceId,
  key: string,
  readLately: ReadLately,
): NoteRow | null {
  const s = spaces.find((x) => x.id === space);
  return s ? (rowsOf(s, readLately).rows.find((r) => r.key === key) ?? null) : null;
}

export interface SpaceNotes {
  readonly space: SpaceId;
  readonly title: string;
  readonly notebook: NoteRow;
  /** The ideas' notes under their areas, in the Space's order; `title` null for ideas in no area. */
  readonly areas: readonly { readonly title: string | null; readonly rows: readonly NoteRow[] }[];
  readonly removed: readonly NoteRow[];
  /** Ideas that have no note yet, in the Space's order: "Ideas without notes", each to start one. */
  readonly without: readonly { readonly idea: IdeaId; readonly title: string; readonly area: string | null }[];
  /** The notes listed: the notebook, the ideas' and the removed ones'. */
  readonly count: number;
}

export function bySpace(spaces: readonly NotesSpace[], filter: SpaceId | null, readLately: ReadLately): SpaceNotes[] {
  return spaces
    .filter((s) => filter === null || s.id === filter)
    .map((s) => {
      const { rows, notebook } = rowsOf(s, readLately);
      const byKey = new Map(rows.map((r) => [r.key, r]));
      const areas: { title: string | null; rows: NoteRow[] }[] = [];
      const without: { idea: IdeaId; title: string; area: string | null }[] = [];
      for (const area of s.state.areas) {
        const title = area.id === UNSORTED ? null : area.title;
        const listed: NoteRow[] = [];
        for (const idea of area.ideas) {
          const row = byKey.get(idea.id);
          if (row) listed.push(row);
          else without.push({ idea: idea.id, title: idea.title, area: title });
        }
        if (listed.length > 0) areas.push({ title, rows: listed });
      }
      const removed = rows.filter((r) => r.kind === "removed");
      return {
        space: s.id,
        title: s.title,
        notebook,
        areas,
        removed,
        without,
        count: 1 + areas.reduce((n, a) => n + a.rows.length, 0) + removed.length,
      };
    });
}

export const RECENT_BUCKETS = ["Today", "Yesterday", "Last 7 days", "Earlier"] as const;
type Bucket = (typeof RECENT_BUCKETS)[number];

const DAY = 86_400_000;

/**
 * Every note with a file, newest first, in day buckets (`utcOffset` in minutes, the learner's own); an empty bucket is
 * left out.
 */
export function recent(
  spaces: readonly NotesSpace[],
  filter: SpaceId | null,
  readLately: ReadLately,
  now: number,
  utcOffset: number,
): { readonly bucket: Bucket; readonly rows: readonly NoteRow[] }[] {
  const rows = spaces
    .filter((s) => filter === null || s.id === filter)
    .flatMap((s) => rowsOf(s, readLately).rows)
    .flatMap((row) => (row.edited === null ? [] : [{ row, edited: row.edited }]))
    .sort((a, b) => b.edited - a.edited);
  const today = Date.parse(`${dayOf(now, utcOffset)}T00:00:00Z`);
  const bucketOf = (at: number): Bucket => {
    const day = Date.parse(`${dayOf(at, utcOffset)}T00:00:00Z`);
    const ago = Math.round((today - day) / DAY);
    return ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : ago < 7 ? "Last 7 days" : "Earlier";
  };
  return RECENT_BUCKETS.map((bucket) => ({
    bucket,
    rows: rows.filter((r) => bucketOf(r.edited) === bucket).map((r) => r.row),
  })).filter((b) => b.rows.length > 0);
}

/**
 * A highlight as a note shows it: the words kept, the learner's line beside them, and where it was kept ("Lesson · card
 * 2").
 */
export interface Kept {
  readonly id: IdeaView["highlights"][number]["id"];
  readonly quote: string;
  readonly note: string | null;
  readonly from: string;
}

/**
 * An idea's highlights, in the order they were kept, each with the card of the lesson it was kept on (counted from 1).
 */
export function keptOf(idea: IdeaView): Kept[] {
  const lessons = [idea.lesson, ...idea.earlierLessons].filter((l) => l !== null);
  return idea.highlights.map((h) => {
    const at = lessons.find((l) => l.id === h.lesson)?.cards.findIndex((c) => c.card === h.card) ?? -1;
    return { id: h.id, quote: h.quote, note: h.note, from: at === -1 ? "Lesson" : `Lesson · card ${at + 1}` };
  });
}

/**
 * A Space's highlights for its notebook: by idea, in the Space's order, each idea with its area and whether it is due.
 */
export function spaceHighlights(
  s: NotesSpace,
  readLately: ReadLately,
): {
  readonly idea: IdeaId;
  readonly title: string;
  readonly area: string | null;
  readonly due: boolean;
  readonly kept: readonly Kept[];
}[] {
  return s.state.areas.flatMap((area) =>
    area.ideas
      .filter((i) => i.highlights.length > 0)
      .map((i) => ({
        idea: i.id,
        title: i.title,
        area: area.id === UNSORTED ? null : area.title,
        due: isDue(s, i.id, readLately),
        kept: keptOf(i),
      })),
  );
}

/** Whether an idea's words are covered now, whether or not it has a note (its highlights are its words too). */
export function isDue(s: NotesSpace, idea: IdeaId, readLately: ReadLately): boolean {
  const ready = s.learning.ideas.get(idea)?.points.some((p) => p.ready) ?? false;
  return dueCover({ kind: "idea", ready }, readLately(s.id, idea));
}

/** A piece of text and the ranges of it to mark. */
export interface Marked {
  readonly text: string;
  readonly marks: readonly (readonly [number, number])[];
}

export interface Found {
  readonly row: NoteRow;
  /** The idea has no note yet: found by its highlights alone (opening it offers to start one). */
  readonly noted: boolean;
  /** Lines of the note's text that hold a word typed, at most `LINES_PER_NOTE`. */
  readonly lines: readonly Marked[];
  /** The idea's highlights that hold a word typed. */
  readonly kept: readonly (Marked & { readonly id: Kept["id"] })[];
}

const LINES_PER_NOTE = 3;

/**
 * The notes that hold what was typed, grouped by note: every word typed is in the note's name, its text or its idea's
 * highlights, and one at least in its text or a highlight. Listed with the most matches first (ties in the list's
 * order), with the count "8 matches in 4 notes, 3 of them in highlights". Nothing typed finds nothing.
 */
export function findNotes(
  spaces: readonly NotesSpace[],
  query: string,
  filter: SpaceId | null,
  readLately: ReadLately,
): { readonly found: readonly Found[]; readonly summary: string } {
  const typed = words(query);
  if (typed.length === 0) return { found: [], summary: "" };
  const has = (text: string) => marksIn(text, typed).length > 0;
  const all = (texts: readonly string[]) => typed.every((w) => texts.some((t) => marksIn(t, [w]).length > 0));
  const out: { found: Found; n: number }[] = [];
  for (const s of spaces) {
    if (filter !== null && s.id !== filter) continue;
    const { rows } = rowsOf(s, readLately);
    const ideas = new Map<string, { idea: IdeaView; area: string | null }>(
      s.state.areas.flatMap((a) =>
        a.ideas.map((i) => [i.id, { idea: i, area: a.id === UNSORTED ? null : a.title }] as const),
      ),
    );
    const consider = (row: NoteRow, text: string, kept: readonly Kept[], noted: boolean) => {
      const body = bodyOf(text);
      const lines = body.split(/\r?\n/).filter((l) => l.trim() !== "" && has(l));
      const matchedKept = kept.filter((k) => has(k.quote));
      if (lines.length + matchedKept.length === 0 || !all([row.title, body, ...kept.map((k) => k.quote)])) return;
      const cut = (t: string): Marked => {
        const piece = snippet(t, typed);
        return { text: piece.text, marks: piece.bold };
      };
      out.push({
        found: {
          row,
          noted,
          lines: lines.slice(0, LINES_PER_NOTE).map(cut),
          kept: matchedKept.map((k) => ({ id: k.id, ...cut(k.quote) })),
        },
        n: lines.length + matchedKept.length,
      });
    };
    const cards = new Map(s.cards.map((c) => [c.key, c]));
    for (const row of rows) {
      const idea = row.idea ? ideas.get(row.idea)?.idea : undefined;
      consider(row, cards.get(row.key)?.text ?? "", idea ? keptOf(idea) : [], true);
    }
    // An idea with highlights and no note is found by them.
    for (const { idea, area } of ideas.values()) {
      if (cards.has(idea.id) || idea.highlights.length === 0) continue;
      const row: NoteRow = {
        space: s.id,
        spaceTitle: s.title,
        key: idea.id,
        kind: "idea",
        title: idea.title,
        area,
        firstLine: "",
        edited: null,
        idea: idea.id,
        due: isDue(s, idea.id, readLately),
      };
      consider(row, "", keptOf(idea), false);
    }
  }
  const found = out
    .map((o, i) => ({ ...o, i }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((o) => o.found);
  const matches = out.reduce((n, o) => n + o.n, 0);
  const inKept = found.reduce((n, f) => n + f.kept.length, 0);
  const summary =
    found.length === 0
      ? "No note holds that."
      : `${matches} ${matches === 1 ? "match" : "matches"} in ${found.length} ` +
        `${found.length === 1 ? "note" : "notes"}${inKept > 0 ? `, ${inKept} of them in highlights` : ""}`;
  return { found, summary };
}

/** Nothing written and nothing kept anywhere yet: the page says what notes are for and offers each Space's notebook. */
export const nothingYet = (spaces: readonly NotesSpace[]): boolean =>
  spaces.every(
    (s) =>
      s.cards.every((c) => bodyOf(c.text) === "") &&
      s.state.areas.every((a) => a.ideas.every((i) => i.highlights.length === 0)),
  );

/**
 * What the empty page says of a Space: how many ideas it has and how many have been studied ("14 ideas · 3 lessons
 * read").
 */
export function spaceSummary(s: NotesSpace): string {
  const ideas = s.state.areas.reduce((n, a) => n + a.ideas.length, 0);
  const read = [...s.learning.ideas.values()].filter((i) => i.level !== "new").length;
  return `${ideas} ${ideas === 1 ? "idea" : "ideas"} · ${read} ${read === 1 ? "lesson" : "lessons"} read`;
}

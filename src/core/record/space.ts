/**
 * One Space of the learning record: its state, and every way to change it.
 *
 * Edits are intent methods (`addIdea`, `moveKeyPoint`, `splitIdea`, ...) and
 * `set(id, change)` for a field, not a draft the caller edits. See record.ts
 * for why. Each runs in the record's queue: it reads what is on disk, works out
 * what to say from the Space as it is now (where a new sibling goes, which
 * key points a split carries), appends the events, and returns what it made.
 *
 * Hides: events, clocks, ids, positions and paths. A caller says "move this key
 * point into that idea, after this one" and gets back ids it can hold. What a
 * caller may rely on:
 * - an edit of a thing another device has deleted or moved away is harmless:
 *   replay repairs it (a delete wins, an edit of a gone idea is inert), so an
 *   edit never fails because of what another device did, and no method returns
 *   "conflict";
 * - a Space that is not live (deleted, archived, retired by a split or merge)
 *   or was made by a newer Jukpo, and every Space of a record made by one, is
 *   read-only: every edit, and every note started or written, throws
 *   `RecordError("read-only")` and writes nothing (its notes still read); one
 *   still waiting for its first event throws "not-found" (one rule for all:
 *   `writeRefusal`, context.ts), judged against the Space as the write reads
 *   it, so an archive that arrives meanwhile refuses it too;
 * - an edit has one of two outcomes: it throws, and nothing of it was written;
 *   or its events are written, and it answers. Nothing after the write makes it
 *   throw: a split's or merge's note copies follow it, and one that fails leaves
 *   what the notes read anyway (a split idea shows its source's note until it
 *   has its own; a merged one's note stays among the removed notes);
 * - `state()` is always the replay of everything on disk now (only what changed
 *   is read again), and is the same object until something changes;
 * - notes and generated content are written by the file rules of notes.ts and
 *   content.ts (written once, or only if unchanged since read), never rewritten.
 */
import { RecordError, writeRefusal, type Ctx } from "./context";
import { historyOf, type HistoryEntry } from "./history";
import { readEvents, spaceHome } from "./log";
import {
  lessonFolder,
  lessonMarkdown,
  overviewFolder,
  parseLesson,
  readContent,
  writeContent,
} from "../content/content";
import { isDraft, type Draft, type Event } from "./events";
import { placeIn, type Fold } from "./fold";
import { nth } from "./nth";
import { hasPrefix, withPrefix } from "./entity-id";
import { isObject, str } from "./schema";
import {
  newId,
  type AreaId,
  type CardId,
  type ChecklistId,
  type EventId,
  type Id,
  type IdeaId,
  type KeyPointId,
  type MustHaveId,
  type QuestionId,
  type SpaceId,
  type WrongId,
} from "../ids";
import type { Scope } from "./log";
import {
  copyNote,
  copyNotesToSplitSpace,
  ideaNotes,
  listNotes,
  mergeNotes,
  readNote,
  SPACE_NOTEBOOK,
  startNote,
  writeNote,
  type Note,
  type NoteCard,
  type NoteRef,
} from "../notes/notes";
import { learningOf } from "../learning";
import { validateFillQuestion } from "../learning/fill";
import { validateTapQuestion } from "../learning/taps";
import { dayOf } from "./calendar";
import { makeRoom, spread, type Pos } from "./positions";
import { fileOf, lessonId, type LessonId } from "./lesson-id";
import {
  belongsTo,
  ideaIn,
  lessonHomes,
  placeOf,
  UNSORTED,
  view,
  whole,
  type AreaView,
  type IdeaView,
  type LessonRef,
  type SpaceState,
} from "./replay";
import { areaNameTaken, ideaNameTaken, sameKey } from "./names";
import type { Hash } from "./sha256";
import type {
  AreaChange,
  AttemptInput,
  By,
  ChecklistChange,
  CheckInput,
  Grade,
  HighlightInput,
  IdeaChange,
  IdeaKind,
  KeyPointChange,
  LessonDraft,
  LessonRead,
  ModelRef,
  FillGap,
  MustHaveChange,
  NewQuestion,
  Placement,
  Question,
  ReportInput,
  SpaceChange,
  TapShape,
  WrongChange,
} from "../types";

/**
 * What a split or merge was worked out from: for each idea (its key points) or area (its ideas), exactly what it held;
 * and what the change keeps of each idea or area (its title, exactly, and its line), as it was then. Checked in the
 * record's queue, against the Space as it is on disk then; if anything differs (another device moved, added, deleted or
 * merged something, or the learner renamed what a part keeps the name of) nothing is written and the call throws
 * `RecordError("stale")`.
 */
interface Held {
  readonly expect?: Readonly<Record<string, readonly string[]>>;
  readonly keeps?: Readonly<Record<string, { readonly title: string; readonly afterThis: string }>>;
}

export interface SpaceHandle {
  readonly id: SpaceId;
  /** The Space as it is on disk now. */
  state(): Promise<SpaceState>;
  /** What happened to the Space, as lines a person reads (history.ts), oldest first. */
  history(): Promise<HistoryEntry[]>;

  /**
   * Changes one thing, named by its id; what may change depends on what it is.
   * An idea's change also carries the learner's acts on it (opened, mastered, a
   * take, a size, a card read). Throws `not-found` for an id that is not in this
   * Space; for one that was deleted elsewhere it does nothing harmful. With
   * `unique`, an area or idea is renamed only to a name no other one has now
   * (names.ts), checked inside the record's queue; else this throws `taken`.
   */
  set(space: SpaceId, change: SpaceChange): Promise<void>;
  set(area: AreaId, change: AreaChange, opts?: { unique?: boolean }): Promise<void>;
  set(idea: IdeaId, change: IdeaChange, opts?: { unique?: boolean }): Promise<void>;
  set(keyPoint: KeyPointId, change: KeyPointChange): Promise<void>;
  set(mustHave: MustHaveId, change: MustHaveChange): Promise<void>;
  set(wrong: WrongId, change: WrongChange): Promise<void>;
  set(item: ChecklistId, change: ChecklistChange): Promise<void>;
  /**
   * Deletes an area, idea, key point, must-have, wrong answer or checklist item (and, for an area or idea, what was
   * merged into it). A delete is final.
   */
  remove(id: AreaId | IdeaId | KeyPointId | MustHaveId | WrongId | ChecklistId): Promise<void>;

  /**
   * Adds an area. With `unique`, throws `taken`, and writes nothing, if the Space has an area of that name now
   * (names.ts, inside the record's queue).
   */
  addArea(
    area: { title: string; afterThis?: string; by?: By; at?: Placement },
    opts?: { unique?: boolean },
  ): Promise<AreaId>;
  /**
   * Adds areas, in order after the last, as one change: all or none. With `ifEmpty` the Space must have no areas *now*,
   * inside the record's queue, else nothing is written and this answers null (another window or device gave it areas
   * first). `contexts` (the settings the question bank draws on) are saved in the same change.
   */
  addAreas(
    areas: { title: string; afterThis?: string; by?: By }[],
    opts?: { ifEmpty?: boolean; contexts?: readonly string[] },
  ): Promise<AreaId[] | null>;
  addIdea(
    area: AreaId,
    idea: { title: string; kind: IdeaKind; afterThis?: string; sampleQuestion?: string; by?: By; at?: Placement },
  ): Promise<IdeaId>;
  /**
   * Adds drafted ideas to an area, with their key points and what they build on (titles of earlier ideas in this list
   * or ideas the Space has; a title that names nothing is left out), as one change: all of it is written or none of it.
   * With `ifEmpty` the area must have no ideas *now*, inside the record's queue, else nothing is written and this
   * answers null (another device, or another window, opened it first). Otherwise answers the ideas' ids, in order.
   * `backlinks` (titles: an idea the Space already has, and one of these new ideas) make the existing idea build on the
   * new one, in the same change; one whose titles name nothing is left out, and the existing idea is otherwise
   * untouched. The area must be live *now* (not removed, split or merged away meanwhile), else this throws `not-found`.
   * With `unique` nothing is written, and this throws `taken`, if the Space already has an idea of one of these titles
   * (names.ts), checked inside the record's queue. `areaTitle` renames the area in the same change (before its ideas),
   * unless another area has that name now (then the area keeps its own): an added area taking the name its draft
   * tidied.
   */
  addIdeas(
    area: AreaId,
    ideas: NewIdea[],
    opts?: {
      ifEmpty?: boolean;
      unique?: boolean;
      backlinks?: readonly { from: string; to: string }[];
      areaTitle?: string;
    },
  ): Promise<IdeaId[] | null>;
  addKeyPoint(idea: IdeaId, text: string, opts?: { by?: By; at?: Placement }): Promise<KeyPointId>;
  /** Adds a must-have, a wrong answer or a checklist item after the last. */
  addMustHave(keyPoint: KeyPointId, text: string): Promise<MustHaveId>;
  addWrong(keyPoint: KeyPointId, wrong: { text: string; why: string }): Promise<WrongId>;
  addChecklistItem(idea: IdeaId, text: string): Promise<ChecklistId>;
  setBuildsOn(idea: IdeaId, on: IdeaId, value?: boolean): Promise<void>;

  moveArea(area: AreaId, at: Placement): Promise<void>;
  moveIdea(idea: IdeaId, area: AreaId, at?: Placement): Promise<void>;
  moveKeyPoint(keyPoint: KeyPointId, idea: IdeaId, at?: Placement): Promise<void>;
  /**
   * Splits an area into new ones, each taking the listed ideas (in that order); ideas not listed follow the first new
   * area.
   */
  splitArea(
    area: AreaId,
    parts: { title: string; afterThis?: string; ideas: IdeaId[] }[],
    opts?: Held,
  ): Promise<AreaId[]>;
  /** Merges areas into `into`: their ideas follow it, after its own. `into` among `from` is left out. */
  mergeAreas(from: AreaId[], into: AreaId): Promise<void>;
  /**
   * Splits an idea into new ones, each taking the listed key points; the source's note is copied to each. Others follow
   * the first.
   */
  splitIdea(
    idea: IdeaId,
    parts: { title: string; kind?: IdeaKind; afterThis?: string; keyPoints: KeyPointId[] }[],
    opts?: Held,
  ): Promise<IdeaId[]>;
  /**
   * Merges ideas into `into`: their key points follow it, after its own, and their notes are appended to its note.
   * `into` among `from` is left out.
   */
  mergeIdeas(from: IdeaId[], into: IdeaId, opts?: Held): Promise<void>;

  /** Writes the lesson's file once under its hash, then says so; returns the lesson. */
  setLesson(idea: IdeaId, lesson: LessonDraft): Promise<LessonId>;
  /**
   * The idea's lesson: the newest whose file is here, with whether a newer one is still syncing. Null if there is none.
   */
  lesson(idea: IdeaId): Promise<LessonRead | null>;
  /**
   * Writes the big picture once under its hash and says so. With `ifMissing` nothing is written, and this answers null,
   * if the Space already has one (checked inside the record's queue, so two windows write one).
   */
  setOverview(markdown: string, by: ModelRef, opts?: { ifMissing?: boolean }): Promise<Hash | null>;
  overview(): Promise<string | null>;
  addQuestion(question: NewQuestion, by: ModelRef): Promise<QuestionId>;
  retireQuestion(question: QuestionId, why: "spent" | "disputed" | "reported" | "flagged"): Promise<void>;

  /**
   * Writes a lesson with everything written beside it, as one change: all of it or none. The lesson's file first, then,
   * in one append, `lesson.set`; the must-haves and wrong answers of each key point named in `criteria`; the checklist
   * (an item already there with the same words stays, with its tick); the questions. The criteria and questions are
   * written with the lesson's hash, so they are active only while the idea shows this lesson: a regeneration deletes
   * and retires nothing, and two devices writing a lesson each show one lesson's set, never both. Cards and wrong
   * answers are named by their place in the lists given, and get their ids here. With `expect` (the lesson the idea has
   * now, or null for none) it writes nothing and answers null if the idea's lesson is not that one any more: two
   * windows preparing one idea write one lesson. Otherwise answers the lesson.
   */
  setTeaching(idea: IdeaId, teaching: Teaching, opts?: { expect?: LessonId | null }): Promise<LessonId | null>;
  /**
   * Adds questions (a refill) as one change, for `lesson` of the idea: `cards` are its cards in order, which a
   * question's card numbers index; a wrong answer is the key point's n-th as listed in `state()`.
   */
  addQuestions(
    questions: readonly TeachingQuestion[],
    lesson: { lesson: LessonId; cards: readonly CardId[] },
    by: ModelRef,
  ): Promise<QuestionId[]>;

  recordAttempt(attempt: AttemptInput): Promise<EventId>;
  addGrade(attempt: EventId, grade: Grade): Promise<void>;
  dispute(attempt: EventId, keyPoint?: KeyPointId): Promise<void>;
  report(report: ReportInput): Promise<void>;
  /**
   * Says the independent check of the idea's lesson came out so; a failed one (`ok: false`) freezes the idea until a
   * new lesson.
   */
  recordCheck(check: CheckInput): Promise<void>;
  highlight(highlight: HighlightInput): Promise<EventId>;
  unhighlight(highlight: EventId): Promise<void>;
  /**
   * Sets what is written beside a highlight of this Space (`""`: nothing). Words the same as those beside it now write
   * nothing, decided in the same step as the write, so two saves racing cannot lose an edit. Refuses (`not-found`) a
   * highlight taken off.
   */
  margin(highlight: EventId, note: string): Promise<void>;

  /** A note as it is on disk, with what to hand back to write it. */
  readNote(ref: NoteRef): Promise<Note>;
  /** Makes the note's file, titled, if there is none; returns it. */
  startNote(ref: NoteRef): Promise<Note>;
  /** Writes the note if the file is still `read`; false if it changed meanwhile (nothing is written). */
  writeNote(ref: NoteRef, text: string, read: Note): Promise<boolean>;
  /** Ideas that have a note but are no longer in the Space, for "Notes from removed ideas". */
  removedNotes(): Promise<{ idea: IdeaId; title: string }[]>;
  /**
   * Every note of the Space, as the notes panel lists them: the notebook, each idea's in order, then the removed ones
   * (notes.ts).
   */
  notes(): Promise<NoteCard[]>;
}

/** A wrong answer of a key point, named by its place among that key point's (the n-th, counting from 0). */
export interface WrongRef {
  readonly keyPoint: KeyPointId;
  readonly index: number;
}
interface TeachingBase {
  readonly keyPoints: readonly KeyPointId[];
  readonly type: Question["type"];
  readonly context?: string;
  readonly frame?: Question["frame"];
  /** `card` is the number of a lesson card (from 0). */
  readonly taughtBy: { readonly card?: number; readonly sentence: string };
  /** Set when it is that card's one-tap check. */
  readonly card?: number;
}
/**
 * A question before it has ids: its cards and wrong answers are named by place, and a tap question's key is the indexes
 * of its right options.
 */
export type TeachingQuestion =
  | (TeachingBase & {
      readonly form: "tap";
      readonly shape: TapShape;
      readonly prompt: string;
      readonly options: readonly {
        readonly text: string;
        readonly wrong?: WrongRef;
        readonly feedback?: string;
        readonly side?: "left" | "right";
      }[];
      readonly key: readonly number[];
      readonly diagram?: string;
      readonly reason?: string;
    })
  | (TeachingBase & {
      readonly form: "typed";
      readonly prompt: string;
      readonly reference: string;
      readonly language?: string;
    })
  | (TeachingBase & { readonly form: "fill"; readonly prompt: string; readonly gaps: FillGap[] });

/** Questions as one model wrote them: each is recorded with `by` as its author. */
export interface AuthoredQuestions {
  readonly questions: readonly TeachingQuestion[];
  readonly by: ModelRef;
}

/** What a lesson is written with (see `setTeaching`). */
export interface Teaching {
  /** The lesson's cards, each with the key points it teaches; `by` is the model that wrote the lesson. */
  readonly lesson: LessonDraft;
  readonly criteria: readonly {
    readonly keyPoint: KeyPointId;
    readonly mustHaves: readonly string[];
    readonly wrongs: readonly { readonly text: string; readonly why: string }[];
  }[];
  readonly checklist: readonly string[];
  /** The questions, in batches by the model that wrote them. */
  readonly questions: readonly AuthoredQuestions[];
  /** The reports of the learner this lesson was written to answer (replay stops offering those to a rewrite). */
  readonly told?: readonly EventId[];
}

/** An idea as a draft makes it: its key points and what it builds on come with it. */
export interface NewIdea {
  title: string;
  kind: IdeaKind;
  afterThis?: string;
  /** One question that tests the idea, kept with it. */
  sampleQuestion?: string;
  keyPoints: readonly string[];
  /** Titles of ideas this one builds on. */
  buildsOn?: readonly string[];
  by?: By;
  /**
   * Who wrote the key points, when not who named the idea (an idea the learner adds, whose key points a model drafts).
   */
  keyPointsBy?: By;
}

interface Plan<T> {
  drafts: Draft[];
  result: T | ((events: Event[]) => T);
  /**
   * What follows the write (a split's or merge's notes). It cannot undo the change, so its failure is not the change's
   * (see the module's opening comment).
   */
  after?: () => Promise<void>;
}

/** A draft gathered from a change a caller typed loosely: it must have the fields its kind declares. */
const checked = (draft: { kind: string; [field: string]: unknown }): Draft => {
  if (!isDraft(draft)) throw new RecordError("invalid", `The change to ${draft.kind} is not of the shape it needs`);
  return draft;
};

const isFromEvents = <T>(result: T | ((events: Event[]) => T)): result is (events: Event[]) => T =>
  typeof result === "function";

const posOf = (fold: Fold, id: string): Pos | null => fold.entities.get(id)?.get("place", placeIn)?.pos ?? null;

/** A sibling moved to make room, and where to. */
interface Moved {
  readonly id: string;
  readonly pos: Pos;
}

/**
 * Room for `count` new siblings at `index` among `order` (their ids, as the Space shows them): their positions, and the
 * siblings tied across that gap that must move to make it (`makeRoom`). Every sibling the Space shows has a place.
 */
function room(fold: Fold, order: readonly string[], index: number, count = 1): { slots: Pos[]; moves: Moved[] } {
  const { slots, moves } = makeRoom(
    order.map((x) => posOf(fold, x) ?? ""),
    index,
    count,
  );
  return { slots, moves: moves.map((m) => ({ id: nth(order, m.index), pos: m.pos })) };
}

/**
 * Where a new or moved sibling goes among `order` (`skip` is left out, for a move), and the siblings that move to make
 * room.
 */
function placeAmong(
  fold: Fold,
  order: readonly string[],
  at: Placement | undefined,
  skip?: string,
): { pos: Pos; moves: Moved[] } {
  const ids = order.filter((id) => id !== skip);
  const before = typeof at === "object" ? ids.indexOf(at.after) : -1;
  const { slots, moves } = room(fold, ids, at === "first" ? 0 : before >= 0 ? before + 1 : ids.length);
  return { pos: nth(slots, 0), moves };
}

/** `count` positions after the last of `order`, one after another: nothing ties past the end, so nothing moves. */
function after(fold: Fold, order: readonly string[], count: number): Pos[] {
  return room(fold, order, order.length, count).slots;
}

const ideasOf = (state: SpaceState): IdeaView[] => state.areas.flatMap((a) => a.ideas);
const findArea = (state: SpaceState, area: AreaId): AreaView | undefined => state.areas.find((a) => a.id === area);
const findKeyPoint = (state: SpaceState, kp: KeyPointId) =>
  ideasOf(state)
    .flatMap((i) => i.keyPoints)
    .find((k) => k.id === kp);

type Mk = <P extends string>(prefix: P) => Id<P>;

/**
 * A question with its ids. `cards` are the lesson's cards in order; `wrongOf` finds the id of a named wrong answer (a
 * name that finds none leaves the option with no misconception). A tap question's key is its right options' ids, in the
 * order given.
 */
function makeQuestion(
  mk: Mk,
  q: TeachingQuestion,
  cards: readonly CardId[],
  wrongOf: (ref: WrongRef) => WrongId | undefined,
): Question {
  const card = (n: number | undefined): CardId | undefined => (n === undefined ? undefined : cards[n]);
  const taughtCard = card(q.taughtBy.card);
  const own = card(q.card);
  const base = {
    id: mk("q"),
    keyPoints: [...q.keyPoints],
    type: q.type,
    ...(q.context !== undefined ? { context: q.context } : {}),
    ...(q.frame !== undefined ? { frame: q.frame } : {}),
    taughtBy: { ...(taughtCard ? { card: taughtCard } : {}), sentence: q.taughtBy.sentence },
    ...(own ? { card: own } : {}),
  };
  if (q.form === "typed")
    return {
      ...base,
      form: "typed",
      prompt: q.prompt,
      reference: q.reference,
      ...(q.language !== undefined ? { language: q.language } : {}),
    };
  if (q.form === "fill") {
    const problem = validateFillQuestion(q);
    if (problem !== null) throw new RecordError("invalid", problem);
    return { ...base, form: "fill", prompt: q.prompt, gaps: q.gaps };
  }
  const options = q.options.map((o) => {
    const misconception = o.wrong ? wrongOf(o.wrong) : undefined;
    return {
      id: mk("o"),
      text: o.text,
      ...(misconception ? { misconception } : {}),
      ...(o.feedback !== undefined ? { feedback: o.feedback } : {}),
      ...(o.side ? { side: o.side } : {}),
    };
  });
  const tap = {
    ...base,
    form: "tap" as const,
    shape: q.shape,
    prompt: q.prompt,
    options,
    key: q.key.flatMap((i) => (options[i] ? [options[i].id] : [])),
    ...(q.diagram !== undefined ? { diagram: q.diagram } : {}),
    ...(q.reason !== undefined ? { reason: q.reason } : {}),
  };
  // A tap question whose key does not fit its shape cannot be answered: nothing of the change is written.
  const problem = validateTapQuestion(tap);
  if (problem !== null) throw new RecordError("invalid", problem);
  return tap;
}

/**
 * A Space's handle, and for the record's own reading (record.ts) the Space as its fold holds it now, nothing read from
 * disk: `held()` is called only in the record's queue, so it never sees half an operation.
 */
export interface OpenSpace {
  readonly handle: SpaceHandle;
  held(): SpaceState;
  /**
   * `handle.notes()` against `held()`, its source's and siblings' scopes brought up to date by `refresh` (the reading's
   * rule).
   */
  heldNotes(refresh: (other: Scope) => Promise<unknown>): Promise<NoteCard[]>;
}

export function openSpace(ctx: Ctx, id: SpaceId, rules: Parameters<typeof view>[2]): OpenSpace {
  const scope = (): Scope => ctx.scope(id);
  const mk = <P extends string>(prefix: P): Id<P> => newId(prefix, ctx.port.random);
  let cache: { version: number; state: SpaceState } | null = null;

  const current = (): SpaceState => {
    const s = scope();
    if (!cache || cache.version !== s.fold.version) cache = { version: s.fold.version, state: view(s.fold, id, rules) };
    return cache.state;
  };

  /** Reads what is on disk now, then runs `job` with the Space and its fold, in the record's queue. */
  const read = <T>(job: (state: SpaceState, fold: Fold) => Promise<T> | T): Promise<T> =>
    ctx.serial(async () => {
      await scope().refresh();
      return job(current(), scope().fold);
    });

  /** Like `read`, but the Space must be writable (`writeRefusal`): a write of its notes. */
  const write = <T>(job: (state: SpaceState, fold: Fold) => Promise<T> | T): Promise<T> =>
    read((state, fold) => {
      const refused = writeRefusal(ctx.frozen, state);
      if (refused) throw refused;
      return job(state, fold);
    });

  /**
   * The one way a Space's events are written. `plan` works out what to append from the Space as the append reads it,
   * just before the write (`Scope.append`), once it is writable (`writeRefusal`, asked here for every change, so no
   * edit can be written into a Space another device archived meanwhile); it says what to return (a value, or a function
   * of the events as written) and what to do once they are written (notes follow a split or a merge).
   */
  const change = <T>(plan: (state: SpaceState, fold: Fold) => Plan<T> | Promise<Plan<T>>): Promise<T> =>
    ctx.serial(async () => {
      let planned!: Plan<T>;
      const events = await scope().append(() => {
        const state = current();
        const refused = writeRefusal(ctx.frozen, state);
        if (refused) throw refused;
        const made = plan(state, scope().fold);
        // A plan that waits (a file written first) stays one: the append reads again after it (`Scope.append`).
        if (made instanceof Promise) return made.then((p) => (planned = p).drafts);
        return (planned = made).drafts;
      });
      // Written: what follows cannot unwrite it, and what the notes show does not depend on it (the module's opening
      // comment).
      await planned.after?.().catch(() => undefined);
      return isFromEvents(planned.result) ? planned.result(events) : planned.result;
    });

  /**
   * Throws unless every one of `ids` is a thing of this Space now (a deleted one still is; one of a sibling in the
   * lineage, or never seen, is not).
   */
  const need = (fold: Fold, ...ids: string[]) => {
    for (const x of ids) if (!belongsTo(fold, id, x)) throw new RecordError("not-found", `${x} is not in this Space`);
  };
  /**
   * Throws unless `event` is an attempt or highlight of this Space: an attempt belongs if any of its key points does
   * (evidence shows by key point).
   */
  const needEvent = (fold: Fold, event: EventId, kind: "attempt" | "highlight") => {
    const owned =
      kind === "attempt"
        ? (fold.attempts.get(event)?.keyPoints ?? []).some((k) => belongsTo(fold, id, k))
        : belongsTo(fold, id, fold.highlights.get(event)?.idea ?? "");
    if (!owned) throw new RecordError("not-found", `${event} is not in this Space`);
  };
  /**
   * The events that write drafted ideas into areas (each area's ideas after its own), with their key points and what
   * they build on, and the ids made, in order.
   */
  const ideaDrafts = (
    state: SpaceState,
    fold: Fold,
    targets: { area: AreaId; ideas: readonly NewIdea[] }[],
    backlinks: readonly { from: string; to: string }[],
  ) => {
    const all = targets.flatMap((t) => t.ideas);
    const ids = all.map(() => mk("i"));
    const byTitle = new Map<string, IdeaId>(ideasOf(state).map((i) => [i.title, i.id]));
    // The Space's own ideas, before the new ones are added to the map: a backlink's `from` must be one of these.
    const had = new Map(byTitle);
    const drafts: Draft[] = [];
    let n = 0;
    for (const { area, ideas } of targets) {
      const places = after(fold, ideaOrder(state, area), ideas.length);
      ideas.forEach((idea, at) => {
        const by = idea.by ?? "learner";
        const me = nth(ids, n);
        drafts.push({
          kind: "idea.create",
          idea: me,
          area,
          space: id,
          pos: nth(places, at),
          title: idea.title,
          ideaKind: idea.kind,
          afterThis: idea.afterThis ?? "",
          ...(idea.sampleQuestion ? { sampleQuestion: idea.sampleQuestion } : {}),
          by,
        });
        const slots = spread(idea.keyPoints.length);
        idea.keyPoints.forEach((text, k) =>
          drafts.push({
            kind: "keyPoint.create",
            keyPoint: mk("k"),
            idea: me,
            pos: nth(slots, k),
            text,
            by: idea.keyPointsBy ?? by,
          }),
        );
        byTitle.set(idea.title, me);
        for (const on of idea.buildsOn ?? []) {
          const target = byTitle.get(on);
          if (target && target !== me) drafts.push({ kind: "buildsOn.set", idea: me, on: target, value: true });
        }
        n++;
      });
    }
    for (const { from, to } of backlinks) {
      const existing = had.get(from);
      const added = all.findIndex((i) => i.title === to);
      if (existing && added >= 0)
        drafts.push({ kind: "buildsOn.set", idea: existing, on: nth(ids, added), value: true });
    }
    return { drafts, ids };
  };
  const emit = (ids: string[], drafts: (fold: Fold, state: SpaceState) => Draft[]) =>
    change((state, fold) => {
      need(fold, ...ids);
      return { drafts: drafts(fold, state), result: undefined };
    });
  /** Throws `taken`, in its words, for a name the Space has (names.ts). */
  const free = (taken: string | null) => {
    if (taken !== null) throw new RecordError("taken", taken);
  };
  /**
   * Throws `stale` unless every idea and area named in `opts` is live, holds exactly the listed key points or ideas,
   * and has the title and line it keeps.
   */
  const holds = (state: SpaceState, opts: Held | undefined) => {
    const find = (container: string) =>
      hasPrefix("i", container)
        ? ideaIn(state, container)
        : hasPrefix("a", container)
          ? findArea(state, container)
          : undefined;
    const stale = (container: string) =>
      new RecordError("stale", `${container} is not what the change was worked out from`);
    for (const [container, items] of Object.entries(opts?.expect ?? {})) {
      const found = find(container);
      const contents: readonly { id: string }[] | null = found
        ? "keyPoints" in found
          ? found.keyPoints
          : found.ideas
        : null;
      const now = contents?.map((x) => x.id) ?? null;
      if (!now || now.length !== items.length || !items.every((x) => now.includes(x))) throw stale(container);
    }
    for (const [container, kept] of Object.entries(opts?.keeps ?? {})) {
      const found = find(container);
      if (!found || found.title !== kept.title || found.afterThis !== kept.afterThis) throw stale(container);
    }
  };
  const areaOrder = (state: SpaceState) => state.areas.filter((a) => a.id !== UNSORTED).map((a) => a.id);
  const ideaOrder = (state: SpaceState, area: AreaId) => findArea(state, area)?.ideas.map((i) => i.id) ?? [];
  const keyPointOrder = (state: SpaceState, idea: IdeaId) => ideaIn(state, idea)?.keyPoints.map((k) => k.id) ?? [];
  /**
   * The events that move the siblings `room` made way for: areas of this Space, ideas in `area`, key points in `idea`.
   */
  const placeAreas = (moves: readonly Moved[]): Draft[] =>
    moves.map((m) => ({ kind: "area.place", area: withPrefix("a", m.id), space: id, pos: m.pos }));
  const placeIdeas = (area: AreaId, moves: readonly Moved[]): Draft[] =>
    moves.map((m) => ({ kind: "idea.place", idea: withPrefix("i", m.id), area, space: id, pos: m.pos }));
  const placeKeyPoints = (idea: IdeaId, moves: readonly Moved[]): Draft[] =>
    moves.map((m) => ({ kind: "keyPoint.place", keyPoint: withPrefix("k", m.id), idea, pos: m.pos }));

  const pick = (from: Record<string, unknown>, keys: readonly string[]) =>
    Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
  const setThing = (target: string, c: Record<string, unknown>, unique: boolean): Promise<void> => {
    if (hasPrefix("s", target)) {
      if (target !== id) return Promise.reject(new RecordError("not-found", `${target} is not this Space`));
      return emit([], () => [
        checked({ kind: "space.set", space: id, set: pick(c, ["title", "kind", "icon", "colour", "contexts"]) }),
      ]);
    }
    if (hasPrefix("a", target)) {
      return emit([target], (_fold, state) => {
        if (unique && typeof c["title"] === "string") free(areaNameTaken(state, c["title"], target));
        return [checked({ kind: "area.set", area: target, set: pick(c, ["title", "afterThis"]) })];
      });
    }
    if (hasPrefix("i", target)) {
      return emit([target], (_fold, state) => {
        if (unique && typeof c["title"] === "string") free(ideaNameTaken(state, c["title"], target));
        const drafts: Draft[] = [];
        const own = pick(c, ["title", "kind", "afterThis", "sampleQuestion"]);
        if (Object.keys(own).length > 0) drafts.push(checked({ kind: "idea.set", idea: target, set: own }));
        if (c["opened"] === true) drafts.push({ kind: "open", idea: target });
        if (typeof c["mastered"] === "boolean") drafts.push({ kind: "mastered", idea: target, on: c["mastered"] });
        if (typeof c["take"] === "string") drafts.push({ kind: "take", idea: target, text: c["take"] });
        if (c["size"] === "tooBig" || c["size"] === "tooSmall")
          drafts.push({ kind: "size", idea: target, says: c["size"] });
        const progress = c["progress"];
        if (isObject(progress))
          drafts.push(checked({ kind: "read", idea: target, lesson: progress["lesson"], card: progress["card"] }));
        return drafts;
      });
    }
    if (hasPrefix("k", target))
      return emit([target], () => [{ kind: "keyPoint.set", keyPoint: target, text: String(c["text"]) }]);
    if (hasPrefix("m", target))
      return emit([target], () => [{ kind: "mustHave.set", mustHave: target, text: String(c["text"]) }]);
    if (hasPrefix("w", target))
      return emit([target], () => [checked({ kind: "wrong.set", wrong: target, set: pick(c, ["text", "why"]) })]);
    if (hasPrefix("x", target)) return emit([target], () => [{ kind: "tick", item: target, on: c["ticked"] === true }]);
    return Promise.reject(new RecordError("invalid", `${target} cannot be changed`));
  };

  const homes = () => scope().homes;
  const home = spaceHome(id);

  /**
   * A Space made by a Space split holds the notes of what the split gave it: each live idea's note, the notebook, and
   * (in the first of the new Spaces, by id) the notes of removed ideas. They are copied when the split is written and
   * again, only where missing, whenever this Space's notes are read, so a copy that was cut short, or a device that had
   * not seen the split, loses nothing.
   */
  const catchUpSplitNotes = async (
    state: SpaceState,
    fold: Fold,
    refresh: (other: Scope) => Promise<unknown> = (other) => other.refresh(),
  ): Promise<void> => {
    if (state.status !== "live" || state.readOnly || ctx.frozen) return;
    const source = [...fold.splitInto].find(([, into]) => into.has(id))?.[0];
    if (!source) return;
    const siblings = [...(fold.splitInto.get(source) ?? [])].sort();
    const mine = new Set<string>(ideasOf(state).map((i) => i.id));
    const elsewhere = new Set<string>();
    for (const sibling of siblings) {
      if (sibling === id) continue;
      await refresh(ctx.scope(sibling));
      // `whole`: an archived sibling's ideas are hidden, not removed, and their notes are its own once it is
      // unarchived.
      for (const i of ideasOf(whole(ctx.scope(sibling).fold, sibling, rules))) elsewhere.add(i.id);
    }
    await refresh(ctx.scope(source));
    const origin = view(ctx.scope(source).fold, source, rules);
    const firstOfSiblings = siblings[0] === id;
    const wanted = (await ideaNotes(ctx.port, spaceHome(source))).filter(
      (idea) => mine.has(idea) || (firstOfSiblings && !elsewhere.has(idea)),
    );
    const created = state.created ?? ctx.port.clock.now();
    await copyNotesToSplitSpace(
      ctx.port,
      { home: spaceHome(source), title: origin.title },
      { home, title: state.title },
      wanted,
      dayOf(created, ctx.port.clock.utcOffset(created)),
    );
  };

  /** The idea this one was split from, whose note it shows until it has its own. */
  const originId = (origin: string | null | undefined): IdeaId | null => (origin ? withPrefix("i", origin) : null);
  const originOf = (fold: Fold, idea: IdeaId): IdeaId | null => originId(fold.entities.get(idea)?.origin);

  /**
   * Every note of the Space, against `state` and `fold`; in the queue. `refresh` is how its source's and siblings'
   * scopes are brought up to date.
   */
  const notesOf = async (
    state: SpaceState,
    fold: Fold,
    refresh?: (other: Scope) => Promise<unknown>,
  ): Promise<NoteCard[]> => {
    await catchUpSplitNotes(state, fold, refresh);
    const learning = learningOf(state, rules, ctx.port.clock.now());
    const ideas = state.areas.flatMap((area) =>
      area.ideas.map((i) => ({
        id: i.id,
        title: i.title,
        area: area.id === UNSORTED ? null : area.title,
        origin: originOf(fold, i.id),
        ready: learning.ideas.get(i.id)?.points.some((p) => p.ready) ?? false,
      })),
    );
    const live = new Set(ideas.map((i) => i.id));
    const removed = (await ideaNotes(ctx.port, home))
      .filter((i) => !live.has(i))
      .map((idea) => ({ idea, title: fold.entities.get(idea)?.get("title", str) ?? "" }));
    return listNotes(ctx.port, home, state, ideas, removed);
  };

  const handle: SpaceHandle = {
    id,
    state: () => read((state) => state),
    // An answer's idea is offered to open only while this Space is live and holds it.
    history: () =>
      read(async (state) => {
        const live = new Set<string>(state.status === "live" ? ideasOf(state).map((i) => i.id) : []);
        return historyOf(await readEvents(ctx.port, homes()), { space: id, opens: (idea) => live.has(idea) });
      }),

    set: (target: string, changes: object, { unique = false }: { unique?: boolean } = {}) =>
      setThing(target, { ...changes }, unique),
    remove: (target) => {
      const deletion = (x: string): Draft | null =>
        hasPrefix("a", x)
          ? { kind: "area.delete", area: x }
          : hasPrefix("i", x)
            ? { kind: "idea.delete", idea: x }
            : hasPrefix("k", x)
              ? { kind: "keyPoint.delete", keyPoint: x }
              : hasPrefix("m", x)
                ? { kind: "mustHave.delete", mustHave: x }
                : hasPrefix("w", x)
                  ? { kind: "wrong.delete", wrong: x }
                  : hasPrefix("x", x)
                    ? { kind: "checklist.delete", item: x }
                    : null;
      if (deletion(target) === null) return Promise.reject(new RecordError("invalid", `${target} cannot be removed`));
      // Deleting what others were merged into deletes them too, so that a merge target deleted later does not bring
      // them back.
      return emit([target], (fold) =>
        [target, ...(hasPrefix("a", target) || hasPrefix("i", target) ? fold.mergedInto(target) : [])].flatMap(
          (x) => deletion(x) ?? [],
        ),
      );
    },
    unhighlight: (highlight) =>
      change((_state, fold) => {
        needEvent(fold, highlight, "highlight");
        return { drafts: [{ kind: "unhighlight", highlight }], result: undefined };
      }),
    margin: (highlight, note) =>
      change((_state, fold) => {
        needEvent(fold, highlight, "highlight");
        if (fold.unhighlighted.has(highlight)) throw new RecordError("not-found", `${highlight} was taken off`);
        const now = fold.margins.get(highlight)?.note ?? fold.highlights.get(highlight)?.note ?? "";
        return { drafts: now === note ? [] : [{ kind: "margin", highlight, note }], result: undefined };
      }),

    addArea: ({ title, afterThis = "", by = "learner", at }, { unique = false } = {}) => {
      const area = mk("a");
      return change((state, fold) => {
        if (unique) free(areaNameTaken(state, title));
        const { pos, moves } = placeAmong(fold, areaOrder(state), at);
        return {
          drafts: [{ kind: "area.create", area, space: id, pos, title, afterThis, by }, ...placeAreas(moves)],
          result: area,
        };
      });
    },
    moveArea: (area, at) =>
      change((state, fold) => {
        need(fold, area);
        const { pos, moves } = placeAmong(fold, areaOrder(state), at, area);
        return { drafts: [{ kind: "area.place", area, space: id, pos }, ...placeAreas(moves)], result: undefined };
      }),
    splitArea: (area, parts, opts) => {
      const areas = parts.map(() => mk("a"));
      return change((state, fold) => {
        holds(state, opts);
        need(fold, area, ...parts.flatMap((p) => p.ideas));
        // The new areas take the old one's place, in order: after it, before its next sibling.
        const here = areaOrder(state);
        const { slots, moves } = room(fold, here, here.indexOf(area) + 1, parts.length);
        return {
          drafts: [
            {
              kind: "area.split",
              from: area,
              into: parts.map((part, i) => ({
                area: nth(areas, i),
                pos: nth(slots, i),
                title: part.title,
                afterThis: part.afterThis ?? "",
                ideas: part.ideas.map((idea, j) => ({ idea, pos: nth(spread(part.ideas.length), j) })),
              })),
            },
            ...placeAreas(moves),
          ],
          result: areas,
        };
      });
    },
    mergeAreas: (from, into) =>
      change((state, fold) => {
        need(fold, into, ...from);
        const order = [...ideaOrder(state, into)];
        const moving = from.filter((a) => a !== into).flatMap((a) => ideaOrder(state, a));
        const pos = after(fold, order, moving.length);
        return {
          drafts: [
            {
              kind: "area.merge",
              from: from.filter((a) => a !== into),
              into,
              ideas: moving.map((idea, i) => ({ idea, pos: nth(pos, i) })),
            },
          ],
          result: undefined,
        };
      }),

    addIdea: (area, { title, kind, afterThis = "", sampleQuestion, by = "learner", at }) => {
      const idea = mk("i");
      return change((state, fold) => {
        need(fold, area);
        const { pos, moves } = placeAmong(fold, ideaOrder(state, area), at);
        return {
          drafts: [
            {
              kind: "idea.create",
              idea,
              area,
              space: id,
              pos,
              title,
              ideaKind: kind,
              afterThis,
              ...(sampleQuestion !== undefined ? { sampleQuestion } : {}),
              by,
            },
            ...placeIdeas(area, moves),
          ],
          result: idea,
        };
      });
    },
    addAreas: (areas, { ifEmpty = false, contexts } = {}) =>
      change((state, fold) => {
        if (ifEmpty && state.areas.length > 0) return { drafts: [], result: null };
        const ids = areas.map(() => mk("a"));
        const places = after(fold, areaOrder(state), areas.length);
        const drafts: Draft[] = areas.map((a, n) => ({
          kind: "area.create" as const,
          area: nth(ids, n),
          space: id,
          pos: nth(places, n),
          title: a.title,
          afterThis: a.afterThis ?? "",
          by: a.by ?? "learner",
        }));
        if (contexts && contexts.length > 0)
          drafts.push({ kind: "space.set", space: id, set: { contexts: [...contexts] } });
        return { drafts, result: ids };
      }),
    addIdeas: (area, ideas, { ifEmpty = false, unique = false, backlinks = [], areaTitle } = {}) =>
      change((state, fold) => {
        need(fold, area);
        // The area must be there and empty now: another device may have opened it, or removed it.
        if (ifEmpty && (findArea(state, area)?.ideas.length ?? 1) > 0) return { drafts: [], result: null };
        // An area removed, split or merged away while the ideas were drafted is still known to the fold, but is not
        // live: nothing goes into it.
        if (!findArea(state, area)) throw new RecordError("not-found", `${area} is no longer in this Space`);
        if (unique) for (const idea of ideas) free(ideaNameTaken(state, idea.title));
        const { drafts, ids } = ideaDrafts(state, fold, [{ area, ideas }], backlinks);
        // A tidied name another area has now is a duplicate: the area keeps its own.
        const rename: Draft[] =
          areaTitle !== undefined && areaNameTaken(state, areaTitle, area) === null
            ? [{ kind: "area.set", area, set: { title: areaTitle } }]
            : [];
        return { drafts: [...rename, ...drafts], result: ids };
      }),
    moveIdea: (idea, area, at) =>
      change((state, fold) => {
        need(fold, idea, area);
        const { pos, moves } = placeAmong(fold, ideaOrder(state, area), at, idea);
        return {
          drafts: [{ kind: "idea.place", idea, area, space: id, pos }, ...placeIdeas(area, moves)],
          result: undefined,
        };
      }),
    splitIdea: (idea, parts, opts) => {
      const ideas = parts.map(() => mk("i"));
      return change((state, fold) => {
        holds(state, opts);
        need(fold, idea, ...parts.flatMap((p) => p.keyPoints));
        const place = placeOf(state, idea);
        const source = place?.idea;
        const order = place?.area.ideas.map((i) => i.id) ?? [];
        const { slots, moves } = room(fold, order, order.indexOf(idea) + 1, parts.length);
        return {
          drafts: [
            {
              kind: "idea.split",
              from: idea,
              into: parts.map((part, i) => ({
                idea: nth(ideas, i),
                pos: nth(slots, i),
                title: part.title,
                kind: part.kind ?? source?.kind ?? "concept",
                afterThis: part.afterThis ?? "",
                keyPoints: part.keyPoints.map((keyPoint, j) => ({
                  keyPoint,
                  pos: nth(spread(part.keyPoints.length), j),
                })),
              })),
            },
            ...(place && place.area.id !== UNSORTED ? placeIdeas(place.area.id, moves) : []),
          ],
          result: ideas,
          after: async () => {
            for (const to of ideas) await copyNote(ctx.port, home, idea, to);
          },
        };
      });
    },
    mergeIdeas: (from, into, opts) =>
      change((state, fold) => {
        holds(state, opts);
        need(fold, into, ...from);
        const sources = from.filter((i) => i !== into);
        const moving = sources.flatMap((i) => keyPointOrder(state, i));
        const pos = after(fold, keyPointOrder(state, into), moving.length);
        const title = (i: IdeaId) => ideaIn(state, i)?.title ?? fold.entities.get(i)?.get("title", str) ?? "";
        return {
          drafts: [
            {
              kind: "idea.merge",
              from: sources,
              into,
              keyPoints: moving.map((keyPoint, i) => ({ keyPoint, pos: nth(pos, i) })),
            },
          ],
          result: undefined,
          after: () =>
            mergeNotes(
              ctx.port,
              home,
              { idea: into, title: title(into) },
              sources.map((idea) => ({ idea, title: title(idea) })),
            ),
        };
      }),
    setBuildsOn: (idea, on, value = true) => emit([idea], () => [{ kind: "buildsOn.set", idea, on, value }]),

    addKeyPoint: (idea, text, { by = "learner", at } = {}) => {
      const keyPoint = mk("k");
      return change((state, fold) => {
        need(fold, idea);
        const { pos, moves } = placeAmong(fold, keyPointOrder(state, idea), at);
        return {
          drafts: [{ kind: "keyPoint.create", keyPoint, idea, pos, text, by }, ...placeKeyPoints(idea, moves)],
          result: keyPoint,
        };
      });
    },
    moveKeyPoint: (keyPoint, idea, at) =>
      change((state, fold) => {
        need(fold, keyPoint, idea);
        const { pos, moves } = placeAmong(fold, keyPointOrder(state, idea), at, keyPoint);
        return {
          drafts: [{ kind: "keyPoint.place", keyPoint, idea, pos }, ...placeKeyPoints(idea, moves)],
          result: undefined,
        };
      }),
    // Criteria and checklist items have no event that moves them: a new one goes after the last, which no tie can get
    // past.
    addMustHave: (keyPoint, text) => {
      const mustHave = mk("m");
      return change(
        (state, fold) => (
          need(fold, keyPoint),
          {
            drafts: [
              {
                kind: "mustHave.create",
                mustHave,
                keyPoint,
                pos: nth(after(fold, findKeyPoint(state, keyPoint)?.mustHaves.map((m) => m.id) ?? [], 1), 0),
                text,
              },
            ],
            result: mustHave,
          }
        ),
      );
    },
    addWrong: (keyPoint, { text, why }) => {
      const wrong = mk("w");
      return change(
        (state, fold) => (
          need(fold, keyPoint),
          {
            drafts: [
              {
                kind: "wrong.create",
                wrong,
                keyPoint,
                pos: nth(after(fold, findKeyPoint(state, keyPoint)?.wrongs.map((w) => w.id) ?? [], 1), 0),
                text,
                why,
              },
            ],
            result: wrong,
          }
        ),
      );
    },
    addChecklistItem: (idea, text) => {
      const item = mk("x");
      return change(
        (state, fold) => (
          need(fold, idea),
          {
            drafts: [
              {
                kind: "checklist.create",
                item,
                idea,
                pos: nth(after(fold, ideaIn(state, idea)?.checklist.map((c) => c.id) ?? [], 1), 0),
                text,
              },
            ],
            result: item,
          }
        ),
      );
    },

    setLesson: (idea, lesson) => {
      const cards = lesson.cards.map((c) => ({ ...c, card: mk("c") }));
      const markdown = lessonMarkdown({ opener: lesson.opener, cards });
      return change(async (_state, fold) => {
        need(fold, idea, ...lesson.cards.flatMap((c) => c.keyPoints));
        // The file first, then the event naming it: a crash between leaves an unused file.
        const file = await writeContent(ctx.port, lessonFolder(home, idea), markdown);
        return {
          drafts: [
            {
              kind: "lesson.set",
              idea,
              file,
              opener: lesson.opener.kind,
              cards: cards.map((c) => ({ card: c.card, keyPoints: [...c.keyPoints] })),
              by: lesson.by,
            },
          ],
          result: lessonId(file),
        };
      });
    },
    setTeaching: (idea, teaching, { expect } = {}) => {
      // The cards' ids are made once: a plan decided again (another device wrote while the file was written) finds the
      // same file.
      const cards = teaching.lesson.cards.map((c) => ({ ...c, card: mk("c") }));
      return change<LessonId | null>(async (state, fold) => {
        const view = ideaIn(state, idea);
        need(
          fold,
          idea,
          ...teaching.lesson.cards.flatMap((c) => c.keyPoints),
          ...teaching.criteria.map((c) => c.keyPoint),
        );
        if (expect !== undefined && (view?.lesson?.id ?? null) !== expect) return { drafts: [], result: null };
        // The file first, then the event naming it: a crash between leaves an unused file.
        const file = await writeContent(
          ctx.port,
          lessonFolder(home, idea),
          lessonMarkdown({ opener: teaching.lesson.opener, cards }),
        );
        // Everything is written with the lesson it belongs to, in one event (all or none, events.ts), and nothing older
        // is deleted or retired: the old lesson's must-haves, wrong answers and questions stay for the answers that
        // name them, and are simply no longer active.
        const wrongIds = new Map<KeyPointId, WrongId[]>();
        const mustHaves = teaching.criteria.flatMap((c) => {
          const slots = spread(c.mustHaves.length);
          return c.mustHaves.map((text, i) => ({ mustHave: mk("m"), keyPoint: c.keyPoint, pos: nth(slots, i), text }));
        });
        const wrongs = teaching.criteria.flatMap((c) => {
          const slots = spread(c.wrongs.length);
          const made = c.wrongs.map((w, i) => ({
            wrong: mk("w"),
            keyPoint: c.keyPoint,
            pos: nth(slots, i),
            text: w.text,
            why: w.why,
          }));
          wrongIds.set(
            c.keyPoint,
            made.map((w) => w.wrong),
          );
          return made;
        });
        const keep = new Set(teaching.checklist.map(sameKey));
        const have = new Set<string>();
        const removed: ChecklistId[] = [];
        for (const item of view?.checklist ?? []) {
          if (keep.has(sameKey(item.text)) && !have.has(sameKey(item.text))) have.add(sameKey(item.text));
          else removed.push(item.id);
        }
        const fresh = teaching.checklist.filter((text) => !have.has(sameKey(text)));
        const itemSlots = after(
          fold,
          (view?.checklist ?? []).filter((c) => have.has(sameKey(c.text))).map((c) => c.id),
          fresh.length,
        );
        const added = fresh.map((text, i) => ({ item: mk("x"), pos: nth(itemSlots, i), text }));
        const questions = teaching.questions.flatMap((batch) =>
          batch.questions.map((q) => {
            need(fold, ...q.keyPoints);
            return {
              question: makeQuestion(
                mk,
                q,
                cards.map((c) => c.card),
                (r) => wrongIds.get(r.keyPoint)?.[r.index],
              ),
              by: batch.by,
            };
          }),
        );
        return {
          drafts: [
            {
              kind: "teaching.set",
              idea,
              file,
              opener: teaching.lesson.opener.kind,
              cards: cards.map((c) => ({ card: c.card, keyPoints: [...c.keyPoints] })),
              by: teaching.lesson.by,
              ...(teaching.told && teaching.told.length > 0 ? { told: [...teaching.told] } : {}),
              mustHaves,
              wrongs,
              checklist: { removed, added },
              questions,
            },
          ],
          result: lessonId(file),
        };
      });
    },
    addQuestions: (questions, { lesson, cards }, by) =>
      change((state, fold) => {
        need(fold, ...questions.flatMap((q) => q.keyPoints));
        const wrongOf = (r: WrongRef) => findKeyPoint(state, r.keyPoint)?.wrongs[r.index]?.id;
        const made = questions.map((q) => makeQuestion(mk, q, cards, wrongOf));
        return {
          drafts: made.map((question) => ({ kind: "question.add" as const, question, by, lesson: fileOf(lesson) })),
          result: made.map((q) => q.id),
        };
      }),
    lesson: (idea) =>
      read(async (state) => {
        const found = ideaIn(state, idea);
        const candidates: LessonRef[] = found ? [...(found.lesson ? [found.lesson] : []), ...found.earlierLessons] : [];
        for (const [index, ref] of candidates.entries()) {
          // A lesson of this state always has a folder: a miss is a bug here, never a reason to look in the requested
          // idea's.
          const kept = lessonHomes(state, ref.id);
          if (kept.length === 0) throw new RecordError("not-found", "a lesson the Space shows has no folder");
          const markdown = await readContent(
            ctx.port,
            homes().flatMap((h) => kept.map((i) => lessonFolder(h, i))),
            fileOf(ref.id),
          );
          if (markdown === null) continue;
          const parsed = parseLesson(markdown);
          return {
            id: ref.id,
            markdown,
            opener: parsed?.opener ?? { kind: ref.opener, text: "" },
            cards: ref.cards.map((c) => ({
              card: c.card,
              keyPoints: c.keyPoints,
              text: parsed?.cards.find((p) => p.card === c.card)?.text ?? "",
            })),
            stale: ref.stale,
            syncing: index > 0,
          };
        }
        return null;
      }),
    setOverview: (markdown, by, { ifMissing = false } = {}) =>
      change(async (state) => {
        if (ifMissing && state.overview) return { drafts: [], result: null };
        const file = await writeContent(ctx.port, overviewFolder(home), markdown);
        return { drafts: [{ kind: "overview.set", space: id, file, by }], result: file };
      }),
    overview: () =>
      read(async (state) =>
        state.overview ? readContent(ctx.port, homes().map(overviewFolder), state.overview.file) : null,
      ),
    addQuestion: (question, by) => {
      const qid = mk("q");
      let full: Question;
      if (question.form === "tap") {
        const { key, ...rest } = question;
        const options = question.options.map((o) => ({ ...o, id: mk("o") }));
        full = { ...rest, id: qid, options, key: key.flatMap((i) => (options[i] ? [options[i].id] : [])) };
      } else full = { ...question, id: qid };
      return change(() => ({ drafts: [{ kind: "question.add", question: full, by }], result: qid }));
    },
    retireQuestion: (question, why) => emit([], () => [{ kind: "question.retire", question, why }]),

    recordAttempt: (attempt) =>
      change((_state, fold) => {
        need(fold, attempt.idea, ...attempt.keyPoints);
        return { drafts: [{ kind: "attempt", ...attempt }], result: (events: Event[]) => nth(events, 0).id };
      }),
    addGrade: (attempt, grade) =>
      change((_state, fold) => {
        needEvent(fold, attempt, "attempt");
        return { drafts: [{ kind: "grade", attempt, grade }], result: undefined };
      }),
    dispute: (attempt, keyPoint) =>
      change((_state, fold) => {
        needEvent(fold, attempt, "attempt");
        return { drafts: [{ kind: "dispute", attempt, ...(keyPoint ? { keyPoint } : {}) }], result: undefined };
      }),
    report: (report) =>
      change((_state, fold) => {
        // A report on an attempt of this Space is about the idea the attempt recorded, wherever that idea is now.
        if (report.attempt) needEvent(fold, report.attempt, "attempt");
        else need(fold, report.idea);
        return { drafts: [{ kind: "report", ...report }], result: undefined };
      }),
    recordCheck: (check) =>
      change((_state, fold) => {
        need(fold, check.idea);
        return { drafts: [{ kind: "checked", ...check }], result: undefined };
      }),
    highlight: (highlight) =>
      change((_state, fold) => {
        need(fold, highlight.idea);
        return { drafts: [{ kind: "highlight", ...highlight }], result: (events: Event[]) => nth(events, 0).id };
      }),

    readNote: (ref) =>
      read(
        async (state, fold) => (
          await catchUpSplitNotes(state, fold),
          readNote(ctx.port, home, ref, ref === SPACE_NOTEBOOK ? null : originOf(fold, ref.idea))
        ),
      ),
    startNote: (ref) =>
      write(
        async (state, fold) => (
          await catchUpSplitNotes(state, fold),
          startNote(
            ctx.port,
            home,
            ref,
            ref === SPACE_NOTEBOOK ? state.title : (ideaIn(state, ref.idea)?.title ?? ""),
            ref === SPACE_NOTEBOOK ? null : originOf(fold, ref.idea),
          )
        ),
      ),
    writeNote: (ref, text, noteRead) => write(() => writeNote(ctx.port, home, ref, text, noteRead)),
    notes: () => read((state, fold) => notesOf(state, fold)),
    removedNotes: () =>
      read(async (state, fold) => {
        await catchUpSplitNotes(state, fold);
        const live = new Set(ideasOf(state).map((i) => i.id));
        return (await ideaNotes(ctx.port, home))
          .filter((i) => !live.has(i))
          .map((idea) => ({ idea, title: fold.entities.get(idea)?.get("title", str) ?? "" }));
      }),
  };
  return { handle, held: current, heldNotes: (refresh) => notesOf(current(), scope().fold, refresh) };
}

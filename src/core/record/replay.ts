/**
 * Replay: from a Space's events to the Space as the learner sees it. It is a
 * pure function of the set of events (`replay(events, space, rules)`): not of
 * their order of arrival, not of which device replays them, not of the clock
 * on the wall. Two devices holding the same events show the same Space.
 * `view` is that Space; `whole` is what it holds whether shown or not (an
 * archived Space's content, which comes back when it is unarchived).
 *
 * The raw fold (fold.ts) says what the events said; this file repairs it into
 * something that is always valid, as derived state that is never written:
 * - a thing placed in a retired parent follows the successor (an idea in a
 *   split area goes to the split's first area, in a merged one to the target);
 * - an idea whose area is deleted, missing or never created goes to
 *   **Unsorted**, a derived area shown last, only while it has ideas;
 * - a key point whose idea is gone goes with it (its evidence stays in the
 *   log); a must-have or wrong answer goes with its key point;
 * - a successor chain is followed at most 16 steps and never through an id
 *   twice, and one that does not end at a live entity ends in Unsorted;
 * - siblings with one position order by id; a builds-on that would close a
 *   cycle is ignored (the later in the order first), one to a gone idea is
 *   not shown, one to an idea elsewhere is listed apart;
 * - an idea is **frozen** while the lesson it shows (its own newest, or the
 *   one inherited from the idea it was split from) was blamed: by a report on
 *   a card or on no question, or by a failed independent check of that very
 *   lesson, made while the named idea showed it; the cards' first
 *   read times and each lesson's check are derived the same way;
 * - an attempt's `counts` is its device's claim, corrected per key point by
 *   learning/cold.ts, from every fact the record holds (readiness, the cold
 *   window, a tap seen in 21 days, guessing, a frozen idea), in the order of
 *   events, whichever device's answers arrive first; a reported error cancels
 *   only that answer; its `survived` (the gap since the point's last read or
 *   answer) is worked out in the same pass;
 * - a question whose answers were disputed ("I did say that") on `retireDisputes` distinct answers, or whose answers a
 * model credited without words they hold on `retireQuoteFails`, is out of its bank, as if retired.
 *
 * - a lesson is shown by an opaque `LessonId` (lesson-id.ts), the same on every
 *   device; which idea's folder holds its file (a split's part shows its
 *   source's lesson) stays here, in `lessonHomes`, for the record's own reading.
 *
 * What a caller may rely on: every live idea is in a live area or Unsorted,
 * every live area is in the Space, no key point is in two ideas, every list is
 * totally ordered, and nothing shown is uneditable. Replay repairs, never
 * refuses. What is not here: levels, readiness and the rest of the learning
 * rules, which are derived from this evidence by rules that live with the app.
 */
import type {
  AreaId,
  CardId,
  EventId,
  Id,
  IdeaId,
  KeyPointId,
  MustHaveId,
  QuestionId,
  SpaceId,
  WrongId,
  ChecklistId,
} from "../ids";
import { compareEvents, ideaKind, modelRef, spaceKind, type EventOf, type Parsed, type Stamp } from "./events";
import type {
  AttemptAnswer,
  AttemptCounts,
  AttemptVia,
  By,
  Grade,
  HighlightPlace,
  IdeaKind,
  ModelRef,
  Opener,
  Question,
} from "../types";
import { cleanNote } from "./note";
import { fallbackColour } from "./colour";
import { Entity, Fold, placeIn } from "./fold";
import { nth } from "./nth";
import { withPrefix } from "./entity-id";
import { arr, bool, hash, id as idSchema, obj, oneOf, str } from "./schema";
import type { Hash } from "./sha256";
import { lessonId, type LessonId } from "./lesson-id";
import { DEFAULT_RULES, type Rules } from "../learning/rules";
import { foldPoint, type ColdWhy, type PointAnswer, type RunPassed } from "../learning/cold";
import { creditedWithoutQuote, passedRun, readAnswer, type Outcome, type RunAnswer } from "../learning/evidence";
import type { Track } from "../learning/schedule";

const lessonOrNull = (file: Hash | undefined): LessonId | null => (file === undefined ? null : lessonId(file));
const successorOf = (space: string | undefined): SpaceId | null =>
  space === undefined ? null : withPrefix("s", space);
const overview = obj({ file: hash, by: modelRef });
const progress = obj({ lesson: hash, card: idSchema("c") });

const MAX_STEPS = 16;

// ---- what a reader sees -------------------------------------------------------------

export interface AttemptView {
  readonly id: EventId;
  readonly at: number;
  readonly dev: Id<"d">;
  readonly idea: IdeaId;
  readonly question: QuestionId;
  readonly prompt: string;
  readonly form: "tap" | "typed";
  readonly answer: AttemptAnswer;
  readonly via: AttemptVia;
  /** The run or sitting the answer belongs to; one "I already know this" run shares one. */
  readonly sitting: Id<"t"> | null;
  readonly guessing: boolean;
  /** After the cold rule (learning/cold.ts): the device's claim, corrected for this key point. */
  readonly counts: AttemptCounts;
  /**
   * What the answer says of this key point, worked out once here (learning/evidence.ts): null while no grade names it.
   */
  readonly outcome: Outcome | null;
  /** The lesson its idea showed when it was given had been blamed by then: on hold, it counts for nothing. */
  readonly frozen: boolean;
  readonly claimed: AttemptCounts;
  /** Why it is practice, when the rule says: the device's reason, or the rule's own. */
  readonly why: ColdWhy | null;
  /**
   * The kind of question it answered (a transfer case counts toward Holding); null if the question is not in the
   * record.
   */
  readonly type: Question["type"] | null;
  /** A reported error: the answer counts for nothing. */
  readonly cancelled: boolean;
  /**
   * The learner said "I did say that" of this key point's part of the answer (a dispute naming no key point, an older
   * one, is of every key point it names); a disputed point is never graded again, so it stays noted.
   */
  readonly disputed: boolean;
  /**
   * The gap this recall survived (learning/schedule.ts): ms since the key point's last exposure before it, or null if
   * it had none.
   */
  readonly survived: number | null;
  /** The attempt's own grades, then later model grades, in the order of events. */
  readonly grades: Grade[];
  /**
   * The lesson the answered question was written with (its must-haves and wrong answers are those of this lesson), or
   * null if it names none.
   */
  readonly questionLesson: LessonId | null;
}

/** A must-have or wrong answer, active or not: what an old answer's `ticked` or an option's `misconception` names. */
interface CriterionView {
  readonly kind: "mustHave" | "wrong";
  readonly keyPoint: KeyPointId;
  readonly text: string;
  /** For a wrong answer: why it is wrong. */
  readonly why: string | null;
  /** The lesson it was written with, or null (it belongs to every lesson). */
  readonly lesson: LessonId | null;
}

/**
 * Whose folder holds each lesson's file, by lesson: the ideas it was written for (more than one only when two wrote the
 * same words), which a split's part shows the lesson of. Kept on the state itself under a key only record/ imports, so
 * it goes wherever a copy of the state or of one of its lessons goes and depends on no object's identity. Callers have
 * the id, not this.
 */
export const LESSON_HOMES: unique symbol = Symbol("lessonHomes");

/**
 * The ideas whose `lessons/<idea>/` folders may hold the file of a lesson of this state; empty if the state shows no
 * such lesson.
 */
export const lessonHomes = (state: SpaceState, lesson: LessonId): readonly IdeaId[] =>
  state[LESSON_HOMES].get(lesson) ?? [];

export interface LessonRef {
  /**
   * The lesson's identity: what progress, checks, highlights and a lesson's questions name. Its folder is
   * `lessonHome`'s.
   */
  readonly id: LessonId;
  readonly opener: Opener;
  readonly cards: { readonly card: CardId; readonly keyPoints: KeyPointId[] }[];
  readonly by: ModelRef;
  /** Inherited from the idea this one was split from, until its own lesson is set. */
  readonly stale: boolean;
  /** The independent check of this lesson (by its file), if one was written: the earliest in the order stands. */
  readonly checked: CheckView | null;
}

interface CheckView {
  readonly id: EventId;
  readonly by: ModelRef;
  readonly ok: boolean;
  /** False when no other provider could check. */
  readonly independent: boolean;
  readonly keyPoints: KeyPointId[];
  readonly why: string | null;
}

/** When a card of a lesson was first read, on any device. */
interface CardRead {
  readonly lesson: LessonId;
  readonly card: CardId;
  readonly at: number;
}

export interface KeyPointView {
  readonly id: KeyPointId;
  readonly text: string;
  readonly mustHaves: { readonly id: MustHaveId; readonly text: string }[];
  readonly wrongs: { readonly id: WrongId; readonly text: string; readonly why: string }[];
  /** The key point's added, unretired questions. */
  readonly bank: Question[];
  /**
   * The bank's questions the learner said were not taught, while no lesson has answered it: not asked until one does
   * (their answers' evidence would be on a point the lesson had not taught).
   */
  readonly held: readonly QuestionId[];
  /**
   * Every context any question of the key point has had, active or not (retired, or of an older lesson): a new transfer
   * case avoids them all.
   */
  readonly contextsSeen: string[];
  readonly evidence: AttemptView[];
  /**
   * When a card that teaches this key point was first read, on any device; null if none was. The clock of its first
   * return.
   */
  readonly readAt: number | null;
  /** Where the point stands on the gap table after its evidence (learning/schedule.ts). */
  readonly track: Track;
}

export interface IdeaView {
  readonly id: IdeaId;
  readonly title: string;
  readonly kind: IdeaKind;
  readonly afterThis: string;
  readonly sampleQuestion: string | null;
  readonly by: By | null;
  readonly keyPoints: KeyPointView[];
  readonly checklist: { readonly id: ChecklistId; readonly text: string; readonly ticked: boolean }[];
  /** Ideas in this Space this one builds on. */
  readonly buildsOn: IdeaId[];
  /** Builds-on to an idea in another Space: drawn as a bridge. */
  readonly buildsOnElsewhere: IdeaId[];
  readonly opened: boolean;
  readonly mastered: boolean;
  /** Every card read, first read of each (lesson, card) only, in the order of events. */
  readonly cardReads: CardRead[];
  /**
   * Its evidence is on hold until it shows a new lesson: the lesson it shows (its own, or inherited from the idea it
   * was split from) was blamed by a report of an error or "not taught" on a card or on no question, or by a failed
   * independent check of it.
   */
  readonly frozen: boolean;
  /** When each "I already know this" run of the idea that passed ended (ms). */
  readonly passedRuns: number[];
  readonly progress: { readonly lesson: LessonId; readonly card: CardId } | null;
  readonly take: string | null;
  readonly size: "tooBig" | "tooSmall" | null;
  /** The newest lesson event; its file may not have arrived (see `earlierLessons`). */
  readonly lesson: LessonRef | null;
  /** Older lessons, newest first: shown while the newest file is still syncing. */
  readonly earlierLessons: LessonRef[];
  readonly highlights: {
    readonly id: EventId;
    readonly lesson: LessonId;
    readonly card: CardId;
    readonly quote: string;
    readonly note: string | null;
    /** Absent: the words' first appearance. */ readonly place?: HighlightPlace;
  }[];
  readonly reports: {
    readonly id: EventId;
    readonly what: "notTaught" | "error";
    readonly question?: QuestionId;
    readonly card?: CardId;
    readonly attempt?: EventId;
    readonly note?: string;
  }[];
  /**
   * What the lesson shown now has been told and has not yet answered: reports of an error on a card or on the lesson,
   * and of "not taught" anywhere (a question's prompt comes with it), that no lesson of the idea says it was written to
   * answer (`told` on `lesson.set`; a lesson written before that was recorded answers the reports made before it). A
   * rewrite is written from these. A reported question is not one: it is replaced, and the lesson is not blamed.
   */
  readonly complaints: {
    readonly id: EventId;
    readonly what: "notTaught" | "error";
    readonly note: string | null;
    readonly card?: CardId;
    readonly question?: { readonly id: QuestionId; readonly prompt: string };
  }[];
}

/**
 * The id of the area a Space derives for the ideas in no live area (shown as Unsorted). Never an `AreaId`, which has
 * its prefix.
 */
export const UNSORTED = "unsorted";

export interface AreaView {
  /** `UNSORTED` for the derived area, shown last and only while it has ideas. */
  readonly id: AreaId | typeof UNSORTED;
  readonly title: string;
  readonly afterThis: string;
  readonly by: By | null;
  readonly ideas: IdeaView[];
}

export interface SpaceState {
  readonly id: SpaceId;
  /**
   * "waiting": its create has not arrived. "retired": split or merged away (read-only). "hidden": made by a split that
   * lost, with nothing in it yet. "archived": in the Archive (read-only, until it is unarchived or deleted forever).
   * "deleted": deleted before the Archive existed (final).
   */
  readonly status: "live" | "archived" | "deleted" | "retired" | "waiting" | "hidden";
  /**
   * When an "archived" Space was archived, or a "deleted" one was deleted: the event's `h[0]` (the order's time, ms,
   * never behind what its writer had seen). Null otherwise.
   */
  readonly archivedAt: number | null;
  /** Where a retired Space went. */
  readonly successor: SpaceId | null;
  /** An event this app does not know, which may have changed the structure, was seen: nothing may be written. */
  readonly readOnly: boolean;
  readonly title: string;
  readonly kind: "knowledge" | "skill";
  readonly icon: string | null;
  readonly colour: string | null;
  readonly contexts: string[];
  readonly overview: { readonly file: Hash; readonly by: ModelRef } | null;
  /**
   * When the Space was made, in the event order's own time (ms; the same on every device); null while it is "waiting".
   */
  readonly created: number | null;
  /**
   * When the latest answer on one of the key points it shows was given (ms), or null if none was: a Space's "modified"
   * is this, else `created`. A split's parts each count their own points' answers, wherever they were written.
   */
  readonly lastActivity: number | null;
  readonly areas: AreaView[];
  /**
   * Every must-have and wrong answer of the Space's key points by id, whether it is active now or not (an older
   * lesson's stays for the answers that name it). A key point's `mustHaves` and `wrongs` are the active ones; this is
   * for reading an answer against the criteria it was made under.
   */
  readonly criteria: Readonly<Record<string, CriterionView>>;
  /** Where each lesson shown is kept: see `LESSON_HOMES`. */
  readonly [LESSON_HOMES]: ReadonlyMap<LessonId, readonly IdeaId[]>;
}

/**
 * Where an idea sits: the idea, its area (Unsorted included), and that area's title for a breadcrumb, null for Unsorted
 * (no area the learner made).
 */
export interface IdeaPlace {
  readonly idea: IdeaView;
  readonly area: AreaView;
  readonly areaTitle: string | null;
}

/** The place of the Space's idea with this id; null if the Space shows none. */
export function placeOf(state: SpaceState, id: string): IdeaPlace | null {
  for (const area of state.areas)
    for (const idea of area.ideas)
      if (idea.id === id) return { idea, area, areaTitle: area.id === UNSORTED ? null : area.title };
  return null;
}

/**
 * The idea of the Space with this id, in whichever area it sits (Unsorted included); undefined if the Space shows none.
 */
export const ideaIn = (state: SpaceState, id: string): IdeaView | undefined => placeOf(state, id)?.idea;

/** Every idea the Space shows, area by area. */
export const ideasOf = (state: SpaceState): IdeaView[] => state.areas.flatMap((a) => a.ideas);

/** The key point of that id among the ideas the Space shows. */
export const keyPointIn = (state: SpaceState, keyPoint: string) =>
  ideasOf(state)
    .flatMap((i) => i.keyPoints)
    .find((k) => k.id === keyPoint);

// ---- the function ----------------------------------------------------------------------

export function replay(parsed: Iterable<Parsed>, space: SpaceId, rules: Rules = DEFAULT_RULES): SpaceState {
  const fold = new Fold();
  for (const p of parsed) fold.add(p);
  return view(fold, space, rules);
}

const byPosThenId = <T extends { pos: string; id: string }>(a: T, b: T) =>
  a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const isLive = (e: Entity | undefined): e is Entity =>
  e !== undefined && e.created !== null && e.deleted === null && e.retired === null;

/** The two questions every reader of a settled fold asks: what a thing stands for now, and where it is placed. */
function lookups(fold: Fold) {
  const get = (id: string) => fold.entities.get(id);

  /** The live entity `id` stands for: itself, or the end of its successor chain; null if it is gone. */
  const resolve = (id: string | null | undefined): string | null => {
    const seen = new Set<string>();
    let cur = id ?? null;
    for (let step = 0; cur !== null && step <= MAX_STEPS; step++) {
      const e = get(cur);
      if (!e || !e.created || e.deleted) return null;
      if (!e.retired) return cur;
      if (seen.has(cur)) return null;
      seen.add(cur);
      cur = e.retired.into[0] ?? null;
    }
    return null;
  };

  /**
   * Where `id` is placed: its parent and position; a thing made by a split and not yet placed takes its origin's
   * parent.
   */
  const placeOf = (id: string): { parent: string | null; pos: string } | null => {
    const own = get(id)?.get("place", placeIn);
    if (!own) return null;
    if (own.parent !== null) return own;
    const seen = new Set<string>([id]);
    for (let cur = get(id)?.origin ?? null, step = 0; cur !== null && step < MAX_STEPS && !seen.has(cur); step++) {
      seen.add(cur);
      const theirs = get(cur)?.get("place", placeIn);
      if (!theirs) return null;
      if (theirs.parent !== null) return { parent: theirs.parent, pos: own.pos };
      cur = get(cur)?.origin ?? null;
    }
    return null;
  };
  return { get, resolve, placeOf };
}

/**
 * Whether `id` is a thing of `space` now: its home Space, by its placement
 * (a deleted or moved-away thing still has one), is `space`. A thing of a
 * sibling in the lineage is not. What the API checks before it changes anything.
 */
export function belongsTo(fold: Fold, space: SpaceId, id: string): boolean {
  fold.settle();
  const { get, resolve, placeOf } = lookups(fold);
  const home = (x: string, depth = 0): string | null => {
    const e = get(x);
    if (!e?.created || depth > MAX_STEPS) return null;
    if (x.startsWith("s_")) return x;
    const parent = placeOf(x)?.parent ?? null;
    if (x.startsWith("a_")) return resolve(parent);
    if (x.startsWith("i_")) {
      const area = resolve(parent);
      if (area !== null) return home(area, depth + 1);
      if (parent !== null && get(parent)?.created) return home(parent, depth + 1);
      const hint = e.own("place", placeIn)?.space;
      return hint ? resolve(hint) : space;
    }
    if (parent === null) return null;
    // key points and checklist items: their idea; must-haves and wrong answers: their key point
    return home(resolve(parent) ?? parent, depth + 1);
  };
  return home(id) === space;
}

/** Nothing in it shown: a Space that is not live, or one that is hidden. */
type Shell = Omit<SpaceState, "lastActivity" | "areas" | "criteria" | typeof LESSON_HOMES>;
const empty = (base: Shell): SpaceState => ({
  ...base,
  lastActivity: null,
  areas: [],
  criteria: {},
  [LESSON_HOMES]: new Map(),
});

/**
 * The Space as the learner sees it: only a live Space shows its areas (an archived one shows nothing until it is
 * unarchived).
 */
export function view(fold: Fold, root: SpaceId, rules: Rules): SpaceState {
  const base = head(fold, root);
  return base.status === "live" ? body(fold, root, rules, base) : empty(base);
}

/**
 * Everything the Space holds that the learner can see again: a live Space's view, and an archived one's areas, ideas,
 * key points, evidence and criteria as unarchiving would bring them back (its status stays "archived"). Other Spaces
 * are as `view` shows them: a retired one lives on in its successors, and one deleted before the Archive existed never
 * comes back. What erasing must leave unchanged in every Space that stays. A "waiting" Space is empty here too, though
 * it may show much once its create arrives: so equal readings of one say nothing, and the erase check refuses while a
 * Space that stays is waiting (erase.ts, `erasePlan`).
 */
export function whole(fold: Fold, root: SpaceId, rules: Rules): SpaceState {
  const base = head(fold, root);
  return base.status === "live" || base.status === "archived" ? body(fold, root, rules, base) : empty(base);
}

/** What every Space says of itself, shown or not. */
function head(fold: Fold, root: SpaceId): Shell {
  fold.settle();
  const rootEntity = fold.entities.get(root);
  const text = (field: string) => rootEntity?.get(field, str) ?? "";

  const archivedReg = rootEntity?.fields.get("archived");
  const archived = archivedReg?.v === true ? archivedReg.s.h[0] : null;
  // A retirement wins over archiving: what was merged or split away lives on in its successors.
  const status: SpaceState["status"] = !rootEntity?.created
    ? "waiting"
    : rootEntity.deleted
      ? "deleted"
      : rootEntity.retired
        ? "retired"
        : archived !== null
          ? "archived"
          : "live";
  const deletedAt = rootEntity?.deleted?.h[0] ?? null;
  return {
    id: root,
    status,
    archivedAt: status === "archived" ? archived : status === "deleted" ? deletedAt : null,
    successor: status === "retired" ? successorOf(rootEntity?.retired?.into[0]) : null,
    readOnly: fold.unknownStructural,
    title: text("title"),
    kind: rootEntity?.get("kind", spaceKind) ?? "knowledge",
    icon: rootEntity?.get("icon", str) ?? null,
    // A Space nobody coloured (made before new ones were given one) shows a hue fixed by its id, not the one shared
    // default.
    colour: rootEntity?.get("colour", str) ?? fallbackColour(root),
    contexts: rootEntity?.get("contexts", arr(str)) ?? [],
    overview: rootEntity?.get("overview", overview) ?? null,
    created: rootEntity?.created?.h[0] ?? null,
  };
}

/** What a Space holds: its areas and all under them, with the rules applied. */
function body(fold: Fold, root: SpaceId, rules: Rules, base: Shell): SpaceState {
  const { get, resolve, placeOf } = lookups(fold);
  const rootEntity = get(root);
  const text = (id: string, field: string, fallback = "") => get(id)?.get(field, str) ?? fallback;

  const cancelled = new Set<EventId>();
  for (const r of fold.reports) if (r.attempt) cancelled.add(r.attempt);

  // ---- the banks
  // A question is out of its bank once retired, once enough of its answers were disputed ("I did say that"), or once a
  // model credited too many of them with words the answer does not hold (the quote check): derived here, from the
  // record, so devices agree after sync.
  const disputedOn = new Map<QuestionId, number>();
  const flaggedOn = new Map<QuestionId, number>();
  const bump = (m: Map<QuestionId, number>, q: QuestionId) => m.set(q, (m.get(q) ?? 0) + 1);
  for (const a of fold.attempts.values()) {
    if (cancelled.has(a.id)) continue;
    if ((fold.disputes.get(a.id)?.length ?? 0) > 0) bump(disputedOn, a.question);
    if (
      a.form === "typed" &&
      creditedWithoutQuote({
        answer: a.answer,
        grades: [...a.grades, ...(fold.grades.get(a.id) ?? []).sort(compareEvents).map((g) => g.grade)],
      })
    )
      bump(flaggedOn, a.question);
  }
  // Each question with the lesson it was written with, if it names one; which are active is decided per idea (see
  // `keyPointView`).
  const banks = new Map<string, { question: Question; lesson: string | undefined }[]>();
  const contexts = new Map<string, string[]>();
  for (const e of [...fold.questions.values()].sort(compareEvents)) {
    const q = e.question.id;
    const context = e.question.context;
    if (context)
      for (const kp of new Set(e.question.keyPoints))
        if (!(contexts.get(kp) ?? []).includes(context)) contexts.set(kp, [...(contexts.get(kp) ?? []), context]);
    if (
      fold.retiredQuestions.has(q) ||
      (disputedOn.get(q) ?? 0) >= rules.retireDisputes ||
      (flaggedOn.get(q) ?? 0) >= rules.retireQuoteFails
    )
      continue;
    for (const kp of new Set(e.question.keyPoints))
      banks.set(kp, [...(banks.get(kp) ?? []), { question: e.question, lesson: e.lesson }]);
  }

  // ---- areas of this Space
  type Sib = { id: string; pos: string };
  const areaIds: Sib[] = [];
  for (const [id, e] of fold.entities) {
    if (!id.startsWith("a_") || !isLive(e)) continue;
    const home = placeOf(id);
    if (home && resolve(home.parent) === root) areaIds.push({ id, pos: home.pos });
  }
  areaIds.sort(byPosThenId);
  const areaSet = new Set(areaIds.map((a) => a.id));

  // ---- ideas: each in a live area of this Space, or in Unsorted
  const ideasIn = new Map<string, Sib[]>();
  const unsorted: Sib[] = [];
  const ideaIds = new Set<string>();
  for (const [id, e] of fold.entities) {
    if (!id.startsWith("i_") || !isLive(e)) continue;
    const home = placeOf(id);
    if (!home) continue;
    const area = resolve(home.parent);
    if (area !== null) {
      const spaceOfArea = resolve(placeOf(area)?.parent);
      if (spaceOfArea !== root || !areaSet.has(area)) continue;
      ideasIn.set(area, [...(ideasIn.get(area) ?? []), { id, pos: home.pos }]);
    } else {
      // No live area: Unsorted, in the Space the dead area was in, or this one if no area ever arrived.
      // The dead area's Space; with no area ever here, the Space the idea was made or placed in (named by the event,
      // else the log that held it), followed through merges and splits.
      const dead = home.parent !== null ? get(home.parent) : undefined;
      const hint = get(id)?.own("place", placeIn);
      const spaceOfDead =
        dead?.created && home.parent !== null
          ? resolve(placeOf(home.parent)?.parent)
          : hint?.space
            ? resolve(hint.space)
            : root;
      if (spaceOfDead !== root) continue;
      unsorted.push({ id, pos: home.pos });
    }
    ideaIds.add(id);
  }

  // ---- key points, criteria, checklists
  const kpsIn = new Map<string, Sib[]>();
  const itemsIn = new Map<string, Sib[]>();
  const mustHavesIn = new Map<string, Sib[]>();
  const wrongsIn = new Map<string, Sib[]>();
  const attach = (into: Map<string, Sib[]>, id: string, parent: string | null, pos: string) => {
    if (parent !== null) into.set(parent, [...(into.get(parent) ?? []), { id, pos }]);
  };
  const liveKeyPoints = new Set<string>();
  for (const [id, e] of fold.entities) {
    if (!isLive(e)) continue;
    const place = e.get("place", placeIn);
    if (!place) continue;
    if (id.startsWith("k_")) {
      const idea = resolve(place.parent);
      if (idea !== null && ideaIds.has(idea)) {
        attach(kpsIn, id, idea, place.pos);
        liveKeyPoints.add(id);
      }
    } else if (id.startsWith("x_")) {
      const idea = resolve(place.parent);
      if (idea !== null && ideaIds.has(idea)) attach(itemsIn, id, idea, place.pos);
    }
  }
  for (const [id, e] of fold.entities) {
    if (!isLive(e)) continue;
    const place = e.get("place", placeIn);
    if (!place || place.parent === null || !liveKeyPoints.has(place.parent)) continue;
    if (id.startsWith("m_")) attach(mustHavesIn, id, place.parent, place.pos);
    else if (id.startsWith("w_")) attach(wrongsIn, id, place.parent, place.pos);
  }
  const sorted = (m: Map<string, Sib[]>, key: string) => [...(m.get(key) ?? [])].sort(byPosThenId);

  // ---- the evidence, per key point, with the cold rule (learning/cold.ts decides it; this gathers the facts)
  // "Report an error" and "This wasn't taught" on an answer both cancel it.
  const types = new Map<QuestionId, Question["type"]>();
  for (const e of fold.questions.values()) types.set(e.question.id, e.question.type);

  // Frozen: each blaming event (a report on a card or on no question, or a failed check) blames the lesson its named
  // idea showed at that point in the order. An idea is frozen while the lesson it shows now, its own or inherited, is a
  // blamed one; an answer is frozen if the lesson its idea showed when it was given had already been blamed by then.
  // Evidence before a blame stays.
  const lessonsBefore = (idea: string, before?: Stamp): EventOf<"lesson.set"> | null => {
    const seen = new Set<string>();
    for (let cur: string | null = idea, step = 0; cur !== null && step < MAX_STEPS && !seen.has(cur); step++) {
      seen.add(cur);
      const own = [...(fold.lessons.get(cur) ?? [])]
        .filter((l) => !before || compareEvents(l, before) < 0)
        .sort(compareEvents);
      const newest = own.at(-1);
      if (newest) return newest;
      cur = get(cur)?.origin ?? null;
    }
    return null;
  };
  const blamed = new Map<EventId, Stamp>();
  const blame = (idea: string, e: Stamp, lesson?: Hash) => {
    const shown = lessonsBefore(idea, e);
    if (!shown || (lesson !== undefined && shown.file !== lesson)) return;
    const earlier = blamed.get(shown.id);
    if (!earlier || compareEvents(e, earlier) < 0) blamed.set(shown.id, e);
  };
  for (const r of fold.reports)
    if (r.card !== undefined || (r.question === undefined && r.attempt === undefined)) blame(r.idea, r);
  for (const c of fold.checks) if (!c.ok) blame(c.idea, c, c.lesson);
  const isFrozen = (idea: string) => {
    const shown = lessonsBefore(idea);
    return shown !== null && blamed.has(shown.id);
  };
  const frozenAt = (idea: string, at: Stamp) => {
    const shown = lessonsBefore(idea, at);
    const by = shown ? blamed.get(shown.id) : undefined;
    return by !== undefined && compareEvents(by, at) < 0;
  };

  // When each key point was exposed by a read: the first read of each card that teaches it, in the lesson the read
  // names (its own, or the one a split idea inherited), sorted by time. The earliest is when it was first read.
  const firstReads = new Map<string, Map<string, number>>();
  const lessonFile = (idea: string, file: Hash): EventOf<"lesson.set"> | undefined => {
    const seen = new Set<string>();
    for (let cur: string | null = idea, step = 0; cur !== null && step < MAX_STEPS && !seen.has(cur); step++) {
      seen.add(cur);
      const found = (fold.lessons.get(cur) ?? []).find((l) => l.file === file);
      if (found) return found;
      cur = get(cur)?.origin ?? null;
    }
    return undefined;
  };
  for (const r of fold.reads) {
    const card = lessonFile(r.idea, r.lesson)?.cards.find((c) => c.card === r.card);
    for (const kp of card?.keyPoints ?? []) {
      const cards = firstReads.get(kp) ?? new Map<string, number>();
      const key = `${r.lesson}/${r.card}`;
      cards.set(key, Math.min(cards.get(key) ?? Infinity, r.at));
      firstReads.set(kp, cards);
    }
  }
  const readsOf = (kp: string): number[] => [...(firstReads.get(kp)?.values() ?? [])].sort((x, y) => x - y);

  type Attempt = EventOf<"attempt">;
  interface Raw {
    a: Attempt;
    ord: number;
    seenAt: number | null;
    grades: Grade[];
    disputed: boolean;
    frozen: boolean;
    outcome: Outcome | null;
    leftOut: boolean;
  }
  const raw = new Map<string, (Raw | (RunPassed & { ord: number }))[]>();
  const rawOf = new Map<EventId, Map<KeyPointId, Raw>>();
  const answered = new Map<QuestionId, number>();
  const seenAtOf = new Map<EventId, number | null>();
  const sortedAttempts = [...fold.attempts.values()].sort(compareEvents);
  sortedAttempts.forEach((a, ord) => {
    const seenAt = answered.get(a.question) ?? null;
    seenAtOf.set(a.id, seenAt);
    if (!cancelled.has(a.id)) answered.set(a.question, a.at);
    const grades = [...a.grades, ...(fold.grades.get(a.id) ?? []).sort(compareEvents).map((g) => g.grade)];
    const frozen = frozenAt(a.idea, a);
    const mine = new Map<KeyPointId, Raw>();
    for (const kp of new Set(a.keyPoints)) {
      // A dispute names one key point, or (older ones) none: the whole answer.
      const disputedHere = (fold.disputes.get(a.id) ?? []).some((d) => d.keyPoint === undefined || d.keyPoint === kp);
      const { outcome, leftOut } = readAnswer({ form: a.form, answer: a.answer, grades, disputed: disputedHere }, kp);
      const entry: Raw = { a, ord, seenAt, grades, disputed: disputedHere, frozen, outcome, leftOut };
      mine.set(kp, entry);
      const list = raw.get(kp) ?? [];
      list.push(entry);
      raw.set(kp, list);
    }
    rawOf.set(a.id, mine);
  });
  // "I already know this" runs: the answers that share a sitting, judged against the key points the idea has now.
  const runs = new Map<string, Attempt[]>();
  for (const a of sortedAttempts)
    if (a.via === "knowIt" && a.sitting) runs.set(a.sitting, [...(runs.get(a.sitting) ?? []), a]);
  const passedRuns = new Map<string, number[]>();
  for (const members of runs.values()) {
    const idea = resolve(nth(members, 0).idea);
    const points = idea === null ? [] : (kpsIn.get(idea) ?? []).map((k) => withPrefix("k", k.id));
    const answersOf: RunAnswer[] = members.map((a) => ({
      transfer: types.get(a.question) === "transfer",
      cancelled: cancelled.has(a.id),
      frozen: frozenAt(a.idea, a),
      guessing: a.guessing === true,
      seenBefore: seenAtOf.get(a.id) !== null,
      outcomes: new Map([...(rawOf.get(a.id) ?? [])].map(([kp, r]) => [kp, r.outcome])),
    }));
    if (idea === null || !passedRun(answersOf, points)) continue;
    const last = members.at(-1);
    if (last === undefined) continue;
    const ord = sortedAttempts.indexOf(last) + 0.5;
    for (const kp of points) {
      const list = raw.get(kp) ?? [];
      list.push({ passed: true, at: last.at, ord });
      raw.set(kp, list);
    }
    passedRuns.set(idea, [...(passedRuns.get(idea) ?? []), last.at]);
  }
  const evidence = new Map<string, AttemptView[]>();
  const tracks = new Map<string, Track>();
  for (const [kp, list] of raw) {
    list.sort((x, y) => x.ord - y.ord);
    const items = list.map((r): PointAnswer | RunPassed =>
      "passed" in r
        ? r
        : {
            at: r.a.at,
            form: r.a.form,
            claimed: r.a.counts,
            ...(r.a.why ? { claimedWhy: r.a.why } : {}),
            cancelled: cancelled.has(r.a.id),
            frozen: r.frozen,
            guessing: r.a.guessing === true,
            seenAt: r.seenAt,
            outcome: r.outcome,
            leftOut: r.leftOut,
          },
    );
    const { verdicts, survived, track } = foldPoint(items, readsOf(kp), rules);
    tracks.set(kp, track);
    const views: AttemptView[] = [];
    list.forEach((r, i) => {
      if ("passed" in r) return;
      const a = r.a;
      const verdict = nth(verdicts, i);
      if (verdict === null) throw new Error(`The answer ${a.id} has no verdict`);
      views.push({
        id: a.id,
        at: a.at,
        dev: a.dev,
        idea: a.idea,
        question: a.question,
        prompt: a.prompt,
        form: a.form,
        answer: a.answer,
        via: a.via,
        sitting: a.sitting ?? null,
        guessing: a.guessing === true,
        counts: verdict.counts,
        claimed: a.counts,
        why: verdict.why ?? null,
        type: types.get(a.question) ?? null,
        cancelled: cancelled.has(a.id),
        frozen: r.frozen,
        disputed: r.disputed,
        grades: r.grades,
        outcome: r.outcome,
        survived: nth(survived, i),
        questionLesson: lessonOrNull(fold.questions.get(a.question)?.lesson),
      });
    });
    evidence.set(kp, views);
  }

  const highlights = new Map<string, IdeaView["highlights"]>();
  for (const h of [...fold.highlights.values()].sort(compareEvents)) {
    if (fold.unhighlighted.has(h.id)) continue;
    const idea = resolve(h.idea);
    // The words beside it: the latest margin, else what it was made with; nothing written is no note.
    const note = (fold.margins.get(h.id)?.note ?? h.note ?? "") || null;
    if (idea !== null)
      highlights.set(idea, [
        ...(highlights.get(idea) ?? []),
        {
          id: h.id,
          lesson: lessonId(h.lesson),
          card: h.card,
          quote: h.quote,
          note,
          ...(h.place ? { place: h.place } : {}),
        },
      ]);
  }
  // Whether a lesson of the idea (its own, or one it was split from) was written to answer the report.
  const answeredBy = (idea: string, r: Stamp & { id: EventId }): boolean => {
    const seen = new Set<string>();
    for (let cur: string | null = idea, step = 0; cur !== null && step < MAX_STEPS && !seen.has(cur); step++) {
      seen.add(cur);
      for (const l of fold.lessons.get(cur) ?? [])
        if (l.told ? l.told.includes(r.id) : compareEvents(l, r) > 0) return true;
      cur = get(cur)?.origin ?? null;
    }
    return false;
  };
  const reports = new Map<string, IdeaView["reports"]>();
  const complaints = new Map<string, IdeaView["complaints"]>();
  for (const r of [...fold.reports].sort(compareEvents)) {
    const idea = resolve(r.idea);
    const note = cleanNote(r.note);
    if (idea !== null)
      reports.set(idea, [
        ...(reports.get(idea) ?? []),
        {
          id: r.id,
          what: r.what,
          ...(r.question ? { question: r.question } : {}),
          ...(r.card ? { card: r.card } : {}),
          ...(r.attempt ? { attempt: r.attempt } : {}),
          ...(note ? { note } : {}),
        },
      ]);
    if (idea === null) continue;
    const lessonLevel = r.card !== undefined || (r.question === undefined && r.attempt === undefined);
    if (!(r.what === "notTaught" || lessonLevel) || answeredBy(idea, r)) continue;
    const asked = r.question ? fold.questions.get(r.question)?.question : undefined;
    complaints.set(idea, [
      ...(complaints.get(idea) ?? []),
      {
        id: r.id,
        what: r.what,
        note,
        ...(r.card ? { card: r.card } : {}),
        ...(asked ? { question: { id: asked.id, prompt: asked.prompt } } : {}),
      },
    ]);
  }

  const cardReads = new Map<string, CardRead[]>();
  const seenRead = new Set<string>();
  for (const r of [...fold.reads].sort(compareEvents)) {
    const idea = resolve(r.idea);
    if (idea === null || seenRead.has(`${idea}/${r.lesson}/${r.card}`)) continue;
    seenRead.add(`${idea}/${r.lesson}/${r.card}`);
    cardReads.set(idea, [...(cardReads.get(idea) ?? []), { lesson: lessonId(r.lesson), card: r.card, at: r.at }]);
  }
  const checks = new Map<Hash, CheckView>();
  for (const c of [...fold.checks].sort(compareEvents)) {
    if (!checks.has(c.lesson))
      checks.set(c.lesson, {
        id: c.id,
        by: c.by,
        ok: c.ok,
        independent: c.independent,
        keyPoints: c.keyPoints ?? [],
        why: c.why ?? null,
      });
  }
  /** Made by a split that lost, and still empty and untouched: shown nowhere until something lands in it. */
  const lostAndEmpty = (id: string, children: number) => {
    const e = get(id);
    return (
      !!e?.via && !fold.stands(e.via) && children === 0 && [...e.fields.values()].every((r) => r.s.id === e.created?.id)
    );
  };
  // Anything an idea holds counts: key points, checklist items, a lesson of its own, highlights, reports.
  const hiddenIdeas = new Set<string>();
  for (const id of ideaIds) {
    const held =
      (kpsIn.get(id)?.length ?? 0) +
      (itemsIn.get(id)?.length ?? 0) +
      (fold.lessons.get(id)?.length ?? 0) +
      (highlights.get(id)?.length ?? 0) +
      (reports.get(id)?.length ?? 0);
    if (lostAndEmpty(id, held)) hiddenIdeas.add(id);
  }

  // ---- builds-on: acyclic, in the order of events
  const edges: { idea: string; on: string; at: Stamp }[] = [];
  for (const [key, e] of fold.entities) {
    const cut = key.indexOf(">");
    const reg = e.fields.get("on");
    if (cut > 0 && reg?.v === true) edges.push({ idea: key.slice(0, cut), on: key.slice(cut + 1), at: reg.s });
  }
  edges.sort((a, b) => compareEvents(a.at, b.at));
  const accepted = new Map<string, string[]>();
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (accepted.get(from) ?? []).some((n) => reaches(n, to, seen));
  };
  const elsewhere = new Map<string, string[]>();
  for (const { idea, on } of edges) {
    if (!ideaIds.has(idea) || hiddenIdeas.has(idea) || hiddenIdeas.has(on)) continue;
    const target = get(on);
    if (ideaIds.has(on)) {
      if (reaches(on, idea)) continue;
      accepted.set(idea, [...(accepted.get(idea) ?? []), on]);
    } else if (!target || isLive(target)) {
      elsewhere.set(idea, [...(elsewhere.get(idea) ?? []), on]);
    }
  }

  // ---- lessons
  const lessonHomesOf = new Map<LessonId, IdeaId[]>();
  const lessonRef = (e: EventOf<"lesson.set">, stale: boolean): LessonRef => {
    const ref: LessonRef = {
      id: lessonId(e.file),
      opener: e.opener,
      cards: e.cards,
      by: e.by,
      stale,
      checked: checks.get(e.file) ?? null,
    };
    const kept = lessonHomesOf.get(ref.id) ?? [];
    if (!kept.includes(e.idea)) lessonHomesOf.set(ref.id, [...kept, e.idea]);
    return ref;
  };
  const lessonsOf = (idea: string): { latest: LessonRef | null; earlier: LessonRef[] } => {
    const own = [...(fold.lessons.get(idea) ?? [])].sort(compareEvents);
    const newest = own.at(-1);
    if (newest)
      return {
        latest: lessonRef(newest, false),
        earlier: own
          .slice(0, -1)
          .reverse()
          .map((e) => lessonRef(e, false)),
      };
    // Made by a split and no lesson of its own yet: the source's, marked stale.
    const seen = new Set<string>([idea]);
    for (let cur = get(idea)?.origin ?? null, step = 0; cur !== null && step < MAX_STEPS && !seen.has(cur); step++) {
      seen.add(cur);
      const theirs = [...(fold.lessons.get(cur) ?? [])].sort(compareEvents);
      const newest = theirs.at(-1);
      if (newest)
        return {
          latest: lessonRef(newest, true),
          earlier: theirs
            .slice(0, -1)
            .reverse()
            .map((e) => lessonRef(e, true)),
        };
      cur = get(cur)?.origin ?? null;
    }
    return { latest: null, earlier: [] };
  };

  const held = new Set<QuestionId>(
    [...complaints.values()].flatMap((list) =>
      list.flatMap((c) => (c.what === "notTaught" && c.question ? [c.question.id] : [])),
    ),
  );

  // ---- put it together
  // A must-have, wrong answer or question written with a lesson is active only while the idea shows that lesson; one
  // written with none belongs to every lesson.
  const keyPointView = (id: string, shown: LessonId | null): KeyPointView => {
    const active = (tag: string | undefined) => tag === undefined || tag === shown;
    return {
      id: withPrefix("k", id),
      text: text(id, "text"),
      mustHaves: sorted(mustHavesIn, id)
        .filter((m) => active(get(m.id)?.get("lesson", str)))
        .map((m) => ({ id: withPrefix("m", m.id), text: text(m.id, "text") })),
      wrongs: sorted(wrongsIn, id)
        .filter((w) => active(get(w.id)?.get("lesson", str)))
        .map((w) => ({ id: withPrefix("w", w.id), text: text(w.id, "text"), why: text(w.id, "why") })),
      bank: (banks.get(id) ?? []).filter((b) => active(b.lesson)).map((b) => b.question),
      held: (banks.get(id) ?? []).filter((b) => active(b.lesson) && held.has(b.question.id)).map((b) => b.question.id),
      contextsSeen: contexts.get(id) ?? [],
      evidence: evidence.get(id) ?? [],
      readAt: readsOf(id)[0] ?? null,
      track: tracks.get(id) ?? foldPoint([], readsOf(id), rules).track,
    };
  };
  /**
   * Opened by the learner, or made by a split of an idea that was: a part of something begun has begun, so it is not
   * New.
   */
  const openedOf = (idea: string): boolean => {
    const seen = new Set<string>();
    for (let cur: string | null = idea, step = 0; cur !== null && step < MAX_STEPS && !seen.has(cur); step++) {
      seen.add(cur);
      const own = get(cur)?.get("opened", bool);
      if (own !== undefined) return own;
      cur = get(cur)?.origin ?? null;
    }
    return false;
  };
  const ideaView = (id: string): IdeaView => {
    const e = get(id);
    if (!e) throw new Error(`The idea ${id} is not in the fold`);
    const { latest, earlier } = lessonsOf(id);
    const progressOf = e.get("progress", progress);
    return {
      id: withPrefix("i", id),
      title: text(id, "title"),
      kind: e.get("kind", ideaKind) ?? "concept",
      afterThis: text(id, "afterThis"),
      sampleQuestion: e.get("sampleQuestion", str) ?? null,
      by: e.by,
      keyPoints: sorted(kpsIn, id).map((k) => keyPointView(k.id, latest?.id ?? null)),
      checklist: sorted(itemsIn, id).map((x) => ({
        id: withPrefix("x", x.id),
        text: text(x.id, "text"),
        ticked: get(x.id)?.get("ticked", bool) ?? false,
      })),
      buildsOn: (accepted.get(id) ?? []).map((idea) => withPrefix("i", idea)),
      buildsOnElsewhere: (elsewhere.get(id) ?? []).map((idea) => withPrefix("i", idea)),
      opened: openedOf(id),
      mastered: e.get("mastered", bool) ?? false,
      cardReads: cardReads.get(id) ?? [],
      frozen: isFrozen(id),
      passedRuns: passedRuns.get(id) ?? [],
      progress: progressOf ? { lesson: lessonId(progressOf.lesson), card: progressOf.card } : null,
      take: e.get("take", str) ?? null,
      size: e.get("size", oneOf("tooBig", "tooSmall")) ?? null,
      lesson: latest,
      earlierLessons: earlier,
      highlights: highlights.get(id) ?? [],
      reports: reports.get(id) ?? [],
      complaints: complaints.get(id) ?? [],
    };
  };
  const ideasOfArea = (list: Sib[]) =>
    [...list]
      .sort(byPosThenId)
      .filter((i) => !hiddenIdeas.has(i.id))
      .map((i) => ideaView(i.id));
  const areas: AreaView[] = areaIds
    .map((a) => ({
      id: withPrefix("a", a.id),
      title: text(a.id, "title"),
      afterThis: text(a.id, "afterThis"),
      by: get(a.id)?.by ?? null,
      ideas: ideasOfArea(ideasIn.get(a.id) ?? []),
    }))
    .filter((a) => !lostAndEmpty(a.id, a.ideas.length));
  const lonely = ideasOfArea(unsorted);
  if (lonely.length > 0) areas.push({ id: UNSORTED, title: "Unsorted", afterThis: "", by: null, ideas: lonely });
  if (areas.length === 0 && rootEntity?.via && !fold.stands(rootEntity.via) && !fold.hasOwnEvents(root))
    return empty({ ...base, status: "hidden" });
  // Only the points shown: the fold holds the whole lineage's answers, and a split part's are not its sibling's
  // activity.
  let lastActivity: number | null = null;
  for (const area of areas)
    for (const idea of area.ideas)
      for (const kp of idea.keyPoints)
        for (const a of kp.evidence) lastActivity = lastActivity === null ? a.at : Math.max(lastActivity, a.at);
  const criteria: Record<string, CriterionView> = {};
  for (const [id, e] of fold.entities) {
    const kind = id.startsWith("m_") ? "mustHave" : id.startsWith("w_") ? "wrong" : null;
    const parent = kind ? e.get("place", placeIn)?.parent : null;
    if (!kind || !e.created || !parent || !liveKeyPoints.has(parent)) continue;
    criteria[id] = {
      kind,
      keyPoint: withPrefix("k", parent),
      text: text(id, "text"),
      why: kind === "wrong" ? text(id, "why") : null,
      lesson: lessonOrNull(e.get("lesson", hash)),
    };
  }
  return { ...base, lastActivity, areas, criteria, [LESSON_HOMES]: lessonHomesOf };
}

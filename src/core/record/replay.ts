/**
 * Replay: from a Space's events to the Space as the learner sees it, a pure function of the set of events (not of
 * arrival order, device or clock) that repairs the raw fold (fold.ts) into derived state that is never written.
 * Callers may rely on: every live idea is in a live area or Unsorted, no key point is in two ideas, every list is
 * totally ordered, and nothing shown is uneditable; replay repairs, never refuses. The repairs: docs/decisions/0003.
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
  TargetId,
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
  TargetKind,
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
import { isTransfer } from "../learning/kinds";
import { asksOf, targetKindOf } from "../learning/catalogue";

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
  /** It answered a transfer case, which counts toward Holding. */
  readonly transfer: boolean;
  /** The target of its key point the question it answered was written for, if any. */
  readonly target: TargetId | null;
  /** A reported error: the answer counts for nothing. */
  readonly cancelled: boolean;
  /**
   * The learner said "I did say that" of this key point's part of the answer; a disputed point is never graded again,
   * so it stays noted.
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
 * same words), and which a split's part shows the lesson of. Kept on the state under a key only record/ imports, so it
 * goes wherever a copy of the state goes. Callers have the id, not this.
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

/** One thing understanding a key point lets a person do, written with the lesson: what a question is written for. */
export interface TargetView {
  readonly id: TargetId;
  readonly kind: TargetKind;
  readonly claim: string;
  /** The must-haves an answer to it shows. */
  readonly shows: readonly MustHaveId[];
  /** The wrong answer it guards against, if any. */
  readonly guards: WrongId | null;
  readonly taughtBy: { readonly card?: CardId; readonly sentence: string };
}

export interface KeyPointView {
  readonly id: KeyPointId;
  readonly text: string;
  readonly mustHaves: { readonly id: MustHaveId; readonly text: string }[];
  readonly wrongs: { readonly id: WrongId; readonly text: string; readonly why: string }[];
  /** The shown lesson's targets, in order from what must be known first. */
  readonly targets: readonly TargetView[];
  /**
   * Every lesson's targets of the key point, by id, the shown lesson's and older ones alike: Holding needs one lesson's
   * all passed, so a lesson written afresh never takes it away.
   */
  readonly lessonTargets: readonly (readonly TargetId[])[];
  /** The key point's added, unretired questions. */
  readonly bank: Question[];
  /**
   * The bank's questions the learner said were not taught, while no lesson has answered it: not asked until one does
   * (their answers' evidence would be on a point the lesson had not taught).
   */
  readonly held: readonly QuestionId[];
  /**
   * Every case any question of the key point has been set in, active or not (retired, or of an older lesson): a new
   * question's case avoids them all.
   */
  readonly casesSeen: string[];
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
   * Its evidence is on hold until it shows a new lesson: the one it shows was blamed by a report of an error or "not
   * taught", or by a failed independent check.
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
   * What the lesson shown now has been told and has not yet answered: reports of an error on a card or the lesson, and
   * of "not taught" anywhere, that no lesson says it was written to answer (`told` on `lesson.set`; an older lesson
   * answers the reports made before it). A rewrite is written from these. A reported question is replaced instead.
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
   */
  readonly status: "live" | "archived" | "retired" | "waiting" | "hidden";
  /**
   * When an "archived" Space was archived: the event's `h[0]` (the order's time, ms, never behind what its writer had
   * seen). Null otherwise.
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
  /** When the Space was made, in the event order's own time (ms; the same on every device); null while "waiting". */
  readonly created: number | null;
  /** When the latest answer on a key point it shows was given (ms), or null: its "modified" is this, else `created`. */
  readonly lastActivity: number | null;
  readonly areas: AreaView[];
  /**
   * Every must-have and wrong answer of the Space's key points, active or not, so an answer is read against the
   * criteria it was made under.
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

/** A thing placed under a parent, by its position. */
type Sib = { id: string; pos: string };
/** What each parent holds, by its id, in no order: `childrenOf` gives one parent's in position order. */
type Children = Map<string, Sib[]>;
const childrenOf = (m: Children, parent: string) => [...(m.get(parent) ?? [])].sort(byPosThenId);
const append = <K, V>(m: Map<K, V[]>, key: K, value: V) => {
  const list = m.get(key);
  if (list) list.push(value);
  else m.set(key, [value]);
};

/** The questions every reader of a settled fold asks: what a thing stands for now, where it is, what it came from. */
function lookups(fold: Fold) {
  const get = (id: string) => fold.entities.get(id);
  const text = (id: string, field: string) => get(id)?.get(field, str) ?? "";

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
   * `id`, then the thing each was split from (its origin), nearest first: at most `MAX_STEPS` of them, ending before
   * the chain loops.
   */
  const lineage = function* (id: string | null): Generator<string, void, undefined> {
    const seen = new Set<string>();
    for (let cur = id, step = 0; cur !== null && step < MAX_STEPS && !seen.has(cur); step++) {
      seen.add(cur);
      yield cur;
      cur = get(cur)?.origin ?? null;
    }
  };

  /**
   * Where `id` is placed: its parent and position; a thing made by a split and not yet placed takes its origin's
   * parent.
   */
  const placeOf = (id: string): { parent: string | null; pos: string } | null => {
    const own = get(id)?.get("place", placeIn);
    if (!own) return null;
    if (own.parent !== null) return own;
    for (const cur of lineage(get(id)?.origin ?? null)) {
      const theirs = get(cur)?.get("place", placeIn);
      if (!theirs) return null;
      if (theirs.parent !== null) return { parent: theirs.parent, pos: own.pos };
    }
    return null;
  };
  return { get, text, resolve, lineage, placeOf };
}
type Lookups = ReturnType<typeof lookups>;

/** Whether `id` is a thing of `space` now, by its placement (a deleted or moved-away thing still has one). */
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
 * Everything the Space holds that the learner can see again: a live Space's view, and an archived one's content as
 * unarchiving would bring it back. What erasing must leave unchanged in every Space that stays. A "waiting" Space is
 * empty here though it may show much once its create arrives, so the erase check refuses while one stays (erase.ts).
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
    : rootEntity.retired
      ? "retired"
      : archived !== null
        ? "archived"
        : "live";
  return {
    id: root,
    status,
    archivedAt: status === "archived" ? archived : null,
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
  const look = lookups(fold);
  // "Report an error" and "This wasn't taught" on an answer both cancel it.
  const cancelled = new Set<EventId>();
  for (const r of fold.reports) if (r.attempt) cancelled.add(r.attempt);

  const places = ideaPlaces(fold, root, look);
  const contents = contentsOf(fold, places.ideas, look.resolve);
  const highlights = highlightsOf(fold, look.resolve);
  const marks = reportsOf(fold, look);
  const hidden = hiddenIdeasOf(fold, places.ideas, contents, highlights, marks);
  const sources: Sources = {
    look,
    rules,
    ...banksOf(fold, cancelled, rules),
    contents,
    evidence: evidenceOf(fold, look, contents.keyPointsIn, cancelled, rules),
    highlights,
    marks,
    links: buildsOnOf(fold, places.ideas, hidden, look.get),
    lessons: lessonShelf(fold, look, checksOf(fold)),
    cardReads: cardReadsOf(fold, look.resolve),
  };

  const ideasOfArea = (list: Sib[]) =>
    [...list]
      .sort(byPosThenId)
      .filter((i) => !hidden.has(i.id))
      .map((i) => ideaView(sources, i.id));
  const areas: AreaView[] = places.areas
    .map((a) => ({
      id: withPrefix("a", a.id),
      title: look.text(a.id, "title"),
      afterThis: look.text(a.id, "afterThis"),
      by: look.get(a.id)?.by ?? null,
      ideas: ideasOfArea(places.ideasIn.get(a.id) ?? []),
    }))
    .filter((a) => !lostAndEmpty(fold, a.id, a.ideas.length));
  const lonely = ideasOfArea(places.unsorted);
  if (lonely.length > 0) areas.push({ id: UNSORTED, title: "Unsorted", afterThis: "", by: null, ideas: lonely });
  const rootEntity = look.get(root);
  if (areas.length === 0 && rootEntity?.via && !fold.stands(rootEntity.via) && !fold.hasOwnEvents(root))
    return empty({ ...base, status: "hidden" });
  // Only the points shown: the fold holds the whole lineage's answers, and a split part's are not its sibling's
  // activity.
  let lastActivity: number | null = null;
  for (const area of areas)
    for (const idea of area.ideas)
      for (const kp of idea.keyPoints)
        for (const a of kp.evidence) lastActivity = lastActivity === null ? a.at : Math.max(lastActivity, a.at);
  const criteria = criteriaOf(fold, contents.liveKeyPoints, look.text);
  return { ...base, lastActivity, areas, criteria, [LESSON_HOMES]: sources.lessons.homes };
}

/** What `body` works out of the settled fold once, and each idea's view reads. */
interface Sources extends Banks {
  readonly look: Lookups;
  readonly rules: Rules;
  readonly contents: Contents;
  readonly evidence: ReturnType<typeof evidenceOf>;
  readonly highlights: ReadonlyMap<string, IdeaView["highlights"]>;
  readonly marks: Marks;
  readonly links: ReturnType<typeof buildsOnOf>;
  readonly lessons: ReturnType<typeof lessonShelf>;
  readonly cardReads: ReadonlyMap<string, CardRead[]>;
}

// ---- the banks

type Banks = ReturnType<typeof banksOf>;

/** An answer's own grades, then later model grades, in the order of events. */
const gradesOf = (fold: Fold, a: EventOf<"attempt">): Grade[] => [
  ...a.grades,
  ...(fold.grades.get(a.id) ?? []).sort(compareEvents).map((g) => g.grade),
];

/**
 * Each key point's bank, each question with the lesson it was written with (which are active is decided per idea), and
 * every case its questions have been set in. A question is out once retired, or once enough of its answers were
 * disputed or credited by a model without the words they hold (the quote check): derived here, so devices agree after
 * sync.
 */
function banksOf(fold: Fold, cancelled: ReadonlySet<EventId>, rules: Rules) {
  const disputedOn = new Map<QuestionId, number>();
  const flaggedOn = new Map<QuestionId, number>();
  const bump = (m: Map<QuestionId, number>, q: QuestionId) => m.set(q, (m.get(q) ?? 0) + 1);
  for (const a of fold.attempts.values()) {
    if (cancelled.has(a.id)) continue;
    if ((fold.disputes.get(a.id)?.length ?? 0) > 0) bump(disputedOn, a.question);
    if (a.form === "typed" && creditedWithoutQuote({ answer: a.answer, grades: gradesOf(fold, a) }))
      bump(flaggedOn, a.question);
  }
  const banks = new Map<string, { question: Question; lesson: string | undefined }[]>();
  const cases = new Map<string, string[]>();
  for (const e of [...fold.questions.values()].sort(compareEvents)) {
    const q = e.question.id;
    const points = new Set(e.question.keyPoints);
    const seen = e.question.case;
    if (seen) for (const kp of points) if (!(cases.get(kp) ?? []).includes(seen)) append(cases, kp, seen);
    const out =
      fold.retiredQuestions.has(q) ||
      (disputedOn.get(q) ?? 0) >= rules.retireDisputes ||
      (flaggedOn.get(q) ?? 0) >= rules.retireQuoteFails;
    // A type this version does not know stays in the log and out of the bank.
    const asks = asksOf(e.question.asks);
    if (out || asks === null) continue;
    const question: Question = { ...e.question, asks };
    for (const kp of points) append(banks, kp, { question, lesson: e.lesson });
  }
  const targets = new Map<string, EventOf<"target.create">[]>();
  for (const e of fold.targets.values()) append(targets, e.keyPoint, e);
  return { banks, cases, targets };
}

// ---- placement

/** The Space's live areas, and its live ideas by area, those in no live area of it in Unsorted. */
function ideaPlaces(fold: Fold, root: SpaceId, look: Lookups) {
  const { get, resolve, placeOf } = look;
  const areas: Sib[] = [];
  for (const [id, e] of fold.entities) {
    if (!id.startsWith("a_") || !isLive(e)) continue;
    const home = placeOf(id);
    if (home && resolve(home.parent) === root) areas.push({ id, pos: home.pos });
  }
  areas.sort(byPosThenId);
  const areaSet = new Set(areas.map((a) => a.id));

  const ideasIn: Children = new Map();
  const unsorted: Sib[] = [];
  const ideas = new Set<string>();
  for (const [id, e] of fold.entities) {
    if (!id.startsWith("i_") || !isLive(e)) continue;
    const home = placeOf(id);
    if (!home) continue;
    const area = resolve(home.parent);
    if (area !== null) {
      const spaceOfArea = resolve(placeOf(area)?.parent);
      if (spaceOfArea !== root || !areaSet.has(area)) continue;
      append(ideasIn, area, { id, pos: home.pos });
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
    ideas.add(id);
  }
  return { areas, ideasIn, unsorted, ideas };
}

type Contents = ReturnType<typeof contentsOf>;

/** What the Space's ideas hold: their key points and checklist items, and those key points' criteria. */
function contentsOf(fold: Fold, ideas: ReadonlySet<string>, resolve: Lookups["resolve"]) {
  const keyPointsIn: Children = new Map();
  const itemsIn: Children = new Map();
  const mustHavesIn: Children = new Map();
  const wrongsIn: Children = new Map();
  const liveKeyPoints = new Set<string>();
  for (const [id, e] of fold.entities) {
    if (!isLive(e)) continue;
    const place = e.get("place", placeIn);
    if (!place) continue;
    if (id.startsWith("k_")) {
      const idea = resolve(place.parent);
      if (idea !== null && ideas.has(idea)) {
        append(keyPointsIn, idea, { id, pos: place.pos });
        liveKeyPoints.add(id);
      }
    } else if (id.startsWith("x_")) {
      const idea = resolve(place.parent);
      if (idea !== null && ideas.has(idea)) append(itemsIn, idea, { id, pos: place.pos });
    }
  }
  for (const [id, e] of fold.entities) {
    if (!isLive(e)) continue;
    const place = e.get("place", placeIn);
    if (!place || place.parent === null || !liveKeyPoints.has(place.parent)) continue;
    if (id.startsWith("m_")) append(mustHavesIn, place.parent, { id, pos: place.pos });
    else if (id.startsWith("w_")) append(wrongsIn, place.parent, { id, pos: place.pos });
  }
  return { keyPointsIn, itemsIn, mustHavesIn, wrongsIn, liveKeyPoints };
}

/** Made by a split that lost, and still empty and untouched: shown nowhere until something lands in it. */
function lostAndEmpty(fold: Fold, id: string, children: number): boolean {
  const e = fold.entities.get(id);
  return (
    !!e?.via && !fold.stands(e.via) && children === 0 && [...e.fields.values()].every((r) => r.s.id === e.created?.id)
  );
}

/** The ideas lost and empty; anything an idea holds counts: key points, items, a lesson, highlights, reports. */
function hiddenIdeasOf(
  fold: Fold,
  ideas: ReadonlySet<string>,
  contents: Contents,
  highlights: ReadonlyMap<string, readonly unknown[]>,
  marks: Marks,
): Set<string> {
  const hidden = new Set<string>();
  for (const id of ideas) {
    const held =
      (contents.keyPointsIn.get(id)?.length ?? 0) +
      (contents.itemsIn.get(id)?.length ?? 0) +
      (fold.lessons.get(id)?.length ?? 0) +
      (highlights.get(id)?.length ?? 0) +
      (marks.reports.get(id)?.length ?? 0);
    if (lostAndEmpty(fold, id, held)) hidden.add(id);
  }
  return hidden;
}

/** What each idea builds on, in the order of events: ideas here while acyclic (the later loses), or ideas elsewhere. */
function buildsOnOf(fold: Fold, ideas: ReadonlySet<string>, hidden: ReadonlySet<string>, get: Lookups["get"]) {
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
    if (!ideas.has(idea) || hidden.has(idea) || hidden.has(on)) continue;
    const target = get(on);
    if (ideas.has(on)) {
      if (reaches(on, idea)) continue;
      append(accepted, idea, on);
    } else if (!target || isLive(target)) {
      append(elsewhere, idea, on);
    }
  }
  return { accepted, elsewhere };
}

// ---- the evidence

type Attempt = EventOf<"attempt">;
/** One answer read on one key point it names; `ord` is the answer's place in the order of events. */
interface Reading {
  a: Attempt;
  ord: number;
  seenAt: number | null;
  grades: Grade[];
  disputed: boolean;
  frozen: boolean;
  outcome: Outcome | null;
  leftOut: boolean;
}
/** What the cold rule folds for a key point: its readings, and the "I already know this" runs that passed. */
type Entry = Reading | (RunPassed & { ord: number });
type Readings = ReturnType<typeof readingsOf>;

/**
 * Each key point's evidence judged by the cold rule (learning/cold.ts decides it; this gathers the facts), when each
 * idea's "I already know this" runs passed, whether an idea is frozen now, and when each key point's cards were read.
 */
function evidenceOf(fold: Fold, look: Lookups, keyPointsIn: Children, cancelled: ReadonlySet<EventId>, rules: Rules) {
  const transfers = new Set<QuestionId>();
  for (const e of fold.questions.values()) if (isTransfer(e.question)) transfers.add(e.question.id);
  const { isFrozen, frozenAt } = freezes(fold, look.lineage);
  const readsOf = firstReadsOf(fold, look.lineage);
  const readings = readingsOf(fold, cancelled, frozenAt);
  const passedRuns = passedRunsOf(readings, look.resolve, keyPointsIn, transfers, cancelled);
  const evidence = new Map<string, AttemptView[]>();
  const tracks = new Map<string, Track>();
  for (const [kp, list] of readings.byPoint) {
    const { views, track } = judge(fold, list, readsOf(kp), transfers, cancelled, rules);
    evidence.set(kp, views);
    tracks.set(kp, track);
  }
  return { evidence, tracks, passedRuns, isFrozen, readsOf };
}

/**
 * An idea is frozen while the lesson it shows (its own or inherited) was blamed, by a report on a card or on no
 * question or a failed check made while the named idea showed it. An answer is frozen if its idea's lesson had been
 * blamed before it was given; evidence before a blame stays.
 */
function freezes(fold: Fold, lineage: Lookups["lineage"]) {
  const lessonsBefore = (idea: string, before?: Stamp): EventOf<"lesson.set"> | null => {
    for (const cur of lineage(idea)) {
      const own = [...(fold.lessons.get(cur) ?? [])]
        .filter((l) => !before || compareEvents(l, before) < 0)
        .sort(compareEvents);
      const newest = own.at(-1);
      if (newest) return newest;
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
  return { isFrozen, frozenAt };
}

/** When a key point was exposed: the first read of each card that teaches it, in the lesson the read names, in time. */
function firstReadsOf(fold: Fold, lineage: Lookups["lineage"]): (kp: string) => number[] {
  const lessonFile = (idea: string, file: Hash): EventOf<"lesson.set"> | undefined => {
    for (const cur of lineage(idea)) {
      const found = (fold.lessons.get(cur) ?? []).find((l) => l.file === file);
      if (found) return found;
    }
    return undefined;
  };
  const firstReads = new Map<string, Map<string, number>>();
  for (const r of fold.reads) {
    const card = lessonFile(r.idea, r.lesson)?.cards.find((c) => c.card === r.card);
    for (const kp of card?.keyPoints ?? []) {
      const cards = firstReads.get(kp) ?? new Map<string, number>();
      const key = `${r.lesson}/${r.card}`;
      cards.set(key, Math.min(cards.get(key) ?? Infinity, r.at));
      firstReads.set(kp, cards);
    }
  }
  return (kp) => [...(firstReads.get(kp)?.values() ?? [])].sort((x, y) => x - y);
}

/**
 * Every answer in the order of events, read on each key point it names: by key point, and by answer with what holds
 * for the whole answer.
 */
function readingsOf(fold: Fold, cancelled: ReadonlySet<EventId>, frozenAt: (idea: string, at: Stamp) => boolean) {
  const byPoint = new Map<string, Entry[]>();
  const byAnswer = new Map<EventId, { seenAt: number | null; frozen: boolean; points: Map<KeyPointId, Reading> }>();
  const answered = new Map<QuestionId, number>();
  const attempts = [...fold.attempts.values()].sort(compareEvents);
  attempts.forEach((a, ord) => {
    // When its question was last answered before it, or null.
    const seenAt = answered.get(a.question) ?? null;
    if (!cancelled.has(a.id)) answered.set(a.question, a.at);
    const grades = gradesOf(fold, a);
    const frozen = frozenAt(a.idea, a);
    const points = new Map<KeyPointId, Reading>();
    for (const kp of new Set(a.keyPoints)) {
      const disputed = (fold.disputes.get(a.id) ?? []).some((d) => d.keyPoint === kp);
      const { outcome, leftOut } = readAnswer({ form: a.form, answer: a.answer, grades, disputed }, kp);
      const reading: Reading = { a, ord, seenAt, grades, disputed, frozen, outcome, leftOut };
      points.set(kp, reading);
      append(byPoint, kp, reading);
    }
    byAnswer.set(a.id, { seenAt, frozen, points });
  });
  return { attempts, byPoint, byAnswer };
}

/**
 * When each idea's passing "I already know this" runs ended: the answers that share a sitting, judged against the key
 * points the idea has now. Each pass is also added to those points' entries, just after the run's last answer.
 */
function passedRunsOf(
  readings: Readings,
  resolve: Lookups["resolve"],
  keyPointsIn: Children,
  transfers: ReadonlySet<QuestionId>,
  cancelled: ReadonlySet<EventId>,
): Map<string, number[]> {
  const runs = new Map<string, Attempt[]>();
  for (const a of readings.attempts) if (a.via === "knowIt" && a.sitting) append(runs, a.sitting, a);
  const passedRuns = new Map<string, number[]>();
  for (const members of runs.values()) {
    const idea = resolve(nth(members, 0).idea);
    const points = idea === null ? [] : (keyPointsIn.get(idea) ?? []).map((k) => withPrefix("k", k.id));
    const answersOf: RunAnswer[] = members.map((a) => {
      const answer = readings.byAnswer.get(a.id);
      return {
        transfer: transfers.has(a.question),
        cancelled: cancelled.has(a.id),
        frozen: answer?.frozen ?? false,
        guessing: a.guessing === true,
        seenBefore: answer?.seenAt !== null,
        outcomes: new Map([...(answer?.points ?? [])].map(([kp, r]) => [kp, r.outcome])),
      };
    });
    if (idea === null || !passedRun(answersOf, points)) continue;
    const last = members.at(-1);
    if (last === undefined) continue;
    const ord = readings.attempts.indexOf(last) + 0.5;
    for (const kp of points) append(readings.byPoint, kp, { passed: true, at: last.at, ord });
    append(passedRuns, idea, last.at);
  }
  return passedRuns;
}

/** A key point's entries put in order and folded by the cold rule: its answers as shown, and where the point stands. */
function judge(
  fold: Fold,
  list: Entry[],
  reads: number[],
  transfers: ReadonlySet<QuestionId>,
  cancelled: ReadonlySet<EventId>,
  rules: Rules,
): { views: AttemptView[]; track: Track } {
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
  const { verdicts, survived, track } = foldPoint(items, reads, rules);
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
      transfer: transfers.has(a.question),
      target: fold.questions.get(a.question)?.question.target ?? null,
      cancelled: cancelled.has(a.id),
      frozen: r.frozen,
      disputed: r.disputed,
      grades: r.grades,
      outcome: r.outcome,
      survived: nth(survived, i),
      questionLesson: lessonOrNull(fold.questions.get(a.question)?.lesson),
    });
  });
  return { views, track };
}

// ---- what the learner marked

/** Each idea's highlights in the order of events, with the words beside each. */
function highlightsOf(fold: Fold, resolve: Lookups["resolve"]): Map<string, IdeaView["highlights"]> {
  const highlights = new Map<string, IdeaView["highlights"]>();
  for (const h of [...fold.highlights.values()].sort(compareEvents)) {
    if (fold.unhighlighted.has(h.id)) continue;
    const idea = resolve(h.idea);
    // The words beside it: the latest margin, else what it was made with; nothing written is no note.
    const note = (fold.margins.get(h.id)?.note ?? h.note ?? "") || null;
    if (idea !== null)
      append(highlights, idea, {
        id: h.id,
        lesson: lessonId(h.lesson),
        card: h.card,
        quote: h.quote,
        note,
        ...(h.place ? { place: h.place } : {}),
      });
  }
  return highlights;
}

type Marks = ReturnType<typeof reportsOf>;

/**
 * Each idea's reports, its complaints (those no lesson of it was written to answer), and the questions held back by a
 * "not taught" complaint.
 */
function reportsOf(fold: Fold, look: Lookups) {
  // Whether a lesson of the idea (its own, or one it was split from) was written to answer the report.
  const answeredBy = (idea: string, r: Stamp & { id: EventId }): boolean => {
    for (const cur of look.lineage(idea))
      for (const l of fold.lessons.get(cur) ?? [])
        if (l.told ? l.told.includes(r.id) : compareEvents(l, r) > 0) return true;
    return false;
  };
  const reports = new Map<string, IdeaView["reports"]>();
  const complaints = new Map<string, IdeaView["complaints"]>();
  for (const r of [...fold.reports].sort(compareEvents)) {
    const idea = look.resolve(r.idea);
    if (idea === null) continue;
    const note = cleanNote(r.note);
    append(reports, idea, {
      id: r.id,
      what: r.what,
      ...(r.question ? { question: r.question } : {}),
      ...(r.card ? { card: r.card } : {}),
      ...(r.attempt ? { attempt: r.attempt } : {}),
      ...(note ? { note } : {}),
    });
    const lessonLevel = r.card !== undefined || (r.question === undefined && r.attempt === undefined);
    if (!(r.what === "notTaught" || lessonLevel) || answeredBy(idea, r)) continue;
    const asked = r.question ? fold.questions.get(r.question)?.question : undefined;
    append(complaints, idea, {
      id: r.id,
      what: r.what,
      note,
      ...(r.card ? { card: r.card } : {}),
      ...(asked ? { question: { id: asked.id, prompt: asked.prompt } } : {}),
    });
  }
  const held = new Set<QuestionId>(
    [...complaints.values()].flatMap((list) =>
      list.flatMap((c) => (c.what === "notTaught" && c.question ? [c.question.id] : [])),
    ),
  );
  return { reports, complaints, held };
}

/** Each idea's card reads: the first read of each (lesson, card), in the order of events. */
function cardReadsOf(fold: Fold, resolve: Lookups["resolve"]): Map<string, CardRead[]> {
  const cardReads = new Map<string, CardRead[]>();
  const seenRead = new Set<string>();
  for (const r of [...fold.reads].sort(compareEvents)) {
    const idea = resolve(r.idea);
    if (idea === null || seenRead.has(`${idea}/${r.lesson}/${r.card}`)) continue;
    seenRead.add(`${idea}/${r.lesson}/${r.card}`);
    append(cardReads, idea, { lesson: lessonId(r.lesson), card: r.card, at: r.at });
  }
  return cardReads;
}

// ---- lessons

/** Each lesson's independent check, by its file: the earliest in the order stands. */
function checksOf(fold: Fold): Map<Hash, CheckView> {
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
  return checks;
}

/**
 * Each idea's lessons (`of`): its own, else those of the idea it was split from, marked stale. `homes` gathers whose
 * folder holds each lesson `of` returned, so it names only the lessons of the ideas shown.
 */
function lessonShelf(fold: Fold, look: Lookups, checks: ReadonlyMap<Hash, CheckView>) {
  const homes = new Map<LessonId, IdeaId[]>();
  const ref = (e: EventOf<"lesson.set">, stale: boolean): LessonRef => {
    const lesson: LessonRef = {
      id: lessonId(e.file),
      opener: e.opener,
      cards: e.cards,
      by: e.by,
      stale,
      checked: checks.get(e.file) ?? null,
    };
    const kept = homes.get(lesson.id) ?? [];
    if (!kept.includes(e.idea)) homes.set(lesson.id, [...kept, e.idea]);
    return lesson;
  };
  /** The newest of `events` and the rest newest first; null if there are none. */
  const shelf = (events: readonly EventOf<"lesson.set">[], stale: boolean) => {
    const inOrder = [...events].sort(compareEvents);
    const newest = inOrder.at(-1);
    if (!newest) return null;
    return {
      latest: ref(newest, stale),
      earlier: inOrder
        .slice(0, -1)
        .reverse()
        .map((e) => ref(e, stale)),
    };
  };
  const of = (idea: string): { latest: LessonRef | null; earlier: LessonRef[] } => {
    const own = shelf(fold.lessons.get(idea) ?? [], false);
    if (own) return own;
    for (const cur of look.lineage(look.get(idea)?.origin ?? null)) {
      const theirs = shelf(fold.lessons.get(cur) ?? [], true);
      if (theirs) return theirs;
    }
    return { latest: null, earlier: [] };
  };
  return { of, homes };
}

// ---- put it together

/**
 * A key point as the idea showing lesson `shown` has it. A must-have, wrong answer or question written with a lesson
 * is active only while the idea shows that lesson; one written with none belongs to every lesson.
 */
function keyPointView(s: Sources, id: string, shown: LessonId | null, idea: IdeaKind): KeyPointView {
  const { get, text } = s.look;
  const active = (tag: string | undefined) => tag === undefined || tag === shown;
  const bank = (s.banks.get(id) ?? []).filter((b) => active(b.lesson));
  const readAt = s.evidence.readsOf(id);
  return {
    id: withPrefix("k", id),
    text: text(id, "text"),
    mustHaves: childrenOf(s.contents.mustHavesIn, id)
      .filter((m) => active(get(m.id)?.get("lesson", str)))
      .map((m) => ({ id: withPrefix("m", m.id), text: text(m.id, "text") })),
    wrongs: childrenOf(s.contents.wrongsIn, id)
      .filter((w) => active(get(w.id)?.get("lesson", str)))
      .map((w) => ({ id: withPrefix("w", w.id), text: text(w.id, "text"), why: text(w.id, "why") })),
    lessonTargets: lessonTargetsOf(s.targets.get(id) ?? []),
    targets: (s.targets.get(id) ?? [])
      .filter((t) => active(t.lesson))
      .sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.target < b.target ? -1 : 1))
      .map((t) => ({
        id: t.target,
        kind: targetKindOf(t.content, idea),
        claim: t.claim,
        shows: t.shows,
        guards: t.guards ?? null,
        taughtBy: t.taughtBy,
      })),
    bank: bank.map((b) => b.question),
    held: bank.filter((b) => s.marks.held.has(b.question.id)).map((b) => b.question.id),
    casesSeen: s.cases.get(id) ?? [],
    evidence: s.evidence.evidence.get(id) ?? [],
    readAt: readAt[0] ?? null,
    track: s.evidence.tracks.get(id) ?? foldPoint([], readAt, s.rules).track,
  };
}

/** A key point's targets grouped by the lesson they were written with. */
function lessonTargetsOf(targets: readonly EventOf<"target.create">[]): TargetId[][] {
  const byLesson = new Map<string, TargetId[]>();
  // In one order on every device, whatever order the lines arrived in.
  const key = (t: EventOf<"target.create">) => `${t.lesson ?? ""} ${t.pos} ${t.target}`;
  for (const t of [...targets].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)))
    append(byLesson, t.lesson ?? "", t.target);
  return [...byLesson.values()];
}

/** Opened by the learner, or made by a split of an idea that was: a part of something begun has begun. */
function openedOf(look: Lookups, idea: string): boolean {
  for (const cur of look.lineage(idea)) {
    const own = look.get(cur)?.get("opened", bool);
    if (own !== undefined) return own;
  }
  return false;
}

function ideaView(s: Sources, id: string): IdeaView {
  const { get, text } = s.look;
  const e = get(id);
  if (!e) throw new Error(`The idea ${id} is not in the fold`);
  const { latest, earlier } = s.lessons.of(id);
  const progressOf = e.get("progress", progress);
  const kind = e.get("kind", ideaKind) ?? "concept";
  return {
    id: withPrefix("i", id),
    title: text(id, "title"),
    kind,
    afterThis: text(id, "afterThis"),
    sampleQuestion: e.get("sampleQuestion", str) ?? null,
    by: e.by,
    keyPoints: childrenOf(s.contents.keyPointsIn, id).map((k) => keyPointView(s, k.id, latest?.id ?? null, kind)),
    checklist: childrenOf(s.contents.itemsIn, id).map((x) => ({
      id: withPrefix("x", x.id),
      text: text(x.id, "text"),
      ticked: get(x.id)?.get("ticked", bool) ?? false,
    })),
    buildsOn: (s.links.accepted.get(id) ?? []).map((idea) => withPrefix("i", idea)),
    buildsOnElsewhere: (s.links.elsewhere.get(id) ?? []).map((idea) => withPrefix("i", idea)),
    opened: openedOf(s.look, id),
    mastered: e.get("mastered", bool) ?? false,
    cardReads: s.cardReads.get(id) ?? [],
    frozen: s.evidence.isFrozen(id),
    passedRuns: s.evidence.passedRuns.get(id) ?? [],
    progress: progressOf ? { lesson: lessonId(progressOf.lesson), card: progressOf.card } : null,
    take: e.get("take", str) ?? null,
    size: e.get("size", oneOf("tooBig", "tooSmall")) ?? null,
    lesson: latest,
    earlierLessons: earlier,
    highlights: s.highlights.get(id) ?? [],
    reports: s.marks.reports.get(id) ?? [],
    complaints: s.marks.complaints.get(id) ?? [],
  };
}

/** Every must-have and wrong answer of the live key points, active or not, by id. */
function criteriaOf(
  fold: Fold,
  liveKeyPoints: ReadonlySet<string>,
  text: Lookups["text"],
): Record<string, CriterionView> {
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
  return criteria;
}

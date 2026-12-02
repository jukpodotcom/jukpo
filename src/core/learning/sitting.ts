/**
 * The sitting planner: what to do next in a visit, and how a visit is told
 * when it closes. The one place that decides "which Space?", "what comes next?"
 * and "what stuck?"; the service that runs a sitting (`sittings.ts`) keeps one
 * `Visit` per sitting, does what its `next` says, tells it each step that is
 * over (`done`) and what Keep going chose (`keepGoing`), and writes nothing the
 * planner decides.
 *
 * Hides the plan, which is never made as a list: `next` is asked again after
 * every answer, from the Space as the record has it and what the visit has
 * done so far (`Progress`, kept inside the `Visit`), so stopping costs nothing and a new visit picks up
 * where the record stands. A visit has an intent (`learn`, `review`, `both` or
 * `practice`), and goes, in order:
 * - a Space's first visit opens with its big picture;
 * - a key point this visit asked whose latest answer today is Partly, Not yet
 *   or a guess is re-taught at once: the cards that teach it, once a visit;
 * - a point missed today is asked again, in a new form, once `relearnSpacing`
 *   other questions have come between (a miss on a re-ask too), until it is
 *   right once or it has been asked again `relearnTries` times in the visit;
 * - before any lesson: review. `review` asks every ready point, riskiest first
 *   (an idea's points together); `both` asks the ready points of the ideas the
 *   next lesson builds on, then others, riskiest first, until `reviewBlock` of
 *   them; `learn` asks only those the next lesson builds on, as a warm-up;
 * - for `learn` and `both`, the half-finished idea, else the next new idea,
 *   once (no time budget: a visit runs until the learner stops);
 * - (a lesson ends with its own wrap-up, in the idea session: Explain it, and one
 *   question on each key point it missed; the visit has no recall round of its own);
 * - then the misses still owed a re-ask, whatever the spacing;
 * - for `practice` (and Keep going's Practise): practice, round and round
 *   until the learner stops: one question on a key point of a begun, unfrozen
 *   idea that has a question practice can ask (not a card's check, a transfer case or one held back), the weakest first
 *   (the fewest asked in this visit, then the lowest step, then the longest since it was last exposed),
 *   and of the least asked, not the idea just practised while another is there. Its answers count as
 *   any do (cold.ts: the first of the day on a point is evidence); misses are
 *   re-taught and re-asked as above;
 * - then "that's a full visit", which offers Keep going: more review, the
 *   next new idea (with a quiet note once several are new today) or
 *   practice. What Keep going chose is given until it is done (a new idea
 *   once; review and practice until there is none, practice never is), and
 *   then the planner says "everything" again; and, whatever the planner says,
 *   a visit never passes steps over without end: past `MAX_PASSED_OVER` in a
 *   row it is the full visit.
 *
 * `chooseSpace` picks the one Space for a visit with an intent: for review, the
 * most at-risk ready points (the sum of their ranks). `closeOf` says what stuck
 * and what moved, from confirmed grades only: a typed answer the model has not
 * read yet is named as waiting, never counted.
 *
 * What a caller may rely on: everything here but a `Visit` is pure and returns
 * the same for the same arguments; `next` never says "close" (only the
 * learner stops a visit), gives the same while it is not told `done`, and
 * never gives the same step twice for what `done` was told; no number of the
 * learning design is written here (see rules.ts).
 */
import { plural } from "../counts";
import type { IdeaId, KeyPointId, SittingId } from "../ids";
import { ideaIn, type AttemptView, type IdeaView, type SpaceState } from "../record/replay";
import { askable } from "./bank";
import { succeeded, waitsForModel } from "./evidence";
import type { Level } from "./levels";
import { nextNewIdea, type SpaceLearning } from "./index";
import type { Rules } from "./rules";
import { DAY_MS } from "./schedule";

/**
 * What the learner came for: a new lesson (with a warm-up on what it builds on), review of what is ready, some of both,
 * or practice on what is begun.
 */
export type Intent = "learn" | "review" | "both" | "practice";

export interface Request {
  readonly intent: Intent;
}

/** What one step of a visit is. */
export type Item =
  /** The Space's big picture, read once. */
  | { readonly kind: "overview" }
  /** A key point just missed: the cards that teach it, before it is asked again. */
  | { readonly kind: "reteach"; readonly idea: IdeaId; readonly point: KeyPointId }
  /** One review question on an idea's key points that are ready (the first is the one asked about first). */
  | { readonly kind: "question"; readonly idea: IdeaId; readonly points: readonly KeyPointId[] }
  /** The half-finished lesson of an idea, from its card. */
  | { readonly kind: "continue"; readonly idea: IdeaId }
  /** An idea not started: its lesson. */
  | { readonly kind: "new"; readonly idea: IdeaId }
  /** A key point missed today, asked again in a new form: practice (`reAsk`). */
  | { readonly kind: "reask"; readonly idea: IdeaId; readonly point: KeyPointId }
  /**
   * Practice (a practice visit, or Keep going's Practise): one question on a key point of a begun idea; it counts as
   * any answer does.
   */
  | { readonly kind: "practice"; readonly idea: IdeaId; readonly point: KeyPointId }
  /** A full visit is done: the learner may Keep going or finish. */
  | { readonly kind: "everything"; readonly more: More };

/** What Keep going can offer. */
export interface More {
  /** Ready points this visit has not asked are left. */
  readonly review: boolean;
  /** Another new idea (or the half-finished one) is there. */
  readonly newIdea: boolean;
  /** Several ideas are new today already: the offer carries a quiet note. */
  readonly manyNewToday: boolean;
  /** Practice is there: a begun idea with questions. */
  readonly practice: boolean;
}

/** What Keep going can choose at "everything". */
export type KeepGoing = "review" | "new" | "practice";

/**
 * What the visit has done so far: all the planner needs besides the record. Kept inside a `Visit`, and written only by
 * it.
 */
interface Progress {
  /** Questions given in this visit so far: the number the next one has. */
  asks: number;
  /** Each key point asked in this visit, by the number of the last question on it. */
  readonly lastAsked: Map<KeyPointId, number>;
  /** Key points a review question has spoken to. */
  readonly reviewed: Set<KeyPointId>;
  /** Key points re-taught after a miss. */
  readonly retaught: Set<KeyPointId>;
  /** How many times each key point has been asked again after a miss. */
  readonly reasked: Map<KeyPointId, number>;
  /** How many times practice has asked each key point in this visit. */
  readonly practised: Map<KeyPointId, number>;
  /** The idea practice asked last, so the next goes to another while there is one. */
  lastPractised: IdeaId | null;
  /** Ideas whose lesson was worked on in this visit and is over. */
  readonly done: Set<IdeaId>;
  /** The big picture has been shown. */
  overviewShown: boolean;
  /** What the learner chose at "everything", until it is done. */
  more: KeepGoing | null;
  /** Steps passed over (no question to give) since the last one that was not. */
  passedOver: number;
}

/**
 * The most steps in a row with no question that a visit passes over before it says "everything" (the planner ends
 * sooner; this is only so that it cannot be made not to).
 */
const MAX_PASSED_OVER = 50;

/** One visit's plan as it goes: the one place what the visit has done is kept and changed. */
export interface Visit {
  /** The next thing to do, from the record as it stands now (`c`) and what the visit has done. */
  next(c: Context): Item;
  /**
   * An item is over: `spoke` is the key points its question spoke to, or null when it had no question to give (it is
   * passed over, and not given again in this visit).
   */
  done(item: Item, spoke?: readonly KeyPointId[] | null): void;
  /** At "everything": what Keep going chose. */
  keepGoing(choice: KeepGoing): void;
}

export function createVisit(): Visit {
  const progress: Progress = {
    asks: 0,
    lastAsked: new Map(),
    reviewed: new Set(),
    retaught: new Set(),
    reasked: new Map(),
    practised: new Map(),
    lastPractised: null,
    done: new Set(),
    overviewShown: false,
    more: null,
    passedOver: 0,
  };
  return {
    next: (c) =>
      progress.passedOver >= MAX_PASSED_OVER
        ? { kind: "everything", more: { review: false, newIdea: false, manyNewToday: false, practice: false } }
        : nextItem(c, progress),
    done: (item, spoke = []) => itemDone(progress, item, spoke),
    keepGoing(choice) {
      progress.more = choice;
      progress.passedOver = 0;
    },
  };
}

function itemDone(progress: Progress, item: Item, spoke: readonly KeyPointId[] | null): void {
  progress.passedOver = spoke === null ? progress.passedOver + 1 : 0;
  const asked = (...first: readonly KeyPointId[]): void => {
    if (spoke === null) return;
    for (const p of new Set([...first, ...spoke])) progress.lastAsked.set(p, progress.asks);
    progress.asks++;
  };
  switch (item.kind) {
    case "overview":
      progress.overviewShown = true;
      return;
    case "reteach":
      progress.retaught.add(item.point);
      return;
    case "question":
      for (const p of spoke === null ? item.points : [...item.points.slice(0, 1), ...spoke]) progress.reviewed.add(p);
      return asked(...item.points.slice(0, 1));
    case "reask":
      // Passed over: no question is left to ask it with, so it is owed nothing more this visit.
      progress.reasked.set(item.point, spoke === null ? Infinity : (progress.reasked.get(item.point) ?? 0) + 1);
      return asked(item.point);
    case "practice":
      // Passed over: it has no question to give, so it is owed nothing more this visit (`practiceNext` leaves it out).
      progress.practised.set(item.point, spoke === null ? Infinity : (progress.practised.get(item.point) ?? 0) + 1);
      if (spoke !== null) progress.lastPractised = item.idea;
      return asked(item.point);
    case "continue":
    case "new":
      progress.done.add(item.idea);
      // Keep going's new idea is given once.
      progress.more = null;
      return;
    case "everything":
      return;
  }
}

// ---- the Space -----------------------------------------------------------------------------------------------------

/**
 * The ready points a review can ask (`askable`), most at risk first: the one reading of "something to review" for
 * Start, the choice of a Space, a visit's review and its close, so a point due but with nothing to ask never opens a
 * visit that asks nothing.
 */
function readyToAsk(state: SpaceState, learning: SpaceLearning): SpaceLearning["ready"] {
  return learning.ready.filter((r) => {
    const point = ideaIn(state, r.idea)?.keyPoints.find((k) => k.id === r.point);
    return point !== undefined && askable(point);
  });
}

/** How much is at risk in a Space: the sum of the ranks of the ready points a review can ask. */
const riskOf = (c: Candidate<unknown>): number => readyToAsk(c.state, c.learning).reduce((sum, r) => sum + r.rank, 0);

interface Candidate<Id> {
  readonly id: Id;
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
}

/**
 * The key points practice may ask: those of begun, unfrozen ideas with a question to ask (`askable`).
 */
export function practisable(
  state: SpaceState,
  learning: SpaceLearning,
): { idea: IdeaId; point: KeyPointId; step: number; exposedAt: number }[] {
  return ideasOf(state)
    .filter((i) => !i.frozen && (learning.ideas.get(i.id)?.level ?? "new") !== "new")
    .flatMap((i) =>
      i.keyPoints
        .filter(askable)
        .map((k) => ({ idea: i.id, point: k.id, step: k.track.step, exposedAt: k.track.exposedAt ?? 0 })),
    );
}

/**
 * Whether a visit with this intent has something to do in the Space: review needs a ready point with a question to ask,
 * learn a lesson to go on with or begin, both either, practice a begun idea with questions.
 */
export function canSit(learning: SpaceLearning, intent: Intent, state: SpaceState): boolean {
  if (intent === "practice") return practisable(state, learning).length > 0;
  const review = readyToAsk(state, learning).length > 0;
  const learn = learning.inProgress.length > 0 || learning.nextNew !== null;
  return intent === "review" ? review : intent === "learn" ? learn : review || learn;
}

/**
 * The Space a visit with `intent` is for: the one with the most at-risk ready points (to learn, risk does not matter);
 * failing that, the first with something to do. `candidates` come in the order Home shows them (the one most recently
 * worked in first), which breaks ties. Null if none has anything.
 */
export function chooseSpace<Id>(candidates: readonly Candidate<Id>[], intent: Intent): Id | null {
  let best: Candidate<Id> | null = null;
  for (const c of candidates) {
    if (!canSit(c.learning, intent, c.state)) continue;
    if (best === null || (intent !== "learn" && riskOf(c) > riskOf(best))) best = c;
  }
  return best?.id ?? null;
}

/**
 * The lesson a visit would give next: the half-finished idea, else the next new one, past any in `skip` (those it has
 * given).
 */
export function lessonNext(
  state: SpaceState,
  learning: SpaceLearning,
  skip: ReadonlySet<IdeaId> = new Set(),
): { kind: "continue" | "new"; idea: IdeaId } | null {
  const going = learning.inProgress.find((i) => !skip.has(i));
  if (going) return { kind: "continue", idea: going };
  // The next idea not yet met, past any this visit has already given (one reported or left unread is still New).
  const next = nextNewIdea(state, (id) => learning.ideas.get(id)?.level ?? "learning", skip);
  return next ? { kind: "new", idea: next } : null;
}

/**
 * Days since the last answer in the Space when that is `firstBackDays` or more, for the close's first line; null
 * otherwise (or if it never had one).
 */
export function awayFor(state: SpaceState, rules: Rules, now: number): number | null {
  if (state.lastActivity === null) return null;
  const days = (now - state.lastActivity) / DAY_MS;
  return days >= rules.firstBackDays ? days : null;
}

// ---- what comes next -----------------------------------------------------------------------------------------------

export interface Context {
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
  readonly rules: Rules;
  readonly now: number;
  /** The start of the learner's day, for "today's misses". */
  readonly dayStart: number;
  readonly request: Request;
  /** The Space has a big picture the learner has not been shown. */
  readonly overviewToShow: boolean;
}

/**
 * The points of the idea to ask together: those ready, then those that come ready within `combineDays` (not yet asked),
 * the first being the riskiest.
 */
function groupOf(first: KeyPointId, idea: IdeaId, c: Context, progress: Progress): KeyPointId[] {
  const standing = c.learning.ideas.get(idea);
  const soon = c.now + c.rules.combineDays * DAY_MS;
  const points =
    standing?.points.filter(
      (p) =>
        p.id !== first &&
        !progress.reviewed.has(p.id) &&
        !progress.lastAsked.has(p.id) &&
        (p.ready || (p.readyAt !== null && p.readyAt <= soon)),
    ) ?? [];
  return [first, ...points.sort((a, b) => Number(b.ready) - Number(a.ready)).map((p) => p.id)];
}

const ideasOf = (state: SpaceState): IdeaView[] => state.areas.flatMap((a) => a.ideas);

/**
 * Points whose latest answer today is a miss, in the order they were answered: those this visit asked (a miss on a
 * re-ask too), and those an earlier visit today left missed but not on a re-ask. Each is owed a re-ask while it has had
 * fewer than `relearnTries` in this visit.
 */
function misses(c: Context, progress: Progress): { idea: IdeaId; point: KeyPointId; at: number }[] {
  const out: { idea: IdeaId; point: KeyPointId; at: number }[] = [];
  for (const idea of ideasOf(c.state)) {
    if (idea.frozen) continue;
    for (const k of idea.keyPoints) {
      const last = [...k.evidence].reverse().find((a) => !a.cancelled && a.outcome !== null);
      // A miss to learn from: Partly, Not yet, or a guess.
      const outcome = last?.outcome;
      if (
        !last ||
        !outcome ||
        last.at < c.dayStart ||
        !(outcome.mark === "partly" || outcome.mark === "notYet" || last.guessing)
      )
        continue;
      if (!progress.lastAsked.has(k.id) && last.why === "reAsk") continue;
      if ((progress.reasked.get(k.id) ?? 0) >= c.rules.relearnTries) continue;
      out.push({ idea: idea.id, point: k.id, at: last.at });
    }
  }
  return out.sort((a, b) => a.at - b.at || (a.point < b.point ? -1 : 1));
}

/** The ideas whose first card was read today, in the order of the Space. */
const newToday = (state: SpaceState, dayStart: number): IdeaView[] =>
  ideasOf(state).filter((i) => i.cardReads.length > 0 && Math.min(...i.cardReads.map((r) => r.at)) >= dayStart);

/** The next thing to do (`Visit.next`). */
function nextItem(c: Context, progress: Progress): Item {
  const { state, learning, request, rules } = c;
  const intent = request.intent;

  if (c.overviewToShow && !progress.overviewShown) return { kind: "overview" };

  // A miss is taught again at once, from the cards that teach it.
  const owed = misses(c, progress);
  const reteach = owed.find((o) => progress.lastAsked.has(o.point) && !progress.retaught.has(o.point));
  if (reteach) return { kind: "reteach", idea: reteach.idea, point: reteach.point };

  // Then asked again, once other questions have come between.
  const spaced = (point: KeyPointId): boolean => {
    const last = progress.lastAsked.get(point);
    return last === undefined || progress.asks - last - 1 >= rules.relearnSpacing;
  };
  const due = owed.find((o) => spaced(o.point));
  if (due) return { kind: "reask", idea: due.idea, point: due.point };

  // Ready points not yet asked in this visit, riskiest first.
  const ready = readyToAsk(state, learning).filter(
    (r) => !progress.reviewed.has(r.point) && !progress.lastAsked.has(r.point),
  );
  const lesson = lessonNext(state, learning, progress.done);
  const learns = intent === "learn" || intent === "both";

  // A practice visit: practice, round and round.
  if (intent === "practice" && progress.more === null) {
    const p = practiceNext(c, progress);
    if (p) return p;
  }

  // Before any lesson: review, as the intent has it.
  if (intent !== "practice" && progress.more === null && progress.done.size === 0) {
    // The ideas the next lesson builds on: what a learning visit warms up on first.
    const builds = new Set(learns && lesson ? (ideaIn(state, lesson.idea)?.buildsOn ?? []) : []);
    const warmUp = ready.find((r) => builds.has(r.idea));
    if (warmUp) return question(c, progress, warmUp.idea, warmUp.point);
    const others = ready.find((r) => !builds.has(r.idea));
    if (others && intent === "review") return question(c, progress, others.idea, others.point);
    if (others && intent === "both") {
      // Beyond the warm-up, only `reviewBlock` points before the lesson; the rest wait for Keep going. With no lesson,
      // no cap.
      const prereqPoints = new Set([...builds].flatMap((i) => learning.ideas.get(i)?.points.map((p) => p.id) ?? []));
      const asked = [...progress.reviewed].filter((p) => !prereqPoints.has(p)).length;
      if (lesson === null || asked < rules.reviewBlock) return question(c, progress, others.idea, others.point);
    }
  }

  // The lesson, once, or again when Keep going chose a new idea.
  if (lesson && ((learns && progress.more === null && progress.done.size === 0) || progress.more === "new"))
    return lesson;

  // The misses still owed, whatever the spacing.
  if (owed[0]) return { kind: "reask", idea: owed[0].idea, point: owed[0].point };

  // Keep going, as chosen.
  if (progress.more === "review" && ready[0]) return question(c, progress, ready[0].idea, ready[0].point);
  const practice = practiceNext(c, progress);
  if (progress.more === "practice" && practice) return practice;

  return {
    kind: "everything",
    more: {
      review: ready.length > 0,
      newIdea: lesson !== null,
      manyNewToday: newToday(state, c.dayStart).length >= 2,
      practice: practice !== null,
    },
  };
}

/**
 * The next practice question's point: the fewest asked in this visit, then the lowest step, then the longest since it
 * was last exposed; another idea than the last practised while there is one.
 */
function practiceNext(c: Context, progress: Progress): Item | null {
  const asked = (p: KeyPointId) => progress.practised.get(p) ?? 0;
  const order = practisable(c.state, c.learning)
    .filter((p) => Number.isFinite(asked(p.point)))
    .sort(
      (a, b) =>
        asked(a.point) - asked(b.point) || a.step - b.step || a.exposedAt - b.exposedAt || (a.point < b.point ? -1 : 1),
    );
  // Among the least asked, another idea than the last practised while there is one: weakness first, then the mix.
  const [fewest] = order;
  const least = fewest ? order.filter((p) => asked(p.point) === asked(fewest.point)) : [];
  const next = least.find((p) => p.idea !== progress.lastPractised) ?? order[0];
  return next ? { kind: "practice", idea: next.idea, point: next.point } : null;
}

/** A review question about `point` and its idea's other points that come ready together. */
const question = (c: Context, progress: Progress, idea: IdeaId, point: KeyPointId): Item => ({
  kind: "question",
  idea,
  points: groupOf(point, idea, c, progress),
});

// ---- the close -----------------------------------------------------------------------------------------------------

/** What a sitting leaves the learner with, as sentences. Nothing here is a count of what waits. */
export interface Close {
  /**
   * What stuck, first: "Back after 3 weeks: you still had 14 of 18 points." Null when no point was answered cold and
   * confirmed.
   */
  readonly stuck: string | null;
  /**
   * Cold answers the model has not read yet, and those you and the grader read differently: named, never counted in
   * `stuck`.
   */
  readonly pending: string | null;
  /** Ideas that changed level. */
  readonly moved: readonly string[];
  /** When this Space has something ready again. */
  readonly next: string | null;
  /** "4 answers were practice, because notes were open just before." */
  readonly practice: readonly string[];
  /** How many questions were answered. */
  readonly answered: number;
}

const PRACTICE_BECAUSE: Partial<Record<NonNullable<AttemptView["why"]>, string>> = {
  notesOpen: "notes were open just before",
  notFirstToday: "the point had already been answered today",
  seenRecently: "the question had been seen lately",
  guessing: "they were marked as guesses",
};

/**
 * One practice line: "4 answers were practice, because notes were open just before." The one place the wording is made.
 */
const practiceLine = (n: number, because: string): string =>
  `${plural(n, "answer was", "answers were")} practice, because ${because}.`;

/** How long, as a person says it: "3 weeks", "10 days". */
function spanWord(days: number): string {
  const d = Math.round(days);
  if (d >= 14) return `${Math.round(d / 7)} weeks`;
  return plural(d, "day");
}

/** When something is next ready, as a day word: "tomorrow", "in 3 days". */
function whenWord(at: number, now: number): string {
  const days = Math.ceil((at - now) / DAY_MS);
  return days <= 1 ? "tomorrow" : days < 14 ? `in ${days} days` : `in ${Math.round(days / 7)} weeks`;
}

const LEVEL_WORD: Record<Level, string> = {
  new: "New",
  learning: "Learning",
  learned: "Learned",
  holding: "Holding",
  mastered: "Mastered",
};

/**
 * What the sitting `id` came to: `before` is the Space's learning when it began, `after` now (the record read again).
 * Only confirmed cold grades say what stuck: a point counts once, by its last cold answer in the sitting.
 */
export function closeOf(input: {
  id: SittingId;
  state: SpaceState;
  before: SpaceLearning;
  after: SpaceLearning;
  now: number;
  away: number | null;
}): Close {
  const { state, before, after, now } = input;
  const mine: AttemptView[] = [];
  for (const idea of state.areas.flatMap((a) => a.ideas))
    for (const k of idea.keyPoints)
      for (const a of k.evidence) if (a.sitting === input.id && !a.cancelled && !mine.includes(a)) mine.push(a);
  const answered = new Set(mine.map((a) => a.id)).size;

  // What stuck: each point once, by its last cold answer in the sitting (`attempt`: that answer, as what waits is
  // counted).
  const cold = new Map<KeyPointId, { attempt: AttemptView["id"]; ok: boolean; confirmed: boolean; pending: boolean }>();
  for (const idea of state.areas.flatMap((a) => a.ideas)) {
    for (const k of idea.keyPoints) {
      const last = [...k.evidence]
        .reverse()
        .find(
          (a) =>
            a.sitting === input.id && a.counts === "cold" && !a.cancelled && (a.outcome !== null || waitsForModel(a)),
        );
      // Words no one has graded yet have no outcome: they wait for the model.
      if (last)
        cold.set(k.id, {
          attempt: last.id,
          ...(last.outcome
            ? { ok: succeeded(last.outcome.mark), confirmed: last.outcome.confirmed, pending: last.outcome.pending }
            : { ok: false, confirmed: false, pending: true }),
        });
    }
  }
  const settled = [...cold.values()].filter((v) => v.confirmed);
  const kept = settled.filter((v) => v.ok).length;
  // What waits is answers, not points: one answer on several points (a whole-idea question) is one.
  const answers = (which: (v: { confirmed: boolean; pending: boolean }) => boolean): number =>
    new Set([...cold.values()].filter(which).map((v) => v.attempt)).size;
  const waiting = answers((v) => v.pending);
  const unsettled = answers((v) => !v.confirmed && !v.pending);
  const lead = input.away !== null ? `Back after ${spanWord(input.away)}: you still had` : "You still had";
  const stuck = settled.length > 0 ? `${lead} ${kept} of ${plural(settled.length, "point")}.` : null;
  const sentences = [
    waiting > 0
      ? `${plural(waiting, "answer is", "answers are")} still being read; your levels move ` +
        `once ${waiting === 1 ? "it is" : "they are"}.`
      : null,
    unsettled > 0
      ? `${plural(unsettled, "answer is", "answers are")} being looked at again: you and the ` +
        `grader read ${unsettled === 1 ? "it" : "them"} differently.`
      : null,
  ].filter((x): x is string => x !== null);
  const pending = sentences.length > 0 ? sentences.join(" ") : null;

  const moved: string[] = [];
  for (const [id, was] of before.ideas) {
    const now_ = after.ideas.get(id);
    if (!now_ || now_.level === was.level) continue;
    const title = ideaIn(state, id)?.title;
    if (title) moved.push(`${title}: ${LEVEL_WORD[was.level]} to ${LEVEL_WORD[now_.level]}`);
  }

  const soonest = [...after.ideas.values()]
    .flatMap((i) => i.points)
    .flatMap((p) => (!p.ready && p.readyAt !== null && p.readyAt > now ? [p.readyAt] : []))
    .sort((a, b) => a - b)[0];
  const next =
    readyToAsk(state, after).length > 0
      ? "Something here is ready for the next sitting."
      : soonest !== undefined
        ? `The next of this will be ready ${whenWord(soonest, now)}.`
        : null;

  const why = new Map<string, number>();
  for (const a of mine) {
    if (a.counts !== "practice" || a.why === null) continue;
    const because = PRACTICE_BECAUSE[a.why];
    if (because) why.set(because, (why.get(because) ?? 0) + 1);
  }
  const practice = [...why].map(([because, n]) => practiceLine(n, because));

  return { stuck, pending, moved, next, practice, answered };
}

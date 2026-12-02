/**
 * The sitting planner: what to do next in a visit, and how a visit is told when it closes. The service that runs a
 * sitting (`sittings.ts`) keeps one `Visit`, does what `next` says, tells it each step that is over (`done`) and what
 * Keep going chose (`keepGoing`), and writes nothing the planner decides.
 *
 * Hides the plan, which is never made as a list: `next` is asked again after every answer from the record and what the
 * visit has done (`Progress`), so stopping costs nothing. A visit has an intent (`learn`, `review`, `both`, `practice`)
 * and goes, in order:
 * - a Space's first visit opens with its big picture;
 * - a point missed today is re-taught once, then asked again in a new form after `relearnSpacing` other questions,
 * until
 *   right once or `relearnTries` re-asks;
 * - before any lesson, review: the ready points the next lesson builds on, then (`review`, `both`) others, riskiest
 *   first, `both` stopping at `reviewBlock`;
 * - for `learn` and `both`, the half-finished idea, else the next new idea, once;
 * - then the misses still owed a re-ask, whatever the spacing;
 * - for `practice` (and Keep going's Practise), round and round until the learner stops, weakest point first;
 * - then "that's a full visit", which offers Keep going. A visit never passes steps over without end: past
 *   `MAX_PASSED_OVER` in a row it is the full visit.
 *
 * `chooseSpace` picks the Space for an intent (for review, the most at-risk ready points). `closeOf` says what stuck
 * and
 * what moved from confirmed grades only: a typed answer the model has not read yet is named as waiting, never counted.
 *
 * Callers may rely on: everything here but a `Visit` is pure; `next` never says "close" (only the learner stops a
 * visit), gives the same until told `done`, and never gives the same step twice for what `done` was told; no number of
 * the learning design is written here (see rules.ts).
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

export type Intent = "learn" | "review" | "both" | "practice";

export interface Request {
  readonly intent: Intent;
}

export type Item =
  | { readonly kind: "overview" }
  | { readonly kind: "reteach"; readonly idea: IdeaId; readonly point: KeyPointId }
  /** One review question on an idea's ready key points, the first being the one asked about first. */
  | { readonly kind: "question"; readonly idea: IdeaId; readonly points: readonly KeyPointId[] }
  | { readonly kind: "continue"; readonly idea: IdeaId }
  | { readonly kind: "new"; readonly idea: IdeaId }
  | { readonly kind: "reask"; readonly idea: IdeaId; readonly point: KeyPointId }
  | { readonly kind: "practice"; readonly idea: IdeaId; readonly point: KeyPointId }
  | { readonly kind: "everything"; readonly more: More };

export interface More {
  readonly review: boolean;
  readonly newIdea: boolean;
  /** Several ideas are new today already, so the offer carries a quiet note. */
  readonly manyNewToday: boolean;
  readonly practice: boolean;
}

export type KeepGoing = "review" | "new" | "practice";

/** All the planner needs besides the record; written only by its `Visit`. */
interface Progress {
  asks: number;
  readonly lastAsked: Map<KeyPointId, number>;
  readonly reviewed: Set<KeyPointId>;
  readonly retaught: Set<KeyPointId>;
  readonly reasked: Map<KeyPointId, number>;
  readonly practised: Map<KeyPointId, number>;
  lastPractised: IdeaId | null;
  readonly done: Set<IdeaId>;
  overviewShown: boolean;
  more: KeepGoing | null;
  passedOver: number;
}

// Only a guard: the planner ends sooner.
const MAX_PASSED_OVER = 50;

export interface Visit {
  next(c: Context): Item;
  /**
   * An item is over: `spoke` is the key points its question spoke to, or null when it had no question to give (it is
   * passed over, and not given again in this visit).
   */
  done(item: Item, spoke?: readonly KeyPointId[] | null): void;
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
      progress.reasked.set(item.point, spoke === null ? Infinity : (progress.reasked.get(item.point) ?? 0) + 1);
      return asked(item.point);
    case "practice":
      // Passed over (null): owed nothing more this visit, and `practiceNext` leaves it out.
      progress.practised.set(item.point, spoke === null ? Infinity : (progress.practised.get(item.point) ?? 0) + 1);
      if (spoke !== null) progress.lastPractised = item.idea;
      return asked(item.point);
    case "continue":
    case "new":
      progress.done.add(item.idea);
      progress.more = null;
      return;
    case "everything":
      return;
  }
}

// ---- the Space -----------------------------------------------------------------------------------------------------

/**
 * The one reading of "something to review", so a point due but with nothing to ask never opens a visit that asks
 * nothing.
 */
function readyToAsk(state: SpaceState, learning: SpaceLearning): SpaceLearning["ready"] {
  return learning.ready.filter((r) => {
    const point = ideaIn(state, r.idea)?.keyPoints.find((k) => k.id === r.point);
    return point !== undefined && askable(point);
  });
}

const riskOf = (c: Candidate<unknown>): number => readyToAsk(c.state, c.learning).reduce((sum, r) => sum + r.rank, 0);

interface Candidate<Id> {
  readonly id: Id;
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
}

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

export function canSit(learning: SpaceLearning, intent: Intent, state: SpaceState): boolean {
  if (intent === "practice") return practisable(state, learning).length > 0;
  const review = readyToAsk(state, learning).length > 0;
  const learn = learning.inProgress.length > 0 || learning.nextNew !== null;
  return intent === "review" ? review : intent === "learn" ? learn : review || learn;
}

/**
 * The Space with the most at-risk ready points (to learn, risk does not matter), else the first with something to do;
 * null if none. `candidates` come in the order Home shows them, which breaks ties.
 */
export function chooseSpace<Id>(candidates: readonly Candidate<Id>[], intent: Intent): Id | null {
  let best: Candidate<Id> | null = null;
  for (const c of candidates) {
    if (!canSit(c.learning, intent, c.state)) continue;
    if (best === null || (intent !== "learn" && riskOf(c) > riskOf(best))) best = c;
  }
  return best?.id ?? null;
}

/** The half-finished idea, else the next new one, past any in `skip` (those the visit has given). */
export function lessonNext(
  state: SpaceState,
  learning: SpaceLearning,
  skip: ReadonlySet<IdeaId> = new Set(),
): { kind: "continue" | "new"; idea: IdeaId } | null {
  const going = learning.inProgress.find((i) => !skip.has(i));
  if (going) return { kind: "continue", idea: going };
  const next = nextNewIdea(state, (id) => learning.ideas.get(id)?.level ?? "learning", skip);
  return next ? { kind: "new", idea: next } : null;
}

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
  readonly dayStart: number;
  readonly request: Request;
  readonly overviewToShow: boolean;
}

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
 * Points whose latest answer today is a miss, in answer order, including those an earlier visit left missed (but not on
 * a re-ask). Each is owed a re-ask while it has had fewer than `relearnTries` in this visit.
 */
function misses(c: Context, progress: Progress): { idea: IdeaId; point: KeyPointId; at: number }[] {
  const out: { idea: IdeaId; point: KeyPointId; at: number }[] = [];
  for (const idea of ideasOf(c.state)) {
    if (idea.frozen) continue;
    for (const k of idea.keyPoints) {
      const last = [...k.evidence].reverse().find((a) => !a.cancelled && a.outcome !== null);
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

const newToday = (state: SpaceState, dayStart: number): IdeaView[] =>
  ideasOf(state).filter((i) => i.cardReads.length > 0 && Math.min(...i.cardReads.map((r) => r.at)) >= dayStart);

function nextItem(c: Context, progress: Progress): Item {
  const { state, learning, request, rules } = c;
  const intent = request.intent;

  if (c.overviewToShow && !progress.overviewShown) return { kind: "overview" };

  const owed = misses(c, progress);
  const reteach = owed.find((o) => progress.lastAsked.has(o.point) && !progress.retaught.has(o.point));
  if (reteach) return { kind: "reteach", idea: reteach.idea, point: reteach.point };

  const spaced = (point: KeyPointId): boolean => {
    const last = progress.lastAsked.get(point);
    return last === undefined || progress.asks - last - 1 >= rules.relearnSpacing;
  };
  const due = owed.find((o) => spaced(o.point));
  if (due) return { kind: "reask", idea: due.idea, point: due.point };

  const ready = readyToAsk(state, learning).filter(
    (r) => !progress.reviewed.has(r.point) && !progress.lastAsked.has(r.point),
  );
  const lesson = lessonNext(state, learning, progress.done);
  const learns = intent === "learn" || intent === "both";

  if (intent === "practice" && progress.more === null) {
    const p = practiceNext(c, progress);
    if (p) return p;
  }

  if (intent !== "practice" && progress.more === null && progress.done.size === 0) {
    const builds = new Set(learns && lesson ? (ideaIn(state, lesson.idea)?.buildsOn ?? []) : []);
    const warmUp = ready.find((r) => builds.has(r.idea));
    if (warmUp) return question(c, progress, warmUp.idea, warmUp.point);
    const others = ready.find((r) => !builds.has(r.idea));
    if (others && intent === "review") return question(c, progress, others.idea, others.point);
    if (others && intent === "both") {
      // Beyond the warm-up, only `reviewBlock` points before the lesson; with no lesson, no cap.
      const prereqPoints = new Set([...builds].flatMap((i) => learning.ideas.get(i)?.points.map((p) => p.id) ?? []));
      const asked = [...progress.reviewed].filter((p) => !prereqPoints.has(p)).length;
      if (lesson === null || asked < rules.reviewBlock) return question(c, progress, others.idea, others.point);
    }
  }

  if (lesson && ((learns && progress.more === null && progress.done.size === 0) || progress.more === "new"))
    return lesson;

  if (owed[0]) return { kind: "reask", idea: owed[0].idea, point: owed[0].point };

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
 * The fewest asked in this visit, then the lowest step, then the longest since exposed; another idea than the last
 * while there is one.
 */
function practiceNext(c: Context, progress: Progress): Item | null {
  const asked = (p: KeyPointId) => progress.practised.get(p) ?? 0;
  const order = practisable(c.state, c.learning)
    .filter((p) => Number.isFinite(asked(p.point)))
    .sort(
      (a, b) =>
        asked(a.point) - asked(b.point) || a.step - b.step || a.exposedAt - b.exposedAt || (a.point < b.point ? -1 : 1),
    );
  const [fewest] = order;
  const least = fewest ? order.filter((p) => asked(p.point) === asked(fewest.point)) : [];
  const next = least.find((p) => p.idea !== progress.lastPractised) ?? order[0];
  return next ? { kind: "practice", idea: next.idea, point: next.point } : null;
}

const question = (c: Context, progress: Progress, idea: IdeaId, point: KeyPointId): Item => ({
  kind: "question",
  idea,
  points: groupOf(point, idea, c, progress),
});

// ---- the close -----------------------------------------------------------------------------------------------------

/** Sentences, never a count of what waits. */
export interface Close {
  /**
   * What stuck, first ("Back after 3 weeks: you still had 14 of 18 points."); null when no point was confirmed cold.
   */
  readonly stuck: string | null;
  /** Cold answers not yet read, or read differently by the learner and grader; never counted in `stuck`. */
  readonly pending: string | null;
  readonly moved: readonly string[];
  readonly next: string | null;
  readonly practice: readonly string[];
  readonly answered: number;
}

const PRACTICE_BECAUSE: Partial<Record<NonNullable<AttemptView["why"]>, string>> = {
  notesOpen: "notes were open just before",
  notFirstToday: "the point had already been answered today",
  seenRecently: "the question had been seen lately",
  guessing: "they were marked as guesses",
};

const practiceLine = (n: number, because: string): string =>
  `${plural(n, "answer was", "answers were")} practice, because ${because}.`;

function spanWord(days: number): string {
  const d = Math.round(days);
  if (d >= 14) return `${Math.round(d / 7)} weeks`;
  return plural(d, "day");
}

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

/** A point counts once, by its last cold answer in the sitting; only confirmed cold grades say what stuck. */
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

  const cold = new Map<KeyPointId, { attempt: AttemptView["id"]; ok: boolean; confirmed: boolean; pending: boolean }>();
  for (const idea of state.areas.flatMap((a) => a.ideas)) {
    for (const k of idea.keyPoints) {
      const last = [...k.evidence]
        .reverse()
        .find(
          (a) =>
            a.sitting === input.id && a.counts === "cold" && !a.cancelled && (a.outcome !== null || waitsForModel(a)),
        );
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
  // What waits is counted in answers, not points: a whole-idea question is one.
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

/**
 * The sitting planner: what to do next in a visit, and how a visit is told
 * when it closes. The one place that decides "which Space?", "what comes next?"
 * and "what stuck?"; the service that runs a sitting (`sittings.ts`) only does
 * what `nextItem` says, tells the planner what was done (`itemDone`), and
 * writes nothing the planner decides.
 *
 * Hides the plan, which is never made as a list: `nextItem` is asked again after
 * every answer, from the Space as the record has it and what the visit has
 * done so far (`Progress`), so stopping costs nothing and a new visit picks up
 * where the record stands. A visit has an intent (`learn`, `review` or `both`),
 * and goes, in order:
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
 * - after a lesson, a recall round: one question on each of its key points, in
 *   a form other than the cards' checks, practice (`inLesson`);
 * - then the misses still owed a re-ask, whatever the spacing;
 * - then "that's a full visit", which offers Keep going: more review, the
 *   next new idea (with a quiet note once several are new today) or practice
 *   on today's ideas. What Keep going chose is `progress.more`, and the
 *   planner says "everything" again when that is done.
 *
 * `chooseSpace` picks the one Space for a visit with an intent: for review, the
 * most at-risk ready points (the sum of their ranks). `closeOf` says what stuck
 * and what moved, from confirmed grades only: a typed answer the model has not
 * read yet is named as waiting, never counted.
 *
 * What a caller may rely on: everything here but `itemDone` is pure and returns
 * the same for the same arguments; `nextItem` never says "close" (only the
 * learner stops a visit) and never gives the same step twice for what
 * `itemDone` was told; no number of the learning design is written here (see
 * rules.ts).
 */
import type { IdeaId, KeyPointId, SittingId } from "../ids";
import { ideaIn, type AttemptView, type IdeaView, type SpaceState } from "../record/replay";
import { succeeded } from "./evidence";
import type { Level } from "./levels";
import { nextNewIdea, type SpaceLearning } from "./index";
import type { Rules } from "./rules";
import { DAY_MS } from "./schedule";

/** What the learner came for: a new lesson (with a warm-up on what it builds on), review of what is ready, or some of both. */
export type Intent = "learn" | "review" | "both";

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
  /** After a lesson read in this visit: one question on one of its key points, not a card's check; practice (`inLesson`). */
  | { readonly kind: "recall"; readonly idea: IdeaId; readonly point: KeyPointId }
  /** A key point missed today, asked again in a new form: practice (`reAsk`). */
  | { readonly kind: "reask"; readonly idea: IdeaId; readonly point: KeyPointId }
  /** Keep going's practice on a point of today's ideas, in a new form: practice (`reAsk`). */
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
  /** Practice on today's ideas is there. */
  readonly practice: boolean;
}

/** What the visit has done so far: all the planner needs besides the record. The service that runs the visit keeps it and tells it `itemDone`; the planner reads it. */
export interface Progress {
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
  /** Key points a lesson's recall round has asked. */
  readonly recalled: Set<KeyPointId>;
  /** Key points Keep going's practice has asked. */
  readonly practiced: Set<KeyPointId>;
  /** Ideas whose lesson was worked on in this visit and is over. */
  readonly done: Set<IdeaId>;
  /** The big picture has been shown. */
  overviewShown: boolean;
  /** What the learner chose at "everything", until it is given. */
  more: "review" | "new" | "practice" | null;
}

export const newProgress = (): Progress => ({
  asks: 0, lastAsked: new Map(), reviewed: new Set(), retaught: new Set(), reasked: new Map(), recalled: new Set(), practiced: new Set(), done: new Set(), overviewShown: false, more: null,
});

/**
 * An item is over: `spoke` is the key points its question spoke to, or null when it had no question to give (it is passed over,
 * and not given again in this visit). The one place `Progress` is written, so the service and the planner agree on what was done.
 */
export function itemDone(progress: Progress, item: Item, spoke: readonly KeyPointId[] | null = []): void {
  const asked = (first: KeyPointId): void => {
    if (spoke === null) return;
    for (const p of new Set([first, ...spoke])) progress.lastAsked.set(p, progress.asks);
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
      for (const p of spoke === null ? item.points : [item.points[0]!, ...spoke]) progress.reviewed.add(p);
      return asked(item.points[0]!);
    case "reask":
      // Passed over: no question is left to ask it with, so it is owed nothing more this visit.
      progress.reasked.set(item.point, spoke === null ? Infinity : (progress.reasked.get(item.point) ?? 0) + 1);
      return asked(item.point);
    case "recall":
      progress.recalled.add(item.point);
      return asked(item.point);
    case "practice":
      progress.practiced.add(item.point);
      return asked(item.point);
    case "continue":
    case "new":
      progress.done.add(item.idea);
      return;
    case "everything":
      return;
  }
}

// ---- the Space -----------------------------------------------------------------------------------------------------

/** How much is at risk in a Space: the sum of the ranks of its ready points. */
export const riskOf = (learning: SpaceLearning): number => learning.ready.reduce((sum, r) => sum + r.rank, 0);

export interface Candidate<Id> {
  readonly id: Id;
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
}

/** Whether a visit with this intent has something to do in the Space: review needs a point ready, learn a lesson to go on with or begin, both either. */
export function canSit(learning: SpaceLearning, intent: Intent): boolean {
  const review = learning.ready.length > 0;
  const learn = learning.inProgress.length > 0 || learning.nextNew !== null;
  return intent === "review" ? review : intent === "learn" ? learn : review || learn;
}

/**
 * The Space a visit with `intent` is for: the one with the most at-risk ready points (to learn, risk does not matter); failing
 * that, the first with something to do. `candidates` come in the order Home shows them (the one most recently worked in first),
 * which breaks ties. Null if none has anything.
 */
export function chooseSpace<Id>(candidates: readonly Candidate<Id>[], intent: Intent): Id | null {
  let best: Candidate<Id> | null = null;
  for (const c of candidates) {
    if (!canSit(c.learning, intent)) continue;
    if (best === null || (intent !== "learn" && riskOf(c.learning) > riskOf(best.learning))) best = c;
  }
  return best?.id ?? null;
}

/** The lesson a visit would give next: the half-finished idea, else the next new one, past any in `skip` (those it has given). */
export function lessonNext(state: SpaceState, learning: SpaceLearning, skip: ReadonlySet<IdeaId> = new Set()): { kind: "continue" | "new"; idea: IdeaId } | null {
  const going = learning.inProgress.find((i) => !skip.has(i));
  if (going) return { kind: "continue", idea: going };
  // The next idea not yet met, past any this visit has already given (one reported or left unread is still New).
  const next = nextNewIdea(state, (id) => learning.ideas.get(id)?.level ?? "learning", skip);
  return next ? { kind: "new", idea: next } : null;
}

/** Days since the last answer in the Space when that is `firstBackDays` or more, for the close's first line; null otherwise (or if it never had one). */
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

/** The points of the idea to ask together: those ready, then those that come ready within `combineDays` (not yet asked), the first being the riskiest. */
function groupOf(first: KeyPointId, idea: IdeaId, c: Context, progress: Progress): KeyPointId[] {
  const standing = c.learning.ideas.get(idea);
  const soon = c.now + c.rules.combineDays * DAY_MS;
  const points = standing?.points.filter((p) => p.id !== first && !progress.reviewed.has(p.id) && !progress.lastAsked.has(p.id) && (p.ready || (p.readyAt !== null && p.readyAt <= soon))) ?? [];
  return [first, ...points.sort((a, b) => Number(b.ready) - Number(a.ready)).map((p) => p.id)];
}

const ideasOf = (state: SpaceState): IdeaView[] => state.areas.flatMap((a) => a.ideas);

/**
 * Points whose latest answer today is a miss, in the order they were answered: those this visit asked (a miss on a re-ask too),
 * and those an earlier visit today left missed but not on a re-ask. Each is owed a re-ask while it has had fewer than
 * `relearnTries` in this visit.
 */
function misses(c: Context, progress: Progress): { idea: IdeaId; point: KeyPointId; at: number }[] {
  const out: { idea: IdeaId; point: KeyPointId; at: number }[] = [];
  for (const idea of ideasOf(c.state)) {
    if (idea.frozen) continue;
    for (const k of idea.keyPoints) {
      const last = [...k.evidence].reverse().find((a) => !a.cancelled && a.outcome !== null);
      // A miss to learn from: Partly, Not yet, or a guess.
      if (!last || last.at < c.dayStart || !(last.outcome!.mark === "partly" || last.outcome!.mark === "notYet" || last.guessing)) continue;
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

/** The next thing to do. */
export function nextItem(c: Context, progress: Progress): Item {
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
  const ready = learning.ready.filter((r) => !progress.reviewed.has(r.point) && !progress.lastAsked.has(r.point));
  const lesson = lessonNext(state, learning, progress.done);
  const learns = intent !== "review";

  // Before any lesson: review, as the intent has it.
  if (progress.more === null && progress.done.size === 0) {
    // The ideas the next lesson builds on: what a learning visit warms up on first.
    const builds = new Set(learns && lesson ? (ideaIn(state, lesson.idea)?.buildsOn ?? []) : []);
    const warmUp = ready.find((r) => builds.has(r.idea));
    if (warmUp) return question(c, progress, warmUp.idea, warmUp.point);
    const others = ready.find((r) => !builds.has(r.idea));
    if (others && intent === "review") return question(c, progress, others.idea, others.point);
    if (others && intent === "both") {
      // Beyond the warm-up, only `reviewBlock` points before the lesson; the rest wait for Keep going. With no lesson, no cap.
      const prereqPoints = new Set([...builds].flatMap((i) => learning.ideas.get(i)?.points.map((p) => p.id) ?? []));
      const asked = [...progress.reviewed].filter((p) => !prereqPoints.has(p)).length;
      if (lesson === null || asked < rules.reviewBlock) return question(c, progress, others.idea, others.point);
    }
  }

  // The lesson, once, or again when Keep going chose a new idea.
  if (lesson && ((learns && progress.more === null && progress.done.size === 0) || progress.more === "new")) return lesson;

  // A recall round on each lesson read in this visit, a question on each of its key points.
  for (const id of progress.done) {
    const view = ideaIn(state, id);
    if (!view || view.frozen) continue;
    const point = view.keyPoints.find((k) => !progress.recalled.has(k.id));
    if (point) return { kind: "recall", idea: id, point: point.id };
  }

  // The misses still owed, whatever the spacing.
  if (owed[0]) return { kind: "reask", idea: owed[0].idea, point: owed[0].point };

  // Keep going, as chosen.
  if (progress.more === "review" && ready[0]) return question(c, progress, ready[0].idea, ready[0].point);
  const practice = practiceFor(c, progress);
  if (progress.more === "practice" && practice) return { kind: "practice", idea: practice.idea, point: practice.point };

  return {
    kind: "everything",
    more: { review: ready.length > 0, newIdea: lesson !== null, manyNewToday: newToday(state, c.dayStart).length >= 2, practice: practice !== null },
  };
}

/** A point of an idea worked on today to practice: the ones not yet practiced first, the first of them in the Space's order. */
function practiceFor(c: Context, progress: Progress): { idea: IdeaId; point: KeyPointId } | null {
  const today = new Set<IdeaId>([...newToday(c.state, c.dayStart).map((i) => i.id), ...progress.done]);
  for (const idea of ideasOf(c.state)) {
    if (idea.frozen || !(today.has(idea.id) || idea.keyPoints.some((k) => k.evidence.some((a) => !a.cancelled && a.at >= c.dayStart)))) continue;
    const point = idea.keyPoints.find((k) => !progress.practiced.has(k.id));
    if (point) return { idea: idea.id, point: point.id };
  }
  return null;
}

/** A review question about `point` and its idea's other points that come ready together. */
const question = (c: Context, progress: Progress, idea: IdeaId, point: KeyPointId): Item => ({ kind: "question", idea, points: groupOf(point, idea, c, progress) });

// ---- the close -----------------------------------------------------------------------------------------------------

/** What a sitting leaves the learner with, as sentences. Nothing here is a count of what waits. */
export interface Close {
  /** What stuck, first: "Back after 3 weeks: you still had 14 of 18 points." Null when no point was answered cold and confirmed. */
  readonly stuck: string | null;
  /** Cold answers the model has not read yet, and those you and the grader read differently: named, never counted in `stuck`. */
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
  notReady: "the point was not due yet",
  seenRecently: "the question had been seen lately",
  guessing: "they were marked as guesses",
};

/** One practice line: "4 answers were practice, because notes were open just before." The one place the wording is made. */
const practiceLine = (n: number, because: string): string => `${n} ${n === 1 ? "answer was" : "answers were"} practice, because ${because}.`;

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** How long, as a person says it: "3 weeks", "10 days". */
export function spanWord(days: number): string {
  const d = Math.round(days);
  if (d >= 14) return `${Math.round(d / 7)} weeks`;
  return `${d} ${plural(d, "day", "days")}`;
}

/** When something is next ready, as a day word: "tomorrow", "in 3 days". */
export function whenWord(at: number, now: number): string {
  const days = Math.ceil((at - now) / DAY_MS);
  return days <= 1 ? "tomorrow" : days < 14 ? `in ${days} days` : `in ${Math.round(days / 7)} weeks`;
}

const LEVEL_WORD: Record<Level, string> = { new: "New", learning: "Learning", learned: "Learned", holding: "Holding", mastered: "Mastered" };

/**
 * What the sitting `id` came to: `before` is the Space's learning when it began, `after` now (the record read again). Only confirmed
 * cold grades say what stuck: a point counts once, by its last cold answer in the sitting.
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
  for (const idea of state.areas.flatMap((a) => a.ideas)) for (const k of idea.keyPoints) for (const a of k.evidence) if (a.sitting === input.id && !a.cancelled && !mine.includes(a)) mine.push(a);
  const answered = new Set(mine.map((a) => a.id)).size;

  // What stuck: each point once, by its last cold answer in the sitting.
  const cold = new Map<KeyPointId, { ok: boolean; confirmed: boolean; pending: boolean }>();
  for (const idea of state.areas.flatMap((a) => a.ideas)) {
    for (const k of idea.keyPoints) {
      const last = [...k.evidence].reverse().find((a) => a.sitting === input.id && a.counts === "cold" && !a.cancelled && a.outcome !== null);
      if (last) cold.set(k.id, { ok: succeeded(last.outcome!.mark), confirmed: last.outcome!.confirmed, pending: last.outcome!.pending });
    }
  }
  const settled = [...cold.values()].filter((v) => v.confirmed);
  const kept = settled.filter((v) => v.ok).length;
  const waiting = [...cold.values()].filter((v) => v.pending).length;
  const unsettled = [...cold.values()].filter((v) => !v.confirmed && !v.pending).length;
  const lead = input.away !== null ? `Back after ${spanWord(input.away)}: you still had` : "You still had";
  const stuck = settled.length > 0 ? `${lead} ${kept} of ${settled.length} ${plural(settled.length, "point", "points")}.` : null;
  const sentences = [
    waiting > 0 ? `${waiting} ${plural(waiting, "answer is", "answers are")} still being read; your levels move once ${plural(waiting, "it is", "they are")}.` : null,
    unsettled > 0 ? `${unsettled} ${plural(unsettled, "answer is", "answers are")} being looked at again: you and the grader read ${plural(unsettled, "it", "them")} differently.` : null,
  ].filter((x): x is string => x !== null);
  const pending = sentences.length > 0 ? sentences.join(" ") : null;

  const moved: string[] = [];
  for (const [id, was] of before.ideas) {
    const now_ = after.ideas.get(id);
    if (!now_ || now_.level === was.level) continue;
    const title = ideaIn(state, id)?.title;
    if (title) moved.push(`${title}: ${LEVEL_WORD[was.level]} to ${LEVEL_WORD[now_.level]}`);
  }

  const soonest = [...after.ideas.values()].flatMap((i) => i.points).filter((p) => !p.ready && p.readyAt !== null && p.readyAt > now).map((p) => p.readyAt!).sort((a, b) => a - b)[0];
  const next = after.ready.length > 0 ? "Something here is ready for the next sitting." : soonest !== undefined ? `The next of this will be ready ${whenWord(soonest, now)}.` : null;

  const why = new Map<string, number>();
  for (const a of mine) {
    if (a.counts !== "practice" || a.why === null) continue;
    const because = PRACTICE_BECAUSE[a.why];
    if (because) why.set(because, (why.get(because) ?? 0) + 1);
  }
  const practice = [...why].map(([because, n]) => practiceLine(n, because));

  return { stuck, pending, moved, next, practice, answered };
}

/**
 * The sitting planner: what to do next in a sitting, and how a sitting is told
 * when it closes. The one place that decides "which Space?", "what comes next?"
 * and "what stuck?"; the service that runs a sitting (`sittings.ts`) only does
 * what `nextItem` says and writes nothing the planner decides.
 *
 * Hides the plan, which is never made as a list: `nextItem` is asked again after
 * every answer, from the Space as the record has it and what the sitting has
 * done so far (`Progress`), so stopping costs nothing and a new sitting picks up
 * where the record stands. In order:
 * - a Space's first sitting opens with its big picture;
 * - a two-minute sitting is the rules' `twoMinuteQuestions` questions, most at
 *   risk first (no refreshers, no new material; but with nothing ready at all,
 *   the first cards of the half-read or next idea);
 * - otherwise, by time (`secondsPer`, never counts): refreshers and revisits
 *   take about the rules' `revisitShare` of the sitting, riskiest first, an
 *   idea's points together; then the half-finished idea (else the next new
 *   idea) takes the rest; then today's misses, asked again in a new form;
 * - a refresher card comes right before the question of a point, only after a
 *   break: the learner has been away from the Space longer than that point's
 *   gap (measured when the sitting began, so the sitting's own answers end the
 *   break and the next sitting asks the point cold), at most `maxRefreshers` in
 *   a sitting; the most forgotten first. The refreshed point is then asked on
 *   its own, and that answer is practice;
 * - revisits only, and the first sitting back (`firstBackDays` with no answer
 *   in the Space), have no new material unless nothing at all is ready;
 * - with no new material to give, revisits may use the whole sitting.
 * An item is admitted if the sitting has time left when it begins, so the last
 * one may run over a little; a lesson is paused at a card, never cut. Time spent
 * is the larger of the estimates and the clock, so a slow reader's sitting ends
 * when its length has really passed.
 *
 * `chooseSpace` picks the one Space for a sitting: the most at-risk ready points
 * (the sum of their ranks). `closeOf` says what stuck and what moved, from
 * confirmed grades only: a typed answer the model has not read yet is named as
 * waiting, never counted.
 *
 * What a caller may rely on: everything here is pure and returns the same for
 * the same arguments; `nextItem` is "close" only when nothing is left to do or
 * time is up; no number of the learning design is written here (see rules.ts).
 */
import type { IdeaId, KeyPointId, SittingId } from "../ids";
import type { AttemptView, IdeaView, SpaceState } from "../replay";
import { needsWhole } from "./bank";
import { succeeded } from "./evidence";
import type { Level } from "./levels";
import type { SpaceLearning } from "./index";
import type { Rules } from "./rules";
import { DAY_MS } from "./schedule";

/** The lengths Start offers, in minutes. */
export const LENGTHS = [2, 5, 10, 20] as const;
export type Length = (typeof LENGTHS)[number];

export interface Request {
  readonly length: Length;
  /** The learner chose revisits only. */
  readonly revisitsOnly: boolean;
}

/** What one step of a sitting is. */
export type Item =
  /** The Space's big picture, read once. */
  | { readonly kind: "overview" }
  /** A 20-second reminder of one key point, before its question. */
  | { readonly kind: "refresher"; readonly idea: IdeaId; readonly point: KeyPointId }
  /** One question on an idea's key points that are ready (the first is the one asked about first). `afterRefresher`: the points were just reminded of (and are only those), so the answer is practice. */
  | { readonly kind: "question"; readonly idea: IdeaId; readonly points: readonly KeyPointId[]; readonly afterRefresher: boolean }
  /** The half-finished lesson of an idea, from its card. */
  | { readonly kind: "continue"; readonly idea: IdeaId }
  /** An idea not started: its lesson. */
  | { readonly kind: "new"; readonly idea: IdeaId }
  /** A key point missed earlier today, asked again in a new form: practice only. */
  | { readonly kind: "reask"; readonly idea: IdeaId; readonly point: KeyPointId }
  | { readonly kind: "close" };

/** What the sitting has done so far: all the planner needs besides the record. The service that runs the sitting keeps it; the planner only reads it. */
export interface Progress {
  /** Estimated seconds spent (`secondsOf`), by kind. */
  seconds: { revisit: number; fresh: number; reask: number };
  /** Questions asked in revisits. */
  questions: number;
  /** Key points a revisit question has spoken to. */
  readonly asked: Set<KeyPointId>;
  /** Key points a refresher was shown for. */
  readonly refreshed: Set<KeyPointId>;
  /** Key points asked again. */
  readonly reasked: Set<KeyPointId>;
  /** Ideas whose lesson was worked on in this sitting and is over (finished, or paused for time). */
  readonly done: Set<IdeaId>;
  /** The big picture has been shown. */
  overviewShown: boolean;
}

export const newProgress = (): Progress => ({ seconds: { revisit: 0, fresh: 0, reask: 0 }, questions: 0, asked: new Set(), refreshed: new Set(), reasked: new Set(), done: new Set(), overviewShown: false });

/** What an item is estimated to take, in seconds. A lesson's cards are counted as they are shown. */
export function secondsOf(item: Item, state: SpaceState, learning: SpaceLearning, rules: Rules): number {
  const per = rules.secondsPer;
  switch (item.kind) {
    case "overview": return per.card;
    case "refresher": return per.refresher;
    case "question": {
      const idea = ideaOf(state, item.idea);
      const first = learning.ideas.get(item.idea)?.points.find((p) => p.id === item.points[0]);
      return first?.needsTyped || (item.points.length > 1 && idea && !needsWhole(idea)) ? per.typed : per.tap;
    }
    case "reask": return per.tap;
    case "continue":
    case "new":
    case "close": return 0;
  }
}

export const ideaOf = (state: SpaceState, id: IdeaId): IdeaView | undefined => state.areas.flatMap((a) => a.ideas).find((i) => i.id === id);

// ---- the Space -----------------------------------------------------------------------------------------------------

/** How much is at risk in a Space: the sum of the ranks of its ready points. */
export const riskOf = (learning: SpaceLearning): number => learning.ready.reduce((sum, r) => sum + r.rank, 0);

export interface Candidate<Id> {
  readonly id: Id;
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
}

/** Whether the Space has something a sitting could do: a point ready, a lesson half read, or an idea not started. */
export const canSit = (learning: SpaceLearning): boolean => learning.ready.length > 0 || learning.inProgress.length > 0 || learning.nextNew !== null;

/**
 * The Space a sitting is for: the one with the most at-risk ready points; failing that, the first with a lesson to go on with or
 * begin. `candidates` come in the order Home shows them (the one most recently worked in first), which breaks ties. Null if none
 * has anything.
 */
export function chooseSpace<Id>(candidates: readonly Candidate<Id>[]): Id | null {
  let best: Candidate<Id> | null = null;
  for (const c of candidates) {
    if (!canSit(c.learning)) continue;
    if (best === null || riskOf(c.learning) > riskOf(best.learning)) best = c;
  }
  return best?.id ?? null;
}

/** Days since the last answer in the Space when that is `firstBackDays` or more; null when the learner is not "first back" (or has never answered). */
export function awayFor(state: SpaceState, rules: Rules, now: number): number | null {
  if (state.lastActivity === null) return null;
  const days = (now - state.lastActivity) / DAY_MS;
  return days >= rules.firstBackDays ? days : null;
}

// ---- what comes next -----------------------------------------------------------------------------------------------

/** The points of the idea to ask together: those ready, then those that come ready within `combineDays` (not yet asked), the first being the riskiest. */
function groupOf(first: KeyPointId, idea: IdeaId, learning: SpaceLearning, rules: Rules, now: number, progress: Progress): KeyPointId[] {
  const standing = learning.ideas.get(idea);
  const soon = now + rules.combineDays * DAY_MS;
  const points = standing?.points.filter((p) => p.id !== first && !progress.asked.has(p.id) && (p.ready || (p.readyAt !== null && p.readyAt <= soon))) ?? [];
  return [first, ...points.sort((a, b) => Number(b.ready) - Number(a.ready)).map((p) => p.id)];
}

/** After a break longer than the point's gap, how forgotten it is: the time since its last cold answer in its own gaps (0 if no break, or it was never answered cold). */
function forgotten(point: KeyPointId, idea: IdeaView | undefined, silence: number | null, now: number): number {
  const track = idea?.keyPoints.find((k) => k.id === point)?.track;
  if (!track || silence === null || track.lastColdAt === null || track.gapMs <= 0 || silence <= track.gapMs) return 0;
  return (now - track.lastColdAt) / track.gapMs;
}

/**
 * Points missed (Partly or Not yet) or guessed today that nothing has been asked of since, in the order they were answered: what a
 * sitting's last part asks again, and what carries to the next sitting if this one runs out.
 */
export function owedReasks(state: SpaceState, dayStart: number, asked: ReadonlySet<KeyPointId> = new Set()): { idea: IdeaId; point: KeyPointId; at: number }[] {
  const out: { idea: IdeaId; point: KeyPointId; at: number }[] = [];
  for (const area of state.areas) {
    for (const idea of area.ideas) {
      if (idea.frozen) continue;
      for (const k of idea.keyPoints) {
        const last = [...k.evidence].reverse().find((a) => !a.cancelled && a.outcome !== null);
        if (!last || last.at < dayStart || asked.has(k.id)) continue;
        const missed = last.outcome!.mark === "partly" || last.outcome!.mark === "notYet" || last.guessing;
        if (missed && last.why !== "reAsk") out.push({ idea: idea.id, point: k.id, at: last.at });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at || (a.point < b.point ? -1 : 1));
}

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
  /** `awayFor` for the Space at the sitting's start (it is the sitting's own answers that end it, so it is asked once). */
  readonly away: number | null;
  /** Milliseconds since the Space's last answer when the sitting began, or null if it never had one: what a break is measured by. */
  readonly silence: number | null;
  /** Real seconds since the sitting began (the clock's, not the estimates'). */
  readonly elapsed: number;
}

/** The next thing to do. */
export function nextItem(c: Context, progress: Progress): Item {
  const { state, learning, rules, request } = c;
  const budget = request.length * 60;
  const { seconds } = progress;
  const spent = Math.max(seconds.revisit + seconds.fresh + seconds.reask, c.elapsed);

  if (c.overviewToShow && !progress.overviewShown) return { kind: "overview" };

  const readyLeft = learning.ready.filter((r) => !progress.asked.has(r.point));

  if (request.length === LENGTHS[0]) {
    // Three questions, most at risk first; nothing else.
    const top = readyLeft[0];
    if (progress.questions < rules.twoMinuteQuestions && top) return question(c, progress, top.idea, top.point);
    // Nothing is ready at all (a Space of ideas not yet met): the first cards of the next idea, not an empty close. A lesson is paused at a card when the two minutes are up.
    if (progress.questions === 0 && learning.ready.length === 0 && !request.revisitsOnly && spent < budget) {
      const going = learning.inProgress.find((i) => !progress.done.has(i));
      const next = going ?? (learning.nextNew && !progress.done.has(learning.nextNew) ? learning.nextNew : null);
      if (next) return { kind: going ? "continue" : "new", idea: next };
    }
    return { kind: "close" };
  }

  // Revisits: the riskiest ready point's idea, its points together.
  const ideaForNew = (): { kind: "continue" | "new"; idea: IdeaId } | null => {
    const going = learning.inProgress.find((i) => !progress.done.has(i));
    if (going) return { kind: "continue", idea: going };
    const next = learning.nextNew;
    return next && !progress.done.has(next) ? { kind: "new", idea: next } : null;
  };
  const wantsNew = !request.revisitsOnly && (c.away === null || learning.ready.length === 0);
  const fresh = wantsNew ? ideaForNew() : null;
  const cap = fresh ? budget * rules.revisitShare : budget;
  const top = readyLeft[0];
  if (top && seconds.revisit < cap && spent < budget) return question(c, progress, top.idea, top.point);

  // Then the lesson: the half-finished idea, else the next new one, in the time that is left.
  if (fresh && spent < budget) return fresh;

  // Then today's misses again, in a new form.
  if (spent < budget) {
    const owed = owedReasks(state, c.dayStart, progress.reasked)[0];
    if (owed) return { kind: "reask", idea: owed.idea, point: owed.point };
  }
  return { kind: "close" };
}

/** A question about `point` and its idea's other points that come ready together, with a refresher first when the point is long forgotten. */
function question(c: Context, progress: Progress, idea: IdeaId, point: KeyPointId): Item {
  const { learning, rules, now, state } = c;
  const view = ideaOf(state, idea);
  const points = groupOf(point, idea, learning, rules, now, progress);
  // At most `maxRefreshers` a sitting, and none in a two-minute one; the most forgotten point of the group gets it.
  if (c.request.length !== LENGTHS[0] && progress.refreshed.size < rules.maxRefreshers) {
    const lost = points
      .filter((p) => !progress.refreshed.has(p) && !progress.asked.has(p))
      .map((p) => ({ p, by: forgotten(p, view, c.silence, now) }))
      .filter((x) => x.by > 0)
      .sort((a, b) => b.by - a.by)[0];
    if (lost) return { kind: "refresher", idea, point: lost.p };
  }
  // A refreshed point is asked on its own: its answer is practice, and the others' must not be.
  const reminded = points.filter((p) => progress.refreshed.has(p));
  if (reminded.length > 0) return { kind: "question", idea, points: reminded, afterRefresher: true };
  return { kind: "question", idea, points, afterRefresher: false };
}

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
  /** "4 answers were practice because notes were open." */
  readonly practice: readonly string[];
  /** How many questions were answered. */
  readonly answered: number;
}

const PRACTICE_BECAUSE: Partial<Record<NonNullable<AttemptView["why"]>, string>> = {
  notesOpen: "notes were open",
  notFirstToday: "the point had already been answered today",
  notReady: "the point was not due yet",
  seenRecently: "the question had been seen lately",
  guessing: "they were marked as guesses",
  afterRefresher: "you had just been reminded",
};

/** One practice line: "4 answers were practice because notes were open." The one place the wording is made. */
const practiceLine = (n: number, because: string): string => `${n} ${n === 1 ? "answer was" : "answers were"} practice because ${because}.`;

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
    waiting > 0 ? `${waiting} ${plural(waiting, "answer is", "answers are")} still being read, and ${plural(waiting, "is", "are")} not counted yet.` : null,
    unsettled > 0 ? `${unsettled} ${plural(unsettled, "answer is", "answers are")} being looked at again: you and the grader read ${plural(unsettled, "it", "them")} differently.` : null,
  ].filter((x): x is string => x !== null);
  const pending = sentences.length > 0 ? sentences.join(" ") : null;

  const moved: string[] = [];
  for (const [id, was] of before.ideas) {
    const now_ = after.ideas.get(id);
    if (!now_ || now_.level === was.level) continue;
    const title = ideaOf(state, id)?.title;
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

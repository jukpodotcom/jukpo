/**
 * The learning/ folder owns how ideas stand, the order they are met in, and
 * what a learner is asked next: every number (rules), cold evidence (cold),
 * what an answer says about a key point (evidence), levels, when a point comes back (schedule), which question
 * comes next (bank), what a sitting does next (sitting), when a part is offered
 * a split or a merge (size), a question's kind (kinds) and checking answers by
 * code (taps, fill, marks). All of it is pure: a function of a replayed Space,
 * the rules and `now`; nothing here writes.
 *
 * Learning: how a Space's ideas stand, for every screen that says so. The one
 * function a caller needs is `learningOf(state, rules, now)`; the rules it
 * applies are decided in `cold`, `evidence`, `levels` and `schedule`, and
 * nothing here re-decides them.
 *
 * Hides: which idea is next, and the order the learner meets the ideas
 * after it (`nextNewIdeas`, `ideasFrom`: what is prepared ahead), the ranking
 * of the points that are ready, and the memo. `learningOf` is memoised on
 * (state, rules, the minute), so a screen may ask on every render; a window that gains focus, or a minute that
 * passes while a Space is shown, asks again with a later `now`.
 *
 * What a caller may rely on: the result is a pure function of its arguments
 * (and of `now` only through its minute); nothing is written; `ready` is
 * never shown as a count, it is for the sitting's planner; a Space that
 * is not live has no ideas, so no standings.
 */
import type { AreaId, IdeaId, KeyPointId } from "../ids";
import type { SpaceState } from "../record/replay";
import { levelsOf, type IdeaStanding, type Level } from "./levels";
import { rankOf } from "./schedule";
import type { Rules } from "./rules";

export type { IdeaStanding, Level, PointStanding } from "./levels";
export { levelGroup } from "./levels";

export interface SpaceLearning {
  readonly ideas: ReadonlyMap<IdeaId, IdeaStanding>;
  /** Points ready now, most at risk first. Never shown as a count. */
  readonly ready: readonly { point: KeyPointId; idea: IdeaId; rank: number }[];
  /**
   * Ideas with a lesson under way (`hasLesson`: begun or not, read to its end or not), in the Space's order: for
   * Continue and the sitting.
   */
  readonly inProgress: readonly IdeaId[];
  readonly nextNew: IdeaId | null;
  /**
   * Where the learner is in the Space: the first idea in the Space's order not yet finished — a lesson partly read, or
   * the next New idea — whichever comes first. What the Space's page marks as the place to go on from.
   */
  readonly here: IdeaId | null;
}

/** An idea still being learned, not frozen, that has a lesson: what Continue offers. */
const hasLesson = (s: IdeaStanding | undefined): boolean => s?.level === "learning" && !s.frozen && s.lesson !== null;

/**
 * Of those, one whose lesson is begun and not read to its end: where `here` stops (a lesson not begun, or read through,
 * is not a place to go on from).
 */
const partlyRead = (s: IdeaStanding | undefined): boolean => {
  const lesson = s?.lesson ?? null;
  return hasLesson(s) && lesson !== null && lesson.cardsRead > 0 && lesson.cardsRead < lesson.cards;
};

/**
 * The first New idea in the Space's order whose builds-on ideas are all opened, else the first New idea.
 * Builds-on counts within the Space only.
 */
export function nextNewIdea(
  state: SpaceState,
  levelOf: (idea: IdeaId) => Level,
  skip: ReadonlySet<IdeaId> = new Set(),
): IdeaId | null {
  let first: IdeaId | null = null;
  for (const area of state.areas) {
    for (const idea of area.ideas) {
      if (levelOf(idea.id) !== "new" || skip.has(idea.id)) continue;
      first ??= idea.id;
      if (idea.buildsOn.every((b) => levelOf(b) !== "new")) return idea.id;
    }
  }
  return first;
}

/** The Space's next `count` New ideas: the levels' `nextNew`, then the one after it by the same rule, and so on. */
export function nextNewIdeas(state: SpaceState, count: number, rules: Rules, now: number): IdeaId[] {
  const standing = learningOf(state, rules, now).ideas;
  const taken = new Set<IdeaId>();
  const out: IdeaId[] = [];
  while (out.length < count) {
    const next = nextNewIdea(state, (id) => (taken.has(id) ? "learning" : (standing.get(id)?.level ?? "learning")));
    if (next === null) break;
    taken.add(next);
    out.push(next);
  }
  return out;
}

/**
 * Where the learner is, for what they meet next: an area whose ideas were just written, an idea they opened, or (none)
 * the Space opened.
 */
export type Place = { readonly area: AreaId } | { readonly idea: IdeaId };

/**
 * The one order the learner meets ideas in, from a place: areas in order, ideas in order. From an area, its ideas and
 * on; from an idea, those after it and on; from the Space (null), its next New idea (what Start would pick:
 * `nextNewIdeas`) and on. Only ideas not yet opened and with key points, whether or not they have a lesson yet.
 */
export function ideasFrom(state: SpaceState, from: Place | null, rules: Rules, now: number): IdeaId[] {
  const all = state.areas.flatMap((a) => a.ideas.map((i) => ({ area: a.id, idea: i })));
  const next = from === null ? nextNewIdeas(state, 1, rules, now)[0] : undefined;
  const at =
    from === null
      ? all.findIndex((x) => x.idea.id === next)
      : "area" in from
        ? all.findIndex((x) => x.area === from.area)
        : all.findIndex((x) => x.idea.id === from.idea) + 1;
  if (at < 0 || (from !== null && "idea" in from && at === 0)) return [];
  return all
    .slice(at)
    .filter((x) => !x.idea.opened && x.idea.keyPoints.length > 0)
    .map((x) => x.idea.id);
}

const memo = new WeakMap<SpaceState, { rules: Rules; minute: number; result: SpaceLearning }>();

export function learningOf(state: SpaceState, rules: Rules, now: number): SpaceLearning {
  const minute = Math.floor(now / 60_000);
  const hit = memo.get(state);
  if (hit && hit.rules === rules && hit.minute === minute) return hit.result;

  const ideas = new Map<IdeaId, IdeaStanding>();
  const builtOn = new Map<IdeaId, number>();
  const order: IdeaId[] = [];
  for (const area of state.areas) {
    for (const idea of area.ideas) {
      ideas.set(idea.id, levelsOf(idea, rules, now));
      order.push(idea.id);
      for (const b of idea.buildsOn) builtOn.set(b, (builtOn.get(b) ?? 0) + 1);
    }
  }

  // Ranked by (time since ready ÷ its gap) × (1 + the ideas that build on its idea), then the one ready longest, then
  // by id.
  const ready: { point: KeyPointId; idea: IdeaId; rank: number; at: number }[] = [];
  for (const [idea, standing] of ideas) {
    for (const p of standing.points) {
      if (!p.ready) continue;
      ready.push({ point: p.id, idea, rank: rankOf(p.overdue, builtOn.get(idea) ?? 0), at: p.readyAt ?? 0 });
    }
  }
  ready.sort((a, b) => b.rank - a.rank || a.at - b.at || (a.point < b.point ? -1 : a.point > b.point ? 1 : 0));

  const nextNew = nextNewIdea(state, (id) => ideas.get(id)?.level ?? "learning");
  const result: SpaceLearning = {
    ideas,
    ready: ready.map(({ point, idea, rank }) => ({ point, idea, rank })),
    inProgress: order.filter((id) => hasLesson(ideas.get(id))),
    nextNew,
    here: order.find((id) => id === nextNew || partlyRead(ideas.get(id))) ?? null,
  };
  memo.set(state, { rules, minute, result });
  return result;
}

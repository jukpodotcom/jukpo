/**
 * Learning: how a Space's ideas stand, for every screen that says so. The one
 * function a caller needs is `learningOf(state, rules, now)`; the rules it
 * applies are decided in `cold`, `evidence`, `levels` and `schedule`, and
 * nothing here re-decides them.
 *
 * Hides: which idea is next (D26), the ranking of the points that are ready,
 * and the memo. `learningOf` is memoised on (state, rules, the minute), so a
 * screen may ask on every render; a window that gains focus, or a minute that
 * passes while a Space is shown, asks again with a later `now`.
 *
 * What a caller may rely on: the result is a pure function of its arguments
 * (and of `now` only through its minute); nothing is written; `ready` is
 * never shown as a count (D41), it is for the sitting's planner; a Space that
 * is not live has no ideas, so no standings.
 */
import type { IdeaId, KeyPointId } from "../ids";
import type { SpaceState } from "../replay";
import { levelsOf, type IdeaStanding, type Level } from "./levels";
import { minutesFor, rankOf } from "./schedule";
import type { Rules } from "./rules";

export type { IdeaStanding, Level, PointStanding } from "./levels";

export interface SpaceLearning {
  readonly ideas: ReadonlyMap<IdeaId, IdeaStanding>;
  /** Points ready now, most at risk first. Never shown as a count. */
  readonly ready: readonly { point: KeyPointId; idea: IdeaId; rank: number }[];
  /** Ideas whose lesson is partly read, for Continue. */
  readonly inProgress: readonly IdeaId[];
  readonly nextNew: IdeaId | null;
  /** The backlog in minutes, for the planner only. */
  readonly minutesReady: number;
}

/**
 * The first New idea in the Space's order whose builds-on ideas are all opened, else the first New idea.
 * Builds-on counts within the Space only.
 */
export function nextNewIdea(state: SpaceState, levelOf: (idea: IdeaId) => Level): IdeaId | null {
  let first: IdeaId | null = null;
  for (const area of state.areas) {
    for (const idea of area.ideas) {
      if (levelOf(idea.id) !== "new") continue;
      first ??= idea.id;
      if (idea.buildsOn.every((b) => levelOf(b) !== "new")) return idea.id;
    }
  }
  return first;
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

  // Ranked by (time since ready ÷ its gap) × (1 + the ideas that build on its idea), then the one ready longest, then by id.
  const ready: { point: KeyPointId; idea: IdeaId; rank: number; at: number }[] = [];
  const readyPoints: { needsTyped: boolean }[] = [];
  for (const [idea, standing] of ideas) {
    for (const p of standing.points) {
      if (!p.ready) continue;
      ready.push({ point: p.id, idea, rank: rankOf(p.overdue, builtOn.get(idea) ?? 0), at: p.readyAt ?? 0 });
      readyPoints.push(p);
    }
  }
  ready.sort((a, b) => b.rank - a.rank || a.at - b.at || (a.point < b.point ? -1 : a.point > b.point ? 1 : 0));

  const result: SpaceLearning = {
    ideas,
    ready: ready.map(({ point, idea, rank }) => ({ point, idea, rank })),
    inProgress: order.filter((id) => ideas.get(id)!.lesson !== null && ideas.get(id)!.level === "learning" && !ideas.get(id)!.frozen),
    nextNew: nextNewIdea(state, (id) => ideas.get(id)?.level ?? "learning"),
    minutesReady: minutesFor(readyPoints, rules),
  };
  memo.set(state, { rules, minute, result });
  return result;
}

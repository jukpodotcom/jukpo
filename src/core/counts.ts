/**
 * Counts as the learner reads them: a number with its noun ("1 idea", "3
 * ideas"), and how big a Space is (its areas, how many of them are opened,
 * its ideas), so every line that says so says the same.
 */
import type { SpaceState } from "./record/replay";

/** `n` and the noun for it: "1 area", "2 areas"; `many` for a noun that does not just take an "s". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** A Space's areas (Unsorted included, while it has ideas), those opened (with ideas), and its ideas. */
export function spaceCounts(state: SpaceState): { areas: number; opened: number; ideas: number } {
  return {
    areas: state.areas.length,
    opened: state.areas.filter((a) => a.ideas.length > 0).length,
    ideas: state.areas.reduce((n, a) => n + a.ideas.length, 0),
  };
}

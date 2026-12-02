/**
 * How names are told apart, and which names a Space keeps to one: the one rule the record enforces when it writes, and
 * every other place (drafts that drop a repeat, the dialog that warns before asking) only follows.
 *
 * Hides: the matching (case and spacing do not make a second name), that an idea's name is unique in its Space (what
 * builds on what is said by name) while an area's is unique among its areas, and the words that say a name is taken.
 *
 * What a caller may rely on: the record checks these inside its queue, against the Space as it is on disk then, for an
 * area added and an area or idea renamed (`RecordError("taken")`, in these words); a check made before is only advice.
 */
import { UNSORTED, type SpaceState } from "./replay";

/** The key a name is compared by: case and spacing do not make a second one. */
export const sameKey = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Why `title` cannot name an area of `state` besides `self` (another area has it), in a learner's words; null if it
 * can.
 */
export function areaNameTaken(state: SpaceState, title: string, self?: string): string | null {
  const same = state.areas.find((a) => a.id !== UNSORTED && a.id !== self && sameKey(a.title) === sameKey(title));
  return same ? `This Space already has an area called “${same.title}”.` : null;
}

/**
 * Why `title` cannot name an idea of `state` besides `self` (another idea has it), in a learner's words; null if it
 * can.
 */
export function ideaNameTaken(state: SpaceState, title: string, self?: string): string | null {
  const same = state.areas.flatMap((a) => a.ideas).find((i) => i.id !== self && sameKey(i.title) === sameKey(title));
  return same ? `This Space already has an idea called “${same.title}”.` : null;
}

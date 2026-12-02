/**
 * How names are told apart, and which names a Space keeps to one: the one rule the record enforces when it writes, and
 * that drafts and dialogs only follow. Hides the matching (case and spacing do not make a second name) and that an
 * idea's name is unique in its Space while an area's is unique among its areas. The record checks inside its queue, so
 * a check made before is only advice (`RecordError("taken")`).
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

/**
 * The 30-minute rule's data: when a note was last open, and what that means
 * for an answer. Pure.
 *
 * The rule (the learning design's): an answer counts as a cold attempt only if
 * the learner has not looked at that idea's material within the window the
 * rules name (`notesMinutes`, 30 by default);
 * its note counts while its card is open, and the Space notebook (free text)
 * counts for every idea in the Space. Closing the panel before answering does
 * not undo having read.
 *
 * Responsible for the record of it (`Reads`: per note, whether its card is open
 * now and the last moment it was known open), the window, the answer to "was
 * this idea's material read lately, and until when" (`recentRead`), and the
 * hint that tells the learner (`hintMode`). It is device-local (notes-device.ts
 * keeps it in the device folder): what a learner read on another device is not
 * known here. No event models it, so none is written.
 *
 * Hides: that an open card is read "now" however long ago it was last written
 * down (a heartbeat keeps `at` near, and a start settles a card left open by a
 * crash to its last heartbeat), and that the window is strict (exactly the
 * window later is cold again). The window is always given, from the rules: there
 * is no second copy of its length here.
 */
import type { IdeaId, SpaceId } from "../ids";

/** A note's key in `Reads`: the Space's notebook, or one idea's note. */
export const spaceKey = (space: SpaceId): string => `space:${space}`;
export const ideaKey = (idea: IdeaId): string => `idea:${idea}`;
/** An idea's lesson cards on screen (the idea page): a source of the same rule, opened and closed by `setShown`, never by the notes panel. */
export const cardsKey = (idea: IdeaId): string => `cards:${idea}`;
/** A tutor's reply on screen for the idea (the idea page): the idea's material re-written from its lesson, a source of the same rule, opened and closed by `setShown` like the cards. */
export const tutorKey = (idea: IdeaId): string => `tutor:${idea}`;
/** Sources the screen opens and closes (`setShown`), as against notes, which the notes panel opens and closes (`markOpen`). */
const isCards = (key: string): boolean => key.startsWith("cards:") || key.startsWith("tutor:");

export type Reads = Readonly<Record<string, { readonly at: number; readonly open: boolean }>>;

/** `open` is every key whose card is open (and showing) at `now`: those are marked open at `now`, and those that were open and are not any more keep the moment they closed. */
export function markOpen(reads: Reads, open: ReadonlySet<string>, now: number): Reads {
  const next: Record<string, { at: number; open: boolean }> = {};
  // A card that was open and is not any more was read until now.
  for (const [key, r] of Object.entries(reads)) next[key] = !isCards(key) && (open.has(key) || r.open) ? { at: now, open: open.has(key) } : r;
  for (const key of open) next[key] = { at: now, open: true };
  return next;
}

/** A card source is on screen (`shown`; shown again is the heartbeat that keeps it "now") or has left it, which is read until then. */
export function setShown(reads: Reads, key: string, shown: boolean, now: number): Reads {
  const was = reads[key];
  if (shown) return { ...reads, [key]: { at: now, open: true } };
  return was?.open ? { ...reads, [key]: { at: now, open: false } } : reads;
}

/** After a start: nothing is open (the window was closed), each note last read when it was last known open; what is past the window is forgotten. */
export function settle(reads: Reads, now: number, windowMs: number): Reads {
  const next: Record<string, { at: number; open: boolean }> = {};
  for (const [key, r] of Object.entries(reads)) if (now - r.at < windowMs) next[key] = { at: r.at, open: false };
  return next;
}

export interface Recent {
  /** A card of it is open now. */
  readonly open: boolean;
  /** When it was last read: now, if open. */
  readonly at: number;
  /** When answers on the idea count again, if the card is closed now (while it is open, this moves on with the clock). */
  readonly until: number;
}

/**
 * Whether any of `keys` (an idea's note and its Space's notebook) was read
 * within `windowMs` before `now`, and the latest such reading; null if not.
 */
export function recentRead(reads: Reads, keys: readonly string[], now: number, windowMs: number): Recent | null {
  let best: Recent | null = null;
  for (const key of keys) {
    const r = reads[key];
    if (!r) continue;
    const at = r.open ? now : r.at;
    if (now - at >= windowMs) continue;
    if (!best || at > best.at || (at === best.at && r.open)) best = { open: r.open, at, until: at + windowMs };
  }
  return best;
}

/** How many times the line is shown before it becomes a clock icon. */
export const HINT_LINES = 3;

/**
 * What the panel says about the rule on an opened card: nothing for an idea
 * with no ready points, the line (`hintText`) until it has been seen three
 * times, then a small clock icon with the line on hover.
 */
export const hintMode = (seen: number, ready: boolean): "line" | "icon" | null => (!ready ? null : seen < HINT_LINES ? "line" : "icon");

/** The line that says the rule, for a window of `minutes` (the rules' `notesMinutes`). */
export const hintText = (minutes: number): string => `Reading this makes answers on it practice for the next ${minutes === 1 ? "minute" : `${minutes} minutes`}.`;

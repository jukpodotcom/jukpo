/**
 * The lesson read while it is being written: what of it may be shown now,
 * where the learner is in it, and what that reading counts for once the
 * lesson is kept. Pure. reading.ts holds one `Draft` per idea and asks this
 * module every question about it; the page only draws the answers.
 *
 * Hides: that the opener is shown as it streams but a card only once it is
 * whole (the card after it has begun, or the reply has ended), so a card never
 * grows under the learner's eyes; that "the reply has ended" is the preview
 * saying so (a second reply that only re-sets the lesson out is not streamed,
 * the first standing for it) or the job being past the lesson; how many cards
 * to expect before the count is known (about one per key point, within the
 * lesson's bounds); and how what was read is matched to the lesson kept: card
 * by card, by place, the texts compared with their spacing normalised, so a
 * card counts as read only if the learner read those very words, and a lesson
 * set out again since it was read is noticed rather than swapped silently.
 *
 * What a caller may rely on: `forward` never passes what is written, but stops
 * at a place that waits for it; nothing here goes back by itself; `settle`
 * never counts a card the learner did not have on screen.
 */
import type { LessonState } from "./lessons";
import { MAX_CARDS, MIN_CARDS } from "../teaching";
import type { Opener } from "../types";

/** Where the learner is: the opener, a card (0-based), or past the last card. */
export type Place = { readonly at: "opener" } | { readonly at: "card"; readonly index: number } | { readonly at: "end" };

export interface Draft {
  readonly place: Place;
  /** The opener as the learner last had it on screen; null if never. */
  readonly opener: string | null;
  /** Each card's text as the learner had it on screen, by index; null where never. */
  readonly cards: readonly (string | null)[];
}

export const startDraft = (): Draft => ({ place: { at: "opener" }, opener: null, cards: [] });

/** What of the lesson may be read now. */
export interface Readable {
  readonly opener: { readonly kind: Opener; readonly text: string } | null;
  /** The whole cards, in order. */
  readonly cards: readonly string[];
  /** All of the lesson's text is in: no card is still to come. */
  readonly done: boolean;
  /** The opener is whole: the cards after it have begun, or the reply has ended. */
  readonly openerWhole: boolean;
  /** How many cards to say there are: the count once done, otherwise a guess no smaller than what is coming. */
  readonly of: number;
}

/** What the learner's place shows: the opener, a card, or a wait for what comes next. */
export type Showing =
  | { readonly kind: "opener"; readonly opener: { readonly kind: Opener; readonly text: string } }
  | { readonly kind: "card"; readonly index: number; readonly text: string }
  | { readonly kind: "waiting"; readonly waiting: Waiting };

/** What a wait is for: the start of the lesson, a card still being written (0-based), or the questions after the last card. */
export type Waiting = { readonly for: "opener" } | { readonly for: "card"; readonly index: number } | { readonly for: "questions" };

/** About one card per key point, within what a lesson may have. */
export const aboutCards = (points: number): number => Math.min(MAX_CARDS, Math.max(MIN_CARDS, points));

/** The lesson as the job has it so far. `kind` is how a lesson for the idea opens, until the reply says. */
export function readable(state: LessonState | null, kind: Opener, points: number): Readable {
  const preview = state?.phase === "writing" ? state.preview : null;
  const done = !!preview?.done || (state?.phase === "writing" && state.step !== "lesson");
  const streamed = preview?.cards ?? [];
  // The last card begun is whole only once the reply has ended.
  const cards = done ? streamed : streamed.slice(0, -1);
  const text = preview?.opener ?? "";
  return {
    opener: text === "" ? null : { kind: preview?.openerKind ?? kind, text },
    cards,
    done,
    openerWhole: done || streamed.length > 0,
    of: done ? cards.length : Math.max(cards.length + 1, aboutCards(points)),
  };
}

export function showing(draft: Draft, r: Readable): Showing {
  const p = draft.place;
  if (p.at === "opener") return r.opener ? { kind: "opener", opener: r.opener } : { kind: "waiting", waiting: { for: "opener" } };
  if (p.at === "card") {
    const text = r.cards[p.index];
    if (text !== undefined) return { kind: "card", index: p.index, text };
    return { kind: "waiting", waiting: r.done ? { for: "questions" } : { for: "card", index: p.index } };
  }
  return { kind: "waiting", waiting: { for: "questions" } };
}

/** On from where the learner is: the next card (written or not), or past the last once it is known to be the last. */
export function forward(draft: Draft, r: Readable): Draft {
  const p = draft.place;
  const next: Place =
    p.at === "opener" ? { at: "card", index: 0 } : p.at === "card" && (p.index + 1 < r.cards.length || !r.done) ? { at: "card", index: p.index + 1 } : { at: "end" };
  return { ...draft, place: next };
}

/** The draft with what is on screen now remembered as read. */
export function seen(draft: Draft, s: Showing): Draft {
  if (s.kind === "opener") return draft.opener === s.opener.text ? draft : { ...draft, opener: s.opener.text };
  if (s.kind === "card" && draft.cards[s.index] !== s.text) {
    const cards = [...draft.cards];
    while (cards.length < s.index) cards.push(null);
    cards[s.index] = s.text;
    return { ...draft, cards };
  }
  return draft;
}

/** What the learner read, in order (the opener, then each card), for showing back when the lesson could not be written. */
export const readSoFar = (draft: Draft): string[] => [draft.opener, ...draft.cards].filter((t): t is string => t !== null);

/** Text compared as read: the same words, however the spacing differs. */
export const normalised = (text: string): string => text.replace(/\s+/g, " ").trim();

/** What a draft's reading comes to against the lesson kept. */
export interface Settled {
  /** The kept lesson's cards the learner read in those very words, in order: each counts as read. */
  readonly read: readonly number[];
  /** The kept lesson's cards the learner had on screen at all, in order (each was read with no check to answer). */
  readonly passed: readonly number[];
  /** Something the learner read reads differently in the lesson kept: it was set out again since. */
  readonly changed: boolean;
  /**
   * Where the learner is in the lesson kept. Past the end of what they read (the end, or a card the kept lesson does
   * not have), it is the first kept card they have not had on screen, so a lesson set out with more cards than the
   * draft never skips one; the end only when they have had every card.
   */
  readonly place: Place;
}

export function settle(draft: Draft, kept: { readonly opener: string; readonly cards: readonly string[] }): Settled {
  const read: number[] = [];
  const passed: number[] = [];
  // The opener is read as it streams: one the learner left half-written is the same if the kept one goes on from it.
  let changed = draft.opener !== null && !normalised(kept.opener).startsWith(normalised(draft.opener));
  draft.cards.forEach((text, i) => {
    if (text === null) return;
    const mine = kept.cards[i];
    if (mine === undefined) {
      changed = true;
      return;
    }
    passed.push(i);
    if (normalised(mine) === normalised(text)) read.push(i);
    else changed = true;
  });
  const p = draft.place;
  const past = p.at === "end" || (p.at === "card" && p.index >= kept.cards.length);
  const unread = kept.cards.findIndex((_, i) => !passed.includes(i));
  const place: Place = !past ? p : unread === -1 ? { at: "end" } : { at: "card", index: unread };
  return { read, passed, changed, place };
}

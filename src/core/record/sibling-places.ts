/**
 * Where new and moved siblings go among those a Space shows (its areas, an area's ideas, an idea's key points), from
 * their positions in the fold. Hides the ties `makeRoom` works around (positions.ts).
 */
import { placeIn, type Fold } from "./fold";
import { nth } from "./nth";
import { makeRoom, type Pos } from "./positions";
import type { Placement } from "../types";

const posOf = (fold: Fold, id: string): Pos | null => fold.entities.get(id)?.get("place", placeIn)?.pos ?? null;

/** A sibling moved to make room, and where to. */
export interface Moved {
  readonly id: string;
  readonly pos: Pos;
}

/**
 * Room for `count` new siblings at `index` among `order` (their ids, as the Space shows them): their positions, and the
 * siblings tied across that gap that must move to make it (`makeRoom`). Every sibling the Space shows has a place.
 */
export function room(fold: Fold, order: readonly string[], index: number, count = 1): { slots: Pos[]; moves: Moved[] } {
  const { slots, moves } = makeRoom(
    order.map((x) => posOf(fold, x) ?? ""),
    index,
    count,
  );
  return { slots, moves: moves.map((m) => ({ id: nth(order, m.index), pos: m.pos })) };
}

/**
 * Where a new or moved sibling goes among `order` (`skip` is left out, for a move), and the siblings that move to make
 * room.
 */
export function placeAmong(
  fold: Fold,
  order: readonly string[],
  at: Placement | undefined,
  skip?: string,
): { pos: Pos; moves: Moved[] } {
  const ids = order.filter((id) => id !== skip);
  const before = typeof at === "object" ? ids.indexOf(at.after) : -1;
  const { slots, moves } = room(fold, ids, at === "first" ? 0 : before >= 0 ? before + 1 : ids.length);
  return { pos: nth(slots, 0), moves };
}

/** `count` positions after the last of `order`, one after another: nothing ties past the end, so nothing moves. */
export function after(fold: Fold, order: readonly string[], count: number): Pos[] {
  return room(fold, order, order.length, count).slots;
}

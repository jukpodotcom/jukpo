/**
 * A Space stranded by an erasure elsewhere: its folder has events but its beginning never arrives, most likely because
 * another device erased the Space that made it (a split). It cannot converge, so the learner is told, once per Space,
 * after it has stayed so for `after` (sync has had its chance); nothing is erased by guess.
 *
 * `check` is cheap and never throws; it says true at most once per Space, and for at most one Space per call (another
 * is told of at a later read).
 */
import type { SpaceId } from "../ids";
import type { SpaceEntry } from "./record";

/** How long a Space's beginning may stay missing, while markers exist, before it is told of. */
export const STRANDED_AFTER = 10 * 60_000;

interface StrandedWatch {
  /**
   * The Space list as just read, whether the record holds any erased Space, and now: true if a Space is to be told of
   * now.
   */
  check(spaces: readonly Pick<SpaceEntry, "id" | "status">[], erased: boolean, now: number): boolean;
}

export function createStrandedWatch(after = STRANDED_AFTER): StrandedWatch {
  const waitingSince = new Map<SpaceId, number>();
  const told = new Set<SpaceId>();
  return {
    check(spaces, erased, now) {
      for (const id of [...waitingSince.keys()])
        if (!spaces.some((s) => s.id === id && s.status === "waiting")) waitingSince.delete(id);
      for (const s of spaces) if (s.status === "waiting" && !waitingSince.has(s.id)) waitingSince.set(s.id, now);
      return erased && [...waitingSince].some(([id, since]) => now - since >= after && !told.has(id) && told.add(id));
    },
  };
}

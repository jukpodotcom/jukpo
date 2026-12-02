/**
 * What a reply's thoughts are while the call lasts, and when they may leave the main process at all.
 *
 * Hides: the rule that a thought is kept only when the learner allows it and the request does (never for the question
 * tasks), and the cap: only the last `THOUGHTS_CAP` characters are held. Callers may rely on: `add` and `text` do
 * nothing when thoughts are not allowed; the text is plain, as the provider sent it; nothing is written anywhere, and
 * `clear()` forgets it.
 */
import { THOUGHTS_CAP } from "../../core/port";

export interface Thoughts {
  /** Takes in a piece of thought text; false if it changed nothing (not allowed, or empty). */
  add(piece: string): boolean;
  /** The last `THOUGHTS_CAP` characters of what was thought, or "" if none or not allowed. */
  text(): string;
  /** Forgets everything. */
  clear(): void;
}

/** `on`: allowed by the learner and by the request both. */
export function createThoughts(on: boolean): Thoughts {
  let held = "";
  return {
    add(piece) {
      if (!on || piece === "") return false;
      held += piece;
      if (held.length > THOUGHTS_CAP) {
        held = held.slice(-THOUGHTS_CAP);
        // A cut inside a surrogate pair leaves half a character; drop it.
        const first = held.charCodeAt(0);
        if (first >= 0xdc00 && first <= 0xdfff) held = held.slice(1);
      }
      return true;
    },
    text: () => (on ? held : ""),
    clear() {
      held = "";
    },
  };
}

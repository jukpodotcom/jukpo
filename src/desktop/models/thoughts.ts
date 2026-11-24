/**
 * What a reply's thoughts are while the call lasts, and when they may leave the main process at all.
 *
 * Hides: the rule (one place) that a thought is kept only when the learner allows it and the task is one whose thoughts may be
 * shown (`mayShowThoughts`, the core's list; the question tasks are not on it, and a task not in the table is not either), and
 * the cap: only the last `THOUGHTS_CAP` characters are held, so a model that thinks for minutes costs a fixed amount of memory
 * and of bridge traffic. A caller may rely on: `add` and `text` do nothing and give nothing when thoughts are not allowed (so
 * nothing downstream needs to check again); the text is plain, as the provider sent it, never parsed or rendered; nothing is
 * written anywhere, and `clear()` forgets it, which the adapter does when the call ends.
 */
import { THOUGHTS_CAP } from "../../core/port";
import { mayShowThoughts } from "../../core/models/tasks";

export interface Thoughts {
  /** Takes in a piece of thought text; false if it changed nothing (not allowed, or empty). */
  add(piece: string): boolean;
  /** The last `THOUGHTS_CAP` characters of what was thought, or "" if none or not allowed. */
  text(): string;
  /** Forgets everything. */
  clear(): void;
}

export function createThoughts(task: string, allowed: boolean): Thoughts {
  const on = allowed && mayShowThoughts(task);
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

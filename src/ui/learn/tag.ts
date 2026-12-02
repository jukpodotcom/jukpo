/**
 * The practice note, so every question that is practice says so in the same
 * way: once, in the step's head. Before the answer it says why this is practice
 * and when the level moves; after it, a word on how it went. Practice is never
 * dismissed: it strengthens the idea, and the level moves at the next recall.
 */
import type { Tag } from "../../core";
import { PRACTICE } from "../app/words";

const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const time = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * The note for a practice question; null for a recall. `answered` is null before the answer, else whether it was right.
 * `now` is the clock's now (ms), for the time reading stops making answers practice.
 */
export function practiceNote(tag: Tag, answered: boolean | null, now: number): string | null {
  if (tag.counts) return null;
  const on = tag.again !== null ? day(tag.again) : null;
  const at = tag.why === "notesOpen" && tag.inMinutes !== null ? time(now + tag.inMinutes * 60_000) : null;
  if (answered === false) return PRACTICE.wrong;
  if (answered === true) return tag.why === "notesOpen" ? PRACTICE.rightAfterReading(at) : PRACTICE.right(on);
  switch (tag.why) {
    case "notesOpen":
      return PRACTICE.read(tag.minutes, at);
    // Refreshers are gone; an old answer's reason is still said as it was.
    case "afterRefresher":
      return PRACTICE.reminded;
    case "guessing":
      return PRACTICE.guess;
    default:
      return PRACTICE.extra(on);
  }
}

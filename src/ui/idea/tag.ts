/**
 * The words of the practice note, so every question that will not count says
 * why in the same way. The note sits in the step's head, once: before the
 * answer it says the answer will not count, after it that it did not change
 * the idea's level, each with the reason.
 */
import type { Tag } from "../../core";
import { ANSWERED } from "../words";

const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** Why an answer will not count, in a few words ("you read this 12 minutes ago · counts again in 18 minutes"); null when there is nothing more to say. */
function why(tag: Tag): string | null {
  const again = tag.again !== null ? ` · counts again from ${date(tag.again)}` : "";
  switch (tag.why) {
    case "notFirstToday": return `you have answered this today${again}`;
    case "notReady": return `it is not due yet${again}`;
    case "seenRecently": return `you have seen this question lately${again}`;
    case "guessing": return "a guess is not counted";
    case "notesOpen": return `you read this ${tag.minutes === 0 || tag.minutes === null ? "just now" : `${tag.minutes} minute${tag.minutes === 1 ? "" : "s"} ago`}${tag.inMinutes !== null ? ` · counts again in ${tag.inMinutes} minute${tag.inMinutes === 1 ? "" : "s"}` : ""}`;
    case "afterRefresher": return "you were just reminded of this";
    case "reAsk": return "asked again";
    case "inLesson": return "in the lesson";
    default: return null;
  }
}

/** "Not counted · …" before the answer, "Doesn't change the idea's level · …" after it; null for an answer that counts. */
export function practiceNote(tag: Tag, answered: boolean): string | null {
  if (tag.counts) return null;
  const lead = answered ? ANSWERED.noLevel : ANSWERED.notCounted;
  const reason = why(tag);
  return reason ? `${lead} · ${reason}` : lead;
}

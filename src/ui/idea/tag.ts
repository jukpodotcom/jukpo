/** The words of the practice tag, so every question that will not count says why in the same way. */
import type { Tag } from "../../core";

const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** "Practice · …" for a question that will not count; null for one that will. */
export function practiceTag(tag: Tag): string | null {
  if (tag.counts) return null;
  const again = tag.again !== null ? ` · counts again from ${date(tag.again)}` : "";
  switch (tag.why) {
    case "notFirstToday": return `Practice · you have answered this today${again}`;
    case "notReady": return `Practice · it is not due yet${again}`;
    case "seenRecently": return `Practice · you have seen this question lately${again}`;
    case "guessing": return "Practice · a guess is not counted";
    case "notesOpen": return `Practice · you read this ${tag.minutes === 0 || tag.minutes === null ? "just now" : `${tag.minutes} minute${tag.minutes === 1 ? "" : "s"} ago`}${tag.inMinutes !== null ? ` · counts again in ${tag.inMinutes} minute${tag.inMinutes === 1 ? "" : "s"}` : ""}`;
    case "afterRefresher": return "Practice · you were just reminded of this";
    case "reAsk": return "Practice · asked again";
    case "inLesson": return "Practice · in the lesson";
    default: return "Practice";
  }
}

/** The close of a sitting, when `n` of its answers were practice because notes were open. */
export const notesPracticeClose = (n: number): string => `${n} answer${n === 1 ? " was" : "s were"} practice because notes were open.`;

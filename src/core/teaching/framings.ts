/** Which framings of a question suit which kinds of question. */
import type { TeachingQuestion } from "../record/space-teaching";

export const FRAMES = ["predict", "teach", "cue"] as const;

/** Predicting suits a choice, a fill or a typed answer; teaching and cueing a recall are typed. */
export function frameFits(frame: (typeof FRAMES)[number], question: TeachingQuestion): boolean {
  if (question.form === "fill") return frame === "predict";
  if (question.form === "tap")
    return frame === "predict" && question.shape === "choose" && question.reason === undefined;
  return question.language === undefined;
}

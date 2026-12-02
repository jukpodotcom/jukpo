/**
 * What Start's row says and offers for what the core says Start can offer (`Chosen`): its eyebrow, one sentence saying
 * exactly what the primary button does, the primary way in and the quiet single-part ways beside it. What each way
 * offers is the core's (`sittings.chosen`), read here as given.
 *
 * The sentence must stay true to what `sittings.begin` runs for the primary's intent: "both" asks what is ready first,
 * then gives the lesson, and ends at "a full visit", where Keep going offers more. It never goes on to practice by
 * itself, so practice is a sentence of its own, or a quiet way in beside a lesson.
 */
import type { Chosen, Intent } from "../../../core";

/** The words of Start's row that are its own. */
const START = {
  /** The eyebrow, in two cases. */
  upNext: "Up next",
  pickUp: "Pick up where you left off",
  /** The quiet ways into one part of a visit. */
  onlyLesson: "Only the lesson",
  onlyReview: "Only review",
  practiceInstead: "Practice instead",
} as const;

export interface StartOffer {
  readonly eyebrow: string;
  /** One plain sentence saying exactly what the primary button does. */
  readonly sentence: string;
  /** The recommended way in: `both` only when it is a lesson and review together, else the one intent there is. */
  readonly primary: { readonly intent: Intent; readonly label: string };
  /** Quiet single-part ways in, in the order drawn; none when the primary is already a single part. */
  readonly others: readonly { readonly intent: Intent; readonly label: string }[];
}

/** What Start tells the learner and offers, for the part of `Chosen` its words need. */
export function startOffer(c: Pick<Chosen, "learn" | "review" | "practice" | "both">): StartOffer {
  const eyebrow = c.learn?.continued ? START.pickUp : START.upNext;
  // Nothing to learn or review: the core offers practice in their place.
  if (!c.both)
    return {
      eyebrow,
      sentence: "Practice what you\u2019ve begun.",
      primary: { intent: "practice", label: "Practice" },
      others: [],
    };
  if (!c.learn)
    return {
      eyebrow,
      sentence: "Review what\u2019s ready.",
      primary: { intent: "review", label: "Review" },
      others: [],
    };
  const lesson = `${c.learn.continued ? "continue" : "learn"} ${c.learn.title}`;
  if (c.review) {
    return {
      eyebrow,
      sentence: `Review what\u2019s ready, then ${lesson}.`,
      primary: { intent: "both", label: "Start" },
      others: [
        { intent: "learn", label: START.onlyLesson },
        { intent: "review", label: START.onlyReview },
      ],
    };
  }
  return {
    eyebrow,
    sentence: `${lesson.charAt(0).toUpperCase()}${lesson.slice(1)}.`,
    primary: { intent: "learn", label: c.learn.continued ? "Continue" : "Learn" },
    others: c.practice ? [{ intent: "practice", label: START.practiceInstead }] : [],
  };
}

/**
 * Answers: recording one answer with the device's claim of whether it counts.
 *
 * Hides how the claim is made: the same rule replay applies (learning/cold.ts)
 * run on this key point's evidence as it stands, plus what only this device
 * knows and the caller says in `practice` (notes were open, a refresher came
 * just before, it is a re-ask). The claim is not final: replay corrects it
 * from the whole record, so two devices cannot both be right about the same
 * day. What the caller gets back is what to tell the learner now.
 *
 * What a caller may rely on: `answer` writes exactly one attempt event, and
 * returns its id with the claim and, for practice, the reason when the rule
 * has one. `counts` is "cold" when at least one of the question's key points
 * would take it as cold evidence.
 */
import type { EventId, KeyPointId, SittingId } from "./ids";
import type { IdeaView, SpaceState } from "./replay";
import type { AttemptAnswer, Grade, Question } from "./types";
import type { SpaceHandle } from "./space";
import { judge, type ColdWhy } from "./learning/cold";
import { trackOf } from "./learning/levels";
import type { Rules } from "./learning/rules";

export interface AnswerOptions {
  readonly via: "lesson" | "sitting" | "free" | "knowIt";
  /** The sitting, or the "I already know this" run, the answer belongs to. A run needs one. */
  readonly sitting?: SittingId;
  readonly guessing?: boolean;
  /** What only this device knows makes the answer practice. */
  readonly practice?: "notesOpen" | "afterRefresher" | "reAsk";
  readonly grades: Grade[];
}

export interface Answered {
  readonly attempt: EventId;
  readonly counts: "cold" | "practice";
  readonly why: ColdWhy | null;
}

const findIdea = (state: SpaceState, idea: IdeaView["id"]): IdeaView | undefined => state.areas.flatMap((a) => a.ideas).find((i) => i.id === idea);

export async function answer(
  space: Pick<SpaceHandle, "recordAttempt">,
  state: SpaceState,
  rules: Rules,
  now: number,
  idea: IdeaView["id"],
  question: Question,
  given: AttemptAnswer,
  options: AnswerOptions,
): Promise<Answered> {
  const view = findIdea(state, idea);
  const points = new Set<KeyPointId>(question.keyPoints);
  let counts: "cold" | "practice" = "practice";
  let why: ColdWhy | null = null;
  for (const k of view?.keyPoints ?? []) {
    if (!points.has(k.id)) continue;
    const seen = k.evidence.filter((a) => a.question === question.id && !a.cancelled).reduce<number | null>((at, a) => (at === null ? a.at : Math.max(at, a.at)), null);
    const verdict = judge(
      {
        at: now, form: question.form, claimed: options.practice ? "practice" : "cold", ...(options.practice ? { claimedWhy: options.practice } : {}),
        cancelled: false, frozen: view!.frozen, guessing: options.guessing === true, seenAt: seen, speaksTo: true,
      },
      trackOf(k, view!.frozen, rules),
      rules,
    );
    if (verdict.counts === "cold") {
      counts = "cold";
      why = null;
      break;
    }
    why ??= verdict.why ?? null;
  }
  const attempt = await space.recordAttempt({
    idea, keyPoints: question.keyPoints, question: question.id, prompt: question.prompt, form: question.form, answer: given,
    ...(options.guessing ? { guessing: true } : {}), counts, ...(counts === "practice" && why ? { why } : {}),
    via: options.via, ...(options.sitting ? { sitting: options.sitting } : {}), grades: options.grades,
  });
  return { attempt, counts, why: counts === "practice" ? why : null };
}


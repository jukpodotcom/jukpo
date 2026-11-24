/**
 * Answers: recording one answer with the device's claim of whether it counts.
 *
 * Hides how the claim is made: the same rule replay applies (learning/cold.ts)
 * run on each key point's place on the gap table as the record stands, plus
 * what only this device knows and the caller says in `practice` (notes were
 * open, a refresher came just before, it is a re-ask). The claim is not final:
 * replay works out again every reason the record knows and keeps only the
 * device's own, so two devices cannot both be right about the same day. What the caller gets back is what to tell the learner now.
 *
 * What a caller may rely on: `answer` writes exactly one attempt event, and
 * returns its id with the claim and, for practice, the reason when the rule
 * has one. `counts` is "cold" when at least one of the question's key points
 * would take it as cold evidence.
 */
import type { EventId, KeyPointId, SittingId } from "../ids";
import type { IdeaView, SpaceState } from "../record/replay";
import type { AttemptAnswer, Grade, Question } from "../types";
import type { SpaceHandle } from "../record/space";
import { judge, type ColdWhy } from "../learning/cold";
import type { Rules } from "../learning/rules";

interface AnswerBase {
  readonly guessing?: boolean;
  /** What only this device knows makes the answer practice. */
  readonly practice?: "notesOpen" | "afterRefresher" | "reAsk" | "inLesson";
  readonly grades: Grade[];
}
export type AnswerOptions =
  | (AnswerBase & { readonly via: "lesson" | "free"; readonly sitting?: SittingId })
  | (AnswerBase & { readonly via: "sitting"; readonly sitting?: SittingId })
  /** An "I already know this" run is the answers that share its id: without one it can never pass. */
  | (AnswerBase & { readonly via: "knowIt"; readonly sitting: SittingId });

export interface Answered {
  readonly attempt: EventId;
  readonly counts: "cold" | "practice";
  readonly why: ColdWhy | null;
}

/** How the record classes an answer: a grader reads a typed answer; a code checks every other (a fill too), so it counts as a tap does. */
export const evidenceForm = (question: Question): "tap" | "typed" => (question.form === "typed" ? "typed" : "tap");

const findIdea = (state: SpaceState, idea: IdeaView["id"]): IdeaView | undefined => state.areas.flatMap((a) => a.ideas).find((i) => i.id === idea);

/** What a question would count for if answered now, and when it would count again: the tag before an answer, and the claim in it. */
export interface Claim extends Answered {
  /** For practice: when the rule would take a cold answer again (ms), when it can say. */
  readonly again: number | null;
}

const DAY = 86_400_000;

export function claim(
  state: SpaceState,
  rules: Rules,
  now: number,
  idea: IdeaView["id"],
  question: Question,
  options: Pick<AnswerBase, "guessing" | "practice">,
): Omit<Claim, "attempt"> {
  const view = findIdea(state, idea);
  const points = new Set<KeyPointId>(question.keyPoints);
  let counts: "cold" | "practice" = "practice";
  let why: ColdWhy | null = null;
  let again: number | null = null;
  for (const k of view?.keyPoints ?? []) {
    if (!points.has(k.id)) continue;
    const seen = k.evidence.filter((a) => a.question === question.id && !a.cancelled).reduce<number | null>((at, a) => (at === null ? a.at : Math.max(at, a.at)), null);
    const verdict = judge(
      {
        at: now, form: evidenceForm(question), claimed: options.practice ? "practice" : "cold", ...(options.practice ? { claimedWhy: options.practice } : {}),
        cancelled: false, frozen: view!.frozen, guessing: options.guessing === true, seenAt: seen, speaksTo: true,
      },
      k.track,
      rules,
    );
    if (verdict.counts === "cold") {
      counts = "cold";
      why = null;
      again = null;
      break;
    }
    if (why === null) {
      why = verdict.why ?? null;
      again =
        why === "notFirstToday" && k.track.lastColdAt !== null ? k.track.lastColdAt + rules.coldWindowHours * 3_600_000
        : why === "notReady" ? k.track.readyAt
        : why === "seenRecently" && seen !== null ? seen + rules.seenDays * DAY
        : null;
    }
  }
  return { counts, why: counts === "practice" ? why : null, again: counts === "practice" ? again : null };
}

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
  const { counts, why } = claim(state, rules, now, idea, question, options);
  const attempt = await space.recordAttempt({
    idea, keyPoints: question.keyPoints, question: question.id, prompt: question.prompt, form: evidenceForm(question), answer: given,
    ...(options.guessing ? { guessing: true } : {}), counts, ...(counts === "practice" && why ? { why } : {}),
    via: options.via, ...(options.sitting ? { sitting: options.sitting } : {}), grades: options.grades,
  });
  return { attempt, counts, why };
}

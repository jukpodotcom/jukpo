/**
 * What a learner can say against a question: "I did say that" (a dispute of
 * the model's reading), "This wasn't taught" and "Report an error".
 *
 * Hides: what each does to the record. A dispute is written, and the second
 * one on a question (by answers, so one answer disputed twice is one) retires it
 * as disputed. A report on a question cancels that answer (when there is one)
 * and retires the question as reported; a report on a card, or on the lesson
 * as a whole, is written alone, and replay freezes the idea's evidence until a
 * new lesson is shown.
 *
 * What a caller may rely on: each call writes what is said above and nothing
 * else; a call about a question that is already retired writes the report or
 * dispute and no second retirement.
 */
import type { CardId, EventId, IdeaId, KeyPointId, QuestionId } from "../ids";
import type { Rules } from "../learning/rules";
import type { SpaceHandle } from "../space";

type Space = Pick<SpaceHandle, "state" | "dispute" | "report" | "retireQuestion">;

/** Whether `question` is in some unretired bank of the Space: the bank lists only questions that have not been retired. */
async function isLive(space: Pick<SpaceHandle, "state">, question: QuestionId): Promise<boolean> {
  const state = await space.state();
  return state.areas.some((a) => a.ideas.some((i) => i.keyPoints.some((k) => k.bank.some((q) => q.id === question))));
}

/** "I did say that": the learner says the model misread an answer. */
export async function dispute(space: Space, rules: Pick<Rules, "retireDisputes">, attempt: EventId, keyPoint?: KeyPointId): Promise<void> {
  await space.dispute(attempt, keyPoint);
  const state = await space.state();
  const disputed = new Map<EventId, QuestionId>();
  let question: QuestionId | null = null;
  for (const a of state.areas)
    for (const i of a.ideas)
      for (const k of i.keyPoints)
        for (const e of k.evidence) {
          if (e.id === attempt) question = e.question;
          if (e.disputed) disputed.set(e.id, e.question);
        }
  if (question === null) return;
  const count = [...disputed.values()].filter((q) => q === question).length;
  if (count >= rules.retireDisputes && (await isLive(space, question))) await space.retireQuestion(question, "disputed");
}

export type Objection =
  | { readonly on: "question"; readonly idea: IdeaId; readonly question: QuestionId; /** The answer just given, if there is one. */ readonly attempt?: EventId }
  | { readonly on: "card"; readonly idea: IdeaId; readonly card: CardId };

/** "This wasn't taught" (`notTaught`) or "Report an error" (`error`). */
export async function report(space: Space, what: "notTaught" | "error", objection: Objection): Promise<void> {
  if (objection.on === "card") {
    await space.report({ what, idea: objection.idea, card: objection.card });
    return;
  }
  const { idea, question, attempt } = objection;
  await space.report({ what, idea, question, ...(attempt ? { attempt } : {}) });
  if (await isLive(space, question)) await space.retireQuestion(question, "reported");
}

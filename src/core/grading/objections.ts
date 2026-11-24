/**
 * What a learner can say against a question: "I did say that" (a dispute of
 * the model's reading), "This wasn't taught" and "Report an error".
 *
 * Hides: what each does to the record. A dispute is only written: replay
 * retires a question disputed on `retireDisputes` answers (one answer disputed
 * twice is one), so two devices with one each agree once they sync. A report on a question cancels that answer (when there is one)
 * and retires the question as reported (unless it says "not taught", below); a report on a card, or on the lesson
 * as a whole, is written alone, and replay freezes the idea's evidence until a
 * new lesson is shown.
 *
 * "This wasn't taught" on a question is not a mistake in the question: its answer is cancelled and the question stays, and the lesson is
 * what is asked to change. "Report an error" on a question retires it. Either may carry a note, the learner's own words in one line of
 * plain text (`cleanNote`), which is only ever data.
 *
 * What a caller may rely on: each call writes what is said above and nothing
 * else; a call about a question that is already retired writes the report or
 * dispute and no second retirement.
 */
import type { CardId, EventId, IdeaId, KeyPointId, QuestionId } from "../ids";
import { cleanNote } from "../record/note";
import type { SpaceHandle } from "../record/space";

type Space = Pick<SpaceHandle, "state" | "dispute" | "report" | "retireQuestion">;

/** Whether `question` is in some unretired bank of the Space: the bank lists only questions that have not been retired. */
async function isLive(space: Pick<SpaceHandle, "state">, question: QuestionId): Promise<boolean> {
  const state = await space.state();
  return state.areas.some((a) => a.ideas.some((i) => i.keyPoints.some((k) => k.bank.some((q) => q.id === question))));
}

/** "I did say that": the learner says the model misread an answer. Only the dispute is written; replay retires a question disputed twice. */
export const dispute = (space: Pick<Space, "dispute">, attempt: EventId, keyPoint?: KeyPointId): Promise<void> => space.dispute(attempt, keyPoint);

export type Objection =
  | { readonly on: "question"; readonly idea: IdeaId; readonly question: QuestionId; /** The answer just given, if there is one. */ readonly attempt?: EventId }
  | { readonly on: "card"; readonly idea: IdeaId; readonly card: CardId }
  /** The lesson as a whole (no card, no question): replay freezes the idea's evidence until a new lesson is shown. */
  | { readonly on: "lesson"; readonly idea: IdeaId };

/** "This wasn't taught" (`notTaught`) or "Report an error" (`error`), with what the learner said, if anything. True if this call retired the question (so only one caller replaces it). */
export async function report(space: Space, what: "notTaught" | "error", objection: Objection, note?: string | null): Promise<boolean> {
  const said = cleanNote(note);
  const words = said === null ? {} : { note: said };
  if (objection.on === "card") {
    await space.report({ what, idea: objection.idea, card: objection.card, ...words });
    return false;
  }
  if (objection.on === "lesson") {
    await space.report({ what, idea: objection.idea, ...words });
    return false;
  }
  const { idea, question, attempt } = objection;
  await space.report({ what, idea, question, ...(attempt ? { attempt } : {}), ...words });
  if (what !== "error" || !(await isLive(space, question))) return false;
  await space.retireQuestion(question, "reported");
  return true;
}

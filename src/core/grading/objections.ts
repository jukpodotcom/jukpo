/**
 * What a learner can say against a question beyond "I did say that" (the Space's own `dispute`): "This wasn't taught"
 * and "Report an error", each with an optional one-line note that is only ever data (`cleanNote`).
 *
 * Hides: what each does to the record. "Not taught" cancels the answer and keeps the question, since the lesson is what
 * should change; "error" retires the question. A report on a card or lesson is written alone, and replay freezes the
 * idea's evidence until a new lesson is shown.
 *
 * Callers may rely on: each call writes only what is said above; a question already retired gets the report and no
 * second retirement.
 */
import type { CardId, EventId, IdeaId, QuestionId } from "../ids";
import { cleanNote } from "../record/note";
import type { SpaceHandle } from "../record/space";

type Space = Pick<SpaceHandle, "state" | "evidence" | "teaching">;

async function isLive(space: Pick<SpaceHandle, "state">, question: QuestionId): Promise<boolean> {
  const state = await space.state();
  return state.areas.some((a) => a.ideas.some((i) => i.keyPoints.some((k) => k.bank.some((q) => q.id === question))));
}

export type Objection =
  | {
      readonly on: "question";
      readonly idea: IdeaId;
      readonly question: QuestionId;
      readonly attempt?: EventId;
    }
  | { readonly on: "card"; readonly idea: IdeaId; readonly card: CardId }
  /** The lesson as a whole (no card, no question): replay freezes the idea's evidence until a new lesson is shown. */
  | { readonly on: "lesson"; readonly idea: IdeaId };

/**
 * "This wasn't taught" (`notTaught`) or "Report an error" (`error`), with what the learner said, if anything. True if
 * this call retired the question (so only one caller replaces it).
 */
export async function report(
  space: Space,
  what: "notTaught" | "error",
  objection: Objection,
  note?: string | null,
): Promise<boolean> {
  const said = cleanNote(note);
  const words = said === null ? {} : { note: said };
  if (objection.on === "card") {
    await space.evidence.report({ what, idea: objection.idea, card: objection.card, ...words });
    return false;
  }
  if (objection.on === "lesson") {
    await space.evidence.report({ what, idea: objection.idea, ...words });
    return false;
  }
  const { idea, question, attempt } = objection;
  await space.evidence.report({ what, idea, question, ...(attempt ? { attempt } : {}), ...words });
  if (what !== "error" || !(await isLive(space, question))) return false;
  await space.teaching.retireQuestion(question, "reported");
  return true;
}

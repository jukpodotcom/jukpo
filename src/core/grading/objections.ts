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
import type { SpaceHandle } from "../space";

type Space = Pick<SpaceHandle, "state" | "dispute" | "report" | "retireQuestion">;

/** Whether `question` is in some unretired bank of the Space: the bank lists only questions that have not been retired. */
async function isLive(space: Pick<SpaceHandle, "state">, question: QuestionId): Promise<boolean> {
  const state = await space.state();
  return state.areas.some((a) => a.ideas.some((i) => i.keyPoints.some((k) => k.bank.some((q) => q.id === question))));
}

/** "I did say that": the learner says the model misread an answer. Only the dispute is written; replay retires a question disputed twice. */
export const dispute = (space: Pick<Space, "dispute">, attempt: EventId, keyPoint?: KeyPointId): Promise<void> => space.dispute(attempt, keyPoint);

/** The longest note kept, in characters. */
export const NOTE_MAX = 300;

/** What the learner wrote as one line of plain text: control characters and line breaks become spaces, runs of space one, cut at `NOTE_MAX`; null if nothing is left. */
export function cleanNote(text: string | undefined | null): string | null {
  // eslint-disable-next-line no-control-regex
  const line = (text ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return line === "" ? null : Array.from(line).slice(0, NOTE_MAX).join("").trim();
}

export type Objection =
  | { readonly on: "question"; readonly idea: IdeaId; readonly question: QuestionId; /** The answer just given, if there is one. */ readonly attempt?: EventId }
  | { readonly on: "card"; readonly idea: IdeaId; readonly card: CardId }
  /** The lesson as a whole (no card, no question): replay freezes the idea's evidence until a new lesson is shown. */
  | { readonly on: "lesson"; readonly idea: IdeaId };

/** "This wasn't taught" (`notTaught`) or "Report an error" (`error`), with what the learner said, if anything. */
export async function report(space: Space, what: "notTaught" | "error", objection: Objection, note?: string | null): Promise<void> {
  const said = cleanNote(note);
  const words = said === null ? {} : { note: said };
  if (objection.on === "card") {
    await space.report({ what, idea: objection.idea, card: objection.card, ...words });
    return;
  }
  if (objection.on === "lesson") {
    await space.report({ what, idea: objection.idea, ...words });
    return;
  }
  const { idea, question, attempt } = objection;
  await space.report({ what, idea, question, ...(attempt ? { attempt } : {}), ...words });
  if (what === "error" && (await isLive(space, question))) await space.retireQuestion(question, "reported");
}

/**
 * When the notes are covered: the one rule for "this is a question being
 * answered, so the notes are hidden behind a blur until the learner chooses to
 * show them", and its twin for a note whose idea's recall is due (`dueCover`).
 *
 * Responsible for one thing: `coverOf`, which says, for the page and what the
 * study session and the sitting are at, whether the notes are covered and, if
 * so, a key naming the question that is covered. Hides which steps are
 * questions (a practice question, a sitting's review question, recall or re-ask, Explain it,
 * and the questions of "I already know this") and that a lesson card's own tap,
 * the lesson read through, the head and every other page are not.
 *
 * What a caller may rely on: the key changes whenever the question changes (so
 * showing the notes holds for that question only and the next one covers them
 * again); an answered question is not covered (nothing a note says can change
 * that answer); a question still being fetched is covered, so the notes are
 * never on screen as one arrives.
 */
import type { IdeaSession } from "../study/session";
import type { NoteCard } from "./notes";
import type { SittingState } from "../study/sittings";

type CoverPage = "space" | "idea" | "sitting" | "other";

/** The key of the question the notes are covered for, or null when they are not covered. */
export function coverOf(page: CoverPage, study: IdeaSession | null, sitting: SittingState | null): string | null {
  if (page === "sitting") {
    if (!sitting) return null;
    // The sitting's own question is the study session's practice step; before it arrives the question is already on its
    // way.
    if (sitting.step.kind === "question" || sitting.step.kind === "reask" || sitting.step.kind === "practice")
      return fromStep(study) ?? "sitting";
    // Its lesson is the idea page's steps (an Explain it in it, and the quick questions after it, are questions);
    // everything else about a sitting is not a question.
    return sitting.step.kind === "lesson" ? fromStep(study) : null;
  }
  return page === "idea" ? fromStep(study) : null;
}

function fromStep(study: IdeaSession | null): string | null {
  const step = study?.step;
  if (!study || !step) return null;
  const of = (
    ask: { readonly question: { readonly id: string }; readonly stage: string } | null,
    name: string,
  ): string | null => (ask ? (ask.stage === "answered" ? null : `${name}:${ask.question.id}`) : name);
  switch (step.kind) {
    case "explain":
      return of(step.ask, "explain");
    case "recall":
      return of(step.ask, "recall");
    case "practice":
      return of(step.ask, "practice");
    case "know":
      // Once the run has its result there is no question left to protect.
      return step.result === null ? of(step.ask, `know${step.index}`) : null;
    default:
      return null;
  }
}

/**
 * Whether a note is covered because its idea's recall is due: an idea's note (not the Space notebook, which is no one
 * idea's), the idea having a key point ready to come back (an answer on it now would count cold), and its material not
 * read within the rules' window (`readLately`: the workspace's `notes.recentRead`). Once it has been read there is
 * nothing left to protect, as an answer is practice already, so the note is not covered. Showing a covered note is
 * reading it, the same choice the panel's Show notes makes (the notebook's `touch`), so it is uncovered by the reading
 * itself and covers again only when the window has passed and the idea is still due. Everything that shows a note's
 * words (its row, a search match, a highlight) asks this.
 */
export const dueCover = (card: Pick<NoteCard, "kind" | "ready">, readLately: boolean): boolean =>
  card.kind === "idea" && card.ready && !readLately;

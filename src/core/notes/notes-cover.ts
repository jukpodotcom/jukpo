/**
 * When the notes are blurred because a question is being answered (`coverOf`), and its twin for a note whose idea's
 * recall is due (`dueCover`). Hides which steps count as questions. Callers may rely on:
 * - the key changes whenever the question changes, so showing the notes holds for one question only;
 * - an answered question is not covered, and one still being fetched is, so notes are never on screen as it arrives.
 */
import type { IdeaSession } from "../study/session";
import type { NoteCard } from "./notes";
import type { SittingState } from "../study/sittings";

type CoverPage = "space" | "idea" | "sitting" | "other";

/** The key of the question the notes are covered for, or null when they are not covered. */
export function coverOf(page: CoverPage, study: IdeaSession | null, sitting: SittingState | null): string | null {
  if (page === "sitting") {
    if (!sitting) return null;
    // The sitting's own question is the study session's practice step; before it arrives, it is on its way.
    if (sitting.step.kind === "question" || sitting.step.kind === "reask" || sitting.step.kind === "practice")
      return fromStep(study) ?? "sitting";
    // A sitting's lesson is the idea page's steps; everything else about a sitting is not a question.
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
 * Whether a note is covered because its idea's recall is due: an idea's note (not the Space notebook) whose idea has a
 * key point ready (an answer now would count cold) and whose material was not read lately. Showing a covered note is
 * reading it (the notebook's `touch`), so it uncovers until the window passes. Everything that shows a note's words
 * asks this.
 */
export const dueCover = (card: Pick<NoteCard, "kind" | "ready">, readLately: boolean): boolean =>
  card.kind === "idea" && card.ready && !readLately;

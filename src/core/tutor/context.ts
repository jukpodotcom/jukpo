/**
 * What the tutor reads of the record for one idea: its title and key points,
 * the lesson as the learner read it, their note and their highlights with
 * margin notes. Read only; nothing is written.
 *
 * Hides: where each comes from (the Space's state, the lesson's file, the
 * note's file, the idea's highlights) and that a note holding only its title
 * line is no note. What a caller may rely on: null when the idea is not in
 * the Space; a lesson or note that is missing reads as null, never an error.
 */
import type { IdeaId } from "../ids";
import { bodyOf } from "../notes/note-text";
import { ideaIn } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { TutorContext } from "./prompt";

export async function readContext(
  space: Pick<SpaceHandle, "state" | "teaching" | "notes">,
  idea: IdeaId,
): Promise<TutorContext | null> {
  const state = await space.state();
  const view = ideaIn(state, idea);
  if (!view) return null;
  // A lesson or note that cannot be read is left out of what the tutor is told: it answers from what it has.
  const [lesson, note] = await Promise.all([
    space.teaching.lesson(idea).catch(() => null),
    space.notes.read({ idea }).catch(() => null),
  ]);
  const body = note ? bodyOf(note.text) : "";
  return {
    space: { title: state.title, kind: state.kind },
    idea: { title: view.title, kind: view.kind, afterThis: view.afterThis },
    points: view.keyPoints.map((k) => k.text),
    lesson: lesson ? [lesson.opener.text, ...lesson.cards.map((c) => c.text)] : null,
    note: body === "" ? null : (note?.text ?? null),
    highlights: view.highlights.map((h) => ({ quote: h.quote, note: h.note })),
  };
}

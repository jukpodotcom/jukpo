/**
 * An idea's note starts from what the learner explained after the lesson, so it is in their own words. A note with
 * something in it (or inherited from a split) is never touched, and a title-only note counts as none and keeps its
 * title. Nothing throws and nothing is lost: when the note is already there, or was just written elsewhere, this does
 * nothing and says false.
 */
import { bodyOf, headingOf } from "./note-text";
import type { SpaceHandle } from "../record/space";
import type { IdeaId } from "../ids";

/** Writes `# <title>` and the explanation as the idea's note if the idea has none; true if it did. */
export async function startNoteFrom(
  space: Pick<SpaceHandle, "notes">,
  idea: IdeaId,
  title: string,
  explanation: string,
): Promise<boolean> {
  const words = explanation.trim();
  if (words === "") return false;
  try {
    const read = await space.notes.read({ idea });
    if (read.inherited || bodyOf(read.text) !== "") return false;
    const heading = headingOf(read.text);
    return await space.notes.write({ idea }, `# ${heading ?? title}\n\n${words}\n`, read);
  } catch {
    // A note is a convenience here: the answer is already written.
    return false;
  }
}

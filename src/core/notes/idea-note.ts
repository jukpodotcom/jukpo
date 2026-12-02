/**
 * An idea's note starts from what the learner explained after the lesson: the
 * words they gave to "Explain it" become the first thing in their note, so it
 * is written in their own words by design (summarising is a kind of recall).
 *
 * Hides: that a note with something in it is never touched (a write that is
 * expected to find the note as it was read, so an answer can start a note but
 * never overwrite one), that a note with only its title line is as good as none
 * and keeps that title, and that an idea which inherits its source's note after a
 * split already has one.
 * Nothing throws and nothing is lost: when the note is there already, or was
 * written by another window a moment ago, this does nothing and says false.
 */
import { bodyOf, headingOf } from "./note-text";
import type { SpaceHandle } from "../record/space";
import type { IdeaId } from "../ids";

/** Writes `# <title>` and the explanation as the idea's note if the idea has none; true if it did. */
export async function startNoteFrom(
  space: Pick<SpaceHandle, "readNote" | "writeNote">,
  idea: IdeaId,
  title: string,
  explanation: string,
): Promise<boolean> {
  const words = explanation.trim();
  if (words === "") return false;
  try {
    const read = await space.readNote({ idea });
    if (read.inherited || bodyOf(read.text) !== "") return false;
    // A note that is only its title line keeps that line; no file at all gets the idea's title.
    const heading = headingOf(read.text);
    return await space.writeNote({ idea }, `# ${heading ?? title}\n\n${words}\n`, read);
  } catch {
    // A note is a convenience here: the answer is already written.
    return false;
  }
}

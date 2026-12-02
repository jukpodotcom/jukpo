/**
 * A note's unsaved text, when its Space was erased on another device, as a Markdown file the learner owns. Hides the
 * file's name and layout. It never overwrites a file; the folder is outside `spaces/` and `erased/`, so erasing a
 * Space never touches it; it rejects if nothing could be written, and then nothing is half written.
 */
import type { RecordFiles } from "../port";
import type { Stash } from "./notes-device";
import { safeName } from "./export-names";

export const RESCUED_FOLDER = "Rescued notes";

/** Writes the drafts and returns the file's path. */
export async function rescueNotes(record: RecordFiles, title: string, drafts: Stash, day: string): Promise<string> {
  const text = `${Object.values(drafts)
    .map((d) => d.text.trimEnd())
    .join("\n\n---\n\n")}\n`;
  const base = `${RESCUED_FOLDER}/${safeName(title)} – ${day}`;
  for (let n = 1; n < 100; n++) {
    const path = n === 1 ? `${base}.md` : `${base} (${n}).md`;
    if (await record.writeText(path, text, "absent")) return path;
  }
  throw new Error("Too many rescued notes for this Space on one day.");
}

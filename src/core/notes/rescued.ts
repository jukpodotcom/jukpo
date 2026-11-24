/**
 * A note's unsaved text, when its Space was erased on another device, as a
 * Markdown file the learner owns: `Rescued notes/<Space title> – <day>.md` in
 * the record's folder.
 *
 * Hides: the file's name (the title made safe for any file system, a number
 * added rather than overwrite a file that is there) and its layout. What a
 * caller may rely on: it never overwrites a file; the folder is outside
 * `spaces/` and `erased/`, so erasing a Space never touches it; it rejects if
 * nothing could be written, and then nothing is half written.
 */
import type { RecordFiles } from "../port";
import type { Stash } from "./notes-device";

export const RESCUED_FOLDER = "Rescued notes";

/** A title as a file name: no character a file system reads specially, no trailing dot or space, not long. */
export function safeName(title: string): string {
  const name = [...title]
    .map((c) => (c.charCodeAt(0) < 32 ? " " : c))
    .join("")
    .replace(/[\\/:*?"<>|~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, "");
  return name || "Space";
}

/** Writes the drafts (one after another, each under its own rule) and returns the file's path. */
export async function rescueNotes(record: RecordFiles, title: string, drafts: Stash, day: string): Promise<string> {
  const text = `${Object.values(drafts).map((d) => d.text.trimEnd()).join("\n\n---\n\n")}\n`;
  const base = `${RESCUED_FOLDER}/${safeName(title)} – ${day}`;
  for (let n = 1; n < 100; n++) {
    const path = n === 1 ? `${base}.md` : `${base} (${n}).md`;
    if (await record.writeText(path, text, "absent")) return path;
  }
  throw new Error("Too many rescued notes for this Space on one day.");
}

/**
 * The words a learner adds to a report: one line of plain text, and nothing else gets through.
 *
 * Hides: what "plain" means (control characters, line breaks and line separators become spaces, runs of space one) and
 * the limit, so the record's writer, replay and every prompt agree on one note.
 */

/** The longest note kept, in characters. */
export const REPORT_NOTE_MAX = 300;

/**
 * What the learner wrote as one line of plain text, cut at `REPORT_NOTE_MAX`; null if nothing is left. Never throws,
 * whatever it is given.
 */
export function cleanNote(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const line = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return line === "" ? null : Array.from(line).slice(0, REPORT_NOTE_MAX).join("").trim();
}

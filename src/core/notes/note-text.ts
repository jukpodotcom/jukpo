/**
 * What a note's text is, read as plain Markdown: pure functions, no files. The title line (`# <title>`) is the only
 * thing Jukpo adds to a note, so the "body" is everything after it, and a note with only its title has nothing in it
 * (it is not findable, and a closed card says so).
 */

import { pieces } from "../content/rich";

/** The note without its `# title` first line, trimmed. */
export const bodyOf = (text: string): string => text.replace(/^# .*(\r?\n|$)/, "").trim();

/** The `# title` line's words, or null if the note does not begin with one. */
export const headingOf = (text: string): string | null => /^# (.*)/.exec(text)?.[1]?.trim() ?? null;

const MARKS = /^(?:#{1,6}\s+|>+\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)+/;

/** The first line of the body, for a closed card: leading Markdown marks removed, at most 140 characters. */
export function firstLine(text: string): string {
  // A fence's own lines say how to draw, not what the note says; the code inside them does.
  const lines = pieces(bodyOf(text).replace(/\r\n/g, "\n")).flatMap((p) =>
    p.code ? p.lines.slice(1, p.closed ? -1 : undefined) : p.lines,
  );
  for (const line of lines) {
    if (/^\s*\$\$/.test(line)) continue;
    const plain = line
      .trim()
      .replace(MARKS, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\*\*|__|~~|`/g, "")
      .trim();
    if (plain !== "") return Array.from(plain).slice(0, 140).join("");
  }
  return "";
}

/**
 * Two versions of one note kept as two sections: `theirs` whole, then what was written here under "From this device".
 * Identical or empty versions are not doubled.
 */
export function keepBoth(mine: string, theirs: string): string {
  const mineBody = bodyOf(mine);
  if (mineBody === "" || mine.trim() === theirs.trim()) return theirs;
  if (bodyOf(theirs) === "" && headingOf(theirs) === null) return mine;
  return `${theirs.replace(/\s+$/, "")}\n\n## From this device\n\n${mineBody}\n`;
}

/** Another note's text added to this one as a section under `heading`: for a sync copy the learner keeps. */
export function appendSection(text: string, heading: string, other: string): string {
  const body = bodyOf(other);
  return body === "" ? text : `${text.replace(/\s+$/, "")}\n\n## ${heading}\n\n${body}\n`;
}

/**
 * A passage kept from a lesson as a quote, then where it came from ("— Lesson · card 2"). The caller puts it on lines
 * of its own.
 */
export function quoteBlock(passage: string, from: string): string {
  const lines = passage
    .trim()
    .split(/\r?\n/)
    .map((l) => (l.trim() === "" ? ">" : `> ${l.trim()}`));
  return `${lines.join("\n")}\n>\n> — ${from}`;
}

/**
 * The content/ folder owns model-written text: what the app can show of it and
 * how a reply is repaired to fit (rich), how badly set-out steps and paragraphs
 * are set right (steps), and how generated content is kept on disk (this
 * module).
 *
 * Generated content: lessons and overviews, Markdown files named by the hash
 * of their bytes and written once. A change is a new file and a new event
 * naming it; an old file is never touched, so two devices writing the same
 * content write the same bytes to the same name, and a sync never has
 * anything to merge.
 *
 * Hides: the file names, the card markers inside a lesson, the hash check, and
 * what to do with a file that is not what its name says. What a caller may rely on:
 * - `writeContent` puts the bytes under their hash, once, and returns only
 *   once they are there; if the name is already taken by the same bytes that
 *   is success, and if it is taken by other bytes (a damaged file) the damaged
 *   one is copied to the device's `damaged/` and replaced by the right bytes
 *   (the expectation is exactly the damaged file, so a file that arrived since
 *   is never overwritten). This replacement is the one rewrite of a record
 *   file besides a note's (record.ts). A write that cannot be made throws, so
 *   no event names it;
 * - `readContent` looks in every folder of the Space's replay set, and a file
 *   whose bytes do not match its name is copied to `damaged/` and read as absent,
 *   so the caller regenerates it;
 * - a lesson's cards are marked by comment lines, invisible in Obsidian:
 *   `<!-- jukpo:opener problem -->` then the opener's text, then
 *   `<!-- jukpo:card c_… -->` before each card's text;
 * - `parseLesson` gives the opener and cards with one-sentence paragraphs
 *   joined (`grouped`), so a lesson kept before lessons were written in
 *   paragraphs reads as prose too; the file itself is never changed.
 */
import { hashText, type Hash } from "../record/sha256";
import { RecordError } from "../record/context";
import { grouped } from "./steps";
import { isId, type CardId } from "../ids";
import type { Port } from "../port";
import { DAMAGED } from "../device/device-files";
import type { IdeaId } from "../ids";
import { isOpener, type Opener } from "../types";

/**
 * Whether a line reads as one of the lesson file's own markers: judged the way `parseLesson` reads a line, after
 * `trim()` (which also drops no-break spaces, byte order marks, em spaces and the like).
 */
export const isMarkerLine = (line: string): boolean => /^<!--\s*jukpo:/i.test(line.trim());

export function lessonMarkdown(lesson: {
  opener: { kind: Opener; text: string };
  cards: readonly { card: CardId; text: string }[];
}): string {
  const parts = [`<!-- jukpo:opener ${lesson.opener.kind} -->`, lesson.opener.text.trim()];
  for (const card of lesson.cards) parts.push(`<!-- jukpo:card ${card.card} -->`, card.text.trim());
  return `${parts.join("\n")}\n`;
}

/**
 * The opener and the card texts of a lesson's Markdown; null if it is not in the shape `lessonMarkdown` makes (a file
 * someone else wrote).
 */
export function parseLesson(
  markdown: string,
): { opener: { kind: Opener; text: string }; cards: { card: CardId; text: string }[] } | null {
  const sections: { what: string; arg: string; lines: string[] }[] = [];
  for (const line of markdown.split("\n")) {
    const mark = isMarkerLine(line) ? /^<!-- jukpo:(opener|card) (\S+) -->$/.exec(line.trim()) : null;
    const [, what, arg] = mark ?? [];
    if (what !== undefined && arg !== undefined) sections.push({ what, arg, lines: [] });
    else sections[sections.length - 1]?.lines.push(line);
  }
  const [first, ...rest] = sections;
  const kind = first?.arg;
  if (!first || first.what !== "opener" || !isOpener(kind)) return null;
  const cards: { card: CardId; text: string }[] = [];
  for (const section of rest) {
    if (section.what !== "card" || !isId("c", section.arg)) return null;
    cards.push({ card: section.arg, text: grouped(section.lines.join("\n").trim()) });
  }
  return { opener: { kind, text: grouped(first.lines.join("\n").trim()) }, cards };
}

/**
 * Copies a file that is not what its name says to the device's `damaged/`, once per name: reading it again does not set
 * another aside.
 */
async function setAside(port: Port, file: Hash, bytes: string): Promise<void> {
  const path = DAMAGED.content(file);
  if ((await port.device.stat(path)) === null) await port.device.writeText(path, bytes);
}

/**
 * Writes `text` under its hash in `folder` (a Space's `lessons/<idea>` or `overview`) and returns the hash, only once
 * those bytes are there: written now, or found. A file that went, or changed, between two steps is judged again, twice
 * more at most; then the write throws `RecordError("stale")`, so no event ever names bytes that are not on disk.
 */
export async function writeContent(port: Port, folder: string, text: string): Promise<Hash> {
  const file = hashText(text);
  const path = `${folder}/${file}.md`;
  for (let tries = 0; tries < 3; tries++) {
    if (await port.record.writeText(path, text, "absent")) return file;
    const have = await port.record.readText(path);
    if (have === text) return file;
    const stat = await port.record.stat(path);
    if (have === null || stat?.kind !== "file") continue;
    await setAside(port, file, have);
    if (await port.record.writeText(path, text, { ...stat, hash: hashText(have) })) return file;
  }
  throw new RecordError("stale", "a generated file could not be saved: another file kept its place");
}

/** The file named `<file>.md` in the first of `folders` that has it with the right bytes; a wrong one is set aside. */
export async function readContent(port: Port, folders: readonly string[], file: Hash): Promise<string | null> {
  for (const folder of folders) {
    const text = await port.record.readText(`${folder}/${file}.md`);
    if (text === null) continue;
    if (hashText(text) === file) return text;
    await setAside(port, file, text);
  }
  return null;
}

export const lessonFolder = (home: string, idea: IdeaId) => `${home}/lessons/${idea}`;
export const overviewFolder = (home: string) => `${home}/overview`;

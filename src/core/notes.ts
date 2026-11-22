/**
 * Notes: the learner's own Markdown, the record's one mutable kind of file.
 * `notes/space.md` is the Space's notebook and `notes/ideas/<ideaId>.md` an
 * idea's note. Plain Markdown with no front matter, so Obsidian opens the
 * folder; Jukpo writes `# <title>` when it creates a note and never touches the
 * title again.
 *
 * Hides: paths, the expected write, conflict copies, and what a split or merge
 * does to notes. What a caller may rely on:
 * - a note is **written only if it is still what the editor read**: the
 *   `version` that came with the read (size, modified time and a hash of the
 *   text) goes back with the write, and if the file changed meanwhile (a sync arrived) the write is refused and nothing
 *   is lost; the editor reloads and shows the learner's unsaved text beside it;
 * - **conflict copies** a sync tool leaves (`<name> (conflicted copy …).md`,
 *   `<name>.sync-conflict-….md`) come back with the note, as they are. They
 *   are never merged: the learner keeps one or both by writing the text they want.
 *   There is no way here to dismiss a conflict copy, and the record's port cannot
 *   remove one: dismissing them is left to the notes work (E5);
 * - an idea made by a split shows its source's note, read-only (`inherited`),
 *   until it has a note of its own, so a split whose copies have not arrived
 *   loses nothing;
 * - a note is never deleted with its idea: `removedNotes` lists them.
 */
import type { IdeaId } from "./ids";
import type { Expect, Port } from "./port";
import { hashText } from "./sha256";

export type NoteRef = "space" | { readonly idea: IdeaId };

declare const opaque: unique symbol;
/** The file as it was when read. Opaque: hand it back to `writeNote` unchanged. */
export type NoteVersion = { readonly [opaque]: never };
const wrap = (e: Expect) => e as unknown as NoteVersion;
const unwrap = (v: NoteVersion) => v as unknown as Expect;

export interface Note {
  readonly text: string;
  readonly version: NoteVersion;
  /** The text is the source idea's, not yet copied: edit to make it this idea's own. */
  readonly inherited: boolean;
  readonly conflicts: { readonly name: string; readonly text: string }[];
}

const notesDir = (home: string, ref: NoteRef) => (ref === "space" ? `${home}/notes` : `${home}/notes/ideas`);
const baseName = (ref: NoteRef) => (ref === "space" ? "space" : ref.idea);
export const notePath = (home: string, ref: NoteRef) => `${notesDir(home, ref)}/${baseName(ref)}.md`;

const isConflictOf = (name: string, base: string) =>
  name.endsWith(".md") && name !== `${base}.md` && (name.startsWith(`${base} (`) || name.startsWith(`${base}.sync-conflict-`));

export async function readNote(port: Port, home: string, ref: NoteRef, inheritFrom: IdeaId | null): Promise<Note> {
  const path = notePath(home, ref);
  // The stat comes before the read: if a sync lands in between, the version is older than the text, so the next write is refused (the safe side).
  const stat = await port.record.stat(path);
  const text = stat?.kind === "file" ? await port.record.readText(path) : null;
  const conflicts: Note["conflicts"][number][] = [];
  for (const entry of await port.record.list(notesDir(home, ref))) {
    if (entry.kind !== "file" || !isConflictOf(entry.name, baseName(ref))) continue;
    const copy = await port.record.readText(`${notesDir(home, ref)}/${entry.name}`);
    if (copy !== null) conflicts.push({ name: entry.name, text: copy });
  }
  if (text !== null && stat) return { text, version: wrap({ ...stat, hash: hashText(text) }), inherited: false, conflicts };
  const theirs = inheritFrom ? await port.record.readText(notePath(home, { idea: inheritFrom })) : null;
  return { text: theirs ?? "", version: wrap("absent"), inherited: theirs !== null, conflicts };
}

/** Writes the note if it is still `read`; false if it changed (nothing is written). */
export const writeNote = (port: Port, home: string, ref: NoteRef, text: string, read: Note): Promise<boolean> =>
  port.record.writeText(notePath(home, ref), text, unwrap(read.version));

/** Creates the note with its title (or a copy of what it inherits) if there is no file; returns it as it now is. */
export async function startNote(port: Port, home: string, ref: NoteRef, title: string, inheritFrom: IdeaId | null): Promise<Note> {
  const read = await readNote(port, home, ref, inheritFrom);
  if (unwrap(read.version) === "absent") await port.record.writeText(notePath(home, ref), read.inherited ? read.text : `# ${title}\n\n`, "absent");
  return readNote(port, home, ref, inheritFrom);
}

/** A split's copy of an idea's note for a new idea, only if the new idea has none yet. */
export async function copyNote(port: Port, home: string, from: IdeaId, to: IdeaId): Promise<void> {
  const text = await port.record.readText(notePath(home, { idea: from }));
  if (text !== null) await port.record.writeText(notePath(home, { idea: to }), text, "absent");
}

/** A merge's notes: each part, under its old idea's title, appended to the target's note by expected writes (re-read if one is refused). */
export async function mergeNotes(port: Port, home: string, into: { idea: IdeaId; title: string }, parts: { idea: IdeaId; title: string }[]): Promise<void> {
  const sections: string[] = [];
  for (const part of parts) {
    const text = await port.record.readText(notePath(home, { idea: part.idea }));
    if (text === null) continue;
    const body = text.replace(/^# .*\n?/, "").trim();
    if (body !== "") sections.push(`## ${part.title}\n\n${body}\n`);
  }
  if (sections.length === 0) return;
  for (let tries = 0; tries < 5; tries++) {
    const read = await readNote(port, home, { idea: into.idea }, null);
    const head = unwrap(read.version) === "absent" ? `# ${into.title}\n\n` : `${read.text.replace(/\n*$/, "")}\n\n`;
    if (await writeNote(port, home, { idea: into.idea }, head + sections.join("\n"), read)) return;
  }
}

/** Ideas that have a note file, for the caller to set against the live ideas: "Notes from removed ideas". */
export async function ideaNotes(port: Port, home: string): Promise<IdeaId[]> {
  const out: IdeaId[] = [];
  for (const entry of await port.record.list(`${home}/notes/ideas`)) {
    const m = /^(i_[0-9a-hjkmnp-tv-z]{12})\.md$/.exec(entry.name);
    if (entry.kind === "file" && m) out.push(m[1] as IdeaId);
  }
  return out;
}

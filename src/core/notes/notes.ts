/**
 * The notes/ folder owns the learner's own Markdown and everything about it:
 * the files (this module), their text (note-text), the notebook panel's session
 * (notebook) and the window's notebooks, one per Space (notebooks), what the
 * notes keep on this device (notes-device), when a note was last open (reads),
 * when the notes are covered (notes-cover), the first note an Explain it writes
 * (idea-note) and the export of a Space's notes (export, export-names).
 *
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
 *   The record's port cannot remove a file, so a copy is dismissed per device
 *   (notebook.ts keeps which, by the copy's name and hash);
 * - an idea made by a split shows its source's note, read-only (`inherited`),
 *   until it has a note of its own, so a split whose copies have not arrived
 *   loses nothing;
 * - a note is never deleted with its idea: `removedNotes` lists them.
 */
import { isId, type IdeaId } from "../ids";
import type { DirEntry, Expect, Port } from "../port";
import { bodyOf, headingOf } from "./note-text";
import { hashText } from "../record/sha256";

/**
 * The Space notebook's `NoteRef`, and its key among a Space's notes (an idea's note is keyed by the idea's id, which
 * this never is).
 */
export const SPACE_NOTEBOOK = "space";
/** What the Space notebook is called wherever its title is shown. */
export const SPACE_NOTEBOOK_TITLE = "Space notebook";

export type NoteRef = typeof SPACE_NOTEBOOK | { readonly idea: IdeaId };

/** The note a key names (`SPACE_NOTEBOOK` or an idea's id); null for a key that names none. */
export const noteRefOf = (key: string): NoteRef | null =>
  key === SPACE_NOTEBOOK ? SPACE_NOTEBOOK : isId("i", key) ? { idea: key } : null;

const held = Symbol("NoteVersion");
/** The file as it was when read. Opaque: hand it back to `writeNote` unchanged. */
type NoteVersion = { readonly [held]: Expect };
const wrap = (e: Expect): NoteVersion => ({ [held]: e });
const unwrap = (v: NoteVersion): Expect => v[held];

export interface Note {
  readonly text: string;
  readonly version: NoteVersion;
  /** The text is the source idea's, not yet copied: edit to make it this idea's own. */
  readonly inherited: boolean;
  /** When the file was last written (its modified time, ms), on any device; null while there is no file. */
  readonly edited: number | null;
  readonly conflicts: { readonly name: string; readonly text: string }[];
}

const notesDir = (home: string, ref: NoteRef) => (ref === SPACE_NOTEBOOK ? `${home}/notes` : `${home}/notes/ideas`);
const baseName = (ref: NoteRef) => (ref === SPACE_NOTEBOOK ? "space" : ref.idea);
const notePath = (home: string, ref: NoteRef) => `${notesDir(home, ref)}/${baseName(ref)}.md`;

const isConflictOf = (name: string, base: string) =>
  name.endsWith(".md") &&
  name !== `${base}.md` &&
  (name.startsWith(`${base} (`) || name.startsWith(`${base}.sync-conflict-`));

/**
 * Text already read, by file, kept while the file looks as it was (the same size and modified time, which a folder
 * listing says for free): a refresh that finds nothing changed reads no file. Per record, so another record never
 * shares it. The look can lie: a sync tool that preserves times can replace a note with other text of the same size,
 * and nothing the listing says tells. So an entry is trusted only for `TRUST_MS` after the file was read, and then read
 * again once: a stale note is never stale for long, and a refresh within the window still reads nothing.
 */
const TRUST_MS = 60_000;
const known = new WeakMap<object, Map<string, { size: number; modified: number; text: string; readAt: number }>>();

async function textOf(port: Port, dir: string, entry: DirEntry): Promise<string | null> {
  const files = known.get(port.record) ?? new Map();
  known.set(port.record, files);
  const path = `${dir}/${entry.name}`;
  const now = port.clock.now();
  const had = files.get(path);
  if (had && had.size === entry.size && had.modified === entry.modified && now - had.readAt < TRUST_MS) return had.text;
  const text = await port.record.readText(path);
  if (text === null) files.delete(path);
  else files.set(path, { size: entry.size, modified: entry.modified, text, readAt: now });
  return text;
}

/**
 * One note, from a listing of its folder taken before any of it is read (so a sync that lands meanwhile makes the
 * version older than the text, and the next write is refused: the safe side).
 */
async function noteIn(
  port: Port,
  home: string,
  ref: NoteRef,
  listing: readonly DirEntry[],
  inheritFrom: IdeaId | null,
): Promise<Note> {
  const dir = notesDir(home, ref);
  const entry = listing.find((e) => e.kind === "file" && e.name === `${baseName(ref)}.md`);
  const text = entry ? await textOf(port, dir, entry) : null;
  const conflicts: Note["conflicts"][number][] = [];
  for (const other of listing) {
    if (other.kind !== "file" || !isConflictOf(other.name, baseName(ref))) continue;
    const copy = await textOf(port, dir, other);
    if (copy !== null) conflicts.push({ name: other.name, text: copy });
  }
  if (text !== null && entry)
    return {
      text,
      version: wrap({ kind: entry.kind, size: entry.size, modified: entry.modified, hash: hashText(text) }),
      inherited: false,
      edited: entry.modified,
      conflicts,
    };
  const origin = inheritFrom ? listing.find((e) => e.kind === "file" && e.name === `${inheritFrom}.md`) : undefined;
  const theirs = origin ? await textOf(port, dir, origin) : null;
  return { text: theirs ?? "", version: wrap("absent"), inherited: theirs !== null, edited: null, conflicts };
}

export async function readNote(port: Port, home: string, ref: NoteRef, inheritFrom: IdeaId | null): Promise<Note> {
  return noteIn(port, home, ref, await port.record.list(notesDir(home, ref)), inheritFrom);
}

/** Writes the note if it is still `read`; false if it changed (nothing is written). */
export const writeNote = (port: Port, home: string, ref: NoteRef, text: string, read: Note): Promise<boolean> =>
  port.record.writeText(notePath(home, ref), text, unwrap(read.version));

/** Creates the note with its title (or a copy of what it inherits) if there is no file; returns it as it now is. */
export async function startNote(
  port: Port,
  home: string,
  ref: NoteRef,
  title: string,
  inheritFrom: IdeaId | null,
): Promise<Note> {
  const read = await readNote(port, home, ref, inheritFrom);
  if (unwrap(read.version) === "absent")
    await port.record.writeText(notePath(home, ref), read.inherited ? read.text : `# ${title}\n\n`, "absent");
  return readNote(port, home, ref, inheritFrom);
}

/** A split's copy of an idea's note for a new idea, only if the new idea has none yet. */
export async function copyNote(port: Port, home: string, from: IdeaId, to: IdeaId): Promise<void> {
  const text = await port.record.readText(notePath(home, { idea: from }));
  if (text !== null) await port.record.writeText(notePath(home, { idea: to }), text, "absent");
}

/**
 * A merge's notes: each part, under its old idea's title, appended to the target's note by expected writes (re-read if
 * one is refused).
 */
export async function mergeNotes(
  port: Port,
  home: string,
  into: { idea: IdeaId; title: string },
  parts: { idea: IdeaId; title: string }[],
): Promise<void> {
  const sections: string[] = [];
  for (const part of parts) {
    const text = await port.record.readText(notePath(home, { idea: part.idea }));
    if (text === null) continue;
    const body = bodyOf(text);
    if (body !== "") sections.push(`## ${part.title}\n\n${body}\n`);
  }
  if (sections.length === 0) return;
  for (let tries = 0; tries < 5; tries++) {
    const read = await readNote(port, home, { idea: into.idea }, null);
    const head = unwrap(read.version) === "absent" ? `# ${into.title}\n\n` : `${read.text.replace(/\n*$/, "")}\n\n`;
    if (await writeNote(port, home, { idea: into.idea }, head + sections.join("\n"), read)) return;
  }
}

/**
 * One note as the notes panel lists it. `key` is `SPACE_NOTEBOOK` or the idea's id, and
 * is what the panel names a card by. A Space's notebook is always listed (with
 * only its title line while it has no file); an idea is listed once it has a
 * note (its own file, or one it inherits from the idea it was split from);
 * "removed" notes belong to ideas no longer in the Space.
 */
export interface NoteCard {
  readonly key: string;
  readonly ref: NoteRef;
  readonly kind: "space" | "idea" | "removed";
  /** `SPACE_NOTEBOOK_TITLE`, the idea's title, or "Notes from <title>". */
  readonly title: string;
  /** The idea's area (null for the notebook, a removed idea and an idea in no area). */
  readonly area: string | null;
  /** The idea has points ready to be asked; the notebook is ready if any idea is. */
  readonly ready: boolean;
  readonly note: Note;
}

interface ListedIdea {
  readonly id: IdeaId;
  readonly title: string;
  readonly area: string | null;
  readonly origin: IdeaId | null;
  readonly ready: boolean;
}

/**
 * Every note of a Space in the order the panel shows them: the notebook, then each idea's in area and idea order, then
 * the removed ones.
 */
export async function listNotes(
  port: Port,
  home: string,
  space: { title: string },
  ideas: readonly ListedIdea[],
  removed: readonly { idea: IdeaId; title: string }[],
): Promise<NoteCard[]> {
  // Each folder is listed once, however many notes it holds.
  const [top, many] = await Promise.all([port.record.list(`${home}/notes`), port.record.list(`${home}/notes/ideas`)]);
  const files = new Set(ideaFiles(many));
  const notebook = await noteIn(port, home, SPACE_NOTEBOOK, top, null);
  const out: NoteCard[] = [
    // No file yet: the notebook is offered with the title line a new note starts with, so its first write has one.
    {
      key: SPACE_NOTEBOOK,
      ref: SPACE_NOTEBOOK,
      kind: "space",
      title: SPACE_NOTEBOOK_TITLE,
      area: null,
      ready: ideas.some((i) => i.ready),
      note:
        unwrap(notebook.version) === "absent" && notebook.text === ""
          ? { ...notebook, text: `# ${space.title}\n\n` }
          : notebook,
    },
  ];
  for (const idea of ideas) {
    if (!files.has(idea.id) && !(idea.origin && files.has(idea.origin))) continue;
    out.push({
      key: idea.id,
      ref: { idea: idea.id },
      kind: "idea",
      title: idea.title,
      area: idea.area,
      ready: idea.ready,
      note: await noteIn(port, home, { idea: idea.id }, many, idea.origin),
    });
  }
  const live = new Set(ideas.map((i) => i.id));
  for (const r of removed) {
    if (live.has(r.idea)) continue;
    const note = await noteIn(port, home, { idea: r.idea }, many, null);
    out.push({
      key: r.idea,
      ref: { idea: r.idea },
      kind: "removed",
      title: `Notes from ${r.title || headingOf(note.text) || "a removed idea"}`,
      area: null,
      ready: false,
      note,
    });
  }
  return out;
}

const IDEA_FILE = /^(i_[0-9a-hjkmnp-tv-z]{12})\.md$/;
const ideaFiles = (listing: readonly DirEntry[]): IdeaId[] =>
  listing.flatMap((e) => {
    const id = e.kind === "file" ? IDEA_FILE.exec(e.name)?.[1] : undefined;
    return isId("i", id) ? [id] : [];
  });

/** Ideas that have a note file, for the caller to set against the live ideas: "Notes from removed ideas". */
export async function ideaNotes(port: Port, home: string): Promise<IdeaId[]> {
  return ideaFiles(await port.record.list(`${home}/notes/ideas`));
}

/**
 * A Space split's notes for one new Space: each of the listed ideas' notes is copied to the new Space (the record
 * cannot move a file, so the old Space keeps its own, readable), and the old notebook is copied, headed "Copied from
 * the <Space> notebook when it was split on <day>.", so no note is lost or renamed. Only where the new Space has no
 * such note yet, so it can be run again.
 */
export async function copyNotesToSplitSpace(
  port: Port,
  from: { home: string; title: string },
  to: { home: string; title: string },
  ideas: readonly IdeaId[],
  day: string,
): Promise<void> {
  for (const idea of ideas) {
    const text = await port.record.readText(notePath(from.home, { idea }));
    if (text !== null) await port.record.writeText(notePath(to.home, { idea }), text, "absent");
  }
  const book = await port.record.readText(notePath(from.home, SPACE_NOTEBOOK));
  if (book === null) return;
  const body = bodyOf(book);
  if (body === "") return;
  await port.record.writeText(
    notePath(to.home, SPACE_NOTEBOOK),
    `# ${to.title}\n\nCopied from the ${from.title} notebook when it was split on ${day}.\n\n${body}\n`,
    "absent",
  );
}

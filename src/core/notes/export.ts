/**
 * Exporting notes as a folder of Markdown files Obsidian can open, one Space's
 * (`exportNotes`): `space.md` (the Space notebook), one file per idea named by
 * its title, one per removed idea ("Notes from …"), and `index.md` linking them
 * all; one note alone (`exportNote`); or every Space's (`exportEverything`), a
 * folder per Space under one, with an index of the Spaces. What an export reads
 * of a Space (`readExported`) is here too: its notes as their files hold them
 * and each idea's highlights. An idea's highlights
 * go at the end of its file, each quoted with the lesson card it was kept on;
 * a note whose recall is due is exported whole, as the files are the learner's
 * to keep. Apart from that read, pure: it says what the files are called and what they hold; the
 * platform (a fixed port operation, ShellPort.exportNotes) picks the folder and
 * writes them.
 *
 * Hides: how a title becomes a name that every file system and Obsidian's
 * links accept (characters they forbid replaced, Windows' reserved names
 * avoided, trimmed, cut to so many bytes: export-names.ts) and stays unique whatever the case
 * (a Mac or Windows folder cannot hold "Idea.md" and "idea.md"), with `space`
 * and `index` kept for themselves. The notes' text is written as it is, so what
 * Obsidian opens is exactly what the record holds.
 */
import { collisionKey, safeName } from "./export-names";
import type { ExportFile } from "../port";
import { keptOf, type Kept } from "./all-notes";
import type { SpaceHandle } from "../record/space";
import { quoteBlock } from "./note-text";
import { SPACE_NOTEBOOK_TITLE } from "./notes";

/** What an export needs of a note: the notebook's card (its text, drafts saved first) or the record's. */
interface Exported {
  readonly key: string;
  readonly kind: "space" | "idea" | "removed";
  readonly title: string;
  readonly area: string | null;
  readonly text: string;
}

/** An idea's highlights by its key, for the end of its file. */
type KeptBy = ReadonlyMap<string, readonly Kept[]>;

/** A Space as an export takes it: its title, its notes and each idea's highlights. */
export interface ExportedSpace {
  readonly title: string;
  readonly cards: readonly Exported[];
  readonly kept: KeptBy;
}

/**
 * A Space's title, its notes as their files hold them (what was typed must be written first: `unsavedNotice`), and each
 * idea's highlights.
 */
export async function readExported(space: Pick<SpaceHandle, "state" | "notes">): Promise<ExportedSpace> {
  const [st, cards] = await Promise.all([space.state(), space.notes.list()]);
  const kept = new Map<string, readonly Kept[]>(
    st.areas.flatMap((a) => a.ideas.map((i) => [i.id, keptOf(i)] as const)),
  );
  return {
    title: st.title,
    cards: cards.map((c) => ({ key: c.key, kind: c.kind, title: c.title, area: c.area, text: c.note.text })),
    kept,
  };
}

const FOLDER_BYTES = 100;

/**
 * The names, unique ignoring case: a repeat gets " 2", " 3"… before `ext`. `taken` are the whole names already used
 * beside them, compared as the names made are (with `ext`), so a folder (no `ext`) is never called what a file beside
 * it is.
 */
function uniqueNames<T extends { readonly title: string }>(
  items: readonly T[],
  taken: ReadonlySet<string>,
  ext = ".md",
  max?: number,
): { readonly item: T; readonly name: string }[] {
  const used = new Set([...taken].map(collisionKey));
  return items.map((item) => {
    const base = safeName(item.title, max);
    let name = base;
    for (let n = 2; used.has(collisionKey(`${name}${ext}`)); n++) name = `${base} ${n}`;
    used.add(collisionKey(`${name}${ext}`));
    return { item, name: `${name}${ext}` };
  });
}

const escapeLink = (text: string) => text.replace(/[[\]\\]/g, "\\$&");
const link = (title: string, file: string) =>
  `[${escapeLink(title)}](${file.split("/").map(encodeURIComponent).join("/")})`;

interface Export {
  /** The folder's name: the Space's title, made safe. */
  readonly folder: string;
  readonly files: ExportFile[];
}

/** A note's text with its idea's highlights at the end, under their own heading; as it is when there are none. */
export function withKept(text: string, kept: readonly Kept[]): string {
  if (kept.length === 0) return text;
  const items = kept.map((k) => `${quoteBlock(k.quote, k.from)}${k.note ? `\n\n${k.note}` : ""}`);
  return `${text.replace(/\s+$/, "")}\n\n## Highlights from the lesson\n\n${items.join("\n\n")}\n`;
}

export function exportNotes(spaceTitle: string, cards: readonly Exported[], kept: KeptBy = new Map()): Export {
  const ideas = cards.filter((c) => c.kind === "idea");
  const removed = cards.filter((c) => c.kind === "removed");
  const named = uniqueNames([...ideas, ...removed], new Set(["space.md", "index.md"]));
  const files: ExportFile[] = [];
  const notebook = cards.find((c) => c.kind === "space");
  files.push({ name: "space.md", text: notebook?.text ?? `# ${spaceTitle}\n\n` });
  for (const { item, name } of named)
    files.push({ name, text: withKept(item.text, item.kind === "idea" ? (kept.get(item.key) ?? []) : []) });

  const lines = [`# ${spaceTitle}`, "", `- ${link(SPACE_NOTEBOOK_TITLE, "space.md")}`];
  if (ideas.length > 0)
    lines.push(
      "",
      "## Ideas",
      "",
      ...named
        .filter((n) => n.item.kind === "idea")
        .map((n) => `- ${link(n.item.title, n.name)}${n.item.area ? ` (${n.item.area})` : ""}`),
    );
  if (removed.length > 0)
    lines.push(
      "",
      "## Notes from removed ideas",
      "",
      ...named.filter((n) => n.item.kind === "removed").map((n) => `- ${link(n.item.title, n.name)}`),
    );
  files.push({ name: "index.md", text: `${lines.join("\n")}\n` });
  return { folder: safeName(spaceTitle, FOLDER_BYTES), files };
}

/** One note: a folder named for it, holding its one file (the notebook is named for its Space). */
export function exportNote(spaceTitle: string, card: Exported, kept: readonly Kept[] = []): Export {
  const title = card.kind === "space" ? `${spaceTitle} notebook` : card.title;
  return {
    folder: safeName(title, FOLDER_BYTES),
    files: [{ name: `${safeName(title)}.md`, text: withKept(card.text, card.kind === "idea" ? kept : []) }],
  };
}

/**
 * A Space's notes, or (`note`) that one note alone: null if it is not there any more (`NOTE_GONE`), never the whole
 * Space in its place.
 */
export function exportSpace(space: ExportedSpace, note?: string): Export | null {
  if (note === undefined) return exportNotes(space.title, space.cards, space.kept);
  const card = space.cards.find((c) => c.key === note);
  return card ? exportNote(space.title, card, space.kept.get(card.key) ?? []) : null;
}

/** The folder every Space's notes go in together. */
export const EVERYTHING_FOLDER = "Jukpo notes";

/**
 * Every Space's notes: a folder per Space (its title, unique whatever the case), each as `exportNotes` makes it, and an
 * index of the Spaces.
 */
export function exportEverything(
  spaces: readonly (Omit<ExportedSpace, "kept"> & { readonly kept?: KeptBy })[],
): Export {
  // A folder sits beside the index: "index.md" is taken as a folder's name too.
  const folders = uniqueNames(spaces, new Set(["index.md"]), "", FOLDER_BYTES);
  const files: ExportFile[] = [];
  const lines = ["# Notes", ""];
  for (const { item: s, name: folder } of folders) {
    for (const f of exportNotes(s.title, s.cards, s.kept).files)
      files.push({ name: `${folder}/${f.name}`, text: f.text });
    lines.push(`- ${link(s.title, `${folder}/index.md`)}`);
  }
  files.push({ name: "index.md", text: `${lines.join("\n")}\n` });
  return { folder: EVERYTHING_FOLDER, files };
}

const REASONS: Record<string, string> = {
  EACCES: "no permission to write in",
  EPERM: "no permission to write in",
  EROFS: "that place cannot be written to:",
  ENOSPC: "the disk is full, writing",
  ENAMETOOLONG: "a name is too long in",
  ENOTDIR: "that is not a folder:",
  ENOENT: "that place is gone:",
};

/**
 * What the learner reads when one note was asked for and it is not there (gone since the menu was opened): nothing is
 * written.
 */
export const NOTE_GONE = "Couldn't export: that note is not there any more.";

/**
 * What the learner reads when what they typed in a note the export takes could not be written (it changed on another
 * device, or the save failed): nothing is exported, as the files would not hold what they see.
 */
export function unsavedNotice(titles: readonly string[]): string {
  const others = titles.length - 1;
  const which = `“${titles[0] ?? "a note"}”${others > 0 ? ` and ${others} other note${others === 1 ? "" : "s"}` : ""}`;
  return `Couldn't export: what you typed in ${which} is not saved yet. Save it in the notes panel, then export again.`;
}

/**
 * What the learner reads when an export fails: the port's error (`CODE: <name>`, perhaps wrapped in the platform's own
 * words about where it came from) as "Couldn't export: no permission to write in Stoicism".
 */
export function exportNotice(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const [, code, where] = /\b(E[A-Z]+): ([^\n]*)$/.exec(message) ?? [];
  if (code === undefined || where === undefined) return "Couldn't export the notes.";
  const reason = REASONS[code];
  return reason ? `Couldn't export: ${reason} ${where}` : `Couldn't export: ${where} could not be written`;
}

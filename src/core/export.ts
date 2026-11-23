/**
 * Exporting a Space's notes as a folder of Markdown files Obsidian can open:
 * `space.md` (the Space notebook), one file per idea named by its title, one
 * per removed idea ("Notes from …"), and `index.md` linking them all. Pure: it
 * says what the files are called and what they hold; the platform (a fixed
 * port operation, ShellPort.exportNotes) picks the folder and writes them.
 *
 * Hides: how a title becomes a name that every file system and Obsidian's
 * links accept (characters they forbid replaced, Windows' reserved names
 * avoided, trimmed, at most 80 characters) and stays unique whatever the case
 * (a Mac or Windows folder cannot hold "Idea.md" and "idea.md"), with `space`
 * and `index` kept for themselves. The notes' text is written as it is, so what
 * Obsidian opens is exactly what the record holds.
 */
import type { ExportFile } from "./port";
import type { NoteCard } from "./notes";

// eslint-disable-next-line no-control-regex -- control characters are exactly what a file name may not hold
const FORBIDDEN = /[\\/:*?"<>|#^[\]\u0000-\u001f]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX = 80;

/** A title as a file's name (without ".md"): never empty, never a path, never reserved. */
export function safeName(title: string): string {
  let name = title.replace(FORBIDDEN, "-").replace(/\s+/g, " ").trim().replace(/^[. ]+|[. ]+$/g, "");
  name = Array.from(name).slice(0, MAX).join("").trim().replace(/[. ]+$/g, "");
  if (name === "") name = "Untitled";
  return RESERVED.test(name) ? `${name}_` : name;
}

/** The names, unique ignoring case: a repeat gets " 2", " 3"… before ".md". `taken` are names already used (lower case). */
function uniqueNames(titles: readonly string[], taken: ReadonlySet<string>): string[] {
  const used = new Set(taken);
  return titles.map((title) => {
    const base = safeName(title);
    let name = base;
    for (let n = 2; used.has(`${name}.md`.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(`${name}.md`.toLowerCase());
    return `${name}.md`;
  });
}

const escapeLink = (text: string) => text.replace(/[[\]\\]/g, "\\$&");
const link = (title: string, file: string) => `[${escapeLink(title)}](${encodeURIComponent(file)})`;

export interface Export {
  /** The folder's name: the Space's title, made safe. */
  readonly folder: string;
  readonly files: ExportFile[];
}

export function exportNotes(spaceTitle: string, cards: readonly NoteCard[]): Export {
  const ideas = cards.filter((c) => c.kind === "idea");
  const removed = cards.filter((c) => c.kind === "removed");
  const names = uniqueNames([...ideas, ...removed].map((c) => c.title), new Set(["space.md", "index.md"]));
  const files: ExportFile[] = [];
  const notebook = cards.find((c) => c.kind === "space");
  files.push({ name: "space.md", text: notebook?.note.text ?? `# ${spaceTitle}\n\n` });
  const named = [...ideas, ...removed].map((c, i) => ({ card: c, name: names[i]! }));
  for (const { card, name } of named) files.push({ name, text: card.note.text });

  const lines = [`# ${spaceTitle}`, "", `- ${link("Space notebook", "space.md")}`];
  if (ideas.length > 0) lines.push("", "## Ideas", "", ...named.filter((n) => n.card.kind === "idea").map((n) => `- ${link(n.card.title, n.name)}${n.card.area ? ` (${n.card.area})` : ""}`));
  if (removed.length > 0) lines.push("", "## Notes from removed ideas", "", ...named.filter((n) => n.card.kind === "removed").map((n) => `- ${link(n.card.title, n.name)}`));
  files.push({ name: "index.md", text: `${lines.join("\n")}\n` });
  return { folder: safeName(spaceTitle), files };
}

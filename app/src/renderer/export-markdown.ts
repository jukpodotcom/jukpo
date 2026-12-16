// Renders a Page's local Yjs state as Obsidian-compatible Markdown, so refused edits (N13) can be kept before the
// Server's state replaces them. Hides how each Block, mark, and property maps to Markdown and how text is escaped.
import { attachmentBlockTypes, noteLinkTypes, NoteDoc, type BlockJson, type NoteProperty } from "@jukpo/core/note-doc";
import { isWebAddress, untitledPageTitle, type RefusedNoteEdit } from "../bridge";
import { sanitizeAttachmentFilename } from "../safe-extensions";

type Mark = NonNullable<BlockJson["marks"]>[number];
type RenderedPage = { title: string; properties: string; body: string };
/** Markdown that surrounds a marked run; marks with equal keys continue across runs instead of closing. */
type Wrapper = { key: string; open: string; close: string };
type InlineRun = { lead: string; core: string; trail: string };

/** Returns the Page's title, a safe file name for it, and the Page as one Markdown document. */
export function noteStateToMarkdown(
  state: Uint8Array,
  fallbackTitle?: string,
  noteTitles?: ReadonlyMap<string, string>,
): { title: string; filename: string; markdown: string } {
  const page = renderPage(state, fallbackTitle, noteTitles);
  const frontmatter = page.properties === "" ? "" : `---\n${page.properties}\n---`;
  return {
    title: page.title,
    filename: safeMarkdownFilename(page.title),
    markdown: `${joinSections([frontmatter, pageHeading(page.title), page.body])}\n`,
  };
}

/** A `<name>.md` file name for `title` that is safe on every platform; a blank title names `Untitled.md`. */
export function safeMarkdownFilename(title: string): string {
  const stem = title
    .trim()
    .replace(/(\.md)+$/i, "")
    .replace(/[\s.]+$/, "");
  const name = sanitizeAttachmentFilename(`${stem}.md`);
  return name.length > 3 && name.toLowerCase().endsWith(".md") ? name : `${untitledPageTitle}.md`;
}

/**
 * Collects Page titles for wikilink resolution, giving each refused Page's local title precedence over `knownTitles`.
 */
export function collectRefusedNoteTitles(
  edits: readonly RefusedNoteEdit[],
  knownTitles?: ReadonlyMap<string, string>,
): Map<string, string> {
  const titles = new Map(knownTitles);
  for (const edit of edits) {
    const title = readPageTitle(edit.state, edit.title);
    if (title !== "") titles.set(edit.noteId, title);
  }
  return titles;
}

/**
 * Every refused Page of a Space in one Markdown file. Frontmatter is only read at the top of a file, so each Page's
 * properties become a fenced `yaml` block under its heading instead.
 */
export function bundleRefusedMarkdown(
  spaceName: string,
  edits: readonly RefusedNoteEdit[],
  noteTitles?: ReadonlyMap<string, string>,
): { filename: string; markdown: string } {
  const mergedTitles = collectRefusedNoteTitles(edits, noteTitles);
  const pages = edits.map((edit) => {
    const page = renderPage(edit.state, edit.title, mergedTitles);
    const properties = page.properties === "" ? "" : fenced(page.properties, "yaml");
    return joinSections([pageHeading(page.title), properties, page.body]);
  });
  return {
    filename: safeMarkdownFilename(`${spaceName.trim()} unsaved pages`.trim()),
    markdown: pages.length === 0 ? "" : `${pages.join("\n\n---\n\n")}\n`,
  };
}

function readPageTitle(state: Uint8Array, fallbackTitle = ""): string {
  const doc = new NoteDoc(state);
  try {
    return doc.title.trim() || fallbackTitle.trim();
  } finally {
    doc.destroy();
  }
}

function renderPage(state: Uint8Array, fallbackTitle = "", noteTitles?: ReadonlyMap<string, string>): RenderedPage {
  const doc = new NoteDoc(state);
  try {
    const title = doc.title.trim() || fallbackTitle.trim() || untitledPageTitle;
    return {
      title,
      properties: doc.properties.map((property) => yamlProperty(property, noteTitles)).join("\n"),
      body: blocks(doc.blocks, noteTitles),
    };
  } finally {
    doc.destroy();
  }
}

function pageHeading(title: string): string {
  return `# ${escapeAtxHeading(escapeText(title.replace(/\s+/g, " "), false))}`;
}

function escapeAtxHeading(text: string): string {
  return text.replace(/(^|\s)(#+)(\s*)$/, "$1\\$2$3");
}

function joinSections(sections: readonly string[]): string {
  return sections.filter((section) => section !== "").join("\n\n");
}

function blocks(content: readonly BlockJson[], noteTitles?: ReadonlyMap<string, string>): string {
  return joinSections(content.map((node) => block(node, noteTitles)));
}

function block(node: BlockJson, noteTitles?: ReadonlyMap<string, string>): string {
  const children = node.content ?? [];
  switch (node.type) {
    case "paragraph":
      return inline(children, undefined, noteTitles);
    case "heading": {
      const text = escapeAtxHeading(inline(children, " ", noteTitles));
      const level = Math.min(Math.max(integerAttr(node, "level") ?? 1, 1), 6);
      return text === "" ? "" : `${"#".repeat(level)} ${text}`;
    }
    case "bulletList":
    case "taskList":
      return list(children, () => "- ", noteTitles);
    case "orderedList": {
      const start = integerAttr(node, "start") ?? 1;
      return list(children, (index) => `${start + index}. `, noteTitles);
    }
    case "blockquote":
      return prefixLines(blocks(children, noteTitles), "> ");
    case "callout":
      return callout(node, noteTitles);
    case "codeBlock":
      return fenced(plainText(children), (stringAttr(node, "language") ?? "").replace(/[\s`]/g, ""));
    case "horizontalRule":
      return "---";
    case "table":
      return table(children, noteTitles);
    case attachmentBlockTypes.image:
      return image(node);
    case attachmentBlockTypes.file:
      return `![[${wikiTarget(sanitizeAttachmentFilename(stringAttr(node, "name") ?? ""))}]]`;
    case noteLinkTypes.block:
      return noteLink(node, noteTitles);
    default:
      // A Block this exporter does not know still keeps its words.
      if (isInline(node)) return inline([node], undefined, noteTitles);
      return children.some(isInline) ? inline(children, undefined, noteTitles) : blocks(children, noteTitles);
  }
}

function isInline(node: BlockJson): boolean {
  return node.type === "text" || node.type === "hardBreak" || node.type === noteLinkTypes.mention;
}

const listTypes: ReadonlySet<string> = new Set(["bulletList", "orderedList", "taskList"]);

function list(
  items: readonly BlockJson[],
  marker: (index: number) => string,
  noteTitles?: ReadonlyMap<string, string>,
): string {
  return items.map((item, index) => listItem(item, marker(index), noteTitles)).join("\n");
}

// Continuation lines indent by the list marker's width, which a to-do's checkbox is not part of.
function listItem(item: BlockJson, marker: string, noteTitles?: ReadonlyMap<string, string>): string {
  const checkbox = item.type === "taskItem" ? (item.attrs?.checked === true ? "[x] " : "[ ] ") : "";
  const children = item.content ?? [];
  const content = children
    .map((child, index) => {
      const text = block(child, noteTitles);
      if (index === 0 || text === "") return text;
      return `${listTypes.has(child.type) ? "\n" : "\n\n"}${text}`;
    })
    .join("");
  return prefixLines(content, " ".repeat(marker.length), `${marker}${checkbox}`);
}

function prefixLines(text: string, prefix: string, firstPrefix = prefix): string {
  return text
    .split("\n")
    .map((line, index) => {
      if (index === 0) return `${firstPrefix}${line}`;
      return line === "" ? prefix.trimEnd() : `${prefix}${line}`;
    })
    .join("\n");
}

// The inverse of the paste's GitHub alert icons, so an exported Callout pastes back with the same icon.
const calloutTypes: ReadonlyMap<string, string> = new Map([
  ["ℹ️", "note"],
  ["💡", "tip"],
  ["⚠️", "warning"],
  ["❗", "important"],
  ["🔥", "caution"],
]);

function callout(node: BlockJson, noteTitles?: ReadonlyMap<string, string>): string {
  const icon = (stringAttr(node, "icon") ?? "").replace(/\s+/g, " ").trim();
  const type = calloutTypes.get(icon);
  const header = type === undefined ? `[!note] ${escapeText(icon, false)}`.trimEnd() : `[!${type}]`;
  return prefixLines(joinLines([header, blocks(node.content ?? [], noteTitles)]), "> ");
}

function joinLines(lines: readonly string[]): string {
  return lines.filter((line) => line !== "").join("\n");
}

function fenced(code: string, language: string): string {
  const fence = "`".repeat(Math.max(3, longestRun(code, "`") + 1));
  return `${fence}${language}\n${joinLines([code, fence])}`;
}

function longestRun(text: string, char: string): number {
  return Math.max(0, ...Array.from(text.matchAll(new RegExp(`${char}+`, "g")), (match) => match[0].length));
}

function plainText(nodes: readonly BlockJson[]): string {
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "\n";
      return node.text ?? plainText(node.content ?? []);
    })
    .join("");
}

function table(rows: readonly BlockJson[], noteTitles?: ReadonlyMap<string, string>): string {
  const cells = rows.map((row) => (row.content ?? []).map((cell) => tableCell(cell, noteTitles)));
  const width = Math.max(0, ...cells.map((row) => row.length));
  if (width === 0) return "";
  const line = (row: readonly string[]) =>
    `| ${Array.from({ length: width }, (_, index) => row[index] ?? "").join(" | ")} |`;
  const [header = [], ...body] = cells;
  const divider = Array.from({ length: width }, () => "---");
  return [line(header), line(divider), ...body.map(line)].join("\n");
}

// A pipe-table cell is one line, so its hard breaks and Block breaks become `<br>`.
function tableCell(cell: BlockJson, noteTitles?: ReadonlyMap<string, string>): string {
  return blocks(cell.content ?? [], noteTitles)
    .replace(/\\\n/g, "<br>")
    .replace(/\n+/g, "<br>")
    .replace(/\|/g, "\\|");
}

// An Attachment's bytes are not in the Page's state, so it becomes an Obsidian embed by name for the User to fill.
function image(node: BlockJson): string {
  const alt = (stringAttr(node, "alt") ?? "").replace(/\s+/g, " ").trim();
  const src = stringAttr(node, "src");
  if (isWebAddress(src)) return `![${escapeText(alt, false)}](${linkDestination(src)})`;
  const attachment = stringAttr(node, "attachment");
  return attachment === undefined ? "" : `![[${wikiTarget(alt || attachment)}]]`;
}

function resolvedNoteTarget(noteId: string, noteTitles?: ReadonlyMap<string, string>): string {
  const title = wikiTarget(noteTitles?.get(noteId) ?? "");
  return title !== "" ? title : wikiTarget(noteId);
}

// Uses the linked Page's title when known so exported files match each other's Obsidian filenames, else its ID.
function noteLink(node: BlockJson, noteTitles?: ReadonlyMap<string, string>): string {
  const note = stringAttr(node, "note");
  return note === undefined ? "" : `[[${resolvedNoteTarget(note, noteTitles)}]]`;
}

function wikiTarget(name: string): string {
  return name
    .replace(/[[\]|#^]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function linkDestination(href: string): string {
  return href.replace(/[\s()<>]/g, (char) => (char === "(" ? "%28" : char === ")" ? "%29" : encodeURIComponent(char)));
}

const markOrder = ["link", "bold", "italic", "strike", "highlight", "underline"];
const markWrappers: ReadonlyMap<string, Wrapper> = new Map([
  ["bold", { key: "bold", open: "**", close: "**" }],
  ["italic", { key: "italic", open: "*", close: "*" }],
  ["strike", { key: "strike", open: "~~", close: "~~" }],
  ["highlight", { key: "highlight", open: "==", close: "==" }],
  ["underline", { key: "underline", open: "<u>", close: "</u>" }],
]);

function wrapperOf(mark: Mark): Wrapper | undefined {
  if (mark.type !== "link") return markWrappers.get(mark.type);
  const href = mark.attrs?.href;
  return isWebAddress(href) ? { key: `link ${href}`, open: "[", close: `](${linkDestination(href)})` } : undefined;
}

function wrappersOf(marks: readonly Mark[]): Wrapper[] {
  return markOrder.flatMap((type) => {
    const mark = marks.find((candidate) => candidate.type === type);
    const wrapper = mark === undefined ? undefined : wrapperOf(mark);
    return wrapper === undefined ? [] : [wrapper];
  });
}

// Marks stay open across runs that share them, and whitespace moves outside a mark's delimiters, since Markdown does
// not read `** bold **` as bold.
function inline(nodes: readonly BlockJson[], lineBreak = "\\\n", noteTitles?: ReadonlyMap<string, string>): string {
  const out: string[] = [];
  let open: readonly Wrapper[] = [];
  let pending = "";
  let lineStart = true;
  const closeTo = (depth: number) => {
    out.push(
      ...open
        .slice(depth)
        .toReversed()
        .map((wrapper) => wrapper.close),
    );
    open = open.slice(0, depth);
  };
  for (const node of nodes) {
    if (node.type === "hardBreak") {
      closeTo(0);
      out.push(lineBreak);
      pending = "";
      lineStart = true;
      continue;
    }
    const wrappers = wrappersOf(node.marks ?? []);
    const keys = new Set(wrappers.map((wrapper) => wrapper.key));
    const kept = open.filter((wrapper) => keys.has(wrapper.key));
    const keptKeys = new Set(kept.map((wrapper) => wrapper.key));
    const wanted = [...kept, ...wrappers.filter((wrapper) => !keptKeys.has(wrapper.key))];
    const run = inlineRun(node, lineStart && wanted.length === 0, noteTitles);
    // Bare whitespace closes the marks it lacks but opens none, so no empty `****` is written.
    const next = run.core === "" ? kept : wanted;
    let depth = 0;
    while (depth < open.length && open[depth]?.key === next[depth]?.key) depth++;
    closeTo(depth);
    pending += run.lead;
    if (run.core === "") continue;
    if (!lineStart) out.push(pending);
    out.push(...wanted.slice(depth).map((wrapper) => wrapper.open), run.core);
    open = wanted;
    pending = run.trail;
    lineStart = false;
  }
  closeTo(0);
  return out.join("");
}

function inlineRun(node: BlockJson, atLineStart: boolean, noteTitles?: ReadonlyMap<string, string>): InlineRun {
  if (node.type === noteLinkTypes.mention) return { lead: "", core: noteLink(node, noteTitles), trail: "" };
  const text = (node.text ?? plainText(node.content ?? [])).replace(/\r?\n/g, " ");
  if (node.marks?.some((mark) => mark.type === "code") === true) return { lead: "", core: codeSpan(text), trail: "" };
  const core = text.trim();
  return {
    lead: text.slice(0, text.length - text.trimStart().length),
    core: escapeText(core, atLineStart),
    trail: core === "" ? "" : text.slice(text.trimEnd().length),
  };
}

function codeSpan(text: string): string {
  const fence = "`".repeat(longestRun(text, "`") + 1);
  const spaced = /^ .*[^ ].* $/.test(text) || text.startsWith("`") || text.endsWith("`");
  return spaced ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

// Escapes only what Markdown or Obsidian would read as syntax; `#tags` stay live, as they are in the Page.
function escapeText(text: string, atLineStart: boolean): string {
  const escaped = text
    .replace(/[\\`*[\]]/g, "\\$&")
    .replace(/~{2,}|={2,}/g, (run) => run.replace(/./g, "\\$&"))
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
    .replace(/<(?=[A-Za-z/!?])/g, "\\<")
    .replace(/&(?=#?[A-Za-z0-9]+;)/g, "\\&");
  if (!atLineStart) return escaped;
  return escaped
    .replace(/^(?=#{1,6}(?:\s|$)|>|[+-](?:\s|$)|-+\s*$|=+\s*$)/, "\\")
    .replace(/^(\d{1,9})(?=[.)](?:\s|$))/, "$1\\");
}

function stringAttr(node: BlockJson, name: string): string | undefined {
  const value = node.attrs?.[name];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function integerAttr(node: BlockJson, name: string): number | undefined {
  const value = node.attrs?.[name];
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

function yamlProperty(property: NoteProperty, noteTitles?: ReadonlyMap<string, string>): string {
  const key = `${yamlString(property.key)}:`;
  switch (property.type) {
    case "text":
      return `${key} ${yamlString(property.value)}`;
    case "number":
      return property.value === null || !Number.isFinite(property.value) ? key : `${key} ${String(property.value)}`;
    case "checkbox":
      return `${key} ${String(property.value)}`;
    case "date":
      if (property.value === null) return key;
      return `${key} ${isoDate.test(property.value) ? property.value : yamlString(property.value)}`;
    case "list":
    case "tags":
      if (property.value.length === 0) return `${key} []`;
      return [key, ...property.value.map((item) => `  - ${yamlString(item)}`)].join("\n");
    case "page":
      // Obsidian writes a page property as a quoted wikilink.
      return property.value === null
        ? key
        : `${key} ${yamlString(`[[${resolvedNoteTarget(property.value, noteTitles)}]]`)}`;
  }
}

const isoDate = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const plainYaml = /^[\p{L}_][\p{L}\p{N}_ .,/()'+-]*$/u;
const yamlKeyword = /^(?:true|false|yes|no|on|off|null|y|n)$/i;

// A JSON string is a valid YAML double-quoted scalar, so anything YAML might read as another type is quoted that way.
function yamlString(value: string): string {
  const plain = plainYaml.test(value) && !/\s$/.test(value) && !yamlKeyword.test(value);
  return plain ? value : JSON.stringify(value);
}

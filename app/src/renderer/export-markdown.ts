// Renders a Page's local Yjs state as Obsidian-compatible Markdown, so refused edits (N13) can be kept before the
// Server's state replaces them. Hides how each Block, mark, and property maps to Markdown and how text is escaped.
import { calloutOf } from "@jukpo/core/callout";
import {
  attachmentBlockTypes,
  collectFootnoteItems,
  imageSizeOf,
  noteLinkTypes,
  NoteDoc,
  pdfPage,
  resolveFootnoteLabels,
  taskMarkers,
  taskStatusOf,
  type BlockJson,
  type FootnoteLabelResolver,
  type ImageSize,
  type NoteProperty,
} from "@jukpo/core/note-doc";
import { formatEmbedMarkdown, formatWikilinkMarkdown, wikilinkAttrsOf } from "@jukpo/core/wikilinks";
import { isWebAddress, untitledPageTitle, type RefusedNoteEdit } from "../bridge";
import { inlineMediaKind, safeMarkdownFilename, sanitizeAttachmentFilename } from "../safe-extensions";

type Mark = NonNullable<BlockJson["marks"]>[number];
type RenderedPage = { title: string; properties: string; body: string };
/** Markdown that surrounds a marked run; marks with equal keys continue across runs instead of closing. */
type Wrapper = { key: string; open: string; close: string };
type InlineRun = { lead: string; core: string; trail: string };

export type RefusedMarkdownPage = {
  edit: RefusedNoteEdit;
  title: string;
  filename: string;
  markdown: string;
};

/**
 * Renders every refused Page of a Space once with shared title resolution for wikilinks, returning both individual
 * Markdown documents (with YAML frontmatter) and a combined bundle (with fenced `yaml` property blocks).
 */
export function refusedEditsMarkdown(
  spaceName: string,
  edits: readonly RefusedNoteEdit[],
  knownTitles?: ReadonlyMap<string, string>,
): { pages: RefusedMarkdownPage[]; bundle: { filename: string; markdown: string } } {
  const titles = new Map(knownTitles);
  for (const edit of edits) {
    const title = readPageTitle(edit.state, edit.title);
    if (title !== "") titles.set(edit.noteId, title);
  }
  const pages: RefusedMarkdownPage[] = [];
  const bundled: string[] = [];
  for (const edit of edits) {
    const page = renderPage(edit.state, edit.title, titles);
    const heading = pageHeading(page.title);
    pages.push({ edit, ...pageDocument(page, heading) });
    const fencedProps = page.properties === "" ? "" : fenced(page.properties, "yaml");
    bundled.push(joinSections([heading, fencedProps, page.body]));
  }
  return {
    pages,
    bundle: {
      filename: safeMarkdownFilename(`${spaceName.trim()} unsaved pages`.trim()),
      markdown: bundled.length === 0 ? "" : `${bundled.join("\n\n---\n\n")}\n`,
    },
  };
}

function pageDocument(page: RenderedPage, heading: string): { title: string; filename: string; markdown: string } {
  const frontmatter = page.properties === "" ? "" : `---\n${page.properties}\n---`;
  return {
    title: page.title,
    filename: safeMarkdownFilename(page.title),
    markdown: `${joinSections([frontmatter, heading, page.body])}\n`,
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
    const blocks = doc.blocks;
    const render = createRenderer(noteTitles, resolveFootnoteLabels(collectFootnoteItems(blocks)));
    return { title, properties: doc.properties.map(render.property).join("\n"), body: render.blocks(blocks) };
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

const inlineAtoms: ReadonlySet<string> = new Set(["hardBreak", noteLinkTypes.mention, "footnoteRef", "mathInline"]);

function isInline(node: BlockJson): boolean {
  return node.type === "text" || inlineAtoms.has(node.type);
}

const listTypes: ReadonlySet<string> = new Set(["bulletList", "orderedList", "taskList"]);

function createRenderer(noteTitles?: ReadonlyMap<string, string>, footnotes?: FootnoteLabelResolver) {
  function resolvedNoteTarget(noteId: string): string {
    const title = wikiTarget(noteTitles?.get(noteId) ?? "");
    return title !== "" ? title : wikiTarget(noteId);
  }

  function resolvedFootnoteLabel(node: BlockJson, kind: "ref" | "def"): string {
    const label = stringAttr(node, "label") ?? "";
    const id = stringAttr(node, "id") ?? null;
    if (footnotes !== undefined) return footnotes.labelOf({ kind, label, id });
    return label.replace(/[\s[\]^]+/g, "-") || "note";
  }

  // Uses the linked Page's title when known so exported files match each other's Obsidian filenames, else its ID.
  function noteLink(node: BlockJson): string {
    const attrs = wikilinkAttrsOf(node.attrs);
    const target = attrs.note === null ? null : resolvedNoteTarget(attrs.note);
    return formatWikilinkMarkdown(target, attrs);
  }

  function noteEmbed(node: BlockJson): string {
    const attrs = wikilinkAttrsOf(node.attrs);
    const target = attrs.note === null ? null : resolvedNoteTarget(attrs.note);
    return formatEmbedMarkdown(target, attrs);
  }

  function blocks(content: readonly BlockJson[]): string {
    return joinSections(content.map(block));
  }

  function block(node: BlockJson): string {
    const children = node.content ?? [];
    switch (node.type) {
      case "paragraph":
        return inline(children);
      case "heading": {
        const text = escapeAtxHeading(inline(children, " "));
        const level = Math.min(Math.max(integerAttr(node, "level") ?? 1, 1), 6);
        return text === "" ? "" : `${"#".repeat(level)} ${text}`;
      }
      case "bulletList":
      case "taskList":
        return list(children, () => "- ");
      case "orderedList": {
        const start = integerAttr(node, "start") ?? 1;
        return list(children, (index) => `${start + index}. `);
      }
      case "blockquote":
        return prefixLines(blocks(children), "> ");
      case "callout":
        return callout(node);
      case "details":
        return details(node);
      case "hiddenCommentBlock":
        return joinLines(["%%", blocks(children), "%%"]);
      case "footnoteDef":
        return prefixLines(blocks(children), "    ", `[^${resolvedFootnoteLabel(node, "def")}]: `);
      case "codeBlock":
        return fenced(plainText(children), (stringAttr(node, "language") ?? "").replace(/[\s`]/g, ""));
      case "mathBlock":
        return `$$\n${joinLines([stringAttr(node, "latex") ?? "", "$$"])}`;
      case "horizontalRule":
        return "---";
      case "table":
        return table(children);
      case attachmentBlockTypes.image:
        return image(node);
      case attachmentBlockTypes.file:
        return fileEmbed(node);
      case noteLinkTypes.block:
        return noteLink(node);
      case noteLinkTypes.embed:
        return noteEmbed(node);
      default:
        // A Block this exporter does not know still keeps its words.
        if (isInline(node)) return inline([node]);
        return children.some(isInline) ? inline(children) : blocks(children);
    }
  }

  function list(items: readonly BlockJson[], marker: (index: number) => string): string {
    return items.map((item, index) => listItem(item, marker(index))).join("\n");
  }

  // Continuation lines indent by the list marker's width, which a to-do's checkbox is not part of.
  function listItem(item: BlockJson, marker: string): string {
    const checkbox = item.type === "taskItem" ? `[${taskMarkers[taskStatusOf(item.attrs)]}] ` : "";
    const children = item.content ?? [];
    const content = children
      .map((child, index) => {
        const text = block(child);
        if (index === 0 || text === "") return text;
        return `${listTypes.has(child.type) ? "\n" : "\n\n"}${text}`;
      })
      .join("");
    return prefixLines(content, " ".repeat(marker.length), `${marker}${checkbox}`);
  }

  function callout(node: BlockJson): string {
    const { type, title, fold } = calloutOf(node.attrs);
    const folding = fold === null ? "" : fold === "open" ? "+" : "-";
    const header = `[!${type}]${folding} ${escapeText(oneLine(title), false)}`.trimEnd();
    return prefixLines(joinLines([header, blocks(node.content ?? [])]), "> ");
  }

  // A toggle stays open in Obsidian only when written `<details open>`, so a closed one is written without it.
  function details(node: BlockJson): string {
    const opening = node.attrs?.open === false ? "<details>" : "<details open>";
    const summary = `<summary>${escapeHtml(oneLine(stringAttr(node, "summary") ?? ""))}</summary>`;
    return joinSections([`${opening}\n${summary}`, blocks(node.content ?? []), "</details>"]);
  }

  function table(rows: readonly BlockJson[]): string {
    const cells = rows.map((row) => (row.content ?? []).map(tableCell));
    const width = Math.max(0, ...cells.map((row) => row.length));
    if (width === 0) return "";
    const line = (row: readonly string[]) =>
      `| ${Array.from({ length: width }, (_, index) => row[index] ?? "").join(" | ")} |`;
    const [header = [], ...body] = cells;
    const divider = Array.from({ length: width }, () => "---");
    return [line(header), line(divider), ...body.map(line)].join("\n");
  }

  // A pipe-table cell is one line, so its hard breaks and Block breaks become `<br>`.
  function tableCell(cell: BlockJson): string {
    return blocks(cell.content ?? [])
      .replace(/\\\n/g, "<br>")
      .replace(/\n+/g, "<br>")
      .replace(/\|/g, "\\|");
  }

  // Marks stay open across runs that share them, and whitespace moves outside a mark's delimiters, since Markdown does
  // not read `** bold **` as bold.
  function inline(nodes: readonly BlockJson[], lineBreak = "\\\n"): string {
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
      const run = inlineRun(node, lineStart && wanted.length === 0);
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

  function footnoteRefMarkdown(node: BlockJson): string {
    if (node.attrs?.inline !== true) return `[^${resolvedFootnoteLabel(node, "ref")}]`;
    return `^[${escapeText(oneLine(stringAttr(node, "content") ?? ""), false)}]`;
  }

  function inlineRun(node: BlockJson, atLineStart: boolean): InlineRun {
    if (node.type === noteLinkTypes.mention) return { lead: "", core: noteLink(node), trail: "" };
    if (node.type === "footnoteRef") return { lead: "", core: footnoteRefMarkdown(node), trail: "" };
    if (node.type === "mathInline") return { lead: "", core: `$${stringAttr(node, "latex") ?? ""}$`, trail: "" };
    const text = (node.text ?? plainText(node.content ?? [])).replace(/\r?\n/g, " ");
    if (node.marks?.some((mark) => mark.type === "code") === true) return { lead: "", core: codeSpan(text), trail: "" };
    const core = text.trim();
    return {
      lead: text.slice(0, text.length - text.trimStart().length),
      core: escapeText(core, atLineStart),
      trail: core === "" ? "" : text.slice(text.trimEnd().length),
    };
  }

  function property(prop: NoteProperty): string {
    const key = `${yamlString(prop.key)}:`;
    switch (prop.type) {
      case "text":
        return `${key} ${yamlString(prop.value)}`;
      case "number":
        return prop.value === null || !Number.isFinite(prop.value) ? key : `${key} ${String(prop.value)}`;
      case "checkbox":
        return `${key} ${String(prop.value)}`;
      case "date":
        if (prop.value === null) return key;
        return `${key} ${isoDate.test(prop.value) ? prop.value : yamlString(prop.value)}`;
      case "list":
      case "tags":
        if (prop.value.length === 0) return `${key} []`;
        return [key, ...prop.value.map((item) => `  - ${yamlString(item)}`)].join("\n");
      case "page":
        // Obsidian writes a page property as a quoted wikilink.
        return prop.value === null ? key : `${key} ${yamlString(`[[${resolvedNoteTarget(prop.value)}]]`)}`;
    }
  }

  return { blocks, property };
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

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>]/g, (char) => (char === "&" ? "&amp;" : char === "<" ? "&lt;" : "&gt;"));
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

// An Attachment's bytes are not in the Page's state, so it becomes an Obsidian embed by name for the User to fill.
function image(node: BlockJson): string {
  const alt = (stringAttr(node, "alt") ?? "").replace(/\s+/g, " ").trim();
  const size = sizeSuffix(imageSizeOf(node.attrs));
  const src = stringAttr(node, "src");
  if (isWebAddress(src)) return `![${escapeText(alt, false)}${size}](${linkDestination(src)})`;
  const attachment = stringAttr(node, "attachment");
  return attachment === undefined ? "" : `![[${wikiTarget(alt || attachment)}${size}]]`;
}

// Obsidian reads a picture's size after a pipe, as `|300` for its width alone or `|300x200` for both sides.
function sizeSuffix({ width, height }: ImageSize): string {
  if (width === null) return "";
  return height === null ? `|${width}` : `|${width}x${height}`;
}

// A PDF keeps the page its Block points at, which Obsidian opens it to.
function fileEmbed(node: BlockJson): string {
  const name = sanitizeAttachmentFilename(stringAttr(node, "name") ?? "");
  const page = inlineMediaKind(name, stringAttr(node, "mime") ?? "") === "pdf" ? pdfPage(node.attrs?.page) : null;
  return `![[${wikiTarget(name)}${page === null ? "" : `#page=${page}`}]]`;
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

// A hidden comment wraps everything else, so the whole of it stays hidden in Obsidian.
const markOrder = [
  "hiddenComment",
  "link",
  "bold",
  "italic",
  "strike",
  "highlight",
  "underline",
  "kbd",
  "subscript",
  "superscript",
];
const markWrappers: ReadonlyMap<string, Wrapper> = new Map([
  ["hiddenComment", { key: "hiddenComment", open: "%%", close: "%%" }],
  ["kbd", { key: "kbd", open: "<kbd>", close: "</kbd>" }],
  ["subscript", { key: "subscript", open: "<sub>", close: "</sub>" }],
  ["superscript", { key: "superscript", open: "<sup>", close: "</sup>" }],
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

function codeSpan(text: string): string {
  const fence = "`".repeat(longestRun(text, "`") + 1);
  const spaced = /^ .*[^ ].* $/.test(text) || text.startsWith("`") || text.endsWith("`");
  return spaced ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

// Escapes only what Markdown or Obsidian would read as syntax; `#tags` stay live, as they are in the Page.
function escapeText(text: string, atLineStart: boolean): string {
  const escaped = text
    .replace(/[\\`*[\]$]/g, "\\$&")
    .replace(/~{2,}|={2,}|%{2,}/g, (run) => run.replace(/./g, "\\$&"))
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

const isoDate = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const plainYaml = /^[\p{L}_][\p{L}\p{N}_ .,/()'+-]*$/u;
const yamlKeyword = /^(?:true|false|yes|no|on|off|null|y|n)$/i;

// A JSON string is a valid YAML double-quoted scalar, so anything YAML might read as another type is quoted that way.
function yamlString(value: string): string {
  const plain = plainYaml.test(value) && !/\s$/.test(value) && !yamlKeyword.test(value);
  return plain ? value : JSON.stringify(value);
}

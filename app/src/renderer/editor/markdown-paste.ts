// Pastes GitHub-flavored Markdown as the Blocks it describes, so a README or a chat answer arrives as headings, lists,
// tables, code, and Callouts rather than as "#" and "|" characters. Plain text with no Markdown in it, and any paste
// that brings its own HTML, keeps the editor's ordinary paste. Hides the Markdown parser and how its tree maps to Blocks.
import { Extension, type JSONContent } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { Nodes, PhrasingContent, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { isWebAddress } from "../../bridge";
import { parseImageLink } from "./embeds";

type Mark = NonNullable<JSONContent["marks"]>[number];

// GitHub's alert quotes, such as "> [!TIP]", and the icon each Callout takes.
const alertIcons: Readonly<Record<string, string>> = {
  note: "ℹ️",
  tip: "💡",
  warning: "⚠️",
  important: "❗",
  caution: "🔥",
};
const alertMarker = /^\[!(note|tip|warning|important|caution)\][ \t]*\n?/i;
const highlighted = /==(?=\S)(.+?)(?<=\S)==/g;

const code: Mark = { type: "code" };
const highlight: Mark = { type: "highlight", attrs: { color: "amber" } };

/**
 * The Blocks `markdown` describes, or undefined when it holds no Markdown beyond paragraphs of text, so pasting
 * ordinary text keeps the editor's own paste. Raw HTML and HTML comments are dropped; links keep only `https:`.
 */
export function markdownToContent(markdown: string): JSONContent[] | undefined {
  const tree = fromMarkdown(markdown, {
    // Indented code is off, since pasted prose and code indent lines that were never meant as code blocks.
    extensions: [gfm({ singleTilde: false }), { disable: { null: ["codeIndented"] } }],
    mdastExtensions: [gfmFromMarkdown()],
  });
  if (!hasMarkdown(tree, markdown)) return undefined;
  const links = new Map<string, string>();
  visit(tree, (node) => {
    if (node.type === "definition") links.set(node.identifier, node.url);
  });
  const blocks = new Converter(links).blocks(tree.children);
  return blocks.length > 0 ? blocks : undefined;
}

function visit(node: Nodes, see: (node: Nodes) => void): void {
  see(node);
  if ("children" in node) for (const child of node.children) visit(child, see);
}

// Whether the tree holds anything plain text would not: raw HTML, hard breaks, and bare addresses alone do not count.
function hasMarkdown(tree: Nodes, markdown: string): boolean {
  let found = false;
  visit(tree, (node) => {
    if (node.type === "root" || node.type === "paragraph" || node.type === "html" || node.type === "break") return;
    if (node.type === "text") {
      found ||= new RegExp(highlighted.source).test(node.value);
      return;
    }
    if (node.type === "link" && isBareAddress(node, markdown)) return;
    found = true;
  });
  return found;
}

// A link GitHub draws from an address typed in the text, rather than one written as [text](url) or <url>.
function isBareAddress(node: Nodes, markdown: string): boolean {
  const start = node.position?.start.offset;
  return start !== undefined && markdown[start] !== "[" && markdown[start] !== "<";
}

class Converter {
  // Inside <kbd>…</kbd>, text shows as inline code.
  private inKbd = false;

  constructor(private readonly links: ReadonlyMap<string, string>) {}

  blocks(nodes: readonly RootContent[]): JSONContent[] {
    return nodes.flatMap((node) => this.block(node));
  }

  private block(node: RootContent): JSONContent[] {
    switch (node.type) {
      case "paragraph":
        return this.textblock({ type: "paragraph" }, node.children);
      case "heading":
        return this.textblock({ type: "heading", attrs: { level: node.depth } }, node.children);
      case "thematicBreak":
        return [{ type: "horizontalRule" }];
      case "code":
        return [{ type: "codeBlock", attrs: { language: node.lang ?? null }, content: text(node.value, []) }];
      case "blockquote":
        return [this.quote(node.children)];
      case "list": {
        const toDos = node.children.length > 0 && node.children.every((item) => typeof item.checked === "boolean");
        const items = node.children.map((item) => ({
          type: toDos ? "taskItem" : "listItem",
          ...(toDos ? { attrs: { checked: item.checked === true } } : {}),
          content: startingWithParagraph(this.blocks(item.children)),
        }));
        if (toDos) return [{ type: "taskList", content: items }];
        if (node.ordered === true) return [{ type: "orderedList", attrs: { start: node.start ?? 1 }, content: items }];
        return [{ type: "bulletList", content: items }];
      }
      case "table": {
        const width = Math.max(...node.children.map((row) => row.children.length));
        const rows = node.children.map((row, index) => {
          const cell = index === 0 ? "tableHeader" : "tableCell";
          const cells = Array.from({ length: width }, (_, column) => ({
            type: cell,
            content: startingWithParagraph(this.textblock({ type: "paragraph" }, row.children[column]?.children ?? [])),
          }));
          return { type: "tableRow", content: cells };
        });
        return [{ type: "table", content: rows }];
      }
      case "footnoteDefinition":
        return this.blocks(node.children);
      case "html":
      case "definition":
      case "yaml":
        return [];
      default:
        return this.textblock({ type: "paragraph" }, [node]);
    }
  }

  // A quote, or the Callout a GitHub alert such as "> [!TIP]" asks for.
  private quote(children: readonly RootContent[]): JSONContent {
    const [first, ...rest] = children;
    const [opening, ...words] = first?.type === "paragraph" ? first.children : [];
    const marker = opening?.type === "text" ? alertMarker.exec(opening.value) : null;
    const icon = alertIcons[marker?.[1]?.toLowerCase() ?? ""];
    if (opening?.type !== "text" || marker === null || icon === undefined) {
      return { type: "blockquote", content: startingWithParagraph(this.blocks(children)) };
    }
    const after = opening.value.slice(marker[0].length);
    const lead = after === "" ? words : [{ ...opening, value: after }, ...words];
    const leadLine = lead.length === 0 ? [] : this.textblock({ type: "paragraph" }, lead);
    return { type: "callout", attrs: { icon }, content: startingWithParagraph([...leadLine, ...this.blocks(rest)]) };
  }

  // `shell` holding `children` as its text; an image among them becomes a Block of its own beside it.
  private textblock(shell: JSONContent, children: readonly RootContent[]): JSONContent[] {
    const blocks: JSONContent[] = [];
    let line: JSONContent[] = [];
    const endLine = () => {
      if (line.length > 0) blocks.push({ ...shell, content: line });
      line = [];
    };
    for (const piece of this.inlines(children, [])) {
      if (piece.type === "image") {
        endLine();
        blocks.push(piece);
      } else {
        line = joined(line, piece);
      }
    }
    endLine();
    return blocks.length > 0 ? blocks : [shell];
  }

  private inline(node: RootContent, marks: readonly Mark[]): JSONContent[] {
    switch (node.type) {
      case "text":
        return this.inKbd ? text(node.value, [code]) : highlightedText(node.value.replace(/\n/g, " "), marks);
      case "inlineCode":
        return text(node.value, [code]);
      case "strong":
        return this.inlines(node.children, [...marks, { type: "bold" }]);
      case "emphasis":
        return this.inlines(node.children, [...marks, { type: "italic" }]);
      case "delete":
        return this.inlines(node.children, [...marks, { type: "strike" }]);
      case "break":
        return [{ type: "hardBreak" }];
      case "link":
        return this.linked(node.url, node.children, marks);
      case "linkReference":
        return this.linked(this.links.get(node.identifier) ?? "", node.children, marks);
      case "image":
        return image(node.url, node.alt);
      case "imageReference":
        return image(this.links.get(node.identifier) ?? "", node.alt);
      case "footnoteReference":
        return text(`[^${node.label ?? node.identifier}]`, marks);
      case "html":
        if (/^<kbd\b[^>]*>$/i.test(node.value)) this.inKbd = true;
        else if (/^<\/kbd\s*>$/i.test(node.value)) this.inKbd = false;
        return [];
      default:
        return "children" in node ? this.inlines(node.children, marks) : [];
    }
  }

  private inlines(nodes: readonly RootContent[], marks: readonly Mark[]): JSONContent[] {
    return nodes.flatMap((node) => this.inline(node, marks));
  }

  // Only an `https:` link stays a link; any other shows its words alone.
  private linked(url: string, children: readonly PhrasingContent[], marks: readonly Mark[]): JSONContent[] {
    const link = isWebAddress(url) ? [{ type: "link", attrs: { href: url } }] : [];
    return this.inlines(children, [...marks, ...link]);
  }
}

// `line` ending in `piece`, which joins the text before it when both carry the same marks, as ProseMirror keeps text.
function joined(line: JSONContent[], piece: JSONContent): JSONContent[] {
  const last = line.at(-1);
  const sameMarks = JSON.stringify(last?.marks) === JSON.stringify(piece.marks);
  if (last?.type !== "text" || piece.type !== "text" || !sameMarks) return [...line, piece];
  return [...line.slice(0, -1), { ...last, text: `${last.text ?? ""}${piece.text ?? ""}` }];
}

function text(value: string, marks: readonly Mark[]): JSONContent[] {
  if (value === "") return [];
  return [{ type: "text", text: value, ...(marks.length > 0 ? { marks: [...marks] } : {}) }];
}

// `value` with each "==words==" highlighted, which GitHub leaves as text but many Markdown writers use.
function highlightedText(value: string, marks: readonly Mark[]): JSONContent[] {
  const pieces: JSONContent[] = [];
  let from = 0;
  for (const match of value.matchAll(highlighted)) {
    pieces.push(...text(value.slice(from, match.index), marks), ...text(match[1] ?? "", [...marks, highlight]));
    from = match.index + match[0].length;
  }
  pieces.push(...text(value.slice(from), marks));
  return pieces;
}

function image(url: string, alt: string | null | undefined): JSONContent[] {
  const src = parseImageLink(url);
  return src === undefined ? [] : [{ type: "image", attrs: { src, alt: alt ?? null } }];
}

// List items, quotes, Callouts, and cells must open with a line of text, even an empty one.
function startingWithParagraph(blocks: JSONContent[]): JSONContent[] {
  return blocks[0]?.type === "paragraph" ? blocks : [{ type: "paragraph" }, ...blocks];
}

/** Pastes Markdown text as Blocks, wherever the cursor is outside a code block. */
export const MarkdownPaste = Extension.create({
  name: "markdownPaste",

  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        props: {
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            if (data === null || !view.editable || view.state.selection.$from.parent.type.spec.code === true) {
              return false;
            }
            // Code editors such as VS Code put their own colored HTML beside the text, which is still the Markdown.
            if (data.types.includes("text/html") && !data.types.includes("vscode-editor-data")) return false;
            const content = markdownToContent(data.getData("text/plain"));
            return content !== undefined && editor.commands.insertContent(content);
          },
        },
      }),
    ];
  },
});

// Pastes GitHub-flavored Markdown as the Blocks it describes, so a README or a chat answer arrives as headings, lists,
// tables, code, and Callouts rather than as "#" and "|" characters. Plain text with no Markdown in it, and any paste
// that brings its own HTML, keeps the editor's ordinary paste. Hides the Markdown parser, how its tree maps to Blocks,
// and how those Blocks fit where they are pasted.
import { Extension, type JSONContent } from "@tiptap/core";
import type { ContentMatch, NodeType, ResolvedPos } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import type { List, ListItem, Nodes, PhrasingContent, RootContent } from "mdast";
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
const highlight: Mark = { type: "highlight" };

/**
 * The Blocks `markdown` describes, fitted to the cursor `at` when given, or undefined when it holds no Markdown beyond
 * paragraphs of text, so ordinary text keeps the editor's own paste. Raw HTML is dropped, links keep only `https:`, a
 * lone paragraph gives only its words to the line it lands in, and a Block the place cannot hold gives up its box.
 */
export function markdownToContent(markdown: string, at?: ResolvedPos): JSONContent[] | undefined {
  const tree = fromMarkdown(markdown, {
    // Indented code is off, since pasted prose and code indent lines that were never meant as code blocks.
    extensions: [gfm({ singleTilde: false }), { disable: { null: ["codeIndented"] } }],
    mdastExtensions: [gfmFromMarkdown()],
  });
  if (!hasMarkdown(tree, markdown)) return undefined;
  // As in GitHub, the first definition of a label wins.
  const links = new Map<string, string>();
  visit(tree, (node) => {
    if (node.type === "definition" && !links.has(node.identifier)) links.set(node.identifier, node.url);
  });
  const blocks = new Converter(links).blocks(tree.children);
  if (blocks.length === 0) return undefined;
  if (at === undefined) return blocks;
  const [only] = blocks;
  if (blocks.length === 1 && only?.type === "paragraph" && only.content !== undefined && at.parent.isTextblock) {
    return only.content;
  }
  return fitted(blocks, at.parent.isTextblock ? at.node(-1).type : at.parent.type);
}

// `blocks` as `parent` can hold them: any Block it cannot hold anywhere is replaced by its own content, fitted alike.
function fitted(blocks: readonly JSONContent[], parent: NodeType): JSONContent[] {
  const holds = reachableTypes(parent.contentMatch);
  return blocks.flatMap((block) => {
    const type = parent.schema.nodes[block.type ?? ""];
    if (type === undefined) return [block];
    if (!holds.has(type)) return fitted(block.content ?? [], parent);
    if (type.isTextblock || block.content === undefined) return [block];
    return [{ ...block, content: fitted(block.content, type) }];
  });
}

function reachableTypes(start: ContentMatch): Set<NodeType> {
  const types = new Set<NodeType>();
  const seen = new Set([start]);
  const queue = [start];
  for (let match = queue.pop(); match !== undefined; match = queue.pop()) {
    for (let index = 0; index < match.edgeCount; index++) {
      const { type, next } = match.edge(index);
      types.add(type);
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return types;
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
      case "list":
        return this.list(node);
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

  // A list, split where to-dos and plain items meet, so every to-do keeps its box and every item its place.
  private list(node: List): JSONContent[] {
    const lists: JSONContent[] = [];
    let start = node.start ?? 1;
    for (const run of runsOf(node.children)) {
      const toDos = isToDo(run[0]);
      const items = run.map((item) => ({
        type: toDos ? "taskItem" : "listItem",
        ...(toDos ? { attrs: { checked: item.checked === true } } : {}),
        content: startingWithParagraph(this.blocks(item.children)),
      }));
      if (toDos) lists.push({ type: "taskList", content: items });
      else if (node.ordered === true) lists.push({ type: "orderedList", attrs: { start }, content: items });
      else lists.push({ type: "bulletList", content: items });
      start += run.length;
    }
    return lists;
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
        return highlightedText(node.value.replace(/\n/g, " "), marks);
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
        return image(node.url, node.alt, marks);
      case "imageReference":
        return image(this.links.get(node.identifier) ?? "", node.alt, marks);
      case "footnoteReference":
        return text(`[^${node.label ?? node.identifier}]`, marks);
      default:
        return "children" in node ? this.inlines(node.children, marks) : [];
    }
  }

  // Between <kbd> and </kbd>, words show as inline code; a <kbd> left open ends with the run of words it is in.
  private inlines(nodes: readonly RootContent[], marks: readonly Mark[]): JSONContent[] {
    let inKbd = false;
    return nodes.flatMap((node) => {
      if (node.type === "html") {
        if (/^<kbd\b[^>]*>$/i.test(node.value)) inKbd = true;
        else if (/^<\/kbd\s*>$/i.test(node.value)) inKbd = false;
        return [];
      }
      return inKbd ? text(plainText(node), [code]) : this.inline(node, marks);
    });
  }

  // Only an `https:` link stays a link; any other shows its words alone.
  private linked(url: string, children: readonly PhrasingContent[], marks: readonly Mark[]): JSONContent[] {
    const link = isWebAddress(url) ? [{ type: "link", attrs: { href: url } }] : [];
    return this.inlines(children, [...marks, ...link]);
  }
}

const isToDo = (item: ListItem | undefined): boolean => typeof item?.checked === "boolean";

// `items` cut into runs of to-dos and runs of plain items, in order.
function runsOf(items: readonly ListItem[]): ListItem[][] {
  const runs: ListItem[][] = [];
  for (const item of items) {
    const run = runs.at(-1);
    if (run !== undefined && isToDo(run[0]) === isToDo(item)) run.push(item);
    else runs.push([item]);
  }
  return runs;
}

function plainText(node: Nodes): string {
  if ("value" in node) return node.value;
  return "children" in node ? node.children.map(plainText).join("") : "";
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

// A picture only a web address can show; any other, such as one beside the Markdown file, keeps its alt text.
function image(url: string, alt: string | null | undefined, marks: readonly Mark[]): JSONContent[] {
  const src = parseImageLink(url);
  return src === undefined ? text(alt ?? "", marks) : [{ type: "image", attrs: { src, alt: alt ?? null } }];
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
            const content = markdownToContent(data.getData("text/plain"), view.state.selection.$from);
            return content !== undefined && editor.commands.insertContent(content);
          },
        },
      }),
    ];
  },
});

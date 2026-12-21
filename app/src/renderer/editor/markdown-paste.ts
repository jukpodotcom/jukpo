// Pastes GitHub-flavored and Obsidian Markdown as the Blocks it describes, so a README, a chat answer, or a vault Page
// arrives as headings, lists, tables, code, Callouts, toggles, footnotes, hidden comments, and math rather than as "#"
// and "|" characters. Plain text with no Markdown in it, and any paste that brings its own HTML, keeps the editor's
// ordinary paste. Hides the Markdown parser, how its tree maps to Blocks, and how those Blocks fit where they land.
import { parseCalloutType, type CalloutFold } from "@jukpo/core/callout";
import { imageSizeOf, taskAttributes, taskStatusOfMarker, type TaskStatus } from "@jukpo/core/note-doc";
import { Extension, type JSONContent } from "@tiptap/core";
import type { ContentMatch, NodeType, ResolvedPos } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import type { List, ListItem, Nodes, Paragraph, PhrasingContent, Root, RootContent, Text } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown, type InlineMath, type Math as MathBlock } from "mdast-util-math";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";
import { isWebAddress } from "../../bridge";
import { parseImageLink } from "./embeds";

type Mark = NonNullable<JSONContent["marks"]>[number];

// An Obsidian Callout's opening, such as "> [!tip]- Title", which GitHub's alerts such as "> [!TIP]" also are.
const calloutMarker = /^\[!([A-Za-z][\w-]*)\]([+-]?)[ \t]*/;
const calloutFolds: Readonly<Record<string, CalloutFold>> = { "+": "open", "-": "closed" };
// A Markdown to-do status GitHub does not know, such as "[-] " or "[?] ", left at the start of a bullet's words.
const statusMarker = /^\[([-?])\][ \t]+/;
// Inline syntax Markdown leaves as text but Obsidian reads: highlights, hidden comments, and footnotes.
const inlineSyntax = /==(?=\S)(?<highlight>.+?)(?<=\S)==|\^\[(?<note>[^\]\n]+)\]|\[\^(?<label>[\w-]+)\]/g;
// A hidden comment Block opens and closes with a standalone "%%" line (optionally inside quotes) outside code fences.
const commentFenceLine = /^([ \t]*(?:>[ \t]*)*)%%[ \t]*$/;
const codeFenceOpen = /^(?:[ \t]|>[ \t]*|(?:[-+*]|\d+[.)])[ \t])*(`{3,}|~{3,})/;
const codeFenceClose = /^(?:[ \t]|>[ \t]*)*(`{3,}|~{3,})[ \t]*$/;
const detailsOpening = /^<details(?:\s[^>]*)?>/i;
const detailsTag = /<(\/?)details\b[^>]*>/gi;
const summaryTag = /^\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary\s*>/i;
// The inline HTML tags kept as marks; any other HTML is dropped.
const htmlMarks: Readonly<Record<string, string>> = { kbd: "kbd", sub: "subscript", sup: "superscript" };
const excludedMarks: Readonly<Record<string, string>> = { subscript: "superscript", superscript: "subscript" };
const htmlMarkTag = /^<(\/?)(kbd|sub|sup)(?:\s[^>]*)?>$/i;
const htmlEntities: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };

const code: Mark = { type: "code" };
const highlight: Mark = { type: "highlight" };
const hiddenComment: Mark = { type: "hiddenComment" };

// Indented code is off, since pasted prose and code indent lines that were never meant as code blocks.
const syntax = [gfm({ singleTilde: false }), { disable: { null: ["codeIndented"] } }];

function parse(markdown: string): Root {
  const tree = fromMarkdown(markdown, {
    extensions: [...syntax, math()],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  });
  readMathAsObsidian(tree, markdown);
  return tree;
}

// A hidden comment Block's words, read without math, so its "$" stay as the writer typed them.
function parseHidden(markdown: string): Root {
  return fromMarkdown(markdown, { extensions: syntax, mdastExtensions: [gfmFromMarkdown()] });
}

// micromark reads any "$...$" as math, but Obsidian only one that no space opens or closes and no digit follows, so a
// price such as "$5 and $10" stays words; and a "$$...$$" alone in its paragraph is a math Block, as Obsidian draws it.
function readMathAsObsidian(node: Nodes, markdown: string): void {
  switch (node.type) {
    case "root":
      node.children = node.children.map((child) => (child.type === "paragraph" ? displayMath(child, markdown) : child));
      break;
    case "blockquote":
    case "listItem":
    case "footnoteDefinition":
      node.children = node.children.map((child) => (child.type === "paragraph" ? displayMath(child, markdown) : child));
      break;
    case "paragraph":
    case "heading":
    case "tableCell":
    case "emphasis":
    case "strong":
    case "delete":
    case "link":
    case "linkReference":
      node.children = node.children.map((child) =>
        child.type === "inlineMath" ? mathOrWords(child, markdown) : child,
      );
      break;
  }
  if ("children" in node) for (const child of node.children) readMathAsObsidian(child, markdown);
}

function sourceOf(node: Nodes, markdown: string): string | undefined {
  const { start, end } = node.position ?? {};
  return start?.offset === undefined || end?.offset === undefined
    ? undefined
    : markdown.slice(start.offset, end.offset);
}

function mathOrWords(node: InlineMath, markdown: string): InlineMath | Text {
  const source = sourceOf(node, markdown);
  if (source === undefined || source.startsWith("$$")) return node;
  const inner = source.slice(1, -1);
  const after = markdown.charAt(node.position?.end.offset ?? markdown.length);
  const closes = /^\S/.test(inner) && /\S$/.test(inner) && !/\d/.test(after);
  return closes ? node : { type: "text", value: source, position: node.position };
}

function displayMath(paragraph: Paragraph, markdown: string): Paragraph | MathBlock {
  const [only, ...others] = paragraph.children.filter((child) => child.type !== "text" || child.value.trim() !== "");
  if (only?.type !== "inlineMath" || others.length > 0 || sourceOf(only, markdown)?.startsWith("$$") !== true) {
    return paragraph;
  }
  return { type: "math", value: only.value, position: paragraph.position };
}

/**
 * The Blocks `markdown` describes, fitted to the cursor `at` when given, or undefined when it holds no Markdown beyond
 * paragraphs of text, so ordinary text keeps the editor's own paste. Raw HTML is dropped but for `<details>`, `<kbd>`,
 * `<sub>`, and `<sup>`, links keep only `https:`, a lone paragraph gives only its words to the line it lands in, and a
 * Block the place cannot hold gives up its box.
 */
export function markdownToContent(markdown: string, at?: ResolvedPos): JSONContent[] | undefined {
  const { text: prepared, hiddenBlocks, markerPrefix } = extractHiddenCommentBlocks(markdown);
  const tree = parse(prepared);
  if (hiddenBlocks.length === 0 && !hasMarkdown(tree, prepared)) return undefined;
  // As in GitHub, the first definition of a label wins.
  const links = new Map<string, string>();
  visit(tree, (node) => {
    if (node.type === "definition" && !links.has(node.identifier)) links.set(node.identifier, node.url);
  });
  const blocks = new Converter(links, hiddenBlocks, markerPrefix).blocks(tree.children);
  if (blocks.length === 0) return undefined;
  if (at === undefined) return blocks;
  const [only] = blocks;
  if (blocks.length === 1 && only?.type === "paragraph" && only.content !== undefined && at.parent.isTextblock) {
    return only.content;
  }
  return fitted(blocks, at.parent.isTextblock ? at.node(-1).type : at.parent.type);
}

// Replaces `%%\n...\n%%` blocks outside code fences with unique placeholder paragraphs before Markdown parsing so lists
// inside `%%` cannot absorb the closing fence while outer toggles and lists keep their structure in one parse.
function extractHiddenCommentBlocks(markdown: string): {
  text: string;
  hiddenBlocks: string[];
  markerPrefix: string;
} {
  let markerPrefix = "JUKPOHIDDEN";
  while (markdown.includes(markerPrefix)) markerPrefix += "X";
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  const hiddenBlocks: string[] = [];
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (fenceChar !== "") {
      const closeFence = codeFenceClose.exec(line)?.[1];
      if (closeFence !== undefined && closeFence.charAt(0) === fenceChar && closeFence.length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
      out.push(line);
      continue;
    }
    const openFence = codeFenceOpen.exec(line)?.[1];
    if (openFence !== undefined) {
      fenceChar = openFence.charAt(0);
      fenceLen = openFence.length;
      out.push(line);
      continue;
    }
    const openComment = commentFenceLine.exec(line);
    if (openComment !== null) {
      const prefix = openComment[1] ?? "";
      const quoteDepth = (prefix.match(/>/g) ?? []).length;
      let close = -1;
      for (let j = i + 1; j < lines.length; j++) {
        const candidate = commentFenceLine.exec(lines[j] ?? "");
        if (candidate !== null && ((candidate[1] ?? "").match(/>/g) ?? []).length === quoteDepth) {
          close = j;
          break;
        }
      }
      if (close !== -1) {
        const inner = lines.slice(i + 1, close).map((innerLine) => stripQuotePrefix(innerLine, quoteDepth));
        const id = hiddenBlocks.length;
        hiddenBlocks.push(inner.join("\n"));
        const blank = prefix.trimEnd();
        if (out.length > 0 && stripQuotePrefix(out.at(-1) ?? "", quoteDepth).trim() !== "") out.push(blank);
        out.push(`${prefix}${markerPrefix}${id}END`);
        if (close + 1 < lines.length && stripQuotePrefix(lines[close + 1] ?? "", quoteDepth).trim() !== "") {
          out.push(blank);
        }
        i = close;
        continue;
      }
    }
    out.push(line);
  }
  return { text: out.join("\n"), hiddenBlocks, markerPrefix };
}

function stripQuotePrefix(line: string, depth: number): string {
  let rest = line;
  for (let n = 0; n < depth; n++) {
    const match = /^[ \t]*>[ \t]?/.exec(rest);
    if (match === null) break;
    rest = rest.slice(match[0].length);
  }
  return rest;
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

// Whether the tree holds anything plain text would not: hard breaks, bare addresses, and raw HTML other than what
// becomes a toggle or a mark alone do not count.
function hasMarkdown(tree: Nodes, markdown: string): boolean {
  let found = false;
  visit(tree, (node) => {
    if (node.type === "root" || node.type === "paragraph" || node.type === "break") return;
    if (node.type === "html") {
      found ||= detailsOpening.test(node.value) || htmlMarkTag.test(node.value);
      return;
    }
    if (node.type === "text") {
      found ||=
        new RegExp(inlineSyntax.source).test(node.value) ||
        /%%(?:[^%\n]|%(?!%))+%%/.test(node.value) ||
        /^%%[ \t]*$/m.test(node.value);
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
  private readonly markerPattern: RegExp;

  constructor(
    private readonly links: ReadonlyMap<string, string>,
    private readonly hiddenBlocks: readonly string[] = [],
    markerPrefix = "JUKPOHIDDEN",
  ) {
    this.markerPattern = new RegExp(`^${markerPrefix}(\\d+)END$`);
  }

  // Blocks in order; a toggle spans several of `nodes`, which it takes in.
  blocks(nodes: readonly RootContent[]): JSONContent[] {
    const blocks: JSONContent[] = [];
    for (let index = 0; index < nodes.length;) {
      const node = nodes[index];
      if (node === undefined) break;
      const spanned = this.toggle(nodes, index);
      blocks.push(...(spanned?.blocks ?? this.block(node)));
      index = spanned?.next ?? index + 1;
    }
    return blocks;
  }

  // The toggle `<details>` opens at `nodes[index]`: its summary, the Markdown after it in the same HTML, and the nodes
  // up to its closing tag, which may sit in that HTML too.
  private toggle(nodes: readonly RootContent[], index: number): Spanned | undefined {
    const opening = nodes[index];
    const tag = opening?.type === "html" ? detailsOpening.exec(opening.value) : null;
    if (opening?.type !== "html" || tag === null) return undefined;
    let rest = opening.value.slice(tag[0].length);
    const summary = summaryTag.exec(rest);
    if (summary !== null) rest = rest.slice(summary[0].length);
    const attrs = { summary: htmlText(summary?.[1] ?? ""), open: /\sopen\b/i.test(tag[0]) };
    const toggle = (content: JSONContent[], trailing: string, next: number): Spanned => ({
      blocks: [
        { type: "details", attrs, content: content.length > 0 ? content : [{ type: "paragraph" }] },
        ...this.markdown(trailing),
      ],
      next,
    });
    const inline = followDetails(rest, 1);
    if (inline.closed !== undefined) {
      return toggle(
        this.markdown(rest.slice(0, inline.closed)),
        rest.slice(inline.closedEnd ?? inline.closed),
        index + 1,
      );
    }
    let depth = inline.depth;
    let end = index + 1;
    let closeBefore = "";
    let closeAfter = "";
    for (; end < nodes.length; end++) {
      const node = nodes[end];
      if (node?.type !== "html") continue;
      const followed = followDetails(node.value, depth);
      if (followed.closed !== undefined) {
        closeBefore = node.value.slice(0, followed.closed);
        closeAfter = node.value.slice(followed.closedEnd ?? followed.closed);
        break;
      }
      depth = followed.depth;
    }
    return toggle(
      [...this.markdown(rest), ...this.blocks(nodes.slice(index + 1, end)), ...this.markdown(closeBefore)],
      closeAfter,
      end + 1,
    );
  }

  // The Blocks Markdown found inside raw HTML describes, such as a toggle's body.
  private markdown(raw: string): JSONContent[] {
    return raw.trim() === "" ? [] : this.blocks(parse(raw).children);
  }

  private block(node: RootContent): JSONContent[] {
    switch (node.type) {
      case "paragraph": {
        const only = node.children.length === 1 ? node.children[0] : undefined;
        const match = only?.type === "text" ? this.markerPattern.exec(only.value.trim()) : null;
        const hiddenBody = match?.[1] === undefined ? undefined : this.hiddenBlocks[Number(match[1])];
        if (hiddenBody !== undefined) {
          const inner = hiddenBody.trim() === "" ? [] : this.blocks(parseHidden(hiddenBody).children);
          const lines = linesOf(inner).filter((line) => line.content !== undefined);
          return [{ type: "hiddenCommentBlock", content: startingWithParagraph(lines) }];
        }
        return this.textblock({ type: "paragraph" }, node.children);
      }
      case "heading":
        return this.textblock({ type: "heading", attrs: { level: node.depth } }, node.children);
      case "thematicBreak":
        return [{ type: "horizontalRule" }];
      case "code":
        return [{ type: "codeBlock", attrs: { language: node.lang ?? null }, content: text(node.value, []) }];
      case "math":
        return [{ type: "mathBlock", attrs: { latex: node.value } }];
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
        return [
          {
            type: "footnoteDef",
            attrs: { label: node.label ?? node.identifier },
            content: startingWithParagraph(linesOf(this.blocks(node.children))),
          },
        ];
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
    for (const run of runsOf(node.children.map(withStatus))) {
      const toDos = run[0]?.status !== undefined;
      const items = run.map(({ item, status }) => ({
        type: toDos ? "taskItem" : "listItem",
        ...(status === undefined ? {} : { attrs: taskAttributes(status) }),
        content: startingWithParagraph(this.blocks(item.children)),
      }));
      if (toDos) lists.push({ type: "taskList", content: items });
      else if (node.ordered === true) lists.push({ type: "orderedList", attrs: { start }, content: items });
      else lists.push({ type: "bulletList", content: items });
      start += run.length;
    }
    return lists;
  }

  // A quote, or the Callout that an Obsidian callout or GitHub alert, such as "> [!tip]- Title" or "> [!TIP]", asks
  // for. A type Obsidian does not know is a Note titled with that type's name, unless it has a title of its own.
  private quote(children: readonly RootContent[]): JSONContent {
    const [first, ...rest] = children;
    const [opening, ...words] = first?.type === "paragraph" ? first.children : [];
    const marker = opening?.type === "text" ? calloutMarker.exec(opening.value) : null;
    if (opening?.type !== "text" || marker === null) {
      return { type: "blockquote", content: startingWithParagraph(this.blocks(children)) };
    }
    const named = marker[1] ?? "";
    const { line, after } = firstLine([{ ...opening, value: opening.value.slice(marker[0].length) }, ...words]);
    const calloutType = parseCalloutType(named);
    const title = line === "" && calloutType === undefined ? `${named.charAt(0).toUpperCase()}${named.slice(1)}` : line;
    const attrs = { calloutType: calloutType ?? "note", title, fold: calloutFolds[marker[2] ?? ""] ?? null };
    const leadLine = after.length === 0 ? [] : this.textblock({ type: "paragraph" }, after);
    return { type: "callout", attrs, content: startingWithParagraph([...leadLine, ...this.blocks(rest)]) };
  }

  // `shell` holding `children` as its text; an image among them becomes a Block of its own beside it.
  private textblock(shell: JSONContent, children: readonly RootContent[]): JSONContent[] {
    const blocks: JSONContent[] = [];
    let line: JSONContent[] = [];
    const endLine = () => {
      if (line.length > 0) blocks.push({ ...shell, content: line });
      line = [];
    };
    const commentState: CommentSpanState = {
      open: false,
      remainingPairs: Math.floor(countCommentDelimiters(children) / 2),
    };
    for (const piece of this.inlines(children, [], commentState)) {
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

  private inline(node: RootContent, marks: readonly Mark[], commentState: CommentSpanState): JSONContent[] {
    switch (node.type) {
      case "text":
        return syntaxTextWithComments(node.value.replace(/\n/g, " "), marks, commentState);
      case "inlineCode":
        // ProseMirror's code mark excludes other marks, so inline code inside a hidden comment stays hidden text.
        return commentState.open ? text(`\`${node.value}\``, [...marks, hiddenComment]) : text(node.value, [code]);
      case "strong":
        return this.inlines(node.children, [...marks, { type: "bold" }], commentState);
      case "emphasis":
        return this.inlines(node.children, [...marks, { type: "italic" }], commentState);
      case "delete":
        return this.inlines(node.children, [...marks, { type: "strike" }], commentState);
      case "break":
        return [{ type: "hardBreak" }];
      case "link":
        return this.linked(node.url, node.children, marks, commentState);
      case "linkReference":
        return this.linked(this.links.get(node.identifier) ?? "", node.children, marks, commentState);
      case "image":
        return commentState.open
          ? text(`![${node.alt ?? ""}](${node.url})`, [...marks, hiddenComment])
          : image(node.url, node.alt, marks);
      case "imageReference": {
        const url = this.links.get(node.identifier) ?? "";
        return commentState.open
          ? text(`![${node.alt ?? ""}](${url})`, [...marks, hiddenComment])
          : image(url, node.alt, marks);
      }
      case "inlineMath":
        return commentState.open
          ? text(`$${node.value}$`, [...marks, hiddenComment])
          : [{ type: "mathInline", attrs: { latex: node.value } }];
      case "footnoteReference": {
        const label = node.label ?? node.identifier;
        return commentState.open
          ? text(`[^${label}]`, [...marks, hiddenComment])
          : [{ type: "footnoteRef", attrs: { label } }];
      }
      default:
        return "children" in node ? this.inlines(node.children, marks, commentState) : [];
    }
  }

  // Words between <kbd>, <sub>, or <sup> and its closing tag take that mark; a tag left open ends with the run of words
  // it is in. Mutually exclusive marks (`subscript` and `superscript`) replace each other rather than stacking.
  private inlines(
    nodes: readonly RootContent[],
    marks: readonly Mark[],
    commentState: CommentSpanState,
  ): JSONContent[] {
    let tagged: Mark[] = [];
    return nodes.flatMap((node) => {
      if (node.type === "html") {
        const tag = htmlMarkTag.exec(node.value);
        const mark = htmlMarks[tag?.[2]?.toLowerCase() ?? ""];
        if (mark === undefined) return [];
        tagged = tagged.filter((open) => open.type !== mark);
        if (tag?.[1] === "") tagged.push({ type: mark });
        return [];
      }
      return this.inline(node, mergeMarks(marks, tagged), commentState);
    });
  }

  // Only an `https:` link stays a link; any other shows its words alone.
  private linked(
    url: string,
    children: readonly PhrasingContent[],
    marks: readonly Mark[],
    commentState: CommentSpanState,
  ): JSONContent[] {
    const link = isWebAddress(url) ? [{ type: "link", attrs: { href: url } }] : [];
    return this.inlines(children, [...marks, ...link], commentState);
  }
}

type Spanned = { blocks: JSONContent[]; next: number };
type StatusItem = { item: ListItem; status: TaskStatus | undefined };

// A list item's to-do status, if it is one, taking a status GitHub does not know, such as "[-] ", off its words.
function withStatus(item: ListItem): StatusItem {
  if (typeof item.checked === "boolean") return { item, status: item.checked ? "done" : "todo" };
  const [first, ...rest] = item.children;
  const [opening, ...words] = first?.type === "paragraph" ? first.children : [];
  const marker = opening?.type === "text" ? statusMarker.exec(opening.value) : null;
  const status = taskStatusOfMarker(marker?.[1] ?? "");
  if (first?.type !== "paragraph" || opening?.type !== "text" || marker === null || status === undefined) {
    return { item, status: undefined };
  }
  const value = opening.value.slice(marker[0].length);
  const lead = value === "" ? words : [{ ...opening, value }, ...words];
  return { item: { ...item, children: [{ ...first, children: lead }, ...rest] }, status };
}

// `items` cut into runs of to-dos and runs of plain items, in order.
function runsOf(items: readonly StatusItem[]): StatusItem[][] {
  const runs: StatusItem[][] = [];
  for (const item of items) {
    const run = runs.at(-1);
    if (run !== undefined && (run[0]?.status === undefined) === (item.status === undefined)) run.push(item);
    else runs.push([item]);
  }
  return runs;
}

// The words of the first line of `nodes` as plain text, such as a Callout's title, and the nodes after that line.
function firstLine(nodes: readonly PhrasingContent[]): { line: string; after: PhrasingContent[] } {
  let line = "";
  for (const [index, node] of nodes.entries()) {
    if (node.type === "break") return { line: line.trim(), after: nodes.slice(index + 1) };
    if (node.type !== "text" || !node.value.includes("\n")) {
      line += plainText(node);
      continue;
    }
    const end = node.value.indexOf("\n");
    const after = node.value.slice(end + 1);
    const rest = nodes.slice(index + 1);
    return {
      line: `${line}${node.value.slice(0, end)}`.trim(),
      after: after === "" ? rest : [{ ...node, value: after }, ...rest],
    };
  }
  return { line: line.trim(), after: [] };
}

// Follows <details> tags through `raw` from `depth` open toggles; `closed` and `closedEnd` bound the outermost closing
// tag when it closes.
function followDetails(raw: string, depth: number): { depth: number; closed?: number; closedEnd?: number } {
  let open = depth;
  for (const tag of raw.matchAll(detailsTag)) {
    open += tag[1] === "/" ? -1 : 1;
    if (open === 0) return { depth: open, closed: tag.index, closedEnd: tag.index + tag[0].length };
  }
  return { depth: open };
}

type CommentSpanState = { open: boolean; remainingPairs: number };

function countCommentDelimiters(nodes: readonly Nodes[]): number {
  let count = 0;
  for (const node of nodes) {
    if (node.type === "text") count += (node.value.match(/%%/g) ?? []).length;
    else if (node.type !== "inlineCode" && "children" in node) count += countCommentDelimiters(node.children);
  }
  return count;
}

function mergeMarks(base: readonly Mark[], added: readonly Mark[]): Mark[] {
  let result = [...base];
  for (const mark of added) {
    const conflict = excludedMarks[mark.type];
    result = result.filter((existing) => existing.type !== mark.type && existing.type !== conflict);
    result.push(mark);
  }
  return result;
}

// The words HTML such as a toggle's summary shows.
function htmlText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity, name: string) => htmlEntities[name] ?? entity)
    .replace(/\s+/g, " ")
    .trim();
}

// `blocks` as lines of text alone, for a Block that holds only lines, such as a footnote: a heading or code keeps its
// words as a line, math stays within a line, any other Block gives up the lines inside it, and an image or divider is
// dropped.
function linesOf(blocks: readonly JSONContent[]): JSONContent[] {
  return blocks.flatMap((block): JSONContent[] => {
    if (block.type === "paragraph") return [block];
    if (block.type === "mathBlock") return [{ type: "paragraph", content: [{ ...block, type: "mathInline" }] }];
    if (block.type === "heading" || block.type === "codeBlock") {
      return [{ type: "paragraph", ...(block.content === undefined ? {} : { content: block.content }) }];
    }
    return linesOf(block.content ?? []);
  });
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

// `value` with the syntax GitHub leaves as text but Obsidian reads: "==words==" highlighted, "%%words%%" hidden (even
// across nested formatting nodes), and "^[words]" and "[^label]" as footnotes.
function syntaxTextWithComments(value: string, marks: readonly Mark[], commentState: CommentSpanState): JSONContent[] {
  const pieces: JSONContent[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const delimiter = value.indexOf("%%", cursor);
    if (delimiter === -1 || (!commentState.open && commentState.remainingPairs <= 0)) {
      pieces.push(...syntaxText(value.slice(cursor), commentState.open ? [...marks, hiddenComment] : marks));
      break;
    }
    if (delimiter > cursor) {
      pieces.push(...syntaxText(value.slice(cursor, delimiter), commentState.open ? [...marks, hiddenComment] : marks));
    }
    if (commentState.open) {
      commentState.open = false;
    } else {
      commentState.open = true;
      commentState.remainingPairs--;
    }
    cursor = delimiter + 2;
  }
  return pieces;
}

function syntaxText(value: string, marks: readonly Mark[]): JSONContent[] {
  const hidden = marks.some((mark) => mark.type === "hiddenComment");
  const pieces: JSONContent[] = [];
  let from = 0;
  for (const match of value.matchAll(inlineSyntax)) {
    const { highlight: lit, note, label } = match.groups ?? {};
    if (hidden && (note !== undefined || label !== undefined)) continue;
    pieces.push(...text(value.slice(from, match.index), marks));
    if (lit !== undefined) pieces.push(...text(lit, [...marks, highlight]));
    else if (note !== undefined) pieces.push({ type: "footnoteRef", attrs: { inline: true, content: note } });
    else if (label !== undefined) pieces.push({ type: "footnoteRef", attrs: { label } });
    from = match.index + match[0].length;
  }
  pieces.push(...text(value.slice(from), marks));
  return pieces;
}

// Obsidian writes a picture's size after its words, as in `![Ridge|300](…)` or `![|300x200](…)`.
const sizedAlt = /^(?<words>.*)\|(?<width>\d+)(?:x(?<height>\d+))?$/s;

// A picture only a web address can show; any other, such as one beside the Markdown file, keeps its alt text.
function image(url: string, alt: string | null | undefined, marks: readonly Mark[]): JSONContent[] {
  const sized = sizedAlt.exec(alt ?? "")?.groups;
  const words = sized?.words ?? alt ?? "";
  const src = parseImageLink(url);
  if (src === undefined) return text(words, marks);
  const size = imageSizeOf({ width: sized?.width, height: sized?.height });
  const attrs = { src, alt: alt === null || alt === undefined ? null : words };
  return [{ type: "image", attrs: size.width === null ? attrs : { ...attrs, ...size } }];
}

// List items, quotes, Callouts, toggles, and cells must open with a line of text, even an empty one.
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

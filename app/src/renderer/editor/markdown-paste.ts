// Pastes GitHub-flavored and Obsidian Markdown as the Blocks it describes, so a README, a chat answer, or a vault Page
// arrives as headings, lists, tables, code, Callouts, toggles, footnotes, hidden comments, and math rather than as "#"
// and "|" characters. Plain text with no Markdown in it, and any paste that brings its own HTML, keeps the editor's
// ordinary paste. Hides the Markdown parser, how its tree maps to Blocks, and how those Blocks fit where they land.
import { parseCalloutType, type CalloutFold } from "@jukpo/core/callout";
import { imageSizeOf, noteLinkTypes, taskAttributes, taskStatusOfMarker, type TaskStatus } from "@jukpo/core/note-doc";
import { parseWikilink } from "@jukpo/core/wikilinks";
import { Extension, type JSONContent } from "@tiptap/core";
import type { ContentMatch, NodeType, ResolvedPos } from "@tiptap/pm/model";
import { Plugin, type EditorState } from "@tiptap/pm/state";
import type { List, ListItem, Nodes, PhrasingContent, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { isWebAddress, type NoteSummary } from "../../bridge";
import { resolveNoteByTitle } from "../tree";
import { parseImageLink } from "./embeds";

type Mark = NonNullable<JSONContent["marks"]>[number];

// An Obsidian Callout's opening, such as "> [!tip]- Title", which GitHub's alerts such as "> [!TIP]" also are.
const calloutMarker = /^\[!([A-Za-z][\w-]*)\]([+-]?)[ \t]*/;
const calloutFolds: Readonly<Record<string, CalloutFold>> = { "+": "open", "-": "closed" };
// A Markdown to-do status GitHub does not know, such as "[-] " or "[?] ", left at the start of a bullet's words.
const statusMarker = /^\[([-?])\][ \t]+/;
// Inline syntax Markdown leaves as text but Obsidian reads: highlights, wikilinks, and footnotes.
const inlineSyntax = new RegExp(
  "==(?=\\S)(?<highlight>.+?)(?<=\\S)==|(?<!\\!)\\[\\[(?<wiki>[^\\r\\n[\\]]+)\\]\\]|" +
    "\\^\\[(?<note>[^\\]\\n]+)\\]|\\[\\^(?<label>[\\w-]+)\\]",
  "g",
);
// A hidden comment Block or display math Block opens and closes with a standalone fence line (optionally inside quotes)
// outside code fences.
const commentFenceLine = /^([ \t]*(?:>[ \t]*)*)%%[ \t]*$/;
const mathFenceLine = /^([ \t]*(?:>[ \t]*)*)\$\$[ \t]*$/;
const singleLineMathBlock = /^([ \t]*(?:>[ \t]*)*)\$\$((?:\\\$|[^$\n])+)\$\$[ \t]*$/;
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
  return fromMarkdown(markdown, { extensions: syntax, mdastExtensions: [gfmFromMarkdown()] });
}

type ExtractedContent = {
  text: string;
  hiddenBlocks: string[];
  mathBlocks: string[];
  mathInlines: { latex: string; raw: string }[];
  markerPrefix: string;
};

export type ResolveNoteTitle = (title: string) => string | undefined;

/**
 * The Blocks `markdown` describes, fitted to the cursor `at` when given, or undefined when it holds no Markdown beyond
 * paragraphs of text, so ordinary text keeps the editor's own paste. Raw HTML is dropped but for `<details>`, `<kbd>`,
 * `<sub>`, and `<sup>`, links keep only `https:`, a lone paragraph gives only its words to the line it lands in, and a
 * Block the place cannot hold gives up its box.
 */
export function markdownToContent(
  markdown: string,
  at?: ResolvedPos,
  resolveNote?: ResolveNoteTitle,
): JSONContent[] | undefined {
  const extracted = extractProtectedSyntax(markdown);
  const tree = parse(extracted.text);
  const hasExtracted =
    extracted.hiddenBlocks.length > 0 || extracted.mathBlocks.length > 0 || extracted.mathInlines.length > 0;
  if (!hasExtracted && !hasMarkdown(tree, extracted.text, resolveNote)) return undefined;
  // As in GitHub, the first definition of a label wins.
  const links = new Map<string, string>();
  visit(tree, (node) => {
    if (node.type === "definition" && !links.has(node.identifier)) {
      links.set(node.identifier, restoreInlineMath(node.url, extracted));
    }
  });
  const blocks = new Converter(links, extracted, resolveNote).blocks(tree.children);
  if (blocks.length === 0) return undefined;
  if (at === undefined) return blocks;
  const [only] = blocks;
  if (blocks.length === 1 && only?.type === "paragraph" && only.content !== undefined && at.parent.isTextblock) {
    return only.content;
  }
  const result = fitted(blocks, at.parent.isTextblock ? at.node(-1).type : at.parent.type);
  return result.length === 0 ? undefined : result;
}

// Strips `<details>`, `<summary>...</summary>`, and `</details>` tags while preserving newlines so inner Markdown line
// numbers remain aligned with the outer document.
function stripDetailsTagsPreservingLines(html: string): string {
  return html
    .replace(/<summary(?:\s[^>]*)?>[\s\S]*?<\/summary\s*>/gi, (whole) => whole.replace(/[^\n]/g, " "))
    .replace(/<\/?details\b[^>]*>/gi, (whole) => whole.replace(/[^\n]/g, " "));
}

// Uses the Markdown parser itself to find exact fenced/indented code lines and link definitions (including inside
// blockquotes, lists, footnotes, and raw HTML `<details>` toggles), rather than reimplementing CommonMark rules.
function inspectMarkdownStructure(markdown: string): {
  codeLines: ReadonlySet<number>;
  definitionLines: ReadonlySet<number>;
  definedLabels: ReadonlySet<string>;
} {
  const codeLines = new Set<number>();
  const definitionLines = new Set<number>();
  const definedLabels = new Set<string>();
  const collect = (source: string, lineOffset: number) => {
    visit(parse(source), (node) => {
      if (node.type === "code" && node.position !== undefined) {
        for (let line = node.position.start.line - 1; line <= node.position.end.line - 1; line++) {
          codeLines.add(lineOffset + line);
        }
      } else if (node.type === "definition") {
        definedLabels.add(node.identifier);
        if (node.position !== undefined) {
          for (let line = node.position.start.line - 1; line <= node.position.end.line - 1; line++) {
            definitionLines.add(lineOffset + line);
          }
        }
      } else if (node.type === "html" && node.position !== undefined && /<\/?details\b/i.test(node.value)) {
        const inner = stripDetailsTagsPreservingLines(node.value);
        if (inner !== node.value && inner.trim() !== "") collect(inner, lineOffset + node.position.start.line - 1);
      }
    });
  };
  collect(markdown, 0);
  return { codeLines, definitionLines, definedLabels };
}

// Replaces fenced `%%` hidden blocks, paired `$$` display math blocks, and valid Obsidian `$...$` inline math spans
// outside code fences, link definitions, inline code, and `%% ... %%` comments with unique placeholders before parsing.
function extractProtectedSyntax(markdown: string): ExtractedContent {
  let markerPrefix = "JUKPOTOKEN";
  while (markdown.includes(markerPrefix)) markerPrefix += "X";
  const lines = markdown.split(/\r?\n/);
  const { codeLines, definitionLines, definedLabels } = inspectMarkdownStructure(markdown);
  const out: string[] = [];
  const hiddenBlocks: string[] = [];
  const mathBlocks: string[] = [];
  const mathInlines: { latex: string; raw: string }[] = [];
  const mathInlineIds = new Map<string, number>();
  let inInlineComment = false;
  let codeSpanTicks = 0;
  let labelEnd: { line: number; col: number } | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (codeLines.has(i) || definitionLines.has(i)) {
      inInlineComment = false;
      codeSpanTicks = 0;
      labelEnd = undefined;
      out.push(line);
      continue;
    }
    if (isBlankQuoteLine(line)) {
      inInlineComment = false;
      codeSpanTicks = 0;
      labelEnd = undefined;
      out.push(line);
      continue;
    }
    if (labelEnd !== undefined && i < labelEnd.line) {
      out.push(line);
      continue;
    }
    const startOffset = labelEnd !== undefined && i === labelEnd.line ? labelEnd.col + 1 : 0;
    if (labelEnd !== undefined && i === labelEnd.line) labelEnd = undefined;
    if (!inInlineComment && codeSpanTicks === 0 && startOffset === 0) {
      const openComment = commentFenceLine.exec(line);
      if (openComment !== null) {
        const prefix = openComment[1] ?? "";
        const quoteDepth = (prefix.match(/>/g) ?? []).length;
        const close = findClosingFence(lines, i + 1, commentFenceLine, quoteDepth, codeLines, false);
        if (close !== -1) {
          const inner = lines.slice(i + 1, close).map((innerLine) => stripQuotePrefix(innerLine, quoteDepth));
          const id = hiddenBlocks.length;
          hiddenBlocks.push(inner.join("\n"));
          pushBlockPlaceholder(out, lines, close, prefix, quoteDepth, `${markerPrefix}H${id}END`);
          i = close;
          continue;
        }
      }
      const openMath = mathFenceLine.exec(line);
      if (openMath !== null) {
        const prefix = openMath[1] ?? "";
        const quoteDepth = (prefix.match(/>/g) ?? []).length;
        const close = findClosingFence(lines, i + 1, mathFenceLine, quoteDepth, codeLines, true);
        if (close !== -1) {
          const inner = lines.slice(i + 1, close).map((innerLine) => stripQuotePrefix(innerLine, quoteDepth));
          const latex = inner.join("\n").trim();
          if (!latex.includes("%%")) {
            const id = mathBlocks.length;
            mathBlocks.push(latex);
            pushBlockPlaceholder(out, lines, close, prefix, quoteDepth, `${markerPrefix}M${id}END`);
            i = close;
            continue;
          }
        }
      }
      const singleMath = singleLineMathBlock.exec(line);
      if (singleMath !== null) {
        const prefix = singleMath[1] ?? "";
        const quoteDepth = (prefix.match(/>/g) ?? []).length;
        const latex = (singleMath[2] ?? "").trim();
        if (latex !== "" && !latex.includes("%%") && trailingBackslashes(latex) % 2 === 0) {
          const id = mathBlocks.length;
          mathBlocks.push(latex);
          pushBlockPlaceholder(out, lines, i, prefix, quoteDepth, `${markerPrefix}M${id}END`);
          continue;
        }
      }
    }
    const processed = extractInlineMathFromLine(
      lines,
      i,
      startOffset,
      inInlineComment,
      codeSpanTicks,
      codeLines,
      mathInlines,
      mathInlineIds,
      definedLabels,
      markerPrefix,
    );
    inInlineComment = processed.inComment;
    codeSpanTicks = processed.codeTicks;
    labelEnd = processed.labelEnd;
    out.push(processed.text);
  }
  return { text: out.join("\n"), hiddenBlocks, mathBlocks, mathInlines, markerPrefix };
}

function normalizeRefLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase().toUpperCase().toLowerCase();
}

function startsWithHttpUrl(line: string, at: number): boolean {
  const head = line.slice(at, at + 8).toLowerCase();
  return head.startsWith("https://") || head.startsWith("http://");
}

function isBlankQuoteLine(line: string): boolean {
  return line.replace(/^[ \t]*(?:>[ \t]*)*/, "").trim() === "";
}

function hasFollowingTicks(
  lines: readonly string[],
  lineIndex: number,
  count: number,
  codeLines: ReadonlySet<number>,
): boolean {
  for (let j = lineIndex + 1; j < lines.length; j++) {
    const candidate = lines[j] ?? "";
    if (isBlankQuoteLine(candidate) || codeLines.has(j)) return false;
    if (findClosingTicks(candidate, 0, count) !== -1) return true;
  }
  return false;
}

function scanCommentInLine(
  lines: readonly string[],
  lineIndex: number,
  fromOffset: number,
  initialCodeTicks: number,
  codeLines: ReadonlySet<number>,
): { found: boolean; codeTicks: number } {
  const line = lines[lineIndex] ?? "";
  let i = fromOffset;
  let codeTicks = initialCodeTicks;
  while (i < line.length) {
    if (codeTicks > 0) {
      const close = findClosingTicks(line, i, codeTicks);
      if (close === -1) return { found: false, codeTicks };
      i = close + codeTicks;
      codeTicks = 0;
      continue;
    }
    if (line.charAt(i) === "`" && trailingBackslashes(line.slice(0, i)) % 2 === 0) {
      let ticks = 0;
      while (line.charAt(i + ticks) === "`") ticks++;
      const close = findClosingTicks(line, i + ticks, ticks);
      if (close !== -1) {
        i = close + ticks;
        continue;
      }
      if (hasFollowingTicks(lines, lineIndex, ticks, codeLines)) return { found: false, codeTicks: ticks };
      i += ticks;
      continue;
    }
    if (line.startsWith("%%", i) && trailingBackslashes(line.slice(0, i)) % 2 === 0) {
      return { found: true, codeTicks: 0 };
    }
    i += 1;
  }
  return { found: false, codeTicks };
}

function hasFollowingComment(
  lines: readonly string[],
  lineIndex: number,
  fromOffset: number,
  codeLines: ReadonlySet<number>,
): boolean {
  let step = scanCommentInLine(lines, lineIndex, fromOffset, 0, codeLines);
  if (step.found) return true;
  for (let j = lineIndex + 1; j < lines.length; j++) {
    const candidate = lines[j] ?? "";
    if (isBlankQuoteLine(candidate) || codeLines.has(j)) return false;
    step = scanCommentInLine(lines, j, 0, step.codeTicks, codeLines);
    if (step.found) return true;
  }
  return false;
}

function findClosingFence(
  lines: readonly string[],
  from: number,
  pattern: RegExp,
  quoteDepth: number,
  codeLines: ReadonlySet<number>,
  stopAtCodeFence: boolean,
): number {
  for (let j = from; j < lines.length; j++) {
    if (codeLines.has(j)) {
      if (stopAtCodeFence) return -1;
      continue;
    }
    const candidate = pattern.exec(lines[j] ?? "");
    if (candidate !== null && ((candidate[1] ?? "").match(/>/g) ?? []).length === quoteDepth) return j;
  }
  return -1;
}

function pushBlockPlaceholder(
  out: string[],
  lines: readonly string[],
  close: number,
  prefix: string,
  quoteDepth: number,
  token: string,
): void {
  const blank = prefix.trimEnd();
  if (out.length > 0 && stripQuotePrefix(out.at(-1) ?? "", quoteDepth).trim() !== "") out.push(blank);
  out.push(`${prefix}${token}`);
  if (close + 1 < lines.length && stripQuotePrefix(lines[close + 1] ?? "", quoteDepth).trim() !== "") out.push(blank);
}

function trailingBackslashes(text: string): number {
  let count = 0;
  for (let i = text.length - 1; i >= 0 && text.charAt(i) === "\\"; i--) count++;
  return count;
}

// Extracts valid Obsidian `$...$` (and inline `$$...$$`) math spans from one line while skipping inline code spans
// (including multiline ones), URLs, inline `%%...%%` hidden comments (including multiline ones), escaped `\$`, and
// currency like `$5 and $10`.
function extractInlineMathFromLine(
  lines: readonly string[],
  lineIndex: number,
  startOffset: number,
  initialInComment: boolean,
  initialCodeTicks: number,
  codeLines: ReadonlySet<number>,
  mathInlines: { latex: string; raw: string }[],
  mathInlineIds: Map<string, number>,
  definedLabels: ReadonlySet<string>,
  markerPrefix: string,
): { text: string; inComment: boolean; codeTicks: number; labelEnd?: { line: number; col: number } } {
  const line = lines[lineIndex] ?? "";
  if (
    initialCodeTicks === 0 &&
    !line.includes("$") &&
    !line.includes("%%") &&
    !line.includes("`") &&
    !(definedLabels.size > 0 && line.includes("["))
  ) {
    return { text: line, inComment: initialInComment, codeTicks: 0 };
  }
  const internMath = (latex: string, raw: string): string => {
    let id = mathInlineIds.get(raw);
    if (id === undefined) {
      id = mathInlines.length;
      mathInlines.push({ latex, raw });
      mathInlineIds.set(raw, id);
    }
    return `${markerPrefix}I${id}END`;
  };
  let result = startOffset > 0 ? line.slice(0, startOffset) : "";
  let i = startOffset;
  let inComment = initialInComment;
  let codeTicks = initialCodeTicks;

  while (i < line.length) {
    if (codeTicks > 0) {
      const close = findClosingTicks(line, i, codeTicks);
      if (close === -1) {
        result += line.slice(i);
        return { text: result, inComment, codeTicks };
      }
      result += line.slice(i, close + codeTicks);
      i = close + codeTicks;
      codeTicks = 0;
      continue;
    }
    // Skip inline code spans (single-line or multiline) so `$` or `%%` inside backticks stays literal.
    if (line.charAt(i) === "`" && trailingBackslashes(line.slice(0, i)) % 2 === 0) {
      let ticks = 0;
      while (line.charAt(i + ticks) === "`") ticks++;
      const close = findClosingTicks(line, i + ticks, ticks);
      if (close !== -1) {
        result += line.slice(i, close + ticks);
        i = close + ticks;
        continue;
      }
      if (hasFollowingTicks(lines, lineIndex, ticks, codeLines)) {
        result += line.slice(i);
        return { text: result, inComment, codeTicks: ticks };
      }
      result += line.slice(i, i + ticks);
      i += ticks;
      continue;
    }
    // Keep footnote refs (`[^$X$]`), reference link labels (`][$X$]`), and collapsed/shortcut refs (`[$x$][]`) literal.
    if (!inComment && (line.startsWith("[^", i) || line.startsWith("][", i))) {
      const closeBracket = line.indexOf("]", i + 2);
      if (closeBracket !== -1) {
        result += line.slice(i, closeBracket + 1);
        i = closeBracket + 1;
        continue;
      }
    }
    if (!inComment && line.charAt(i) === "[" && trailingBackslashes(line.slice(0, i)) % 2 === 0) {
      const closeBracket = findMatchingBracket(line, i);
      if (closeBracket !== -1 && definedLabels.has(normalizeRefLabel(line.slice(i + 1, closeBracket)))) {
        result += line.slice(i, closeBracket + 1);
        i = closeBracket + 1;
        continue;
      }
      if (closeBracket === -1) {
        const multi = findMultilineBracketLabel(lines, lineIndex, i, codeLines);
        if (multi !== undefined && definedLabels.has(normalizeRefLabel(multi.inside))) {
          result += line.slice(i);
          return { text: result, inComment, codeTicks, labelEnd: { line: multi.endLine, col: multi.endCol } };
        }
      }
    }
    // Skip http(s) URLs (case-insensitive, preserving balanced parentheses) so `$...$` in URLs stays literal.
    if (!inComment && startsWithHttpUrl(line, i)) {
      let end = i;
      let parens = 0;
      while (end < line.length) {
        const ch = line.charAt(end);
        if (/[\s<>]/.test(ch)) break;
        if (ch === "(") parens++;
        else if (ch === ")") {
          if (parens === 0) break;
          parens--;
        }
        end++;
      }
      result += line.slice(i, end);
      i = end;
      continue;
    }
    // Track inline `%% ... %%` hidden comments so `$...$` and `$$...$$` inside them stay literal hidden text.
    if (line.startsWith("%%", i) && trailingBackslashes(line.slice(0, i)) % 2 === 0) {
      if (inComment) {
        inComment = false;
        result += "%%";
        i += 2;
        continue;
      }
      if (hasFollowingComment(lines, lineIndex, i + 2, codeLines)) {
        inComment = true;
        result += "%%";
        i += 2;
        continue;
      }
    }
    if (!inComment && line.charAt(i) === "$" && trailingBackslashes(line.slice(0, i)) % 2 === 0) {
      if (line.charAt(i + 1) === "$") {
        const close = findUnescapedDollars(lines, lineIndex, i + 2, true, codeLines, definedLabels);
        if (close !== -1) {
          const latex = line.slice(i + 2, close).trim();
          if (latex !== "" && !latex.includes("%%")) {
            result += internMath(latex, line.slice(i, close + 2));
            i = close + 2;
            continue;
          }
        }
        result += "$$";
        i += 2;
        continue;
      }
      const nextChar = line.charAt(i + 1);
      if (nextChar !== "" && !/\s/.test(nextChar)) {
        const close = findUnescapedDollars(lines, lineIndex, i + 1, false, codeLines, definedLabels);
        if (close !== -1) {
          const prevChar = line.charAt(close - 1);
          const afterChar = line.charAt(close + 1);
          const latex = line.slice(i + 1, close);
          const validClose =
            !/\s/.test(prevChar) &&
            !/\d/.test(afterChar) &&
            afterChar !== "$" &&
            !latex.includes("%%") &&
            !isCurrencyFragment(latex);
          if (validClose) {
            result += internMath(latex, line.slice(i, close + 1));
            i = close + 1;
            continue;
          }
        }
      }
    }
    result += line.charAt(i);
    i += 1;
  }
  return { text: result, inComment, codeTicks };
}

function restoreInlineMath(value: string, extracted: ExtractedContent): string {
  if (extracted.mathInlines.length === 0 || !value.includes(extracted.markerPrefix)) return value;
  const pattern = new RegExp(`${extracted.markerPrefix}I(\\d+)END`, "g");
  return value.replace(pattern, (whole, id: string) => extracted.mathInlines[Number(id)]?.raw ?? whole);
}

function findClosingTicks(line: string, from: number, count: number): number {
  let i = from;
  while (i < line.length) {
    if (line.charAt(i) === "`") {
      let run = 0;
      while (line.charAt(i + run) === "`") run++;
      if (run === count) return i;
      i += run;
    } else {
      i += 1;
    }
  }
  return -1;
}

function findMatchingBracket(line: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < line.length; i++) {
    const ch = line.charAt(i);
    if (ch === "\\" && i + 1 < line.length) {
      i += 1;
      continue;
    }
    if (ch === "`" && trailingBackslashes(line.slice(0, i)) % 2 === 0) {
      let ticks = 0;
      while (line.charAt(i + ticks) === "`") ticks++;
      const close = findClosingTicks(line, i + ticks, ticks);
      i = (close !== -1 ? close + ticks : i + ticks) - 1;
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isCurrencyFragment(latex: string): boolean {
  if (!/^\d+(?:[.,]\d+)*[.,;:!?)]*\s/.test(latex)) return false;
  if (/[([{=:,]$/.test(latex) || /[\s([{]["'*_~=]+$/.test(latex)) return true;
  let parens = 0;
  for (const ch of latex) {
    if (ch === "(") parens++;
    else if (ch === ")" && parens > 0) parens--;
  }
  return parens > 0;
}

function hasUnescapedDollar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === "$" && trailingBackslashes(text.slice(0, i)) % 2 === 0) return true;
  }
  return false;
}

function findMultilineBracketLabel(
  lines: readonly string[],
  lineIndex: number,
  openIndex: number,
  codeLines: ReadonlySet<number>,
): { inside: string; afterBracket: string; endLine: number; endCol: number } | undefined {
  let depth = 0;
  const parts: string[] = [];
  for (let j = lineIndex; j < lines.length; j++) {
    const candidate = lines[j] ?? "";
    if (j > lineIndex && (isBlankQuoteLine(candidate) || codeLines.has(j))) return undefined;
    const continuationOffset = j > lineIndex ? (/^[ \t]*(?:>[ \t]*)*/.exec(candidate)?.[0].length ?? 0) : 0;
    const start = j === lineIndex ? openIndex : continuationOffset;
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate.charAt(i);
      if (ch === "\\" && i + 1 < candidate.length) {
        i += 1;
        continue;
      }
      if (ch === "[") depth++;
      else if (ch === "]") {
        depth--;
        if (depth === 0) {
          parts.push(candidate.slice(j === lineIndex ? openIndex + 1 : continuationOffset, i));
          return { inside: parts.join("\n"), afterBracket: candidate.charAt(i + 1), endLine: j, endCol: i };
        }
      }
    }
    parts.push(candidate.slice(j === lineIndex ? openIndex + 1 : continuationOffset));
  }
  return undefined;
}

function findUnescapedDollars(
  lines: readonly string[],
  lineIndex: number,
  from: number,
  double: boolean,
  codeLines: ReadonlySet<number>,
  definedLabels: ReadonlySet<string>,
): number {
  const line = lines[lineIndex] ?? "";
  for (let i = from; i < line.length; i++) {
    const ch = line.charAt(i);
    if (ch === "`" && trailingBackslashes(line.slice(0, i)) % 2 === 0) return -1;
    if (line.startsWith("%%", i) && trailingBackslashes(line.slice(0, i)) % 2 === 0) return -1;
    if (startsWithHttpUrl(line, i)) return -1;
    if (line.startsWith("[^", i) || line.startsWith("][", i)) {
      const closeBracket = line.indexOf("]", i + 2);
      if (closeBracket !== -1 && hasUnescapedDollar(line.slice(i + 2, closeBracket))) return -1;
    }
    if (ch === "[" && trailingBackslashes(line.slice(0, i)) % 2 === 0) {
      const closeBracket = findMatchingBracket(line, i);
      if (closeBracket !== -1) {
        const inside = line.slice(i + 1, closeBracket);
        const afterBracket = line.charAt(closeBracket + 1);
        if (
          hasUnescapedDollar(inside) &&
          (afterBracket === "(" || afterBracket === "[" || definedLabels.has(normalizeRefLabel(inside)))
        ) {
          return -1;
        }
      } else if (hasUnescapedDollar(line.slice(i + 1))) {
        const multi = findMultilineBracketLabel(lines, lineIndex, i, codeLines);
        if (
          multi !== undefined &&
          (multi.afterBracket === "(" ||
            multi.afterBracket === "[" ||
            definedLabels.has(normalizeRefLabel(multi.inside)))
        ) {
          return -1;
        }
      }
    }
    if (ch !== "$") continue;
    if (trailingBackslashes(line.slice(0, i)) % 2 === 1) continue;
    if (double) {
      if (line.charAt(i + 1) === "$") return i;
    } else {
      return i;
    }
  }
  return -1;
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
    if (!holds.has(type)) {
      if (block.type === noteLinkTypes.embed) {
        const fallback = embedAsParagraph(block, parent.schema.nodes[noteLinkTypes.mention] !== undefined);
        return fallback === undefined ? [] : fitted([fallback], parent);
      }
      return fitted(block.content ?? [], parent);
    }
    if (type.isTextblock || block.content === undefined) return [block];
    return [{ ...block, content: fitted(block.content, type) }];
  });
}

function embedAsParagraph(block: JSONContent, hasMention: boolean): JSONContent | undefined {
  if (!hasMention) return undefined;
  return {
    type: "paragraph",
    content: [
      {
        type: noteLinkTypes.mention,
        attrs: {
          note: block.attrs?.note ?? null,
          alias: null,
          heading: block.attrs?.heading ?? null,
          blockId: block.attrs?.blockId ?? null,
        },
      },
    ],
  };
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
function hasMarkdown(tree: Nodes, markdown: string, resolveNote?: ResolveNoteTitle): boolean {
  let found = false;
  visit(tree, (node) => {
    if (node.type === "root" || node.type === "paragraph" || node.type === "break") return;
    if (node.type === "html") {
      found ||= detailsOpening.test(node.value) || htmlMarkTag.test(node.value);
      return;
    }
    if (node.type === "text") {
      found ||= hasInlineObsidianSyntax(node.value, resolveNote);
      return;
    }
    if (node.type === "link" && isBareAddress(node, markdown)) return;
    found = true;
  });
  return found;
}

function hasInlineObsidianSyntax(value: string, resolveNote?: ResolveNoteTitle): boolean {
  if (/%%[\s\S]+?%%/.test(value) || /^%%[ \t]*$/m.test(value)) return true;
  const embedMatch = /^!\[\[([^\r\n[\]]+)\]\]$/.exec(value.trim());
  if (embedMatch !== null) {
    const parsed = parseWikilink(embedMatch[1] ?? "");
    if (parsed !== undefined && (parsed.target === null || resolveNote?.(parsed.target) !== undefined)) return true;
  }
  for (const match of value.matchAll(inlineSyntax)) {
    const { wiki } = match.groups ?? {};
    if (wiki === undefined) return true;
    const parsed = parseWikilink(wiki);
    if (parsed !== undefined && (parsed.target === null || resolveNote?.(parsed.target) !== undefined)) return true;
  }
  return false;
}

// A link GitHub draws from an address typed in the text, rather than one written as [text](url) or <url>.
function isBareAddress(node: Nodes, markdown: string): boolean {
  const start = node.position?.start.offset;
  return start !== undefined && markdown[start] !== "[" && markdown[start] !== "<";
}

class Converter {
  private readonly blockTokenPattern: RegExp;
  private readonly inlineMathTokenPattern: RegExp;
  private inHiddenBlock = false;

  constructor(
    private readonly links: ReadonlyMap<string, string>,
    private readonly extracted: ExtractedContent,
    private readonly resolveNote?: ResolveNoteTitle,
  ) {
    this.blockTokenPattern = new RegExp(`^${extracted.markerPrefix}(H|M)(\\d+)END$`);
    this.inlineMathTokenPattern = new RegExp(`${extracted.markerPrefix}I(\\d+)END`, "g");
  }

  private restore(value: string): string {
    return restoreInlineMath(value, this.extracted);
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
    const attrs = { summary: this.restore(htmlText(summary?.[1] ?? "")), open: /\sopen\b/i.test(tag[0]) };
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
        const trimmed = only?.type === "text" ? only.value.trim() : undefined;
        const match = trimmed !== undefined ? this.blockTokenPattern.exec(trimmed) : null;
        if (match !== null) {
          const id = Number(match[2]);
          if (match[1] === "H") {
            const hiddenBody = this.extracted.hiddenBlocks[id];
            if (hiddenBody !== undefined) {
              const prevHidden = this.inHiddenBlock;
              this.inHiddenBlock = true;
              const inner = hiddenBody.trim() === "" ? [] : this.blocks(parse(hiddenBody).children);
              this.inHiddenBlock = prevHidden;
              const lines = linesOf(inner).filter((line) => line.content !== undefined);
              return [{ type: "hiddenCommentBlock", content: startingWithParagraph(lines) }];
            }
          } else {
            const latex = this.extracted.mathBlocks[id];
            if (latex !== undefined) return [{ type: "mathBlock", attrs: { latex } }];
          }
        }
        const embedMatch =
          !this.inHiddenBlock && trimmed !== undefined ? /^!\[\[([^\r\n[\]]+)\]\]$/.exec(trimmed) : null;
        if (embedMatch !== null) {
          const parsed = parseWikilink(this.restore(embedMatch[1] ?? ""));
          if (parsed !== undefined) {
            const resolvedId = parsed.target === null ? null : this.resolveNote?.(parsed.target);
            if (parsed.target === null || resolvedId !== undefined) {
              return [
                {
                  type: noteLinkTypes.embed,
                  attrs: {
                    note: resolvedId ?? null,
                    heading: parsed.heading,
                    blockId: parsed.blockId,
                  },
                },
              ];
            }
          }
        }
        return this.textblock({ type: "paragraph" }, node.children);
      }
      case "heading":
        return this.textblock({ type: "heading", attrs: { level: node.depth } }, node.children);
      case "thematicBreak":
        return [{ type: "horizontalRule" }];
      case "code":
        return [
          {
            type: "codeBlock",
            attrs: { language: node.lang === null || node.lang === undefined ? null : this.restore(node.lang) },
            content: text(this.restore(node.value), []),
          },
        ];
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
            attrs: { label: this.restore(node.label ?? node.identifier) },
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
    const { line: rawLine, after } = firstLine([
      { ...opening, value: opening.value.slice(marker[0].length) },
      ...words,
    ]);
    const line = this.restore(rawLine);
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
        return this.textWithMath(node.value.replace(/\n/g, " "), marks, commentState);
      case "inlineCode": {
        const value = this.restore(node.value);
        // ProseMirror's code mark excludes other marks, so inline code inside a hidden comment stays hidden text.
        return commentState.open ? text(`\`${value}\``, [...marks, hiddenComment]) : text(value, [code]);
      }
      case "strong":
        return this.inlines(node.children, [...marks, { type: "bold" }], commentState);
      case "emphasis":
        return this.inlines(node.children, [...marks, { type: "italic" }], commentState);
      case "delete":
        return this.inlines(node.children, [...marks, { type: "strike" }], commentState);
      case "break":
        return [{ type: "hardBreak" }];
      case "link":
        return this.linked(this.restore(node.url), node.children, marks, commentState);
      case "linkReference":
        return this.linked(this.links.get(node.identifier) ?? "", node.children, marks, commentState);
      case "image": {
        const url = this.restore(node.url);
        const alt = node.alt === null || node.alt === undefined ? node.alt : this.restore(node.alt);
        return commentState.open ? text(`![${alt ?? ""}](${url})`, [...marks, hiddenComment]) : image(url, alt, marks);
      }
      case "imageReference": {
        const url = this.links.get(node.identifier) ?? "";
        const alt = node.alt === null || node.alt === undefined ? node.alt : this.restore(node.alt);
        return commentState.open ? text(`![${alt ?? ""}](${url})`, [...marks, hiddenComment]) : image(url, alt, marks);
      }
      case "footnoteReference": {
        const label = this.restore(node.label ?? node.identifier);
        return commentState.open
          ? text(`[^${label}]`, [...marks, hiddenComment])
          : [{ type: "footnoteRef", attrs: { label } }];
      }
      default:
        return "children" in node ? this.inlines(node.children, marks, commentState) : [];
    }
  }

  private textWithMath(value: string, marks: readonly Mark[], commentState: CommentSpanState): JSONContent[] {
    return syntaxTextWithComments(
      value,
      marks,
      commentState,
      (piece, pieceMarks) => this.expandMathText(piece, pieceMarks),
      (raw) => this.restore(raw),
      this.resolveNote,
    );
  }

  private expandMathText(value: string, marks: readonly Mark[]): JSONContent[] {
    if (this.extracted.mathInlines.length === 0 || !value.includes(this.extracted.markerPrefix)) {
      return text(value, marks);
    }
    if (marks.some((mark) => mark.type === "hiddenComment" || mark.type === "link")) {
      return text(this.restore(value), marks);
    }
    const pieces: JSONContent[] = [];
    let from = 0;
    for (const match of value.matchAll(this.inlineMathTokenPattern)) {
      if (match.index > from) pieces.push(...text(value.slice(from, match.index), marks));
      const entry = this.extracted.mathInlines[Number(match[1])];
      if (entry !== undefined) pieces.push({ type: "mathInline", attrs: { latex: entry.latex } });
      from = match.index + match[0].length;
    }
    if (from < value.length) pieces.push(...text(value.slice(from), marks));
    return pieces;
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
    if (block.type === noteLinkTypes.embed) {
      return [
        {
          type: "paragraph",
          content: [
            {
              type: noteLinkTypes.mention,
              attrs: {
                note: block.attrs?.note ?? null,
                alias: null,
                heading: block.attrs?.heading ?? null,
                blockId: block.attrs?.blockId ?? null,
              },
            },
          ],
        },
      ];
    }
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
function syntaxTextWithComments(
  value: string,
  marks: readonly Mark[],
  commentState: CommentSpanState,
  emitText: (piece: string, pieceMarks: readonly Mark[]) => JSONContent[],
  restoreRaw: (raw: string) => string,
  resolveNote?: ResolveNoteTitle,
): JSONContent[] {
  const pieces: JSONContent[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const delimiter = value.indexOf("%%", cursor);
    if (delimiter === -1 || (!commentState.open && commentState.remainingPairs <= 0)) {
      pieces.push(
        ...syntaxText(
          value.slice(cursor),
          commentState.open ? [...marks, hiddenComment] : marks,
          emitText,
          restoreRaw,
          resolveNote,
        ),
      );
      break;
    }
    if (delimiter > cursor) {
      pieces.push(
        ...syntaxText(
          value.slice(cursor, delimiter),
          commentState.open ? [...marks, hiddenComment] : marks,
          emitText,
          restoreRaw,
          resolveNote,
        ),
      );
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

function syntaxText(
  value: string,
  marks: readonly Mark[],
  emitText: (piece: string, pieceMarks: readonly Mark[]) => JSONContent[],
  restoreRaw: (raw: string) => string,
  resolveNote?: ResolveNoteTitle,
): JSONContent[] {
  const hidden = marks.some((mark) => mark.type === "hiddenComment");
  const insideLink = marks.some((mark) => mark.type === "link");
  const pieces: JSONContent[] = [];
  let from = 0;
  for (const match of value.matchAll(inlineSyntax)) {
    const { highlight: lit, wiki, note, label } = match.groups ?? {};
    if (hidden && (note !== undefined || label !== undefined || wiki !== undefined)) continue;
    if (wiki !== undefined) {
      if (insideLink) continue;
      const parsed = parseWikilink(restoreRaw(wiki));
      if (parsed === undefined) continue;
      const resolvedId = parsed.target === null ? null : resolveNote?.(parsed.target);
      if (parsed.target !== null && resolvedId === undefined) continue;
      pieces.push(...emitText(value.slice(from, match.index), marks));
      pieces.push({
        type: noteLinkTypes.mention,
        attrs: {
          note: resolvedId ?? null,
          alias: parsed.alias,
          heading: parsed.heading,
          blockId: parsed.blockId,
        },
      });
      from = match.index + match[0].length;
      continue;
    }
    pieces.push(...emitText(value.slice(from, match.index), marks));
    if (lit !== undefined) pieces.push(...emitText(lit, [...marks, highlight]));
    else if (note !== undefined)
      pieces.push({ type: "footnoteRef", attrs: { inline: true, content: restoreRaw(note) } });
    else if (label !== undefined) pieces.push({ type: "footnoteRef", attrs: { label: restoreRaw(label) } });
    from = match.index + match[0].length;
  }
  pieces.push(...emitText(value.slice(from), marks));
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

// Whether the selection sits inside a mark that keeps pasted text literal (hidden comment or inline code).
function isInsideLiteralMark(state: EditorState): boolean {
  const { selection } = state;
  const active = state.storedMarks ?? selection.$from.marks();
  for (const name of ["hiddenComment", "code"]) {
    const type = state.schema.marks[name];
    if (type === undefined) continue;
    if (active.some((mark) => mark.type === type)) return true;
    if (!selection.empty && state.doc.rangeHasMark(selection.from, selection.to, type)) return true;
    if (
      selection.empty &&
      selection.$from.nodeBefore?.marks.some((mark) => mark.type === type) === true &&
      selection.$from.nodeAfter?.marks.some((mark) => mark.type === type) === true
    ) {
      return true;
    }
  }
  return false;
}

type MarkdownPasteOptions = {
  /** The Space's Notes, used to resolve pasted Obsidian `[[Page...]]` wikilinks to UUIDs. */
  notes?: () => readonly NoteSummary[];
};

/** Pastes Markdown text as Blocks, wherever the cursor is outside a code block. */
export const MarkdownPaste = Extension.create<MarkdownPasteOptions>({
  name: "markdownPaste",

  addOptions() {
    return { notes: undefined };
  },

  addProseMirrorPlugins() {
    const { editor, options } = this;
    return [
      new Plugin({
        props: {
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            if (
              data === null ||
              !view.editable ||
              view.state.selection.$from.parent.type.spec.code === true ||
              isInsideLiteralMark(view.state)
            ) {
              return false;
            }
            // Code editors such as VS Code put their own colored HTML beside the text, which is still the Markdown.
            if (data.types.includes("text/html") && !data.types.includes("vscode-editor-data")) return false;
            const resolveNote: ResolveNoteTitle | undefined =
              options.notes === undefined
                ? undefined
                : (title) => resolveNoteByTitle(options.notes?.() ?? [], title)?.id;
            const content = markdownToContent(data.getData("text/plain"), view.state.selection.$from, resolveNote);
            return content !== undefined && editor.commands.insertContent(content);
          },
        },
      }),
    ];
  },
});

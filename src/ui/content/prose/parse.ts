/**
 * Model-written Markdown as a small tree the screen can draw: no HTML, no DOM, no React.
 *
 * Reads: CommonMark with tables and strikethrough (markdown-it, with raw HTML turned off),
 * and our own `$…$` / `$$…$$` maths (the notes editor's rules, `../math`). Everything else a
 * model might write is made inert here, before anything is drawn:
 * - raw HTML is not parsed, so it arrives as text;
 * - a link keeps its words and loses its address, an image keeps its description
 *   (nothing navigates and nothing remote is fetched, so there is no href or src to carry);
 * - a heading becomes one of two small levels (a card is not a page);
 * - `listed` first sets run-together steps on their own lines.
 * Two conventions the lesson prompt asks for are read as their own blocks: a
 * paragraph wholly in italics right after a diagram is that diagram's caption,
 * and a quote that begins "**Key idea:**" is a key idea (the label is the
 * renderer's to draw, so it is taken off the text).
 *
 * Chosen over micromark/mdast (several packages for the same tree, and plugins for tables
 * and maths that are separate again) and over CodeMirror's Lezer Markdown (the notes' own
 * parser: its tree has no nesting for list items or emphasis that is easy to walk). Design
 * it twice: the other design, one parser for the notes and the cards, was rejected because
 * a note is edited live and a card is read once, and they want different trees.
 *
 * What a caller may rely on: `parse` never throws, and the tree it returns has no field
 * that can carry a URL or markup.
 */
import MarkdownIt from "markdown-it";
import type { Token } from "markdown-it";
import { listed } from "../../../core";
import { inlineMathEnd } from "../math";

/** Text longer than this is cut before it is read: no card is, and the parser should not be handed a megabyte. */
const MAX_TEXT = 20_000;

export type Inline =
  | { readonly t: "text"; readonly v: string }
  | { readonly t: "code"; readonly v: string }
  | { readonly t: "math"; readonly tex: string }
  | { readonly t: "br" }
  | { readonly t: "strong" | "em" | "del"; readonly c: readonly Inline[] };

export type Block =
  | { readonly t: "p"; readonly c: readonly Inline[] }
  | { readonly t: "h"; readonly level: 3 | 4; readonly c: readonly Inline[] }
  | { readonly t: "ul" | "ol"; readonly start: number; readonly items: readonly (readonly Block[])[] }
  | { readonly t: "quote"; readonly c: readonly Block[] }
  | {
      readonly t: "table";
      readonly head: readonly (readonly Inline[])[];
      readonly rows: readonly (readonly (readonly Inline[])[])[];
    }
  | { readonly t: "code"; readonly lang: string; readonly v: string }
  | { readonly t: "diagram"; readonly v: string; readonly caption?: readonly Inline[] }
  | { readonly t: "key"; readonly c: readonly Block[] }
  | { readonly t: "mathblock"; readonly tex: string }
  | { readonly t: "hr" };

const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });
// Raw HTML is off by the option above; the references and the "text" rule need nothing more.

md.inline.ruler.before("escape", "math_inline", (state, silent) => {
  const src = state.src;
  const to = inlineMathEnd((i) => src.charCodeAt(i), state.pos, state.posMax);
  if (to < 0) return false;
  if (!silent) {
    const double = src.charCodeAt(state.pos + 1) === 36;
    const tex = src.slice(state.pos + (double ? 2 : 1), to - (double ? 2 : 1));
    state.push("math_inline", "", 0).content = tex;
  }
  state.pos = to;
  return true;
});

md.block.ruler.before("fence", "math_block", (state, start, end, silent) => {
  const first = state.src.slice(state.bMarks[start]! + state.tShift[start]!, state.eMarks[start]!);
  if (state.sCount[start]! - state.blkIndent >= 4 || !first.startsWith("$$")) return false;
  const closeSame = first.indexOf("$$", 2);
  let last = start;
  let tex: string;
  if (closeSame !== -1) {
    if (first.slice(closeSame + 2).trim() !== "") return false;
    tex = first.slice(2, closeSame);
  } else {
    // Several lines, to the line that closes it; a blank line ends one that never is.
    const body = [first.slice(2)];
    for (let n = start + 1; n < end; n++) {
      const text = state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]!);
      if (text.trim() === "") break;
      last = n;
      const at = text.indexOf("$$");
      if (at !== -1) {
        body.push(text.slice(0, at));
        break;
      }
      body.push(text);
    }
    tex = body.join("\n");
  }
  if (silent) return true;
  state.line = last + 1;
  const tok = state.push("math_block", "", 0);
  tok.content = tex.trim();
  tok.map = [start, last + 1];
  return true;
});

/** Adds running text to `out`, joined to the text before it: a passage a learner highlights may cross a line break, and is found only in one run. */
function text(out: Inline[], v: string): void {
  const last = out[out.length - 1];
  if (last?.t === "text") out[out.length - 1] = { t: "text", v: last.v + v };
  else out.push({ t: "text", v });
}

/** Inline tokens as nodes. A link or an image is not carried: its words are. */
function inlines(tokens: readonly Token[]): Inline[] {
  const stack: { kind: "strong" | "em" | "del"; out: Inline[] }[] = [];
  let out: Inline[] = [];
  for (const t of tokens) {
    switch (t.type) {
      case "text":
        text(out, t.content);
        break;
      case "softbreak":
        text(out, " ");
        break;
      case "hardbreak":
        out.push({ t: "br" });
        break;
      case "code_inline":
        out.push({ t: "code", v: t.content });
        break;
      case "math_inline":
        out.push({ t: "math", tex: t.content });
        break;
      case "image":
        // Never drawn: what it says it shows, as text.
        if (t.content !== "") text(out, t.content);
        break;
      case "strong_open":
      case "em_open":
      case "s_open": {
        const kind = t.type === "strong_open" ? "strong" : t.type === "em_open" ? "em" : "del";
        stack.push({ kind, out });
        out = [];
        break;
      }
      case "strong_close":
      case "em_close":
      case "s_close": {
        const open = stack.pop();
        if (open) {
          open.out.push({ t: open.kind, c: out });
          out = open.out;
        }
        break;
      }
      default:
        // link_open / link_close and anything else with no words of its own: nothing to draw.
        if (t.children) out.push(...inlines(t.children));
    }
  }
  while (stack.length > 0) {
    const open = stack.pop()!;
    open.out.push({ t: open.kind, c: out });
    out = open.out;
  }
  return out;
}

const CLOSE: Record<string, string> = {
  blockquote_open: "blockquote_close",
  bullet_list_open: "bullet_list_close",
  ordered_list_open: "ordered_list_close",
  list_item_open: "list_item_close",
  table_open: "table_close",
};

/** The tokens from `i` (just after an opener) to its closer, and the index after the closer. */
function span(tokens: readonly Token[], i: number, close: string, open: string): [readonly Token[], number] {
  let depth = 1;
  let j = i;
  for (; j < tokens.length; j++) {
    if (tokens[j]!.type === open) depth++;
    else if (tokens[j]!.type === close && --depth === 0) break;
  }
  return [tokens.slice(i, j), j + 1];
}

function blocks(tokens: readonly Token[]): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i]!;
    switch (t.type) {
      case "paragraph_open":
        out.push({ t: "p", c: inlines(tokens[i + 1]?.children ?? []) });
        i += 3;
        break;
      case "heading_open":
        out.push({
          t: "h",
          level: t.tag === "h1" || t.tag === "h2" || t.tag === "h3" ? 3 : 4,
          c: inlines(tokens[i + 1]?.children ?? []),
        });
        i += 3;
        break;
      case "fence": {
        const lang = t.info.trim().split(/\s+/)[0]!.toLowerCase();
        out.push(
          lang === "mermaid"
            ? { t: "diagram", v: t.content.replace(/\n$/, "") }
            : { t: "code", lang, v: t.content.replace(/\n$/, "") },
        );
        i++;
        break;
      }
      case "code_block":
        out.push({ t: "code", lang: "", v: t.content.replace(/\n$/, "") });
        i++;
        break;
      case "math_block":
        out.push({ t: "mathblock", tex: t.content });
        i++;
        break;
      case "hr":
        out.push({ t: "hr" });
        i++;
        break;
      case "blockquote_open": {
        const [inner, next] = span(tokens, i + 1, CLOSE["blockquote_open"]!, "blockquote_open");
        out.push({ t: "quote", c: blocks(inner) });
        i = next;
        break;
      }
      case "bullet_list_open":
      case "ordered_list_open": {
        const kind = t.type === "bullet_list_open" ? "ul" : "ol";
        const [inner, next] = span(tokens, i + 1, CLOSE[t.type]!.replace("open", "close"), t.type);
        const items: Block[][] = [];
        for (let k = 0; k < inner.length;) {
          if (inner[k]!.type !== "list_item_open") {
            k++;
            continue;
          }
          const [body, after] = span(inner, k + 1, "list_item_close", "list_item_open");
          items.push(blocks(body));
          k = after;
        }
        out.push({ t: kind, start: Number(t.attrGet("start") ?? 1) || 1, items });
        i = next;
        break;
      }
      case "table_open": {
        const [inner, next] = span(tokens, i + 1, "table_close", "table_open");
        const head: Inline[][] = [];
        const rows: Inline[][][] = [];
        let row: Inline[][] | null = null;
        let inHead = false;
        for (let k = 0; k < inner.length; k++) {
          const c = inner[k]!;
          if (c.type === "thead_open") inHead = true;
          else if (c.type === "thead_close") inHead = false;
          else if (c.type === "tr_open") row = [];
          else if (c.type === "tr_close" && row) {
            if (inHead) head.push(...row);
            else rows.push(row);
            row = null;
          } else if (c.type === "inline" && row) row.push(inlines(c.children ?? []));
        }
        out.push({ t: "table", head, rows });
        i = next;
        break;
      }
      default:
        i++;
    }
  }
  return out;
}

/** The words of inline nodes, without their marks. */
const plain = (nodes: readonly Inline[]): string =>
  nodes
    .map((n) => (n.t === "text" || n.t === "code" ? n.v : n.t === "math" ? n.tex : n.t === "br" ? " " : plain(n.c)))
    .join("");

const KEY_LABEL = /^key idea\s*:?\s*$/i;

/** The inlines of a paragraph that is wholly in italics (blank text around it aside), or null. */
function italicOnly(b: Block): readonly Inline[] | null {
  if (b.t !== "p") return null;
  const marked = b.c.filter((n) => !(n.t === "text" && n.v.trim() === ""));
  return marked.length === 1 && marked[0]!.t === "em" ? marked[0]!.c : null;
}

/** A quote that begins with a bold "Key idea:" as a key idea, the label taken off; anything else as it was. */
function keyIdea(b: Block): Block {
  if (b.t !== "quote") return b;
  const [first, ...rest] = b.c;
  if (first?.t !== "p") return b;
  const [label, ...after] = first.c.filter((n) => !(n.t === "text" && n.v === ""));
  if (label?.t !== "strong" || !KEY_LABEL.test(plain(label.c))) return b;
  const head =
    after[0]?.t === "text"
      ? [{ t: "text" as const, v: after[0].v.replace(/^\s*:?\s*/, "") }, ...after.slice(1)]
      : after;
  const body = head.filter((n) => !(n.t === "text" && n.v === ""));
  return { t: "key", c: body.length > 0 ? [{ t: "p", c: body }, ...rest] : rest };
}

/** Lesson conventions read off the plain blocks: captions joined to their diagrams, key ideas. */
function conventions(list: readonly Block[]): Block[] {
  const out: Block[] = [];
  for (const b of list) {
    const before = out[out.length - 1];
    const caption = before?.t === "diagram" && !before.caption ? italicOnly(b) : null;
    if (before?.t === "diagram" && caption) out[out.length - 1] = { ...before, caption };
    else out.push(keyIdea(b));
  }
  return out;
}

/** The text as blocks to draw. */
export function parse(text: string): Block[] {
  try {
    return conventions(blocks(md.parse(listed(text.slice(0, MAX_TEXT)), {})));
  } catch {
    return [{ t: "p", c: [{ t: "text", v: text }] }];
  }
}

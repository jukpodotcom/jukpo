/**
 * What the live preview does to a note, as plain data: given the editor's
 * state, which ranges are hidden, which are styled and with what class, which
 * lines get a class, and which pieces are drawn in place of their source (a
 * checkbox, a bullet, rendered maths). Pure: no view, no DOM, so each rule is
 * tested over the syntax tree (plan.test.ts), and `decorations.ts` turns the
 * answer into CodeMirror decorations.
 *
 * The idea, Obsidian's: the note is always its Markdown source, and marks that
 * only say how to draw (`#`, `**`, `[`…`](url)`, `>`, a fence) are hidden
 * *except where the cursor is*. "Where the cursor is" is the line, so a
 * paragraph is read as formatted text and the line being typed in is source;
 * a construct that spans lines (a fenced block, a block of maths) shows its
 * source while the cursor is anywhere in it. A selection counts as being where
 * it covers. An editor that does not have the focus shows no source at all.
 *
 * Hides: the syntax tree's node names, which pieces each construct is drawn
 * from (a link keeps its text and hides `[` and `](url)`; a task hides its list
 * mark and shows a checkbox), and what "active" means. Nothing here changes
 * the document: what is hidden or replaced is still in it, and copying, find
 * and undo see the source.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

export type Piece =
  /** A class on a whole line (`at` is the line's start). */
  | { readonly kind: "line"; readonly at: number; readonly cls: string }
  /** A class on a range of text. */
  | { readonly kind: "mark"; readonly from: number; readonly to: number; readonly cls: string }
  /** The range is not drawn. */
  | { readonly kind: "hide"; readonly from: number; readonly to: number }
  /** A list's bullet, drawn as a dot. */
  | { readonly kind: "bullet"; readonly from: number; readonly to: number }
  /** A task's `[ ]` or `[x]`, drawn as a checkbox that can be clicked. */
  | { readonly kind: "checkbox"; readonly from: number; readonly to: number; readonly checked: boolean }
  /** Maths, drawn by KaTeX: `tex` is the source without its dollars. */
  | {
      readonly kind: "math";
      readonly from: number;
      readonly to: number;
      readonly tex: string;
      readonly display: boolean;
      readonly block: boolean;
    }
  /** A closed ```mermaid fence away from the cursor, drawn as a diagram; `source` is what is between the fences. */
  | { readonly kind: "diagram"; readonly from: number; readonly to: number; readonly source: string };

/** What decides where the source shows: the selection, and whether the editor has the focus. */
export interface Where {
  readonly ranges: readonly { readonly from: number; readonly to: number }[];
  readonly focused: boolean;
}

const HEADING = /^ATXHeading([1-6])$/;

/**
 * What to work out: `from`/`to` limit it to a range of the document (the part that is on screen, so a long note costs
 * what the window shows), and `blocks` splits the blocks of maths drawn in place (which CodeMirror only accepts from a
 * state field) from everything else (and the same for diagrams): "only" gives just those, quickly (without walking
 * text), "skip" everything but them.
 */
export interface Scope {
  readonly from?: number;
  readonly to?: number;
  readonly blocks?: "all" | "only" | "skip";
}

/** Nodes that hold text and no other block, so a walk for blocks of maths need not go into them. */
const LEAVES = new RegExp(
  "^(Paragraph|FencedCode|CodeBlock|ATXHeading\\d|SetextHeading\\d|Table|HTMLBlock|LinkReference|CommentBlock|" +
    "ProcessingInstructionBlock)$",
);

/** The source of a closed, non-empty ```mermaid fence, else null. */
export function mermaidSource(
  doc: EditorState["doc"],
  node: { node: ReturnType<typeof syntaxTree>["topNode"] },
): string | null {
  const info = node.node.getChild("CodeInfo");
  if (!info || doc.sliceString(info.from, info.to).trim().toLowerCase() !== "mermaid") return null;
  if (node.node.getChildren("CodeMark").length < 2) return null;
  const body = node.node.getChild("CodeText");
  const source = body ? doc.sliceString(body.from, body.to) : "";
  return source.trim() === "" ? null : source;
}

/** Every piece of the live preview for this state, in the order of the document. */
export function plan(state: EditorState, where: Where, scope: Scope = {}): Piece[] {
  const blocks = scope.blocks ?? "all";
  const doc = state.doc;
  const out: Piece[] = [];
  // A construct shows its source if the selection touches any of its lines.
  const active = (from: number, to: number): boolean => {
    if (!where.focused) return false;
    const a = doc.lineAt(from).from;
    const b = doc.lineAt(to).to;
    return where.ranges.some((r) => r.to >= a && r.from <= b);
  };
  const hide = (from: number, to: number) => {
    if (to > from) out.push({ kind: "hide", from, to });
  };
  /** From `from` to `to`, and one space after it if there is one (`# ` and `> `). */
  const withSpace = (to: number) => (doc.sliceString(to, to + 1) === " " ? to + 1 : to);
  const lineClass = (from: number, to: number, cls: (first: boolean, last: boolean) => string) => {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    // Only the lines in scope: a code block of ten thousand lines is not walked for the few that are showing.
    const lo = scope.from === undefined ? first : Math.max(first, doc.lineAt(Math.min(scope.from, doc.length)).number);
    const hi = scope.to === undefined ? last : Math.min(last, doc.lineAt(Math.min(scope.to, doc.length)).number);
    for (let n = lo; n <= hi; n++) out.push({ kind: "line", at: doc.line(n).from, cls: cls(n === first, n === last) });
  };

  syntaxTree(state).iterate({
    ...(scope.from === undefined ? {} : { from: scope.from }),
    ...(scope.to === undefined ? {} : { to: scope.to }),
    enter(node) {
      const name = node.name;
      if (blocks === "only") {
        if (name === "FencedCode") {
          const source = mermaidSource(doc, node);
          if (source !== null && !active(node.from, node.to))
            out.push({ kind: "diagram", from: node.from, to: node.to, source });
          return false;
        }
        if (name !== "BlockMath") return LEAVES.test(name) ? false : undefined;
      } else if (
        blocks === "skip" &&
        name === "FencedCode" &&
        mermaidSource(doc, node) !== null &&
        !active(node.from, node.to)
      ) {
        return false;
      } else if (blocks === "skip" && name === "BlockMath") {
        // Drawn in place only if closed and away from the cursor, and then it is the state field's; otherwise its
        // source is styled here.
        const text = doc.sliceString(node.from, node.to);
        const inner = text.length >= 4 && text.startsWith("$$") && text.endsWith("$$") ? text.slice(2, -2).trim() : "";
        if (inner !== "" && !active(node.from, node.to)) return false;
      }
      const heading = HEADING.exec(name);
      if (heading) {
        out.push({ kind: "line", at: doc.lineAt(node.from).from, cls: `cm-lp-h${heading[1]}` });
        if (!active(node.from, node.to)) {
          const mark = node.node.getChild("HeaderMark");
          if (mark) hide(mark.from, withSpace(mark.to));
        }
        return;
      }
      switch (name) {
        case "StrongEmphasis":
        case "Emphasis":
        case "Strikethrough": {
          out.push({
            kind: "mark",
            from: node.from,
            to: node.to,
            cls: name === "StrongEmphasis" ? "cm-lp-strong" : name === "Emphasis" ? "cm-lp-em" : "cm-lp-strike",
          });
          if (!active(node.from, node.to))
            for (const m of node.node.getChildren(name === "Strikethrough" ? "StrikethroughMark" : "EmphasisMark"))
              hide(m.from, m.to);
          return;
        }
        case "InlineCode": {
          out.push({ kind: "mark", from: node.from, to: node.to, cls: "cm-lp-code" });
          if (!active(node.from, node.to)) for (const m of node.node.getChildren("CodeMark")) hide(m.from, m.to);
          return;
        }
        case "Link": {
          const marks = node.node.getChildren("LinkMark");
          // An inline link, `[text](address)`: the text is drawn as a link, and `[` and `](address)` go. Other forms
          // are left as written.
          const [open, close] = marks;
          if (marks.length >= 4 && open && close && doc.sliceString(close.to, close.to + 1) === "(") {
            out.push({ kind: "mark", from: open.to, to: close.from, cls: "cm-lp-link" });
            if (!active(node.from, node.to)) {
              hide(open.from, open.to);
              hide(close.from, node.to);
            }
          }
          return;
        }
        case "URL": {
          // An address on its own (a link's own is inside the Link, and is hidden with it).
          if (node.node.parent?.name !== "Link" && node.node.parent?.name !== "Image")
            out.push({ kind: "mark", from: node.from, to: node.to, cls: "cm-lp-link" });
          return;
        }
        case "ListMark": {
          const item = node.node.parent;
          const task = item?.getChild("Task");
          const line = doc.lineAt(node.from);
          const bullet = /^[-*+]$/.test(doc.sliceString(node.from, node.to));
          out.push({ kind: "line", at: line.from, cls: "cm-lp-li" });
          if (active(line.from, line.to)) return;
          if (task) hide(node.from, withSpace(node.to));
          else if (bullet) out.push({ kind: "bullet", from: node.from, to: node.to });
          else out.push({ kind: "mark", from: node.from, to: node.to, cls: "cm-lp-number" });
          return;
        }
        case "TaskMarker": {
          const line = doc.lineAt(node.from);
          const text = doc.sliceString(node.from, node.to);
          const checked = /x/i.test(text);
          // Done tasks are struck through, source or not.
          if (checked) out.push({ kind: "line", at: line.from, cls: "cm-lp-done" });
          if (!active(line.from, line.to)) out.push({ kind: "checkbox", from: node.from, to: node.to, checked });
          return;
        }
        case "QuoteMark": {
          const line = doc.lineAt(node.from);
          out.push({ kind: "line", at: line.from, cls: "cm-lp-quote" });
          if (!active(line.from, line.to)) hide(node.from, withSpace(node.to));
          return;
        }
        case "HorizontalRule": {
          const line = doc.lineAt(node.from);
          if (!active(line.from, line.to)) {
            out.push({ kind: "line", at: line.from, cls: "cm-lp-hr" });
            hide(node.from, node.to);
          }
          return;
        }
        case "FencedCode": {
          const source = mermaidSource(doc, node);
          if (source !== null && !active(node.from, node.to)) {
            out.push({ kind: "diagram", from: node.from, to: node.to, source });
            return false;
          }
          const shows = active(node.from, node.to);
          lineClass(
            node.from,
            node.to,
            (first, last) => `cm-lp-fence${first ? " cm-lp-fence-first" : ""}${last ? " cm-lp-fence-last" : ""}`,
          );
          if (!shows) {
            for (const m of node.node.getChildren("CodeMark")) hide(m.from, m.to);
            const info = node.node.getChild("CodeInfo");
            if (info) out.push({ kind: "mark", from: info.from, to: info.to, cls: "cm-lp-lang" });
          }
          return false;
        }
        case "InlineMath":
        case "BlockMath": {
          const block = name === "BlockMath";
          const text = doc.sliceString(node.from, node.to);
          const display = text.startsWith("$$");
          const d = display ? 2 : 1;
          const inner = text.length >= 2 * d && text.endsWith("$".repeat(d)) ? text.slice(d, -d).trim() : "";
          const closed = inner !== "";
          // A formula that runs over lines is drawn only as a block: a replacement over a line break is the state
          // field's to make.
          const oneLine = doc.lineAt(node.from).number === doc.lineAt(node.to).number;
          const drawn = closed && !active(node.from, node.to) && (block || oneLine);
          if (blocks === "only") {
            if (drawn) out.push({ kind: "math", from: node.from, to: node.to, tex: inner, display, block });
            return false;
          }
          if (drawn) out.push({ kind: "math", from: node.from, to: node.to, tex: inner, display, block });
          else if (block) lineClass(node.from, node.to, () => "cm-lp-math-src");
          else out.push({ kind: "mark", from: node.from, to: node.to, cls: "cm-lp-math-src" });
          return false;
        }
      }
      return undefined;
    },
  });
  return out;
}

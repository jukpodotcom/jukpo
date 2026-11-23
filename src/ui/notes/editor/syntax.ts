/**
 * The note's Markdown, as a syntax tree: CommonMark and GitHub's additions
 * (task lists, strikethrough, tables, autolinks) from CodeMirror's Markdown
 * language, fenced code parsed in its own language (each language is loaded on
 * first use, as its own chunk), and one extension of our own: maths.
 *
 * Maths is `$…$` inline, `$$…$$` inline or as a block of its own lines. It is
 * parsed here, into `InlineMath` and `BlockMath` nodes, rather than found by
 * a pattern over the text, so that a `$` inside code or an escape (`\$`) is never
 * maths. The rules are Pandoc's, which keep prices out of it: an opening `$` is
 * followed by something that is not a space, a closing one is preceded by
 * something that is not, and is not followed by a digit ("$5 and $6" is text).
 * A block that is not closed ends at the next blank line, so a stray `$$` does
 * not swallow the rest of the note while it is being typed.
 */
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import type { MarkdownConfig } from "@lezer/markdown";

const DOLLAR = 36;
const SPACE = new Set([32, 9, 10, 13]);
const isDigit = (c: number) => c >= 48 && c <= 57;

export const MathSyntax: MarkdownConfig = {
  defineNodes: [{ name: "InlineMath" }, { name: "BlockMath" }],
  parseInline: [
    {
      name: "InlineMath",
      before: "Emphasis",
      parse(cx, next, pos) {
        if (next !== DOLLAR) return -1;
        const double = cx.char(pos + 1) === DOLLAR;
        const open = pos + (double ? 2 : 1);
        // The opening is followed by something that is not a space.
        if (open >= cx.end || SPACE.has(cx.char(open)) || (!double && cx.char(open) === DOLLAR)) return -1;
        for (let at = open; at < cx.end; at++) {
          const c = cx.char(at);
          if (c === 92) {
            at++; // a backslash and what it escapes
            continue;
          }
          if (c !== DOLLAR) continue;
          if (double) {
            if (cx.char(at + 1) !== DOLLAR) continue;
            if (at === open || SPACE.has(cx.char(at - 1))) return -1;
            return cx.addElement(cx.elt("InlineMath", pos, at + 2));
          }
          if (SPACE.has(cx.char(at - 1))) return -1;
          if (at + 1 < cx.end && isDigit(cx.char(at + 1))) return -1;
          return cx.addElement(cx.elt("InlineMath", pos, at + 1));
        }
        return -1;
      },
    },
  ],
  parseBlock: [
    {
      name: "BlockMath",
      before: "FencedCode",
      parse(cx, line) {
        const first = line.text.slice(line.pos);
        if (!first.startsWith("$$")) return false;
        const from = cx.lineStart + line.pos;
        const same = first.indexOf("$$", 2);
        // `$$ x $$` on one line is a block of its own only if nothing else is on the line.
        if (same !== -1) {
          if (first.slice(same + 2).trim() !== "") return false;
          const to = cx.lineStart + line.text.length;
          cx.nextLine();
          cx.addElement(cx.elt("BlockMath", from, to));
          return true;
        }
        // Several lines, to the line that closes it; a blank line ends one that never is.
        let to = cx.lineStart + line.text.length;
        while (cx.nextLine()) {
          if (line.text.trim() === "") break;
          to = cx.lineStart + line.text.length;
          if (line.text.includes("$$")) {
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt("BlockMath", from, to));
        return true;
      },
    },
  ],
};

/** The Markdown language the editor uses: parser, GitHub's additions, maths, fenced code in its own language, and Markdown's own keys (Enter continues a list). */
export const markdownSupport = () => markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [MathSyntax] });
export { markdownLanguage };

/**
 * The editor's look, from the app's tokens (theme.css), so both themes and the
 * text size follow with no second palette: prose in the sans face, code in the
 * mono face, headings by weight, the live preview's classes (`cm-lp-*`), the
 * highlight of code in fences, the find panel, KaTeX's size.
 */
import { EditorView } from "@codemirror/view";
import { syntaxHighlighting } from "@codemirror/language";
import { classHighlighter } from "@lezer/highlight";

const theme = EditorView.theme({
  "&": { color: "var(--ink)", backgroundColor: "transparent", fontSize: "var(--text-body)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-sans)", lineHeight: "1.65", overflow: "visible" },
  ".cm-content": { padding: "2px 0", caretColor: "var(--ink)" },
  ".cm-line": { padding: "0" },
  ".cm-cursor": { borderLeftColor: "var(--ink)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--selection)" },
  ".cm-lp-h1": { fontSize: "1.45em", fontWeight: "600", lineHeight: "1.4", paddingTop: "0.3em" },
  ".cm-lp-h2": { fontSize: "1.25em", fontWeight: "600", lineHeight: "1.4", paddingTop: "0.25em" },
  ".cm-lp-h3": { fontSize: "1.1em", fontWeight: "600", paddingTop: "0.2em" },
  ".cm-lp-h4, .cm-lp-h5, .cm-lp-h6": { fontWeight: "600" },
  ".cm-lp-strong": { fontWeight: "700" },
  ".cm-lp-em": { fontStyle: "italic" },
  ".cm-lp-strike": { textDecoration: "line-through", color: "var(--soft)" },
  ".cm-lp-code": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.92em",
    backgroundColor: "var(--recessed)",
    border: "1px solid var(--line)",
    borderRadius: "4px",
    padding: "0 3px",
  },
  ".cm-lp-link": { color: "var(--sage-ink)", textDecoration: "underline", textUnderlineOffset: "2px" },
  ".cm-lp-li": {},
  ".cm-lp-bullet": { color: "var(--faint)", display: "inline-block", width: "1.1em" },
  ".cm-lp-number": { color: "var(--faint)" },
  ".cm-lp-checkbox": { margin: "0 6px 0 0", verticalAlign: "middle", accentColor: "var(--sage)", cursor: "pointer" },
  ".cm-lp-done": { color: "var(--soft)", textDecoration: "line-through" },
  ".cm-lp-quote": { borderLeft: "3px solid var(--line)", paddingLeft: "10px", color: "var(--soft)" },
  ".cm-lp-hr": { borderBottom: "1px solid var(--line)", height: "0.6em", lineHeight: "0.6em", marginBottom: "0.4em" },
  ".cm-lp-fence": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.92em",
    backgroundColor: "var(--recessed)",
    paddingLeft: "10px",
    paddingRight: "10px",
    borderLeft: "1px solid var(--line)",
    borderRight: "1px solid var(--line)",
  },
  ".cm-lp-fence-first": { borderTop: "1px solid var(--line)", borderRadius: "6px 6px 0 0", paddingTop: "2px" },
  ".cm-lp-fence-last": { borderBottom: "1px solid var(--line)", borderRadius: "0 0 6px 6px", paddingBottom: "2px" },
  ".cm-lp-lang": { color: "var(--faint)", fontSize: "0.85em" },
  ".cm-lp-math-src": { fontFamily: "var(--font-mono)", fontSize: "0.92em", color: "var(--soft)" },
  ".cm-lp-math": { display: "inline-block" },
  ".cm-lp-math-block": { display: "block", textAlign: "center", padding: "6px 0" },
  // No vertical margin on the widget itself (CodeMirror measures a block widget without it); the gap is padding, the
  // box is inside.
  ".cm-lp-diagram": { display: "block", padding: "4px 0", cursor: "pointer" },
  ".cm-lp-diagram-box": {
    maxHeight: "28rem",
    overflow: "auto",
    maxWidth: "100%",
    padding: "12px",
    backgroundColor: "var(--recessed)",
    border: "1px solid var(--line)",
    borderRadius: "8px",
  },
  ".cm-lp-diagram svg": { pointerEvents: "none", display: "block", margin: "0 auto", height: "auto", maxWidth: "100%" },
  ".cm-lp-diagram-source": {
    margin: "0",
    fontFamily: "var(--font-mono)",
    fontSize: "0.92em",
    whiteSpace: "pre-wrap",
    color: "var(--ink)",
  },
  ".cm-lp-diagram-word": { marginTop: "6px", fontSize: "var(--text-small)", color: "var(--faint)" },
  ".cm-lp-math .katex": { fontSize: "1.05em" },
  ".cm-panels": { backgroundColor: "var(--card)", color: "var(--ink)", borderColor: "var(--line)" },
  ".cm-panels-top": { borderBottom: "1px solid var(--line)" },
  ".cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "4px",
    padding: "6px 24px 6px 6px",
    fontSize: "var(--text-small)",
  },
  ".cm-search input, .cm-search button": {
    fontSize: "var(--text-small)",
    color: "var(--ink)",
    backgroundColor: "var(--input)",
    border: "1px solid var(--edge)",
    borderRadius: "6px",
    padding: "2px 6px",
  },
  ".cm-search button": { backgroundColor: "var(--card)", cursor: "pointer" },
  ".cm-search label": { color: "var(--soft)", fontSize: "var(--text-small)" },
  ".cm-search [name=close]": { color: "var(--faint)", border: "none", backgroundColor: "transparent" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in oklab, var(--amber) 30%, transparent)" },
  ".cm-searchMatch-selected": { backgroundColor: "color-mix(in oklab, var(--amber) 55%, transparent)" },
});

export const editorTheme = [theme, syntaxHighlighting(classHighlighter)];

/**
 * Syntax highlighting of a code block, with the notes editor's own language support and
 * token classes (`tok-*`, coloured in theme.css), fetched on first use as a chunk of its own.
 *
 * What a caller may rely on: `highlight` resolves with the code cut into runs, each with a
 * class or "", or with null when the language is not known or cannot be loaded (the code
 * stays plain). The runs, joined, are exactly the code.
 */
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightTree } from "@lezer/highlight";

export interface Run {
  readonly text: string;
  readonly cls: string;
}

/** Code longer than this is shown plain: a card is not a source file, and parsing is not free. */
const MAX_CODE = 6000;

export async function highlight(code: string, lang: string): Promise<Run[] | null> {
  if (lang === "" || code.length > MAX_CODE) return null;
  try {
    const found = LanguageDescription.matchLanguageName(languages, lang, true);
    if (!found) return null;
    const support = await found.load();
    const tree = support.language.parser.parse(code);
    const runs: Run[] = [];
    let at = 0;
    highlightTree(tree, classHighlighter, (from, to, cls) => {
      if (from > at) runs.push({ text: code.slice(at, from), cls: "" });
      runs.push({ text: code.slice(from, to), cls });
      at = to;
    });
    if (at < code.length) runs.push({ text: code.slice(at), cls: "" });
    return runs;
  } catch {
    return null;
  }
}

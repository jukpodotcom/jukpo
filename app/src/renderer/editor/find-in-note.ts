// Finds words in the open Note's body. Matches are drawn as decorations, which sit over the document without becoming
// part of it, so finding never changes a Note, syncs nothing, and leaves nothing to undo.
import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

/** Where one match starts and stops: offsets into a text, or positions in a body. */
export type Found = { from: number; to: number };

/** Where `words` occur in `text`, ignoring case, in order and never overlapping. */
export function findIn(text: string, words: string): Found[] {
  if (words === "") return [];
  // The `u` flag folds case one character at a time, so offsets in the text stay offsets in the match.
  const pattern = new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  return Array.from(text.matchAll(pattern), ({ index, 0: match }) => ({ from: index, to: index + match.length }));
}

// Each Block is searched as one run of text, so a match can cross from plain into bold words. Anything inline that
// is not text, such as an @name, stands in as characters no one types, so offsets into the run are positions too.
function findInBody(doc: Node, words: string): Found[] {
  const found: Found[] = [];
  doc.descendants((node, at) => {
    if (!node.isTextblock) return true;
    let text = "";
    node.forEach((child) => (text += child.text ?? "￼".repeat(child.nodeSize)));
    for (const { from, to } of findIn(text, words)) found.push({ from: at + 1 + from, to: at + 1 + to });
    return false;
  });
  return found;
}

type Finding = { words: string; current: number; found: Found[]; drawn: DecorationSet };

const key = new PluginKey<Finding>("findInNote");

function draw(doc: Node, words: string, current: number): Finding {
  const found = findInBody(doc, words);
  const marks = found.map(({ from, to }, index) =>
    Decoration.inline(from, to, { class: index === current ? "found current" : "found" }),
  );
  return { words, current, found, drawn: DecorationSet.create(doc, marks) };
}

/** Marks what `showFound` asks for in the body, following the body as it changes. */
export const FindInNote = Extension.create({
  name: "findInNote",
  addProseMirrorPlugins() {
    return [
      new Plugin<Finding>({
        key,
        state: {
          init: (_, { doc }) => draw(doc, "", -1),
          apply: (transaction, finding) => {
            const asked: Pick<Finding, "words" | "current"> | undefined = transaction.getMeta(key);
            if (asked && (asked.words !== finding.words || asked.current !== finding.current)) {
              return draw(transaction.doc, asked.words, asked.current);
            }
            return transaction.docChanged ? draw(transaction.doc, finding.words, finding.current) : finding;
          },
        },
        props: { decorations: (state) => key.getState(state)?.drawn },
      }),
    ];
  },
});

/** Marks every match of `words` in the body, and the one at `current` in `foundIn` more strongly; "" marks none. */
export function showFound(view: EditorView, words: string, current: number): void {
  view.dispatch(view.state.tr.setMeta(key, { words, current }));
}

/** Where the words `showFound` last asked for are in the body, in order. */
export function foundIn(state: EditorState): Found[] {
  return key.getState(state)?.found ?? [];
}

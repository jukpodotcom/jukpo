// Finds words in the open Note's body. Matches are drawn as decorations, which sit over the document without becoming
// part of it, so finding never changes a Note, syncs nothing, and leaves nothing to undo.
import { Extension, getTextSerializersFromSchema, type TextSerializer } from "@tiptap/core";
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

type TextSerializers = Readonly<Record<string, TextSerializer>>;

// Each Block is searched as one run of text, so a match can cross from plain into bold words. Anything inline that
// is not text, such as a Note link, stands in as characters no one types, so offsets into the run are positions too;
// it matches whole when the text it shows, such as the linked Note's title, holds the words.
function findInBody(doc: Node, words: string, serializers: TextSerializers): Found[] {
  const found: Found[] = [];
  if (words === "") return found;
  doc.descendants((node, at) => {
    if (!node.isTextblock) return true;
    const start = at + 1;
    const inBlock: Found[] = [];
    let text = "";
    node.forEach((child, offset, index) => {
      if (child.isText) {
        text += child.text ?? "";
        return;
      }
      text += "￼".repeat(child.nodeSize);
      const range = { from: start + offset, to: start + offset + child.nodeSize };
      const shown = serializers[child.type.name]?.({ node: child, pos: range.from, parent: node, index, range });
      if (shown !== undefined && findIn(shown, words).length > 0) inBlock.push(range);
    });
    for (const { from, to } of findIn(text, words)) inBlock.push({ from: start + from, to: start + to });
    found.push(...inBlock.toSorted((a, b) => a.from - b.from));
    return false;
  });
  return found;
}

type Finding = { words: string; current: number; found: Found[]; drawn: DecorationSet };

// What a transaction asks of the finding: new words or a new current match, or the same ones found afresh.
type Asked = Pick<Finding, "words" | "current"> | "again";

const key = new PluginKey<Finding>("findInNote");

function draw(doc: Node, words: string, current: number, serializers: TextSerializers): Finding {
  const found = findInBody(doc, words, serializers);
  const marks = found.map(({ from, to }, index) =>
    Decoration.inline(from, to, { class: index === current ? "found current" : "found" }),
  );
  return { words, current, found, drawn: DecorationSet.create(doc, marks) };
}

/** Marks what `showFound` asks for in the body, following the body as it changes. */
export const FindInNote = Extension.create({
  name: "findInNote",
  addProseMirrorPlugins() {
    const serializers = getTextSerializersFromSchema(this.editor.schema);
    return [
      new Plugin<Finding>({
        key,
        state: {
          init: (_, { doc }) => draw(doc, "", -1, serializers),
          apply: (transaction, finding) => {
            const asked: Asked | undefined = transaction.getMeta(key);
            if (asked === "again") return draw(transaction.doc, finding.words, finding.current, serializers);
            if (asked && (asked.words !== finding.words || asked.current !== finding.current)) {
              return draw(transaction.doc, asked.words, asked.current, serializers);
            }
            if (!transaction.docChanged) return finding;
            return draw(transaction.doc, finding.words, finding.current, serializers);
          },
        },
        props: { decorations: (state) => key.getState(state)?.drawn },
      }),
    ];
  },
});

/** Marks every match of `words` in the body, and the one at `current` in `foundIn` more strongly; "" marks none. */
export function showFound(view: EditorView, words: string, current: number): void {
  const asked: Asked = { words, current };
  view.dispatch(view.state.tr.setMeta(key, asked));
}

/** Finds the same words again, for when what the body shows changed without an edit, such as a linked Note's title. */
export function findAgain(view: EditorView): void {
  const asked: Asked = "again";
  view.dispatch(view.state.tr.setMeta(key, asked));
}

/** Where the words `showFound` last asked for are in the body, in order. */
export function foundIn(state: EditorState): Found[] {
  return key.getState(state)?.found ?? [];
}

/**
 * The editor/ folder is the notes' CodeMirror editor: this module, the live
 * preview as plain data (plan.ts, tested without a DOM), turned into decorations
 * (decorations.ts), maths added to the parser (syntax.ts), its keys (commands.ts)
 * and its look (theme.ts).
 *
 * The note editor: CodeMirror 6 over the note's Markdown with the live
 * preview (marks hidden except on the active line; maths drawn in place). It
 * is its own chunk, loaded when the first card opens, and holds nothing the
 * panel needs: the note's text is `value`, every change is `onChange`.
 *
 * `value` changing from outside (a card taking the other device's text) replaces
 * the document without calling `onChange`; the editor's own changes do not loop
 * back. Undo and redo, find in note (Ctrl/Cmd+F), Markdown's list keys and
 * Ctrl/Cmd+B, I, E and Enter (tick a task) are bound; Tab is left alone, so the
 * keyboard can always leave the editor. A note with Windows line ends keeps them,
 * and text arriving from outside is not an undo step (so undo never reverts to,
 * or writes back, what the learner did not type; after "Take theirs", undo does
 * not bring the learner's old text back: it was theirs to give up).
 *
 * `api` lets the page put a block in where the learner's cursor was (a passage
 * quoted from the lesson): where it last was, if the note has had the cursor,
 * else at the end; the editor then has the focus.
 */
import { closeBrackets } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { type Extension, Annotation, EditorState, Transaction } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { useEffect, useRef } from "react";
import { insertBlock, noteKeymap } from "./commands";
import { livePreview } from "./decorations";
import { markdownSupport } from "./syntax";
import { editorTheme } from "./theme";

const external = Annotation.define<boolean>();

/** What the page may do to the editor beyond its text. */
export interface EditorApi {
  /**
   * Puts `block` in on lines of its own where the cursor is (or at the end, if it has not been in this note), and
   * focuses.
   */
  insert(block: string): void;
  /** Puts the cursor at the end of the note, ready to go on writing. */
  focusEnd(): void;
}

export interface EditorProps {
  /** Given the editor's API once it is made, and null when it goes. */
  onApi?(api: EditorApi | null): void;
  value: string;
  label: string;
  onChange(text: string): void;
  /** Called when the editor loses the focus: a good moment to save. */
  onBlur?(): void;
  /** The cursor is in the editor (the learner clicked or tabbed in). */
  onFocus?(): void;
  autoFocus?: boolean;
}

export default function Editor({ value, label, onChange, onBlur, onFocus, autoFocus, onApi }: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onBlur, onFocus, onApi });
  // Where the cursor was, once it has been in the note (CodeMirror keeps the selection when it loses the focus).
  const visited = useRef(autoFocus === true);
  useEffect(() => {
    handlers.current = { onChange, onBlur, onFocus, onApi };
  });

  useEffect(() => {
    const extensions: Extension[] = [
      // A note keeps the line ends it came with: CodeMirror would otherwise write every line back with "\n".
      ...(value.includes("\r\n") ? [EditorState.lineSeparator.of("\r\n")] : []),
      history(),
      drawSelection(),
      closeBrackets(),
      search({ top: true }),
      highlightSelectionMatches(),
      EditorState.phrases.of({ Find: "Find in note", Replace: "Replace with" }),
      markdownSupport(),
      livePreview,
      editorTheme,
      EditorView.lineWrapping,
      placeholder("Write in your own words…"),
      EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true", "data-testid": "note-text" }),
      keymap.of([...noteKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(external)))
          handlers.current.onChange(u.state.sliceDoc());
      }),
      EditorView.domEventObservers({
        blur: () => handlers.current.onBlur?.(),
        focus: () => handlers.current.onFocus?.(),
      }),
    ];
    const parent = host.current;
    if (parent === null) return;
    const v = new EditorView({ parent, state: EditorState.create({ doc: value, extensions }) });
    view.current = v;
    if (autoFocus) v.focus();
    const onIn = () => (visited.current = true);
    v.contentDOM.addEventListener("focus", onIn);
    handlers.current.onApi?.({
      insert(block) {
        insertBlock(v, block, visited.current ? v.state.selection.main.head : null);
        v.focus();
      },
      focusEnd() {
        v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true });
        v.focus();
      },
    });
    return () => {
      v.contentDOM.removeEventListener("focus", onIn);
      handlers.current.onApi?.(null);
      v.destroy();
      view.current = null;
    };
    // The editor is made once per card opening; `value` is its start, and later values arrive by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.sliceDoc() !== value)
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: value },
        annotations: [external.of(true), Transaction.addToHistory.of(false)],
      });
  }, [value]);

  return <div ref={host} data-testid="note-editor" />;
}

/**
 * The note editor: CodeMirror 6 over the note's Markdown with the live
 * preview (marks hidden except on the active line; maths drawn in place). It
 * is its own chunk, loaded when the first card opens, and holds nothing the
 * panel needs: the note's text is `value`, every change is `onChange`.
 *
 * `value` changing from outside (a card taking the other device's text) replaces
 * the document without calling `onChange`; the editor's own changes do not loop
 * back. Undo and redo, find in note (Ctrl/Cmd+F), Markdown's list keys and
 * Ctrl/Cmd+B, I, E and Enter (tick a task) are bound; Tab is left alone, so the
 * keyboard can always leave the editor.
 */
import { closeBrackets } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { type Extension, Annotation, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { useEffect, useRef } from "react";
import { noteKeymap } from "./commands";
import { livePreview } from "./decorations";
import { markdownSupport } from "./syntax";
import { editorTheme } from "./theme";

const external = Annotation.define<boolean>();

export interface EditorProps {
  value: string;
  label: string;
  onChange(text: string): void;
  /** Called when the editor loses the focus: a good moment to save. */
  onBlur?(): void;
  autoFocus?: boolean;
}

export default function Editor({ value, label, onChange, onBlur, autoFocus }: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onBlur });
  useEffect(() => {
    handlers.current = { onChange, onBlur };
  });

  useEffect(() => {
    const extensions: Extension[] = [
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
      EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true" }),
      keymap.of([...noteKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(external))) handlers.current.onChange(u.state.doc.toString());
      }),
      EditorView.domEventObservers({ blur: () => handlers.current.onBlur?.() }),
    ];
    const v = new EditorView({ parent: host.current!, state: EditorState.create({ doc: value, extensions }) });
    view.current = v;
    if (autoFocus) v.focus();
    return () => {
      v.destroy();
      view.current = null;
    };
    // The editor is made once per card opening; `value` is its start, and later values arrive by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, annotations: external.of(true) });
  }, [value]);

  return <div ref={host} data-testid="note-editor" />;
}

/**
 * A code box: CodeMirror 6 with the language's highlighting, indentation that
 * follows the language, brackets that close, undo and redo, and a monospace
 * face from the app's tokens (both themes follow). It is its own chunk (the
 * notes editor's CodeMirror, and each language, load on first use), and holds
 * nothing the question needs: the code is `value`, every change is `onChange`.
 *
 * Keyboard: Tab indents (a selection, or the cursor's line), Shift+Tab takes an
 * indent away, and the keyboard is never trapped: Esc and then Tab moves on
 * to the next control (Esc and then Shift+Tab, the one before). Ctrl/Cmd+Enter
 * is the question's Submit. The box says all this in a line under it, and its
 * accessible name is `label`.
 *
 * `value` changing from outside replaces the document without calling `onChange`. The code is never run, and is never
 * shown as anything but text. More than `maxLength` characters is not taken: a paste is cut to the room left, never the
 * code already there (`keepWithin`). Its name, description and `disabled` follow the props.
 */
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, insertTab } from "@codemirror/commands";
import {
  bracketMatching,
  indentOnInput,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Annotation, Compartment, EditorState, Transaction } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder, type Command } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import { useAsync } from "../../app/useAsync";
import { keepWithin } from "./limit";

const external = Annotation.define<boolean>();

const theme = EditorView.theme({
  "&": {
    color: "var(--ink)",
    backgroundColor: "var(--input)",
    fontSize: "var(--text-body)",
    border: "1px solid var(--edge)",
    borderRadius: "var(--radius-control, 8px)",
  },
  "&.cm-focused": { outline: "none", borderColor: "var(--ring)" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.55",
    minHeight: "9.5rem",
    maxHeight: "24rem",
    overflow: "auto",
  },
  ".cm-content": { padding: "8px 0", caretColor: "var(--ink)" },
  ".cm-line": { padding: "0 10px" },
  ".cm-cursor": { borderLeftColor: "var(--ink)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--selection)" },
  ".cm-matchingBracket": { backgroundColor: "var(--selection)", outline: "none" },
  ".cm-placeholder": { color: "var(--faint)" },
});

export interface CodeEditorProps {
  value: string;
  /** The language's name ("python", "sql"); one that is not known leaves the code plain. */
  language: string;
  /** The box's accessible name. */
  label: string;
  onChange(code: string): void;
  /** Ctrl/Cmd+Enter. */
  onSubmit?(): void;
  maxLength: number;
  /** The id of the line that says how to leave the box; read after the name. */
  describedBy?: string;
  disabled?: boolean;
}

/** The box's accessible name and description, and whether it takes input: one compartment, so they can change. */
const propsOf = (label: string, describedBy: string | undefined, disabled: boolean | undefined) => [
  EditorView.contentAttributes.of({
    "aria-label": label,
    "aria-multiline": "true",
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    spellcheck: "false",
    autocapitalize: "off",
    autocorrect: "off",
  }),
  EditorView.editable.of(!disabled),
];

export default function CodeEditor({
  value,
  language,
  label,
  onChange,
  onSubmit,
  maxLength,
  describedBy,
  disabled,
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());
  const props = useRef(new Compartment());
  const handlers = useRef({ onChange, onSubmit });
  useEffect(() => {
    handlers.current = { onChange, onSubmit };
  });

  useEffect(() => {
    const parent = host.current;
    if (parent === null) return;
    // Esc says "the next Tab is the learner's, not the editor's"; any other key, or leaving, takes it back.
    let escaped = false;
    const leaving =
      (indent: Command): Command =>
      (v) => {
        if (escaped) {
          escaped = false;
          return false;
        }
        return indent(v);
      };
    const tab: Command = (v) => (v.state.selection.ranges.some((r) => !r.empty) ? indentMore(v) : insertTab(v));
    const v = new EditorView({
      parent,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          indentUnit.of("    "),
          EditorState.tabSize.of(4),
          lang.current.of([]),
          syntaxHighlighting(classHighlighter),
          theme,
          placeholder("Write your code here…"),
          props.current.of(propsOf(label, describedBy, disabled)),
          keepWithin(maxLength),
          keymap.of([
            { key: "Escape", run: () => ((escaped = true), true) },
            { key: "Tab", run: leaving(tab), shift: leaving(indentLess) },
            { key: "Mod-Enter", run: () => (handlers.current.onSubmit ? (handlers.current.onSubmit(), true) : false) },
            ...closeBracketsKeymap,
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((t) => t.annotation(external)))
              handlers.current.onChange(u.state.sliceDoc());
          }),
          EditorView.domEventObservers({
            blur: () => {
              escaped = false;
            },
            keydown: (e) => {
              if (e.key !== "Escape" && e.key !== "Tab" && e.key !== "Shift") escaped = false;
            },
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // The editor is made once; `value` is its start, and later values arrive by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The name, the description and whether it takes input can change while the box is up.
  useEffect(() => {
    view.current?.dispatch({ effects: props.current.reconfigure(propsOf(label, describedBy, disabled)) });
  }, [label, describedBy, disabled]);

  // The language is loaded as its own chunk; until it is, the code is plain (never the last language's), and a language
  // that is not known stays plain.
  const [support] = useAsync(
    () => LanguageDescription.matchLanguageName(languages, language, true)?.load() ?? Promise.resolve(null),
    [],
    { key: language },
  );
  useEffect(() => {
    view.current?.dispatch({ effects: lang.current.reconfigure(support ?? []) });
  }, [support]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.sliceDoc() !== value)
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: value },
        annotations: [external.of(true), Transaction.addToHistory.of(false)],
      });
  }, [value]);

  return <div ref={host} data-testid="code-editor" />;
}

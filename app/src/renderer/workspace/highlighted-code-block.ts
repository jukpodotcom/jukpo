// Code block node that highlights its text with lowlight, opens from any fence language (```c++, ~~~c#), and lets the
// writer change the language from a picker in its corner. Hides alias resolution and the node view's DOM upkeep.
import { textblockTypeInputRule, type NodeViewRendererProps } from "@tiptap/core";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { common, createLowlight } from "lowlight";

const lowlight = createLowlight(common);
const languageIds = lowlight.listLanguages();
const aliasIds = new Map<string, string | undefined>();

export const HighlightedCodeBlock = CodeBlockLowlight.extend({
  addInputRules() {
    return [/^```([\w+#.-]+)?[\s\n]$/, /^~~~([\w+#.-]+)?[\s\n]$/].map((find) =>
      textblockTypeInputRule({ find, type: this.type, getAttributes: (match) => ({ language: match[1] }) }),
    );
  },

  addNodeView() {
    const classPrefix = this.options.languageClassPrefix ?? "";
    return (props) => languagePickerView(props, classPrefix);
  },
}).configure({ lowlight });

function languagePickerView({ node, editor, getPos }: NodeViewRendererProps, classPrefix: string): NodeView {
  const dom = document.createElement("div");
  dom.className = "code-block-wrap";
  const picker = document.createElement("select");
  picker.className = "code-lang";
  picker.contentEditable = "false";
  picker.setAttribute("aria-label", "Code language");
  // A block without a language is highlighted by guessing, which only Plain text turns off.
  picker.append(
    new Option("Auto-detect", ""),
    ...languageIds.map((id) => new Option(id === "plaintext" ? "Plain text" : id, id)),
  );
  // Shows a language the highlighter does not know, so the picker never claims the block auto-detects.
  const unknownLanguage = new Option();
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  pre.append(code);
  dom.append(picker, pre);

  let shown = node;
  const show = (): void => {
    const language = languageOf(shown);
    const id = language === "" ? "" : languageIdOf(language);
    if (id === undefined) {
      unknownLanguage.value = language;
      unknownLanguage.text = language;
      picker.append(unknownLanguage);
    } else {
      unknownLanguage.remove();
    }
    picker.value = id ?? language;
    code.className = language === "" ? "" : `${classPrefix}${language}`;
  };
  const showEditable = (): void => {
    picker.disabled = !editor.isEditable;
  };
  show();
  showEditable();
  editor.on("update", showEditable);

  picker.addEventListener("change", () => {
    const position = getPos();
    if (!editor.isEditable || position === undefined) return;
    const language = picker.value === "" ? null : picker.value;
    // Replaces the whole node rather than one attribute, which the highlighter would not notice unless selected.
    editor.view.dispatch(editor.state.tr.setNodeMarkup(position, undefined, { ...shown.attrs, language }));
  });

  return {
    dom,
    contentDOM: code,
    update(updated) {
      if (updated.type !== shown.type) return false;
      shown = updated;
      show();
      return true;
    },
    stopEvent: (event) => event.target instanceof Node && picker.contains(event.target),
    ignoreMutation: (mutation) => mutation.type !== "selection" && picker.contains(mutation.target),
    destroy() {
      editor.off("update", showEditable);
    },
  };
}

function languageOf(node: ProseMirrorNode): string {
  const language: unknown = node.attrs.language;
  return typeof language === "string" ? language : "";
}

// Lowlight resolves aliases such as c++ but cannot name the language they belong to, so each grammar is asked alone.
function languageIdOf(language: string): string | undefined {
  if (languageIds.includes(language)) return language;
  if (!aliasIds.has(language)) {
    const owner = lowlight.registered(language)
      ? languageIds.find((id) => {
          const grammar = common[id];
          return grammar !== undefined && createLowlight({ [id]: grammar }).registered(language);
        })
      : undefined;
    aliasIds.set(language, owner);
  }
  return aliasIds.get(language);
}

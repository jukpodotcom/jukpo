// Code block node that highlights its text with lowlight, opens from any fence language (```c++, ~~~c#), and lets the
// writer change the language from a picker in its corner. A ```mermaid block also draws its diagram below its source,
// and a Reader sees only the diagram. Hides alias resolution and the node view's DOM upkeep.
import { textblockTypeInputRule, type NodeViewRendererProps } from "@tiptap/core";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { common, createLowlight } from "lowlight";
import { mermaidPreview, type MermaidPreview } from "../editor/mermaid-preview";

const lowlight = createLowlight(common);
const languageIds = lowlight.listLanguages().filter((id) => id !== "python-repl");
const aliasIds = new Map<string, string | undefined>();
// Mermaid is no grammar lowlight knows, but the language a code block names to be drawn as a diagram.
const mermaid = "mermaid";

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

  const header = document.createElement("div");
  header.className = "code-block-header";
  header.contentEditable = "false";

  const pickerWrap = document.createElement("div");
  pickerWrap.className = "code-lang-wrap";

  const picker = document.createElement("select");
  picker.className = "code-lang";
  picker.setAttribute("aria-label", "Code language");
  picker.append(
    new Option("Auto-detect", ""),
    new Option("Mermaid", mermaid),
    ...languageIds.map((id) => new Option(id === "plaintext" ? "Plain text" : id, id)),
  );
  const unknownLanguage = new Option();

  const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  chevron.setAttribute("class", "code-lang-chevron");
  chevron.setAttribute("viewBox", "0 0 16 16");
  chevron.setAttribute("fill", "none");
  chevron.setAttribute("aria-hidden", "true");
  const chevronPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  chevronPath.setAttribute("d", "M4.5 6.5L8 10l3.5-3.5");
  chevronPath.setAttribute("stroke", "currentColor");
  chevronPath.setAttribute("stroke-width", "1.4");
  chevronPath.setAttribute("stroke-linecap", "round");
  chevronPath.setAttribute("stroke-linejoin", "round");
  chevron.append(chevronPath);
  pickerWrap.append(picker, chevron);

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "code-copy";
  copyBtn.setAttribute("aria-label", "Copy code");

  const copyLabel = document.createElement("span");
  copyLabel.textContent = "Copy";
  copyBtn.append(createCopyIcon(false), copyLabel);

  header.append(pickerWrap, copyBtn);

  const pre = document.createElement("pre");
  const code = document.createElement("code");
  pre.append(code);
  dom.append(header, pre);

  let shown = node;
  let copiedTimer: number | undefined;
  let diagram: MermaidPreview | undefined;
  // The header and the diagram are the view's own; ProseMirror reads and handles only the source.
  const ownPart = (target: Node): boolean => header.contains(target) || (diagram?.element.contains(target) ?? false);
  const showDiagram = (language: string): void => {
    if (language !== mermaid) {
      diagram?.destroy();
      diagram?.element.remove();
      diagram = undefined;
      return;
    }
    if (diagram === undefined) {
      diagram = mermaidPreview();
      dom.append(diagram.element);
    }
    diagram.show(shown.textContent);
  };
  const show = (): void => {
    const language = languageOf(shown);
    const id = language === "" || language === mermaid ? language : languageIdOf(language);
    if (id === undefined) {
      unknownLanguage.value = language;
      unknownLanguage.text = language;
      picker.append(unknownLanguage);
    } else {
      unknownLanguage.remove();
    }
    picker.value = id ?? language;
    code.className = language === "" ? "" : `${classPrefix}${language}`;
    showDiagram(language);
  };
  const showEditable = (): void => {
    picker.disabled = !editor.isEditable;
    chevron.style.display = editor.isEditable ? "" : "none";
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

  copyBtn.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });

  copyBtn.addEventListener("click", () => {
    const clipboard = navigator.clipboard;
    if (typeof clipboard?.writeText !== "function") return;
    void clipboard
      .writeText(shown.textContent)
      .then(() => {
        copyBtn.classList.add("copied");
        copyBtn.replaceChildren(createCopyIcon(true), copyLabel);
        copyLabel.textContent = "Copied";
        if (copiedTimer !== undefined) window.clearTimeout(copiedTimer);
        copiedTimer = window.setTimeout(() => {
          copyBtn.classList.remove("copied");
          copyBtn.replaceChildren(createCopyIcon(false), copyLabel);
          copyLabel.textContent = "Copy";
          copiedTimer = undefined;
        }, 1600);
      })
      .catch(() => undefined);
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
    stopEvent: (event) => event.target instanceof Node && ownPart(event.target),
    ignoreMutation: (mutation) =>
      mutation.type !== "selection" &&
      (ownPart(mutation.target) || (mutation.type === "childList" && mutation.target === dom)),
    destroy() {
      editor.off("update", showEditable);
      diagram?.destroy();
      if (copiedTimer !== undefined) window.clearTimeout(copiedTimer);
    },
  };
}

function createCopyIcon(checked: boolean): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  if (checked) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M3.5 8.5l3 3 6-7");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.6");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
  } else {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", "5");
    rect.setAttribute("y", "4.5");
    rect.setAttribute("width", "7.5");
    rect.setAttribute("height", "9");
    rect.setAttribute("rx", "1.5");
    rect.setAttribute("stroke", "currentColor");
    rect.setAttribute("stroke-width", "1.35");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M3.5 11V3.5A1.5 1.5 0 0 1 5 2h5.5");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.35");
    path.setAttribute("stroke-linecap", "round");
    svg.append(rect, path);
  }
  return svg;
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

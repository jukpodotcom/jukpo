// Code block node that highlights its text with lowlight, opens from any fence language (```c++, ~~~c#), and lets the
// writer change the language from a picker in its corner. A ```mermaid block draws its diagram below its source, and a
// ```query block draws live Space search results below its source; a Reader sees only the rendered output. Hides alias
// resolution and the node view's DOM upkeep.
import { textblockTypeInputRule, type NodeViewRendererProps } from "@tiptap/core";
import { CodeBlockLowlight, type CodeBlockLowlightOptions } from "@tiptap/extension-code-block-lowlight";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { common, createLowlight } from "lowlight";
import { basePreview, type BasePreview, type BasePreviewOptions } from "../editor/base-preview";
import { mermaidPreview, type MermaidPreview } from "../editor/mermaid-preview";
import { queryPreview, type QueryOptions, type QueryPreview } from "../editor/query-preview";

const lowlight = createLowlight(common);
const languageIds = lowlight.listLanguages().filter((id) => id !== "python-repl");
const aliasIds = new Map<string, string | undefined>();
// Mermaid, query, and base are not lowlight grammars; they render live output below their source.
const mermaid = "mermaid";
const query = "query";
const base = "base";

export const HighlightedCodeBlock = CodeBlockLowlight.extend<
  CodeBlockLowlightOptions & { query?: QueryOptions; base?: BasePreviewOptions }
>({
  addOptions() {
    return {
      ...this.parent?.(),
      lowlight,
      languageClassPrefix: "language-",
      exitOnTripleEnter: true,
      exitOnArrowDown: true,
      exitOnArrowUp: false,
      defaultLanguage: null,
      enableTabIndentation: false,
      tabSize: 4,
      HTMLAttributes: {},
      query: undefined,
      base: undefined,
    };
  },

  addInputRules() {
    return [/^```([\w+#.-]+)?[\s\n]$/, /^~~~([\w+#.-]+)?[\s\n]$/].map((find) =>
      textblockTypeInputRule({ find, type: this.type, getAttributes: (match) => ({ language: match[1] }) }),
    );
  },

  addNodeView() {
    const classPrefix = this.options.languageClassPrefix ?? "";
    const queryOptions = this.options.query;
    const baseOptions = this.options.base;
    return (props) => languagePickerView(props, classPrefix, queryOptions, baseOptions);
  },
}).configure({ lowlight });

function languagePickerView(
  { node, editor, getPos }: NodeViewRendererProps,
  classPrefix: string,
  queryOptions: QueryOptions | undefined,
  baseOptions: BasePreviewOptions | undefined,
): NodeView {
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
    new Option("Base", base),
    new Option("Mermaid", mermaid),
    new Option("Query", query),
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
  let queryView: QueryPreview | undefined;
  let baseView: BasePreview | undefined;
  // The header and live previews are the view's own; ProseMirror reads and handles only the source.
  const ownPart = (target: Node): boolean =>
    header.contains(target) ||
    (diagram?.element.contains(target) ?? false) ||
    (queryView?.element.contains(target) ?? false) ||
    (baseView?.element.contains(target) ?? false);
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
  const showQuery = (language: string): void => {
    if (language !== query || queryOptions === undefined) {
      queryView?.destroy();
      queryView?.element.remove();
      queryView = undefined;
      return;
    }
    if (queryView === undefined) {
      queryView = queryPreview(queryOptions);
      dom.append(queryView.element);
    }
    queryView.show(shown.textContent);
  };
  const showBase = (language: string): void => {
    if (language !== base || baseOptions === undefined) {
      baseView?.destroy();
      baseView?.element.remove();
      baseView = undefined;
      return;
    }
    if (baseView === undefined) {
      baseView = basePreview({
        ...baseOptions,
        onSaveYaml: (nextYaml) => {
          const position = getPos();
          if (!editor.isEditable || position === undefined) return;
          const from = position + 1;
          const to = position + shown.nodeSize - 1;
          const textNode = nextYaml === "" ? null : editor.state.schema.text(nextYaml);
          const tr =
            textNode === null ? editor.state.tr.delete(from, to) : editor.state.tr.replaceWith(from, to, textNode);
          editor.view.dispatch(tr);
        },
      });
      dom.append(baseView.element);
    }
    baseView.show(shown.textContent);
  };
  const show = (): void => {
    const language = languageOf(shown);
    const id =
      language === "" || language === mermaid || language === query || language === base
        ? language
        : languageIdOf(language);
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
    showQuery(language);
    showBase(language);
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
      queryView?.destroy();
      baseView?.destroy();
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

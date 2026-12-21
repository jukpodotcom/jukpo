// @vitest-environment jsdom
import type { Editor, JSONContent } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { describe, expect, it, vi } from "vitest";
import { noteEditor, typeText } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const inlineMath = (latex: string): JSONContent => ({ type: "mathInline", attrs: { latex } });
const mathBlock = (latex: string): JSONContent => ({ type: "mathBlock", attrs: { latex } });
const line = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const words = (text: string): JSONContent => ({ type: "text", text });

function only<T extends Element>(editor: Editor, selector: string, type: new () => T): T {
  const found = editor.view.dom.querySelectorAll(selector);
  expect(found).toHaveLength(1);
  const [element] = found;
  if (!(element instanceof type)) throw new Error(`${selector} is not a ${type.name}.`);
  return element;
}

function typedLine(text: string): Editor {
  const { editor } = noteEditor([{ type: "paragraph" }]);
  editor.commands.setTextSelection(1);
  typeText(editor, text);
  return editor;
}

describe("inline math", () => {
  it('becomes math from "$...$" typed in a line, drawn as MathML', () => {
    const editor = typedLine("Area $\\pi r^2$ here");
    expect(editor.getJSON().content?.[0]?.content).toEqual([words("Area "), inlineMath("\\pi r^2"), words(" here")]);
    const shown = only(editor, ".math-inline .math-shown", HTMLElement);
    expect(shown.querySelector("math")).not.toBeNull();
    expect(shown.querySelector("annotation")?.textContent).toBe("\\pi r^2");
    expect(editor.view.dom.querySelector("[style]")).toBeNull();
  });

  it("leaves prices, spaced dollars, and a pair of dollars as words", () => {
    for (const typed of ["It costs $5 and $10", "Pay $ 5 $ now", "Two $$ signs", "$ x$"]) {
      const editor = typedLine(typed);
      expect(editor.getJSON().content?.[0]?.content, typed).toEqual([words(typed)]);
    }
  });

  it("never becomes math inside code", () => {
    const { editor } = noteEditor([{ type: "codeBlock", content: [words("let ")] }]);
    editor.commands.setTextSelection(5);
    typeText(editor, "$x$");
    expect(editor.state.doc.firstChild?.textContent).toBe("let $x$");
  });

  it("shows LaTeX KaTeX cannot read as its source, marked as an error, with no inline style", () => {
    const { editor } = noteEditor([line(inlineMath("\\frac{"))]);
    const shown = only(editor, ".math-inline .math-shown", HTMLElement);
    expect(shown.classList.contains("math-error")).toBe(true);
    expect(shown.textContent).toBe("\\frac{");
    expect(shown.title).toMatch(/KaTeX parse error/);
    expect(editor.view.dom.querySelector("[style]")).toBeNull();
  });

  it("opens its LaTeX in a popover to edit, and shows the change at once", () => {
    const { editor } = noteEditor([line(words("a "), inlineMath("x"), words(" b"))]);
    only(editor, ".math-inline .math-shown", HTMLElement).click();
    const popover = only(editor, ".math-popover", HTMLElement);
    const source = only(editor, ".math-popover .math-source", HTMLTextAreaElement);
    expect(popover.hidden).toBe(false);
    expect(source.value).toBe("x");
    expect(document.activeElement).toBe(source);

    source.value = "x^2";
    source.dispatchEvent(new Event("input"));
    expect(editor.state.doc.firstChild?.child(1).attrs.latex).toBe("x^2");
    expect(popover.querySelector(".math-preview annotation")?.textContent).toBe("x^2");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(popover.hidden).toBe(true);
    const { selection } = editor.state;
    expect(selection instanceof NodeSelection && selection.node.type.name).toBe("mathInline");
  });

  it("closes its popover on a press outside it", () => {
    const { editor } = noteEditor([line(inlineMath("x"))]);
    only(editor, ".math-inline .math-shown", HTMLElement).click();
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(only(editor, ".math-popover", HTMLElement).hidden).toBe(true);
  });

  it("copies as Obsidian writes it", () => {
    const { editor } = noteEditor([line(words("so "), inlineMath("e^{i\\pi}"))]);
    expect(editor.getText()).toBe("so $e^{i\\pi}$");
  });

  it("opens no popover for a Reader", () => {
    const { editor } = noteEditor([line(inlineMath("x"))]);
    editor.setEditable(false);
    only(editor, ".math-inline .math-shown", HTMLElement).click();
    expect(only(editor, ".math-popover", HTMLElement).hidden).toBe(true);
  });
});

describe("math Block", () => {
  it('opens from "$$ " at the start of a line', () => {
    const editor = typedLine("$$ ");
    expect(editor.state.doc.firstChild?.type.name).toBe("mathBlock");
    expect(only(editor, ".math-block .math-shown", HTMLElement).textContent).toBe("Add equation…");
  });

  it("comes from the slash menu", async () => {
    const { editor, menu } = noteEditor([{ type: "paragraph" }]);
    editor.commands.setTextSelection(1);
    typeText(editor, "/latex");
    await vi.waitFor(() => expect(menu()?.labels).toEqual(["Math block"]));
    menu()?.pick("Math block");
    expect(editor.state.doc.firstChild?.type.name).toBe("mathBlock");
  });

  it("draws its LaTeX as display MathML", () => {
    const { editor } = noteEditor([mathBlock("\\sum_{i=1}^n i")]);
    const math = only(editor, ".math-block .math-shown math", Element);
    expect(math.getAttribute("display")).toBe("block");
    expect(editor.view.dom.querySelector("[style]")).toBeNull();
  });

  it("edits its LaTeX beside a live preview, and closes on Escape", () => {
    const { editor } = noteEditor([mathBlock("a")]);
    only(editor, ".math-block .math-shown", HTMLElement).click();
    const editing = only(editor, ".math-editing", HTMLElement);
    const source = only(editor, ".math-editing .math-source", HTMLTextAreaElement);
    expect(editing.hidden).toBe(false);
    expect(document.activeElement).toBe(source);

    source.value = "a + b";
    source.dispatchEvent(new Event("input"));
    expect(editor.state.doc.firstChild?.attrs.latex).toBe("a + b");
    expect(editing.querySelector(".math-preview annotation")?.textContent).toBe("a + b");

    source.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(editing.hidden).toBe(true);
    expect(only(editor, ".math-block .math-shown annotation", Element).textContent).toBe("a + b");
  });

  it("closes its source when it loses focus", () => {
    const { editor } = noteEditor([mathBlock("a")]);
    only(editor, ".math-block .math-shown", HTMLElement).click();
    only(editor, ".math-editing .math-source", HTMLTextAreaElement).blur();
    expect(only(editor, ".math-editing", HTMLElement).hidden).toBe(true);
  });

  it("opens no source for a Reader", () => {
    const { editor } = noteEditor([mathBlock("a")]);
    editor.setEditable(false);
    only(editor, ".math-block .math-shown", HTMLElement).click();
    expect(only(editor, ".math-editing", HTMLElement).hidden).toBe(true);
  });

  it("copies as Obsidian writes it", () => {
    const { editor } = noteEditor([mathBlock("E = mc^2")]);
    expect(editor.getText()).toContain("$$\nE = mc^2\n$$");
  });

  it("strips inline style attributes KaTeX emits for \\pmb and \\fcolorbox", () => {
    const { editor } = noteEditor([mathBlock("\\pmb{x} + \\fcolorbox{red}{yellow}{y}")]);
    expect(editor.view.dom.querySelector(".math-block .math-shown math")).not.toBeNull();
    expect(editor.view.dom.querySelector("[style]")).toBeNull();
  });

  it("does not convert $x$ inside typed %%...%% hidden comments or escaped opening \\$", () => {
    const { editor } = noteEditor([{ type: "paragraph" }]);
    editor.commands.setTextSelection(1);
    typeText(editor, "%%draft $x$%%");
    expect(editor.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "draft $x$", marks: [{ type: "hiddenComment" }] },
    ]);

    // Inserting `$` at the start of an existing non-inclusive hiddenComment mark must still stay hidden.
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph" }] });
    editor.commands.setTextSelection(1);
    typeText(editor, "%%$x draft%%");
    editor.commands.setTextSelection(3);
    typeText(editor, "$");
    expect(editor.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "$x$ draft", marks: [{ type: "hiddenComment" }] },
    ]);

    // Typing `$5 %%secret=$x$%%` must never pair `$5` across `%%` delimiters.
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph" }] });
    editor.commands.setTextSelection(1);
    typeText(editor, "Pay $5 %%secret=$x$%%");
    expect(editor.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "Pay $5 " },
      { type: "text", text: "secret=$x$", marks: [{ type: "hiddenComment" }] },
    ]);

    // Typing a space after `$$` inside a hidden comment must not turn it into a mathBlock.
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph" }] });
    editor.commands.setTextSelection(1);
    typeText(editor, "%%$$ draft%%");
    editor.commands.setTextSelection(3);
    typeText(editor, " ");
    expect(editor.getJSON().content).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "$$  draft", marks: [{ type: "hiddenComment" }] }] },
    ]);

    // Typing `Pay $5 ($x$)` or `Pay $5 (total=$x$)` must keep currency literal while `$5 + x'$` stays math.
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph" }] });
    editor.commands.setTextSelection(1);
    typeText(editor, "Pay $5 ($x$) and $5 (total=$y$) and $5 **$z$** and $5 + x'$");
    expect(editor.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "Pay $5 (" },
      { type: "mathInline", attrs: { latex: "x" } },
      { type: "text", text: ") and $5 (total=" },
      { type: "mathInline", attrs: { latex: "y" } },
      { type: "text", text: ") and $5 **" },
      { type: "mathInline", attrs: { latex: "z" } },
      { type: "text", text: "** and " },
      { type: "mathInline", attrs: { latex: "5 + x'" } },
    ]);

    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph" }] });
    editor.commands.setTextSelection(1);
    typeText(editor, "\\$x$ and $\\$5$ and $a\\$$");
    expect(editor.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "\\$x$ and " },
      { type: "mathInline", attrs: { latex: "\\$5" } },
      { type: "text", text: " and " },
      { type: "mathInline", attrs: { latex: "a\\$" } },
    ]);
  });
});

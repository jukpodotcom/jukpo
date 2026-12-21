// @vitest-environment jsdom
import type { Editor, JSONContent } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { after, disconnectedNoteEditors, noteEditor, paste, sharedNoteEditors, typeText } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const line = (text: string): JSONContent => ({ type: "paragraph", content: [{ type: "text", text }] });
const callout = (...content: JSONContent[]): JSONContent => ({ type: "callout", content });
const empty: JSONContent = { type: "paragraph" };
const toggle = (...content: JSONContent[]): JSONContent => ({ type: "details", content });
const table = (cell: JSONContent): JSONContent => ({
  type: "table",
  content: [{ type: "tableRow", content: [{ type: "tableCell", content: [cell] }] }],
});

// A Callout between two lines, so the paste brings the whole box rather than only its words.
const boxedCallout = '<p>a</p><div data-type="callout"><p>tip</p></div><p>b</p>';

function count(editor: Editor, type: string): number {
  let found = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === type) found++;
  });
  return found;
}

describe("boxes", () => {
  it("never holds a box in a table cell, but holds any box in a Callout or toggle", () => {
    const { editor } = noteEditor([line("x")]);
    const valid = (json: JSONContent) => () => editor.schema.nodeFromJSON(json).check();
    expect(valid(table(callout(line("tip"))))).toThrow();
    expect(valid(table(table(line("inner"))))).toThrow();
    expect(valid(table(toggle(line("folded"))))).toThrow();
    expect(valid(callout(callout(line("tip"))))).not.toThrow();
    expect(valid(callout(table(line("cell"))))).not.toThrow();
    expect(valid(toggle(callout(toggle(line("deep")))))).not.toThrow();
  });

  it("keeps what a Callout or Table pasted as HTML into a table cell held, without its box", () => {
    const { editor } = noteEditor([table(line("cell"))]);
    editor.commands.setTextSelection(after(editor, "cell"));
    paste(editor, "a tip b", boxedCallout);
    expect(count(editor, "callout")).toBe(0);
    expect(count(editor, "blockquote")).toBe(0);
    expect(editor.state.doc.textContent).toContain("tip");
    // Pasted cells fill the cells they land on, as in a spreadsheet.
    paste(editor, "inner", "<table><tr><td><p>inner</p></td></tr></table>");
    expect(count(editor, "table")).toBe(1);
    expect(editor.state.doc.textContent).toContain("inner");
  });

  it("nests a Callout pasted as HTML into a Callout", () => {
    const { editor } = noteEditor([callout(line("outer"))]);
    editor.commands.setTextSelection(after(editor, "outer"));
    paste(editor, "a tip b", boxedCallout);
    expect(count(editor, "callout")).toBe(2);
    expect(count(editor, "blockquote")).toBe(0);
    expect(editor.state.doc.textContent).toContain("tip");
  });

  it("keeps what a pasted Table's cells held in a box, without the box or a quote around it", () => {
    const { editor } = noteEditor([line("x")]);
    editor.commands.setTextSelection(after(editor, "x"));
    paste(
      editor,
      "a tip b",
      '<p>a</p><table><tr><td><div data-type="callout"><p>tip</p></div><table><tr><td><p>inner</p></td></tr>' +
        "</table></td></tr></table><p>b</p>",
    );
    expect(count(editor, "table")).toBe(1);
    expect(count(editor, "callout")).toBe(0);
    expect(count(editor, "blockquote")).toBe(0);
    expect(editor.state.doc.textContent).toContain("tip");
    expect(editor.state.doc.textContent).toContain("inner");
  });

  it("keeps a quote the writer pasted around a box, without the box", () => {
    const { editor } = noteEditor([table(line("cell"))]);
    editor.commands.setTextSelection(after(editor, "cell"));
    paste(
      editor,
      "a said tip b",
      '<p>a</p><blockquote><p>said</p><div data-type="callout"><p>tip</p></div></blockquote><p>b</p>',
    );
    expect(count(editor, "callout")).toBe(0);
    expect(count(editor, "blockquote")).toBe(1);
    expect(editor.state.doc.textContent).toContain("tip");
  });

  it("keeps what a Callout or Table pasted as Markdown into a table cell held, without its box", () => {
    const { editor } = noteEditor([table(line("cell"))]);
    editor.commands.setTextSelection(after(editor, "cell"));
    paste(editor, "> [!TIP]\n> tip");
    paste(editor, "| A |\n| - |\n| inner |");
    expect(count(editor, "table")).toBe(1);
    expect(count(editor, "callout")).toBe(0);
    expect(editor.state.doc.textContent).toContain("tip");
    expect(editor.state.doc.textContent).toContain("inner");
  });

  it("nests a Callout and a Table pasted as Markdown into a Callout", () => {
    const { editor } = noteEditor([callout(line("outer"))]);
    editor.commands.setTextSelection(after(editor, "outer"));
    paste(editor, "> [!NOTE]\n> tip\n\n| A |\n| - |\n| 1 |");
    expect(count(editor, "callout")).toBe(2);
    expect(count(editor, "table")).toBe(1);
    expect(editor.state.doc.textContent).toContain("tip");
  });

  it("keeps what a toggle pasted as Markdown into a table cell held, without its box", () => {
    const { editor } = noteEditor([table(line("cell"))]);
    editor.commands.setTextSelection(after(editor, "cell"));
    paste(editor, "<details>\n<summary>More</summary>\n\nfolded words\n\n</details>");
    expect(count(editor, "details")).toBe(0);
    expect(count(editor, "table")).toBe(1);
    expect(editor.state.doc.textContent).toContain("folded words");
  });
});

const menuItems = (editor: Editor, name: string) =>
  [...editor.view.dom.querySelectorAll<HTMLButtonElement>(`[role="menu"][aria-label="${name}"] button`)].filter(
    (button) => button.closest("[hidden]") === null,
  );

function pick(editor: Editor, menu: string, label: string): void {
  const choice = menuItems(editor, menu).find((button) => button.textContent === label);
  if (choice === undefined) throw new Error(`No "${label}" in the ${menu} menu.`);
  choice.click();
}

function only<T extends Element>(editor: Editor, selector: string, kind: { new (): T }): T {
  const found = editor.view.dom.querySelector(selector);
  if (!(found instanceof kind)) throw new Error(`No ${selector} in the body.`);
  return found;
}

describe("Callouts", () => {
  it("picks a type and fold from the type menu, and saves a title typed in the header", () => {
    const { editor } = noteEditor([callout(line("Careful"))]);
    only(editor, ".callout-icon", HTMLButtonElement).click();
    pick(editor, "Callout type", "Warning");
    only(editor, ".callout-icon", HTMLButtonElement).click();
    pick(editor, "Callout type", "Foldable, closed");
    const title = only(editor, ".callout-title", HTMLInputElement);
    title.value = "Mind the gap";
    title.dispatchEvent(new Event("input"));
    expect(editor.getJSON().content?.[0]?.attrs).toEqual({
      calloutType: "warning",
      title: "Mind the gap",
      fold: "closed",
      icon: null,
    });
    const shown = only(editor, '[data-type="callout"]', HTMLElement);
    expect(shown.dataset).toMatchObject({ calloutType: "warning", fold: "closed", collapsed: "true" });
    expect(title.placeholder).toBe("Warning");
  });

  it("reads a Callout written before types by its emoji until a type is picked", () => {
    const { editor } = noteEditor([{ type: "callout", attrs: { icon: "⚠️" }, content: [line("Old")] }]);
    expect(only(editor, '[data-type="callout"]', HTMLElement).dataset.calloutType).toBe("warning");
    only(editor, ".callout-icon", HTMLButtonElement).click();
    pick(editor, "Callout type", "Bug");
    expect(editor.getJSON().content?.[0]?.attrs).toMatchObject({ calloutType: "bug", icon: null });
  });

  it("folds for an Editor in the Page, but only on a Reader's own screen", () => {
    const folding = { type: "callout", attrs: { calloutType: "tip", fold: "open" }, content: [line("Hidden")] };
    const { editor } = noteEditor([folding]);
    const shown = only(editor, '[data-type="callout"]', HTMLElement);
    only(editor, ".callout-fold", HTMLButtonElement).click();
    expect(editor.getJSON().content?.[0]?.attrs?.fold).toBe("closed");
    expect(shown.dataset.collapsed).toBe("true");
    editor.setEditable(false);
    expect(only(editor, ".callout-title", HTMLInputElement).disabled).toBe(true);
    only(editor, ".callout-fold", HTMLButtonElement).click();
    expect(shown.dataset.collapsed).toBe("false");
    expect(editor.getJSON().content?.[0]?.attrs?.fold).toBe("closed");
  });
});

describe("toggles", () => {
  it("wraps a line typed after >>> in an open toggle", () => {
    const { editor } = noteEditor([empty]);
    editor.commands.setTextSelection(1);
    typeText(editor, ">>> Inside");
    expect(editor.getJSON().content?.[0]).toEqual({
      type: "details",
      attrs: { summary: "", open: true },
      content: [line("Inside")],
    });
  });

  it("opens and closes in the Page for an Editor, and on a Reader's own screen only", () => {
    const { editor } = noteEditor([{ type: "details", attrs: { summary: "More" }, content: [line("Body")] }]);
    const shown = only(editor, '[data-type="details"]', HTMLElement);
    expect(only(editor, ".details-summary", HTMLInputElement).value).toBe("More");
    only(editor, ".details-toggle", HTMLButtonElement).click();
    expect(editor.getJSON().content?.[0]?.attrs?.open).toBe(false);
    expect(shown.dataset.open).toBe("false");
    editor.setEditable(false);
    only(editor, ".details-toggle", HTMLButtonElement).click();
    expect(shown.dataset.open).toBe("true");
    expect(editor.getJSON().content?.[0]?.attrs?.open).toBe(false);
  });
});

describe("to-do statuses", () => {
  const status = (editor: Editor) => editor.state.doc.firstChild?.firstChild?.attrs;

  it.each([
    ["[ ] ", { checked: false, status: "todo" }],
    ["[x] ", { checked: true, status: "done" }],
    ["[X] ", { checked: true, status: "done" }],
    ["[-] ", { checked: false, status: "cancelled" }],
    ["[?] ", { checked: false, status: "question" }],
  ])("makes a bullet typed %j into a to-do with that status", (marker, attrs) => {
    const { editor } = noteEditor([empty]);
    editor.commands.setTextSelection(1);
    typeText(editor, `- ${marker}Pack`);
    expect(editor.getJSON().content?.[0]?.type).toBe("taskList");
    expect(status(editor)).toEqual(attrs);
    expect(editor.state.doc.textContent).toBe("Pack");
  });

  it("ticks a cancelled to-do done, and sets any status from the box's menu", () => {
    const toDo = { type: "taskItem", attrs: { checked: false, status: "cancelled" }, content: [line("Call")] };
    const { editor } = noteEditor([{ type: "taskList", content: [toDo] }]);
    const box = only(editor, 'li[data-type="taskItem"] input', HTMLInputElement);
    expect(only(editor, 'li[data-type="taskItem"]', HTMLElement).dataset.taskStatus).toBe("cancelled");
    expect(box.getAttribute("aria-label")).toBe("Task item checkbox for Call (cancelled)");
    box.click();
    expect(status(editor)).toEqual({ checked: true, status: "done" });
    box.closest("label")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    pick(editor, "To-do status", "Question");
    expect(status(editor)).toEqual({ checked: false, status: "question" });
    box.click();
    expect(status(editor)).toEqual({ checked: true, status: "done" });
  });
});

describe("inline marks", () => {
  it("keeps subscript and superscript apart and keys as their own mark", () => {
    const { editor } = noteEditor([line("H2O x2 Ctrl")]);
    const select = (words: string) =>
      editor.commands.setTextSelection({ from: after(editor, words) - 1, to: after(editor, words) });
    select("H2");
    editor.commands.toggleMark("superscript");
    editor.commands.toggleMark("subscript");
    select("x2");
    editor.commands.toggleMark("superscript");
    editor.commands.setTextSelection({ from: after(editor, "Ctrl") - 4, to: after(editor, "Ctrl") });
    editor.commands.toggleMark("kbd");
    expect(editor.getHTML()).toBe("<p>H<sub>2</sub>O x<sup>2</sup> <kbd>Ctrl</kbd></p>");
  });
});

describe("hidden comments", () => {
  it("hides words typed between %% and %%, and wraps a line typed after %% in a hidden Block", () => {
    const { editor } = noteEditor([empty]);
    editor.commands.setTextSelection(1);
    typeText(editor, "Shown %%secret%%");
    expect(editor.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "Shown " },
      { type: "text", text: "secret", marks: [{ type: "hiddenComment" }] },
    ]);
    editor.commands.setContent({ type: "doc", content: [empty] });
    editor.commands.setTextSelection(1);
    typeText(editor, "%% Draft");
    expect(editor.getJSON().content?.[0]).toEqual({ type: "hiddenCommentBlock", content: [line("Draft")] });
    expect(editor.view.dom.querySelector(".hidden-comment-block")).not.toBeNull();
  });
});

describe("footnotes", () => {
  const refs = (editor: Editor) => {
    const found: Record<string, unknown>[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "footnoteRef") found.push(node.attrs);
    });
    return found;
  };

  it("makes footnotes of [^label] and ^[words] as they are typed", () => {
    const { editor } = noteEditor([empty]);
    editor.commands.setTextSelection(1);
    typeText(editor, "See[^nota] and^[an aside]");
    expect(refs(editor)).toEqual([
      { label: "nota", id: null, inline: false, content: "" },
      { label: "", id: null, inline: true, content: "an aside" },
    ]);
  });

  it("numbers each new footnote and adds its definition after the last one", () => {
    const { editor } = noteEditor([line("One"), empty]);
    editor.commands.setTextSelection(after(editor, "One"));
    editor.commands.insertFootnote();
    typeText(editor, "First note");
    editor.commands.setTextSelection(after(editor, "One"));
    editor.commands.insertFootnote();
    expect(refs(editor).map((ref) => ref.label)).toEqual(["2", "1"]);
    const blocks = editor.getJSON().content?.map((block) => [block.type, block.attrs?.label]);
    expect(blocks).toEqual([
      ["paragraph", undefined],
      ["footnoteDef", "1"],
      ["footnoteDef", "2"],
      ["paragraph", undefined],
    ]);
    expect(editor.state.selection.$from.node(-1).attrs.label).toBe("2");
  });

  it("moves to a footnote's definition from its reference, and adds one that is missing", () => {
    const ref = (label: string) => ({ type: "footnoteRef", attrs: { label } });
    const definition = { type: "footnoteDef", attrs: { label: "1" }, content: [line("Defined")] };
    const { editor } = noteEditor([{ type: "paragraph", content: [ref("1"), ref("x")] }, definition]);
    const [defined, missing] = editor.view.dom.querySelectorAll<HTMLButtonElement>(".footnote-ref");
    defined?.click();
    expect(editor.state.selection.$from.node(-1).type.name).toBe("footnoteDef");
    missing?.click();
    pick(editor, "Footnote", "Add footnote [^x]");
    expect(editor.state.selection.$from.node(-1).attrs.label).toBe("x");
  });

  it("edits an inline footnote's words in its popover, which a Reader can only read", () => {
    const { editor } = noteEditor([{ type: "paragraph", content: [{ type: "footnoteRef", attrs: { inline: true } }] }]);
    only(editor, ".footnote-ref", HTMLButtonElement).click();
    const words = only(editor, ".footnote-text", HTMLTextAreaElement);
    words.value = "An aside";
    words.dispatchEvent(new Event("input"));
    expect(refs(editor)).toEqual([{ label: "", id: null, inline: true, content: "An aside" }]);
    editor.setEditable(false);
    expect(words.readOnly).toBe(true);
  });

  it("keeps concurrent footnotes distinct and preserves manual [^2] across later inserts", () => {
    const { alice, bob, sync } = disconnectedNoteEditors([line("Alpha"), line("Beta")]);
    alice.commands.setTextSelection(after(alice, "Alpha"));
    alice.commands.insertFootnote();
    typeText(alice, "Alice note");
    bob.commands.setTextSelection(after(bob, "Beta"));
    bob.commands.insertFootnote();
    typeText(bob, "Bob note");
    // Bob re-cites his own [^1] while offline; after merging with Alice, it must stay bound to Bob's definition.
    bob.commands.setTextSelection(after(bob, "Beta"));
    typeText(bob, " bobAgain[^1]");
    sync();
    const buttons = alice.view.dom.querySelectorAll<HTMLButtonElement>(".footnote-ref");
    expect(Array.from(buttons, (btn) => btn.textContent)).toEqual(["1", "2", "2"]);
    buttons[0]?.click();
    expect(alice.state.selection.$from.node(-1).textContent).toBe("Alice note");
    buttons[1]?.click();
    expect(alice.state.selection.$from.node(-1).textContent).toBe("Bob note");
    buttons[2]?.click();
    expect(alice.state.selection.$from.node(-1).textContent).toBe("Bob note");

    // Re-citing the merged second footnote by typing [^2] binds to Bob's id and stays bound after later edits.
    alice.commands.setTextSelection(after(alice, "Beta"));
    typeText(alice, " again[^2]");
    const updatedButtons = alice.view.dom.querySelectorAll<HTMLButtonElement>(".footnote-ref");
    expect(Array.from(updatedButtons, (btn) => btn.textContent)).toEqual(["1", "2", "2", "2"]);
    updatedButtons[2]?.click();
    expect(alice.state.selection.$from.node(-1).textContent).toBe("Bob note");

    // Inserting a new footnote before Beta gets [^3] and never steals [^2] from Bob's definition.
    alice.commands.setTextSelection(1);
    alice.commands.insertFootnote();
    typeText(alice, "Third note");
    const afterInsert = alice.view.dom.querySelectorAll<HTMLButtonElement>(".footnote-ref");
    expect(Array.from(afterInsert, (btn) => btn.textContent)).toEqual(["3", "1", "2", "2", "2"]);
    afterInsert[3]?.click();
    expect(alice.state.selection.$from.node(-1).textContent).toBe("Bob note");
  });

  it("offers to add a missing definition when an id-backed footnote's definition was deleted", () => {
    const { editor } = noteEditor([
      {
        type: "paragraph",
        content: [
          { type: "footnoteRef", attrs: { label: "1", id: "fn-a" } },
          { type: "footnoteRef", attrs: { label: "1", id: "fn-b" } },
        ],
      },
      { type: "footnoteDef", attrs: { label: "1", id: "fn-a" }, content: [line("Only A")] },
    ]);
    const [, orphan] = editor.view.dom.querySelectorAll<HTMLButtonElement>(".footnote-ref");
    orphan?.click();
    const menu = orphan?.parentElement?.querySelector<HTMLElement>('.block-menu[aria-label="Footnote"]');
    expect(menu?.hidden).toBe(false);
    expect(menu?.textContent).toContain("Add footnote [^2]");
  });

  it("parses malformed footnoteDef HTML without .footnote-body safely", () => {
    const { editor } = noteEditor([empty]);
    editor.commands.setTextSelection(1);
    paste(editor, "Recovered", '<div data-type="footnoteDef" data-label="9"><p>Recovered</p></div>');
    expect(count(editor, "footnoteDef")).toBe(1);
    expect(editor.getText()).toContain("Recovered");
  });
});

describe("regression guards", () => {
  it("never emits Yjs updates when a Reader folds, toggles, inspects footnotes, or is demoted mid-menu", () => {
    const { mine, theirs, theirDoc } = sharedNoteEditors([
      {
        type: "callout",
        attrs: { calloutType: "tip", title: "Tip", fold: "open" },
        content: [line("Inside callout")],
      },
      { type: "details", attrs: { summary: "More", open: true }, content: [line("Inside toggle")] },
      {
        type: "paragraph",
        content: [
          { type: "footnoteRef", attrs: { label: "1" } },
          { type: "footnoteRef", attrs: { label: "missing" } },
          { type: "footnoteRef", attrs: { inline: true, content: "aside" } },
        ],
      },
      { type: "footnoteDef", attrs: { label: "1" }, content: [line("Body")] },
    ]);

    // Open the missing-footnote menu as Editor, then demote to Reader before clicking Add.
    const [, missingRef, inlineRef] = theirs.view.dom.querySelectorAll<HTMLButtonElement>(".footnote-ref");
    missingRef?.click();
    const addButton = theirs.view.dom.querySelector<HTMLButtonElement>('.block-menu[aria-label="Footnote"] button');
    expect(addButton).not.toBeNull();
    let updates = 0;
    theirDoc.on("update", () => updates++);
    theirs.setEditable(false);
    addButton?.click();

    // Fold callout, close toggle, jump to footnote, open inline footnote popover as Reader.
    only(theirs, ".callout-fold", HTMLButtonElement).click();
    only(theirs, ".details-toggle", HTMLButtonElement).click();
    theirs.view.dom.querySelectorAll<HTMLButtonElement>(".footnote-ref")[0]?.click();
    inlineRef?.click();

    expect(updates).toBe(0);
    expect(count(mine, "footnoteDef")).toBe(1);
  });

  it("never emits Yjs updates when a Reader views math and a Mermaid diagram, or is demoted mid-edit", async () => {
    const { mine, theirs, theirDoc } = sharedNoteEditors([
      { type: "paragraph", content: [{ type: "mathInline", attrs: { latex: "x^2" } }] },
      { type: "mathBlock", attrs: { latex: "E = mc^2" } },
      {
        type: "codeBlock",
        attrs: { language: "mermaid" },
        content: [{ type: "text", text: "flowchart LR\n  A --> B" }],
      },
      line("after"),
    ]);
    // An Editor opens inline math, then is demoted to Reader before typing into it.
    only(theirs, ".math-inline .math-shown", HTMLElement).click();
    const inlineSource = only(theirs, ".math-popover .math-source", HTMLTextAreaElement);
    let updates = 0;
    theirDoc.on("update", () => updates++);
    theirs.setEditable(false);
    expect(only(theirs, ".math-popover", HTMLElement).hidden).toBe(true);
    inlineSource.value = "y";
    inlineSource.dispatchEvent(new Event("input"));

    // Demote again while block math is open to verify block demotion closes and rejects input.
    theirs.setEditable(true);
    only(theirs, ".math-block .math-shown", HTMLElement).click();
    const blockSource = only(theirs, ".math-editing .math-source", HTMLTextAreaElement);
    expect(only(theirs, ".math-editing", HTMLElement).hidden).toBe(false);
    theirs.setEditable(false);
    expect(only(theirs, ".math-editing", HTMLElement).hidden).toBe(true);
    blockSource.value = "z";
    blockSource.dispatchEvent(new Event("input"));

    const diagram = only(theirs, ".mermaid-preview", HTMLElement);
    await vi.waitFor(() => expect(diagram.dataset.state).toBe("drawn"), { timeout: 10_000 });
    const lightSrc = only(theirs, ".mermaid-diagram", HTMLImageElement).src;
    document.documentElement.dataset.scheme = "dark";
    await vi.waitFor(() => expect(only(theirs, ".mermaid-diagram", HTMLImageElement).src).not.toBe(lightSrc), {
      timeout: 10_000,
    });
    only(theirs, ".mermaid-diagram", HTMLImageElement).click();
    delete document.documentElement.dataset.scheme;

    expect(updates).toBe(0);
    expect(mine.state.doc.child(0).child(0).attrs.latex).toBe("x^2");
    expect(mine.state.doc.child(1).attrs.latex).toBe("E = mc^2");
  });

  it("never emits Yjs updates when a Reader drags, steps, or resets an image, or types a PDF page", () => {
    const attachment = "0b6c1f7e-2d3a-4b5c-9d8e-1f2a3b4c5d6e";
    const { mine, theirs, theirDoc } = sharedNoteEditors([
      { type: "image", attrs: { attachment, alt: "Ridge", width: 300, height: 200 } },
      { type: "file", attrs: { attachment, name: "survey.pdf", mime: "application/pdf", size: 10, page: 2 } },
      line("after"),
    ]);
    // An Editor starts a drag, then is demoted to Reader before letting go.
    const handle = only(theirs, ".image-resize", HTMLElement);
    handle.dispatchEvent(new MouseEvent("pointerdown", { clientX: 300, button: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent("pointermove", { clientX: 120, bubbles: true }));
    let updates = 0;
    theirDoc.on("update", () => updates++);
    theirs.setEditable(false);
    document.dispatchEvent(new MouseEvent("pointerup", { clientX: 120, bubbles: true }));

    handle.dispatchEvent(new MouseEvent("pointerdown", { clientX: 300, button: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent("pointerup", { clientX: 600, bubbles: true }));
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    only(theirs, ".image-reset", HTMLButtonElement).click();
    const page = only(theirs, ".file-page-input", HTMLInputElement);
    page.value = "9";
    page.dispatchEvent(new Event("change"));

    expect(updates).toBe(0);
    expect(only(theirs, "img", HTMLImageElement).getAttribute("width")).toBe("300");
    expect(
      mine
        .getJSON()
        .content?.slice(0, 2)
        .map((block) => block.attrs),
    ).toEqual([expect.objectContaining({ width: 300, height: 200 }), expect.objectContaining({ page: 2 })]);
  });

  it("opens a closed Callout on Enter in title and relocates cursor out when collapsing", () => {
    const { editor } = noteEditor([
      {
        type: "callout",
        attrs: { calloutType: "note", title: "Closed", fold: "closed" },
        content: [line("Body")],
      },
      line("After"),
    ]);
    const title = only(editor, ".callout-title", HTMLInputElement);
    title.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(editor.getJSON().content?.[0]?.attrs?.fold).toBe("open");
    expect(editor.state.selection.$from.parent.textContent).toBe("Body");

    only(editor, ".callout-fold", HTMLButtonElement).click();
    expect(editor.getJSON().content?.[0]?.attrs?.fold).toBe("closed");
    expect(editor.state.selection.$from.parent.textContent).toBe("After");
  });

  it("keeps to-do aria-label free of hidden comments and opens status menu idempotently on touch", () => {
    vi.useFakeTimers();
    try {
      const { editor } = noteEditor([
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: false, status: "todo" },
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "Public " },
                    { type: "text", text: "secret", marks: [{ type: "hiddenComment" }] },
                  ],
                },
              ],
            },
          ],
        },
      ]);
      const box = only(editor, 'li[data-type="taskItem"] > label', HTMLLabelElement);
      const checkbox = only(editor, 'li[data-type="taskItem"] input[type="checkbox"]', HTMLInputElement);
      expect(checkbox.getAttribute("aria-label")).toBe("Task item checkbox for Public");

      // Long-press followed by native contextmenu must keep the menu open, not toggle it shut.
      box.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      const touchDown = new Event("pointerdown", { bubbles: true });
      Object.defineProperty(touchDown, "pointerType", { value: "touch" });
      box.dispatchEvent(touchDown);
      vi.advanceTimersByTime(550);
      box.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      const menu = editor.view.dom.querySelector<HTMLElement>('.block-menu[aria-label="To-do status"]');
      expect(menu?.hidden).toBe(false);

      // Finishing the long press without a click must not swallow a later tap.
      box.dispatchEvent(new Event("pointerup", { bubbles: true }));
      vi.advanceTimersByTime(10);
      checkbox.click();
      expect(editor.state.doc.firstChild?.firstChild?.attrs.status).toBe("done");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the same number when re-citing an inserted footnote by typing [^1]", () => {
    const { editor } = noteEditor([line("One"), empty]);
    editor.commands.setTextSelection(after(editor, "One"));
    editor.commands.insertFootnote();
    typeText(editor, "Shared note");
    editor.commands.setTextSelection(after(editor, "One"));
    typeText(editor, " again[^1]");
    const buttons = editor.view.dom.querySelectorAll<HTMLButtonElement>(".footnote-ref");
    expect(Array.from(buttons, (btn) => btn.textContent)).toEqual(["1", "1"]);
    const badge = editor.view.dom.querySelector<HTMLElement>(".footnote-label");
    expect(badge?.textContent).toBe("[^1]");
  });

  it("pastes nested <sub><sup>x</sup></sub> into a real editor with only superscript applied", () => {
    const { editor } = noteEditor([empty]);
    editor.commands.setTextSelection(1);
    paste(editor, "<sub><sup>x</sup></sub>");
    expect(editor.getText()).toBe("x");
    const firstRun = editor.getJSON().content?.[0]?.content?.[0];
    expect(firstRun?.marks).toEqual([{ type: "superscript" }]);
  });

  it("handles inline code and single percent signs inside hidden comments without throwing", () => {
    const { editor } = noteEditor([empty]);
    editor.commands.setTextSelection(1);
    paste(editor, "Shown %%note `secret`%% end");
    expect(editor.getText()).toBe("Shown note `secret` end");

    editor.commands.setContent({ type: "doc", content: [empty] });
    editor.commands.setTextSelection(1);
    typeText(editor, "This %%is 20% off%% today");
    expect(editor.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "This " },
      { type: "text", text: "is 20% off", marks: [{ type: "hiddenComment" }] },
      { type: "text", text: " today" },
    ]);
  });
});

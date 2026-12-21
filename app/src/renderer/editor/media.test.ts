// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AttachmentsBridge, AttachmentSummary } from "../../bridge";
import { after, noteEditor, paste, pasteFiles, sharedNoteEditors, spaceId } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const attachment = "0b6c1f7e-2d3a-4b5c-9d8e-1f2a3b4c5d6e";
const otherSpace = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

function pasted(html: string): Editor {
  const { editor } = noteEditor([{ type: "paragraph", content: [{ type: "text", text: "x" }] }]);
  editor.commands.setTextSelection(after(editor, "x"));
  paste(editor, "a b", `<p>a</p>${html}<p>b</p>`);
  return editor;
}

function attachmentsIn(editor: Editor): unknown[] {
  const found: unknown[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "image" || node.type.name === "file") found.push(node.attrs.attachment);
  });
  return found;
}

const image = (id: string, space?: string) =>
  `<img data-attachment="${id}"${space === undefined ? "" : ` data-space="${space}"`} alt="A">`;
const file = (id: string, space?: string) =>
  `<div data-type="file" data-attachment="${id}"${space === undefined ? "" : ` data-space="${space}"`} ` +
  `data-name="a.pdf" data-mime="application/pdf" data-size="10">a.pdf</div>`;

describe("pasted Attachments", () => {
  it("keeps an image or file copied from a Note in the same Space", () => {
    expect(attachmentsIn(pasted(image(attachment, spaceId)))).toEqual([attachment]);
    expect(attachmentsIn(pasted(file(attachment, spaceId)))).toEqual([attachment]);
  });

  it("drops an Attachment whose ID is not a UUID", () => {
    expect(attachmentsIn(pasted(image("../../etc/passwd", spaceId)))).toEqual([]);
    expect(attachmentsIn(pasted(file("not-an-id", spaceId)))).toEqual([]);
  });

  it("drops an Attachment from another Space, or from a page that names no Space", () => {
    expect(attachmentsIn(pasted(image(attachment, otherSpace)))).toEqual([]);
    expect(attachmentsIn(pasted(file(attachment, otherSpace)))).toEqual([]);
    expect(attachmentsIn(pasted(image(attachment)))).toEqual([]);
    expect(attachmentsIn(pasted(file(attachment)))).toEqual([]);
  });

  it("keeps a dropped file card's name as words", () => {
    expect(pasted(file(attachment, otherSpace)).state.doc.textContent).toContain("a.pdf");
  });

  it("copies an Attachment with the Space it lives in", () => {
    const { editor } = noteEditor([
      { type: "image", attrs: { attachment, alt: "A" } },
      { type: "file", attrs: { attachment, name: "a.pdf", mime: "application/pdf", size: 10 } },
    ]);
    const copied = document.createElement("div");
    copied.innerHTML = editor.getHTML();
    for (const selector of ["img", '[data-type="file"]']) {
      const block = copied.querySelector(selector);
      expect(block?.getAttribute("data-attachment")).toBe(attachment);
      expect(block?.getAttribute("data-space")).toBe(spaceId);
    }
  });
});

// Stands in for the Space's change notices, which the Note editor gets whenever another Device's change lands.
function spaceWatcher() {
  const redraws = new Set<() => void>();
  return {
    watchNotes: (redraw: () => void) => {
      redraws.add(redraw);
      return () => redraws.delete(redraw);
    },
    changed: () => {
      for (const redraw of [...redraws]) redraw();
    },
    watching: () => redraws.size,
  };
}

function attachmentsWith(overrides: Partial<AttachmentsBridge>): AttachmentsBridge {
  return {
    add: () => Promise.reject(new Error("No way to keep a file")),
    get: () => Promise.resolve(undefined),
    url: () => Promise.reject(new Error("No way to show a file")),
    pdfThumbnailUrl: () => Promise.resolve(null),
    open: () => Promise.reject(new Error("No way to open a file")),
    saveAs: () => Promise.reject(new Error("No way to save a file")),
    discard: () => Promise.resolve(),
    ...overrides,
  };
}

describe("an Attachment whose bytes have not arrived", () => {
  it("shows the image once the Space changes after its first load failed", async () => {
    const space = spaceWatcher();
    const url = vi.fn<AttachmentsBridge["url"]>();
    url.mockRejectedValueOnce(new Error("Attachment not found")).mockResolvedValue("jukpo-file://shown");
    const { editor } = noteEditor(
      [{ type: "image", attrs: { attachment, alt: "A" } }],
      [],
      {},
      {
        attachments: attachmentsWith({ url }),
        watchNotes: space.watchNotes,
      },
    );
    const img = editor.view.dom.querySelector("img");
    await vi.waitFor(() => expect(space.watching()).toBe(1));
    expect(img?.getAttribute("src")).toBeNull();
    expect(img?.classList.contains("arriving")).toBe(true);

    space.changed();
    await vi.waitFor(() => expect(img?.getAttribute("src")).toBe("jukpo-file://shown"));
    expect(url).toHaveBeenCalledTimes(2);
    expect(space.watching()).toBe(0);
  });

  it("shows a PDF's first page once the Space changes after its first load failed", async () => {
    const space = spaceWatcher();
    const pdfThumbnailUrl = vi.fn<AttachmentsBridge["pdfThumbnailUrl"]>();
    pdfThumbnailUrl.mockRejectedValueOnce(new Error("Attachment not found")).mockResolvedValue("jukpo-file://page");
    const { editor } = noteEditor(
      [{ type: "file", attrs: { attachment, name: "a.pdf", mime: "application/pdf", size: 10 } }],
      [],
      {},
      { attachments: attachmentsWith({ pdfThumbnailUrl }), watchNotes: space.watchNotes },
    );
    await vi.waitFor(() => expect(space.watching()).toBe(1));
    expect(editor.view.dom.querySelector(".file-preview")).toBeNull();

    space.changed();
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector(".file-preview")?.getAttribute("src")).toBe("jukpo-file://page"),
    );
    expect(space.watching()).toBe(0);
  });

  it("tries again at once when the Space changed while a load that then failed was under way", async () => {
    const space = spaceWatcher();
    let fail: (error: Error) => void = () => {};
    const url = vi.fn<AttachmentsBridge["url"]>();
    url
      .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
      .mockResolvedValue("jukpo-file://shown");
    const { editor } = noteEditor(
      [{ type: "image", attrs: { attachment, alt: "A" } }],
      [],
      {},
      { attachments: attachmentsWith({ url }), watchNotes: space.watchNotes },
    );
    await vi.waitFor(() => expect(url).toHaveBeenCalledTimes(1));
    space.changed();
    expect(url).toHaveBeenCalledTimes(1);

    fail(new Error("Attachment not found"));
    const img = editor.view.dom.querySelector("img");
    await vi.waitFor(() => expect(img?.getAttribute("src")).toBe("jukpo-file://shown"));
    expect(url).toHaveBeenCalledTimes(2);
    expect(space.watching()).toBe(0);
  });

  it("stops waiting when the image leaves the Note", async () => {
    const space = spaceWatcher();
    const { editor } = noteEditor(
      [{ type: "image", attrs: { attachment, alt: "A" } }],
      [],
      {},
      {
        watchNotes: space.watchNotes,
      },
    );
    await vi.waitFor(() => expect(space.watching()).toBe(1));
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph" }] });
    expect(space.watching()).toBe(0);
  });
});

describe("a web image", () => {
  const webImage = { type: "image", attrs: { src: "https://pictures.example.com/cat.png", alt: "Cat" } };

  it("is not fetched when its Note opens, only once the viewer asks, and then without naming the page", () => {
    const { editor } = noteEditor([webImage]);
    const placeholder = editor.view.dom.querySelector(".web-image");
    expect(editor.view.dom.querySelectorAll("img")).toHaveLength(0);
    expect(placeholder?.textContent).toContain("Cat");
    expect(placeholder?.textContent).toContain("pictures.example.com");

    const load = [...(placeholder?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Load image",
    );
    load?.click();
    const img = editor.view.dom.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://pictures.example.com/cat.png");
    expect(img?.referrerPolicy).toBe("no-referrer");
    expect(img?.alt).toBe("Cat");
  });

  it("stays shown when another edit draws it again", () => {
    const { editor } = noteEditor([webImage, { type: "paragraph" }]);
    editor.view.dom.querySelector<HTMLButtonElement>(".web-image-load")?.click();
    editor.commands.setNodeSelection(0);
    editor.commands.updateAttributes("image", { alt: "A cat" });
    expect(editor.view.dom.querySelector("img")?.alt).toBe("A cat");
  });
});

// A file to paste; a test DOM's File cannot read itself, as every browser's can.
function textFile(name: string): File {
  const bytes = new Uint8Array([1, 2, 3]);
  return Object.assign(new File([bytes], name, { type: "text/plain" }), {
    arrayBuffer: () => Promise.resolve(bytes.buffer),
  });
}

const summary = (id: string): AttachmentSummary => ({
  spaceId,
  id,
  name: "notes.txt",
  mime: "text/plain",
  size: 3,
  state: "pending-upload",
});

function lines(editor: Editor): string[] {
  const found: string[] = [];
  editor.state.doc.forEach((block) => {
    if (block.type.name === "file") found.push(String(block.attrs.name));
    else if (block.content.size > 0) found.push(block.textContent);
  });
  return found;
}

// Deletes the whole line holding `words`, as another Device's writer selecting it and pressing Delete would.
function deleteLine(editor: Editor, words: string): void {
  const start = after(editor, words) - words.length - 1;
  editor.commands.deleteRange({ from: start, to: start + words.length + 2 });
}

const threeLines = [
  { type: "paragraph", content: [{ type: "text", text: "first" }] },
  { type: "paragraph", content: [{ type: "text", text: "second" }] },
  { type: "paragraph", content: [{ type: "text", text: "third" }] },
];

// Stands in for the system's file picker, which a test DOM never shows; `choose` answers the one opened last.
function filePicker() {
  const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  onTestFinished(() => click.mockRestore());
  const opened = () => {
    const input: unknown = click.mock.contexts.at(-1);
    return input instanceof HTMLInputElement ? input : undefined;
  };
  return {
    opened: () => opened() !== undefined,
    choose: (files: File[]) => {
      const input = opened();
      Object.defineProperty(input, "files", { value: files });
      input?.dispatchEvent(new Event("change"));
    },
  };
}

function pendingLink() {
  let answer: (link: string | undefined) => void = () => {};
  const askImageLink = vi.fn(() => new Promise<string | undefined>((resolve) => (answer = resolve)));
  return { askImageLink, answer: (link: string | undefined) => answer(link) };
}

function blockTypes(editor: Editor): string[] {
  const found: string[] = [];
  editor.state.doc.forEach((block) => {
    if (block.type.name !== "paragraph" || block.content.size > 0) found.push(block.type.name);
  });
  return found;
}

describe('a web image asked for from the "/" menu', () => {
  it("is not added once another Device deleted its line while the link was asked for", async () => {
    const link = pendingLink();
    const { mine, theirs } = sharedNoteEditors(threeLines, {}, { askImageLink: link.askImageLink });
    mine.commands.setTextSelection(after(mine, "seco"));
    mine.commands.addImageLink();
    expect(link.askImageLink).toHaveBeenCalledTimes(1);

    deleteLine(theirs, "second");
    link.answer("https://pictures.example.com/cat.png");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(blockTypes(mine)).toEqual(["paragraph", "paragraph"]);
    expect(lines(theirs)).toEqual(["first", "third"]);
  });

  it('lands on the line "/" was typed on, though another Device edited above it and the writer moved', async () => {
    const link = pendingLink();
    const { mine, theirs, menu } = sharedNoteEditors(
      [
        { type: "paragraph", content: [{ type: "text", text: "first" }] },
        { type: "paragraph" },
        { type: "paragraph", content: [{ type: "text", text: "third" }] },
      ],
      {},
      { askImageLink: link.askImageLink },
    );
    mine
      .chain()
      .setTextSelection(after(mine, "first") + 2)
      .insertContent("/")
      .run();
    await vi.waitFor(() => expect(menu()?.labels).toContain("Image link"));
    menu()?.pick("Image link");
    expect(link.askImageLink).toHaveBeenCalledTimes(1);

    theirs.commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "zero" }] });
    mine.commands.setTextSelection(after(mine, "third"));
    link.answer("https://pictures.example.com/cat.png");

    await vi.waitFor(() => expect(blockTypes(theirs)).toEqual(["paragraph", "paragraph", "image", "paragraph"]));
    expect(lines(theirs)).toEqual(["zero", "first", "third"]);
    expect(theirs.getText()).not.toContain("/");
  });
});

describe('a file picked from the "/" menu', () => {
  it("is neither kept nor added once another Device deleted its line while the picker was open", async () => {
    const picker = filePicker();
    const add = vi.fn<AttachmentsBridge["add"]>(() => Promise.resolve(summary(attachment)));
    const { mine, theirs } = sharedNoteEditors(threeLines, {}, { attachments: attachmentsWith({ add }) });
    mine.commands.setTextSelection(after(mine, "seco"));
    mine.commands.addFile();
    expect(picker.opened()).toBe(true);

    deleteLine(theirs, "second");
    picker.choose([textFile("notes.txt")]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(add).not.toHaveBeenCalled();
    expect(attachmentsIn(mine)).toEqual([]);
    expect(lines(theirs)).toEqual(["first", "third"]);
  });

  it("is discarded, not added, once another Device deleted its line while it uploaded", async () => {
    const picker = filePicker();
    let finish: (summary: AttachmentSummary) => void = () => {};
    const add = vi.fn<AttachmentsBridge["add"]>(() => new Promise((resolve) => (finish = resolve)));
    const discard = vi.fn<AttachmentsBridge["discard"]>(() => Promise.resolve());
    const { mine, theirs } = sharedNoteEditors(threeLines, {}, { attachments: attachmentsWith({ add, discard }) });
    mine.commands.setTextSelection(after(mine, "seco"));
    mine.commands.addImage();
    picker.choose([textFile("notes.txt")]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));

    deleteLine(theirs, "second");
    finish(summary(attachment));

    await vi.waitFor(() => expect(discard).toHaveBeenCalledExactlyOnceWith(spaceId, attachment));
    expect(attachmentsIn(theirs)).toEqual([]);
    expect(lines(theirs)).toEqual(["first", "third"]);
  });

  it("lands where the picker was opened, though the writer moved before choosing", async () => {
    const picker = filePicker();
    const add = vi.fn<AttachmentsBridge["add"]>(() => Promise.resolve(summary(attachment)));
    const { mine } = sharedNoteEditors(threeLines, {}, { attachments: attachmentsWith({ add }) });
    mine.commands.setTextSelection(after(mine, "first"));
    mine.commands.addFile();
    mine.commands.setTextSelection(after(mine, "third"));
    picker.choose([textFile("notes.txt")]);

    await vi.waitFor(() => expect(attachmentsIn(mine)).toEqual([attachment]));
    expect(lines(mine)).toEqual(["first", "notes.txt", "second", "third"]);
  });
});

describe("an uploading file", () => {
  it("is never shown in, and is discarded from, a Note closed before the file was kept", async () => {
    let finish: (summary: AttachmentSummary) => void = () => {};
    const add = vi.fn<AttachmentsBridge["add"]>(() => new Promise((resolve) => (finish = resolve)));
    const discard = vi.fn<AttachmentsBridge["discard"]>(() => Promise.resolve());
    const { editor } = noteEditor(
      [{ type: "paragraph", content: [{ type: "text", text: "first" }] }],
      [],
      {},
      { attachments: attachmentsWith({ add, discard }) },
    );
    editor.commands.setTextSelection(after(editor, "first"));
    pasteFiles(editor, [textFile("notes.txt")]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));

    editor.destroy();
    finish(summary(attachment));
    await vi.waitFor(() => expect(discard).toHaveBeenCalledExactlyOnceWith(spaceId, attachment));
    expect(attachmentsIn(editor)).toEqual([]);
  });

  it("is discarded, not shown, when its Note became read-only while it uploaded", async () => {
    let finish: (summary: AttachmentSummary) => void = () => {};
    const add = vi.fn<AttachmentsBridge["add"]>(() => new Promise((resolve) => (finish = resolve)));
    const discard = vi.fn<AttachmentsBridge["discard"]>(() => Promise.resolve());
    const { editor } = noteEditor(
      [{ type: "paragraph", content: [{ type: "text", text: "first" }] }],
      [],
      {},
      { attachments: attachmentsWith({ add, discard }) },
    );
    editor.commands.setTextSelection(after(editor, "first"));
    pasteFiles(editor, [textFile("notes.txt")]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));

    editor.setEditable(false);
    finish(summary(attachment));
    await vi.waitFor(() => expect(discard).toHaveBeenCalledExactlyOnceWith(spaceId, attachment));
    expect(attachmentsIn(editor)).toEqual([]);
  });

  it("is kept, not discarded, once it lands", async () => {
    const discard = vi.fn<AttachmentsBridge["discard"]>(() => Promise.resolve());
    const add = vi.fn<AttachmentsBridge["add"]>(() => Promise.resolve(summary(attachment)));
    const { editor } = noteEditor(
      [{ type: "paragraph", content: [{ type: "text", text: "first" }] }],
      [],
      {},
      { attachments: attachmentsWith({ add, discard }) },
    );
    editor.commands.setTextSelection(after(editor, "first"));
    pasteFiles(editor, [textFile("notes.txt")]);
    await vi.waitFor(() => expect(attachmentsIn(editor)).toEqual([attachment]));
    expect(discard).not.toHaveBeenCalled();
  });

  it("lands in its line though another Device edited around it while it uploaded", async () => {
    let finish: (summary: AttachmentSummary) => void = () => {};
    const add = vi.fn<AttachmentsBridge["add"]>(() => new Promise((resolve) => (finish = resolve)));
    const { mine, theirs } = sharedNoteEditors(
      [
        { type: "paragraph", content: [{ type: "text", text: "first" }] },
        { type: "paragraph", content: [{ type: "text", text: "second" }] },
        { type: "paragraph", content: [{ type: "text", text: "third" }] },
      ],
      {},
      { attachments: attachmentsWith({ add }) },
    );
    mine.commands.setTextSelection(after(mine, "second"));
    pasteFiles(mine, [textFile("notes.txt")]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));

    theirs.commands.insertContentAt(after(theirs, "first"), " edited");
    theirs.commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "zero" }] });
    theirs.commands.insertContentAt(after(theirs, "third"), " too");
    finish(summary(attachment));

    await vi.waitFor(() => expect(attachmentsIn(theirs)).toEqual([attachment]));
    expect(lines(theirs)).toEqual(["zero", "first edited", "second", "notes.txt", "third too"]);
    expect(lines(mine)).toEqual(lines(theirs));
  });

  it("is discarded, not shown, once another Device deleted its line while it uploaded", async () => {
    let finish: (summary: AttachmentSummary) => void = () => {};
    const add = vi.fn<AttachmentsBridge["add"]>(() => new Promise((resolve) => (finish = resolve)));
    const discard = vi.fn<AttachmentsBridge["discard"]>(() => Promise.resolve());
    const { mine, theirs } = sharedNoteEditors(
      [
        { type: "paragraph", content: [{ type: "text", text: "first" }] },
        { type: "paragraph", content: [{ type: "text", text: "second" }] },
        { type: "paragraph", content: [{ type: "text", text: "third" }] },
      ],
      {},
      { attachments: attachmentsWith({ add, discard }) },
    );
    mine.commands.setTextSelection(after(mine, "seco"));
    pasteFiles(mine, [textFile("notes.txt")]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));

    deleteLine(theirs, "second");
    finish(summary(attachment));

    await vi.waitFor(() => expect(discard).toHaveBeenCalledExactlyOnceWith(spaceId, attachment));
    expect(attachmentsIn(mine)).toEqual([]);
    expect(lines(theirs)).toEqual(["first", "third"]);
  });

  it("lands where it was pasted, though the writer moved and typed before the upload finished", async () => {
    let finish: (summary: AttachmentSummary) => void = () => {};
    const add = vi.fn<AttachmentsBridge["add"]>(() => new Promise((resolve) => (finish = resolve)));
    const { editor } = noteEditor(
      [
        { type: "paragraph", content: [{ type: "text", text: "first" }] },
        { type: "paragraph", content: [{ type: "text", text: "second" }] },
      ],
      [],
      {},
      { attachments: attachmentsWith({ add }) },
    );
    editor.commands.setTextSelection(after(editor, "first"));
    pasteFiles(editor, [textFile("notes.txt")]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));

    editor.commands.insertContentAt(1, "new ");
    editor.commands.setTextSelection(after(editor, "second"));
    finish(summary(attachment));

    await vi.waitFor(() => expect(attachmentsIn(editor)).toEqual([attachment]));
    expect(lines(editor)).toEqual(["new first", "notes.txt", "second"]);
  });
});

// A test DOM lays nothing out, so a drag is the pointer events a browser sends, at made-up horizontal positions.
function drag(handle: Element | null | undefined, from: number, to: number): void {
  handle?.dispatchEvent(new MouseEvent("pointerdown", { clientX: from, button: 0, bubbles: true, cancelable: true }));
  document.dispatchEvent(new MouseEvent("pointermove", { clientX: to, bubbles: true }));
  document.dispatchEvent(new MouseEvent("pointerup", { clientX: to, bubbles: true }));
}

function imageAttrs(editor: Editor): Record<string, unknown> | undefined {
  let found: Record<string, unknown> | undefined;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "image") found = node.attrs;
  });
  return found;
}

describe("a resized image", () => {
  const sized = { type: "image", attrs: { attachment, alt: "Ridge", width: 300, height: 200 } };

  it("draws its size through the picture's own width and height, never a style", () => {
    const { editor } = noteEditor([sized]);
    const img = editor.view.dom.querySelector("img");
    expect(img?.getAttribute("width")).toBe("300");
    expect(img?.getAttribute("height")).toBe("200");
    expect(editor.view.dom.querySelector("[style]")).toBeNull();
  });

  it("keeps its size in copies and in pastes from the same Space", () => {
    const { editor } = noteEditor([sized]);
    const html = editor.getHTML();
    expect(html).toContain('width="300"');
    expect(html).toContain('height="200"');
    const pastedImage = pasted(`<img data-attachment="${attachment}" data-space="${spaceId}" width="9000" height="0">`);
    expect(imageAttrs(pastedImage)).toMatchObject({ attachment, width: 4096, height: null });
  });

  it("resizes as an Editor drags its edge, writing the width only once the pointer lets go", () => {
    const { editor } = noteEditor([{ type: "image", attrs: { attachment, alt: "Ridge" } }, { type: "paragraph" }]);
    const handle = editor.view.dom.querySelector(".image-resize");
    const img = editor.view.dom.querySelector("img");
    const writes = vi.fn();
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) writes();
    });

    handle?.dispatchEvent(new MouseEvent("pointerdown", { clientX: 10, button: 0, bubbles: true, cancelable: true }));
    document.dispatchEvent(new MouseEvent("pointermove", { clientX: 250, bubbles: true }));
    expect(img?.getAttribute("width")).toBe("240");
    expect(writes).not.toHaveBeenCalled();
    document.dispatchEvent(new MouseEvent("pointerup", { clientX: 250, bubbles: true }));

    expect(writes).toHaveBeenCalledTimes(1);
    expect(imageAttrs(editor)).toMatchObject({ width: 240, height: null });
    expect(img?.getAttribute("width")).toBe("240");
  });

  it("drops a height on a drag, so the picture keeps its shape, and holds the width to 32 pixels at least", () => {
    const { editor } = noteEditor([sized]);
    drag(editor.view.dom.querySelector(".image-resize"), 300, 0);
    expect(imageAttrs(editor)).toMatchObject({ width: 32, height: null });
    expect(editor.view.dom.querySelector("img")?.hasAttribute("height")).toBe(false);
  });

  it("puts the drawn size back when a drag is cancelled", () => {
    const { editor } = noteEditor([sized]);
    editor.view.dom
      .querySelector(".image-resize")
      ?.dispatchEvent(new MouseEvent("pointerdown", { clientX: 300, button: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent("pointermove", { clientX: 100, bubbles: true }));
    document.dispatchEvent(new MouseEvent("pointercancel", { bubbles: true }));
    expect(imageAttrs(editor)).toMatchObject({ width: 300, height: 200 });
    expect(editor.view.dom.querySelector("img")?.getAttribute("width")).toBe("300");
  });

  it("steps its width with the arrow keys", () => {
    const { editor } = noteEditor([sized]);
    const handle = editor.view.dom.querySelector(".image-resize");
    handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(imageAttrs(editor)).toMatchObject({ width: 316, height: null });
    handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(imageAttrs(editor)).toMatchObject({ width: 300 });
    expect(handle?.getAttribute("aria-valuenow")).toBe("300");
  });

  it("offers Reset size only once resized, and goes back to the picture's own size", () => {
    const { editor } = noteEditor([sized]);
    const reset = editor.view.dom.querySelector<HTMLButtonElement>(".image-reset");
    expect(reset?.hidden).toBe(false);
    reset?.click();
    expect(imageAttrs(editor)).toMatchObject({ width: null, height: null });
    const img = editor.view.dom.querySelector("img");
    expect(img?.hasAttribute("width")).toBe(false);
    expect(img?.hasAttribute("height")).toBe(false);
    expect(reset?.hidden).toBe(true);
  });

  it("shows a Reader its size with no controls, and writes nothing they do", () => {
    const { editor } = noteEditor([sized]);
    editor.setEditable(false);
    const handle = editor.view.dom.querySelector<HTMLElement>(".image-resize");
    const reset = editor.view.dom.querySelector<HTMLButtonElement>(".image-reset");
    expect(handle?.hidden).toBe(true);
    expect(reset?.hidden).toBe(true);
    drag(handle, 300, 100);
    reset?.click();
    handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(imageAttrs(editor)).toMatchObject({ width: 300, height: 200 });
    expect(editor.view.dom.querySelector("img")?.getAttribute("width")).toBe("300");

    editor.setEditable(true);
    expect(handle?.hidden).toBe(false);
  });

  it("resizes a web image only once the viewer loaded it", () => {
    const { editor } = noteEditor([
      { type: "image", attrs: { src: "https://pictures.example.com/cat.png", alt: "Cat", width: 120 } },
    ]);
    expect(editor.view.dom.querySelector(".image-resize")).toBeNull();
    editor.view.dom.querySelector<HTMLButtonElement>(".web-image-load")?.click();
    expect(editor.view.dom.querySelector("img")?.getAttribute("width")).toBe("120");
    drag(editor.view.dom.querySelector(".image-resize"), 120, 200);
    expect(imageAttrs(editor)).toMatchObject({ width: 200 });
    expect(editor.view.dom.querySelector("img")?.getAttribute("src")).toBe("https://pictures.example.com/cat.png");
  });
});

const mediaFile = (name: string, mime: string, extra: Record<string, unknown> = {}) => ({
  type: "file",
  attrs: { attachment, name, mime, size: 2048, ...extra },
});

describe("a sound or video file", () => {
  it("plays sound in place from the Device's own copy, beside its name, size, and save button", async () => {
    const url = vi.fn<AttachmentsBridge["url"]>(() => Promise.resolve("jukpo-file://attachment/song"));
    const { editor } = noteEditor(
      [mediaFile("song.mp3", "audio/mpeg")],
      [],
      {},
      { attachments: attachmentsWith({ url }) },
    );
    const card = editor.view.dom.querySelector('[data-type="file"]');
    await vi.waitFor(() => expect(card?.querySelector("audio")).not.toBeNull());
    const player = card?.querySelector("audio");
    expect(url).toHaveBeenCalledWith(spaceId, attachment);
    expect(player?.getAttribute("src")).toBe("jukpo-file://attachment/song");
    expect(player?.hasAttribute("controls")).toBe(true);
    expect(player?.getAttribute("preload")).toBe("metadata");
    expect(card?.classList.contains("audio")).toBe(true);
    expect(card?.querySelector(".file-name")?.textContent).toBe("song.mp3");
    expect(card?.querySelector(".file-size")?.textContent).toMatch(/2/);
    expect(card?.querySelector(".file-save")).not.toBeNull();
  });

  it("plays video inline, never full screen on its own", async () => {
    const url = vi.fn<AttachmentsBridge["url"]>(() => Promise.resolve("blob:clip"));
    const { editor } = noteEditor(
      [mediaFile("clip.webm", "video/webm")],
      [],
      {},
      { attachments: attachmentsWith({ url }) },
    );
    await vi.waitFor(() => expect(editor.view.dom.querySelector("video")).not.toBeNull());
    const player = editor.view.dom.querySelector("video");
    expect(player?.hasAttribute("playsinline")).toBe(true);
    expect(player?.hasAttribute("controls")).toBe(true);
    expect(player?.getAttribute("preload")).toBe("metadata");
  });

  it("falls back to a plain card that opens or saves when the Device cannot play it", async () => {
    const url = vi.fn<AttachmentsBridge["url"]>(() => Promise.resolve("jukpo-file://attachment/clip"));
    const open = vi.fn<AttachmentsBridge["open"]>(() => Promise.resolve({ kind: "opened" }));
    const { editor } = noteEditor(
      [mediaFile("clip.mov", "video/quicktime")],
      [],
      {},
      { attachments: attachmentsWith({ url, open }) },
    );
    await vi.waitFor(() => expect(editor.view.dom.querySelector("video")).not.toBeNull());
    editor.view.dom.querySelector("video")?.dispatchEvent(new Event("error"));
    expect(editor.view.dom.querySelector("video")).toBeNull();

    editor.view.dom.querySelector<HTMLElement>(".file-row")?.click();
    expect(open).toHaveBeenCalledExactlyOnceWith(spaceId, attachment);
  });

  it("does not open the file when the viewer uses the player", async () => {
    const url = vi.fn<AttachmentsBridge["url"]>(() => Promise.resolve("jukpo-file://attachment/song"));
    const open = vi.fn<AttachmentsBridge["open"]>(() => Promise.resolve({ kind: "opened" }));
    const { editor } = noteEditor(
      [mediaFile("song.ogg", "audio/ogg")],
      [],
      {},
      { attachments: attachmentsWith({ url, open }) },
    );
    await vi.waitFor(() => expect(editor.view.dom.querySelector("audio")).not.toBeNull());
    editor.view.dom.querySelector("audio")?.click();
    expect(open).not.toHaveBeenCalled();
  });

  it("stays a plain card for a file no player shows", () => {
    const url = vi.fn<AttachmentsBridge["url"]>(() => Promise.resolve("jukpo-file://attachment/notes"));
    const { editor } = noteEditor(
      [mediaFile("notes.txt", "text/plain")],
      [],
      {},
      { attachments: attachmentsWith({ url }) },
    );
    expect(url).not.toHaveBeenCalled();
    expect(editor.view.dom.querySelector("audio, video, .file-page")).toBeNull();
  });
});

function fileAttrs(editor: Editor): Record<string, unknown> | undefined {
  let found: Record<string, unknown> | undefined;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "file") found = node.attrs;
  });
  return found;
}

function setPage(editor: Editor, value: string): void {
  const input = editor.view.dom.querySelector<HTMLInputElement>(".file-page-input");
  if (input === null) throw new Error("No page field");
  input.value = value;
  input.dispatchEvent(new Event("change"));
}

describe("a PDF's page", () => {
  it("is typed by an Editor, cleared when the field is emptied, and kept in copies", () => {
    const { editor } = noteEditor([mediaFile("survey.pdf", "application/pdf")]);
    const input = editor.view.dom.querySelector<HTMLInputElement>(".file-page-input");
    expect(input?.getAttribute("aria-label")).toBe("Page of survey.pdf");
    expect(input?.value).toBe("");

    setPage(editor, "3");
    expect(fileAttrs(editor)?.page).toBe(3);
    expect(editor.getHTML()).toContain('data-page="3"');
    expect(input?.value).toBe("3");

    setPage(editor, "");
    expect(fileAttrs(editor)?.page).toBeNull();
  });

  it("puts back the page shown when the number names no page", () => {
    const { editor } = noteEditor([mediaFile("survey.pdf", "application/pdf", { page: 4 })]);
    for (const value of ["0", "-2", "1.5"]) {
      setPage(editor, value);
      expect(fileAttrs(editor)?.page).toBe(4);
      expect(editor.view.dom.querySelector<HTMLInputElement>(".file-page-input")?.value).toBe("4");
    }
  });

  it("keeps a playing card in place when only its page changes", () => {
    const { editor } = noteEditor([mediaFile("survey.pdf", "application/pdf")]);
    const card = editor.view.dom.querySelector('[data-type="file"]');
    setPage(editor, "7");
    expect(editor.view.dom.querySelector('[data-type="file"]')).toBe(card);
  });

  it("shows a Reader the page as a badge once set, and nothing when unset", () => {
    const { editor } = noteEditor([
      mediaFile("survey.pdf", "application/pdf", { page: 2 }),
      mediaFile("other.pdf", "application/pdf"),
    ]);
    editor.setEditable(false);
    const [set, unset] = editor.view.dom.querySelectorAll('[data-type="file"]');
    expect(set?.querySelector<HTMLElement>(".file-page-field")?.hidden).toBe(true);
    expect(set?.querySelector<HTMLElement>(".file-page-badge")?.hidden).toBe(false);
    expect(set?.querySelector(".file-page-badge")?.textContent).toBe("p. 2");
    expect(unset?.querySelector<HTMLElement>(".file-page-field")?.hidden).toBe(true);
    expect(unset?.querySelector<HTMLElement>(".file-page-badge")?.hidden).toBe(true);

    setPage(editor, "9");
    expect(editor.state.doc.firstChild?.attrs.page).toBe(2);
    expect(editor.view.dom.querySelector('[data-page="9"]')).toBeNull();
  });

  it("preserves an existing PDF page on badInput and refreshes remote changes on blur", () => {
    const { mine, theirs } = sharedNoteEditors([mediaFile("survey.pdf", "application/pdf", { page: 4 })]);
    const input = mine.view.dom.querySelector<HTMLInputElement>(".file-page-input");
    expect(input?.value).toBe("4");

    // Simulate a number input entering badInput state (e.g. typing "-" or "1e") where value reads "".
    if (input !== null) {
      input.value = "";
      Object.defineProperty(input, "validity", { configurable: true, value: { badInput: true } });
      input.dispatchEvent(new Event("change"));
      Object.defineProperty(input, "validity", { configurable: true, value: { badInput: false } });
    }
    expect(mine.state.doc.firstChild?.attrs.page).toBe(4);
    expect(input?.value).toBe("4");

    // Remote collaborator updates the page while the field is focused; blur refreshes it.
    input?.focus();
    setPage(theirs, "9");
    expect(input?.value).toBe("4");
    input?.blur();
    expect(input?.value).toBe("9");
  });

  it("resizes from rendered width on a narrow container and ignores unrelated pointer IDs", () => {
    const { editor } = noteEditor([
      { type: "image", attrs: { src: "https://example.com/a.png", alt: "Wide", width: 800 } },
    ]);
    editor.view.dom.querySelector<HTMLButtonElement>(".web-image-load")?.click();
    const img = editor.view.dom.querySelector<HTMLImageElement>("img");
    const handle = editor.view.dom.querySelector<HTMLElement>(".image-resize");
    expect(img).not.toBeNull();
    expect(handle).not.toBeNull();
    if (img !== null) {
      vi.spyOn(img, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 200));
    }
    if (handle?.parentElement?.parentElement) {
      Object.defineProperty(handle.parentElement.parentElement, "clientWidth", { configurable: true, value: 320 });
    }
    const down = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(down, "button", { value: 0 });
    Object.defineProperty(down, "pointerId", { value: 1 });
    Object.defineProperty(down, "clientX", { value: 320 });
    handle?.dispatchEvent(down);

    // Unrelated pointer ID must be ignored.
    const otherMove = new Event("pointermove", { bubbles: true });
    Object.defineProperty(otherMove, "pointerId", { value: 2 });
    Object.defineProperty(otherMove, "clientX", { value: 500 });
    document.dispatchEvent(otherMove);

    const move = new Event("pointermove", { bubbles: true });
    Object.defineProperty(move, "pointerId", { value: 1 });
    Object.defineProperty(move, "clientX", { value: 220 });
    document.dispatchEvent(move);

    const up = new Event("pointerup", { bubbles: true });
    Object.defineProperty(up, "pointerId", { value: 1 });
    document.dispatchEvent(up);

    expect(editor.state.doc.firstChild?.attrs.width).toBe(220);

    // Keyboard ArrowRight respects the 320px container width.
    if (img !== null) {
      vi.spyOn(img, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 315, 200));
    }
    handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    expect(editor.state.doc.firstChild?.attrs.width).toBe(320);
  });

  it("does not open the PDF when the page field is clicked", () => {
    const open = vi.fn<AttachmentsBridge["open"]>(() => Promise.resolve({ kind: "opened" }));
    const { editor } = noteEditor(
      [mediaFile("survey.pdf", "application/pdf")],
      [],
      {},
      { attachments: attachmentsWith({ open }) },
    );
    editor.view.dom.querySelector<HTMLInputElement>(".file-page-input")?.click();
    expect(open).not.toHaveBeenCalled();
  });
});

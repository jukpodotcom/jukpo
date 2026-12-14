// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import type { AttachmentsBridge, AttachmentSummary } from "../../bridge";
import { after, noteEditor, paste, pasteFiles, spaceId } from "./test-editor";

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
  it("is fetched without telling its host which page showed it", () => {
    const { editor } = noteEditor([{ type: "image", attrs: { src: "https://example.com/cat.png" } }]);
    expect(editor.view.dom.querySelector("img")?.referrerPolicy).toBe("no-referrer");
  });
});

describe("an uploading file", () => {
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
    // A test DOM's File cannot read itself, as every browser's can.
    const bytes = new Uint8Array([1, 2, 3]);
    const file = Object.assign(new File([bytes], "notes.txt", { type: "text/plain" }), {
      arrayBuffer: () => Promise.resolve(bytes.buffer),
    });
    pasteFiles(editor, [file]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));

    editor.commands.insertContentAt(1, "new ");
    editor.commands.setTextSelection(after(editor, "second"));
    finish({ spaceId, id: attachment, name: "notes.txt", mime: "text/plain", size: 3, state: "pending-upload" });

    await vi.waitFor(() => expect(attachmentsIn(editor)).toEqual([attachment]));
    const blocks: string[] = [];
    editor.state.doc.forEach((block) => {
      if (block.type.name === "file") blocks.push(String(block.attrs.name));
      else if (block.content.size > 0) blocks.push(block.textContent);
    });
    expect(blocks).toEqual(["new first", "notes.txt", "second"]);
  });
});

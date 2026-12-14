// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { after, noteEditor, paste, spaceId } from "./test-editor";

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

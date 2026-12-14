// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { after, noteEditor, noteSummary } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const notes = [noteSummary("plan", "Plan B")];

function typed(block: object, typing: string) {
  const { editor, menu } = noteEditor([block], notes);
  editor.chain().setTextSelection(after(editor, "x ")).insertContent(typing).run();
  return menu()?.name;
}

describe("typed menus", () => {
  it('open on "/" and "[[" in a line of text', () => {
    const line = { type: "paragraph", content: [{ type: "text", text: "x " }] };
    expect(typed(line, "/")).toBe("slash");
    expect(typed(line, "[[")).toBe("mention");
  });

  it("never open inside a code block", () => {
    const code = { type: "codeBlock", content: [{ type: "text", text: "x " }] };
    expect(typed(code, "/")).toBeUndefined();
    expect(typed(code, "[[")).toBeUndefined();
  });
});

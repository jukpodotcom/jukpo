import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { keepWithin } from "../../src/ui/content/code/limit";

const after = (doc: string, max: number, from: number, insert: string, to = from) => {
  const s = EditorState.create({ doc, extensions: keepWithin(max) });
  const t = s.update({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
  return { doc: t.state.doc.toString(), head: t.state.selection.main.head };
};

describe("a code box's limit", () => {
  it("cuts only what is put in, never the code already there, and leaves the cursor after what was taken", () => {
    expect(after("abcd", 5, 1, "XY")).toEqual({ doc: "aXbcd", head: 2 });
  });
  it("counts what a replacement takes out as room", () => {
    expect(after("abcd", 5, 1, "XYZW", 3)).toEqual({ doc: "aXYZd", head: 4 });
  });
  it("takes what fits whole", () => {
    expect(after("ab", 5, 2, "cde").doc).toBe("abcde");
  });
});

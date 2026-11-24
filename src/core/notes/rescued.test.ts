import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { rescueNotes, safeName } from "./rescued";

describe("rescued notes", () => {
  it("makes a title a file name", () => {
    expect(safeName('Math: a/b "c"?  ')).toBe("Math a b c");
    expect(safeName("Done...")).toBe("Done");
    expect(safeName("///")).toBe("Space");
  });
  it("never overwrites a file that is there", async () => {
    const { record } = fakePort();
    const drafts = { a: { text: "first", base: "h" }, b: { text: "second", base: "h" } };
    expect(await rescueNotes(record, "Stoicism", drafts, "2026-11-24")).toBe("Rescued notes/Stoicism – 2026-11-24.md");
    expect(await rescueNotes(record, "Stoicism", { a: { text: "again", base: "h" } }, "2026-11-24")).toBe("Rescued notes/Stoicism – 2026-11-24 (2).md");
    expect(record.text("Rescued notes/Stoicism – 2026-11-24.md")).toBe("first\n\n---\n\nsecond\n");
  });
});

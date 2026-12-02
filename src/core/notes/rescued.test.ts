import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { rescueNotes } from "./rescued";

describe("rescued notes", () => {
  it("names the file by the Space's title, made a file name as an export makes one", async () => {
    const { record } = fakePort();
    const drafts = { a: { text: "kept", base: "h" } };
    expect(await rescueNotes(record, 'Math: a/b "c"?  ', drafts, "2026-11-24")).toBe(
      "Rescued notes/Math- a-b -c-- – 2026-11-24.md",
    );
    expect(await rescueNotes(record, "Done...", drafts, "2026-11-24")).toBe("Rescued notes/Done – 2026-11-24.md");
    expect(await rescueNotes(record, "", drafts, "2026-11-24")).toBe("Rescued notes/Untitled – 2026-11-24.md");
  });
  it("never overwrites a file that is there", async () => {
    const { record } = fakePort();
    const drafts = { a: { text: "first", base: "h" }, b: { text: "second", base: "h" } };
    expect(await rescueNotes(record, "Stoicism", drafts, "2026-11-24")).toBe("Rescued notes/Stoicism – 2026-11-24.md");
    expect(await rescueNotes(record, "Stoicism", { a: { text: "again", base: "h" } }, "2026-11-24")).toBe(
      "Rescued notes/Stoicism – 2026-11-24 (2).md",
    );
    expect(record.text("Rescued notes/Stoicism – 2026-11-24.md")).toBe("first\n\n---\n\nsecond\n");
  });
});

import { describe, expect, it } from "vitest";
import { createLiveTitles } from "./live-titles.svelte";

describe("live-titles", () => {
  it("tracks per-holder claims so releasing one pane preserves a surviving pane's title", () => {
    const liveTitles = createLiveTitles();

    liveTitles.claim("n1", "Alpha draft", "pane-1");
    liveTitles.claim("n1", "Alpha draft", "pane-2");
    expect(liveTitles.titleFor("n1")).toBe("Alpha draft");

    // pane-2 updates the title, then pane-1 closes; pane-2's claim remains.
    liveTitles.claim("n1", "Alpha renamed", "pane-2");
    liveTitles.claim("n1", null, "pane-1");
    expect(liveTitles.titleFor("n1")).toBe("Alpha renamed");

    // When pane-2 closes (using its stable pane ID even after moving sides), nothing remains.
    liveTitles.claim("n1", null, "pane-2");
    expect(liveTitles.titleFor("n1")).toBeUndefined();
  });
});

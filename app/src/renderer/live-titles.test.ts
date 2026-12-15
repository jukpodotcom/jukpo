import { describe, expect, it } from "vitest";
import { latestLiveTitle, setLiveTitleClaim } from "./live-titles";

describe("live-titles", () => {
  it("tracks per-holder claims so releasing one pane preserves a surviving pane's title", () => {
    const claims = new Map<string, Map<string, string>>();

    setLiveTitleClaim(claims, "n1", "Alpha draft", "pane-1");
    setLiveTitleClaim(claims, "n1", "Alpha draft", "pane-2");
    expect(latestLiveTitle(claims, "n1")).toBe("Alpha draft");

    // pane-2 updates the title, then pane-1 closes; pane-2's claim remains.
    setLiveTitleClaim(claims, "n1", "Alpha renamed", "pane-2");
    setLiveTitleClaim(claims, "n1", null, "pane-1");
    expect(latestLiveTitle(claims, "n1")).toBe("Alpha renamed");

    // When pane-2 closes (using its stable pane ID even after moving sides), nothing remains.
    setLiveTitleClaim(claims, "n1", null, "pane-2");
    expect(latestLiveTitle(claims, "n1")).toBeUndefined();
    expect(claims.size).toBe(0);
  });
});

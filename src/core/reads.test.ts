import { describe, expect, it } from "vitest";
import { HINT_LINES, hintMode, markOpen, READ_WINDOW_MS, recentRead, settle } from "./reads";

const MIN = 60_000;

describe("the 30-minute rule's data", () => {
  it("an open card is read now, however long ago it was written down", () => {
    const reads = markOpen({}, new Set(["idea:a"]), 0);
    expect(recentRead(reads, ["idea:a"], 5 * 60 * MIN)).toEqual({ open: true, at: 5 * 60 * MIN, until: 5 * 60 * MIN + READ_WINDOW_MS });
  });

  it("a closed card is read until 30 minutes after it closed, and not at exactly 30", () => {
    const reads = markOpen(markOpen({}, new Set(["idea:a"]), 0), new Set(), 10 * MIN);
    expect(recentRead(reads, ["idea:a"], 10 * MIN)).toMatchObject({ open: false, at: 10 * MIN, until: 40 * MIN });
    expect(recentRead(reads, ["idea:a"], 40 * MIN - 1)).not.toBeNull();
    expect(recentRead(reads, ["idea:a"], 40 * MIN)).toBeNull();
  });

  it("the Space's notebook counts for every idea, and the latest reading wins", () => {
    let reads = markOpen({}, new Set(["space:s"]), 0);
    reads = markOpen(reads, new Set(["idea:a"]), 5 * MIN);
    // the notebook was closed at 5 (it was not in the open set then), idea a is open
    expect(recentRead(reads, ["idea:b", "space:s"], 6 * MIN)).toMatchObject({ open: false, at: 5 * MIN });
    expect(recentRead(reads, ["idea:a", "space:s"], 6 * MIN)).toMatchObject({ open: true });
    expect(recentRead(reads, ["idea:b"], 6 * MIN)).toBeNull();
  });

  it("a card never opened, or a note not looked at, makes nothing practice", () => {
    expect(recentRead({}, ["idea:a", "space:s"], 1000)).toBeNull();
  });

  it("a start settles what was open to its last heartbeat and forgets what is past the window", () => {
    const reads = { "idea:a": { at: 100 * MIN, open: true }, "idea:b": { at: 0, open: false } };
    const after = settle(reads, 110 * MIN);
    expect(after).toEqual({ "idea:a": { at: 100 * MIN, open: false } });
    expect(recentRead(after, ["idea:a"], 110 * MIN)).toMatchObject({ open: false, until: 130 * MIN });
  });

  it("the hint is a line three times, then an icon, and only for an idea with ready points", () => {
    expect(hintMode(0, false)).toBeNull();
    expect(hintMode(99, false)).toBeNull();
    for (let seen = 0; seen < HINT_LINES; seen++) expect(hintMode(seen, true)).toBe("line");
    expect(hintMode(HINT_LINES, true)).toBe("icon");
  });
});

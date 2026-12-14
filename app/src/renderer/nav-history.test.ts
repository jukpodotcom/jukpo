import { describe, expect, it } from "vitest";
import {
  canGoBack,
  canGoForward,
  currentEntry,
  emptyHistory,
  goBack,
  goForward,
  pruneHistory,
  pushHistory,
  type NavHistory,
} from "./nav-history";

const viewed = (...noteIds: string[]): NavHistory => noteIds.reduce(pushHistory, emptyHistory());
// Back from the Note the history is on, as a tab showing it goes.
const stepBack = (history: NavHistory): NavHistory => goBack(history, currentEntry(history));
const canStepBack = (history: NavHistory): boolean => canGoBack(history, currentEntry(history));

describe("nav history", () => {
  it("starts with nowhere to go", () => {
    const history = emptyHistory();
    expect(currentEntry(history)).toBeUndefined();
    expect(canStepBack(history)).toBe(false);
    expect(canGoForward(history)).toBe(false);
    expect(stepBack(history)).toBe(history);
    expect(goForward(history)).toBe(history);
  });

  it("goes back and forward through the Notes viewed", () => {
    const history = viewed("a", "b", "c");
    expect(currentEntry(history)).toBe("c");
    const back = stepBack(history);
    expect(currentEntry(back)).toBe("b");
    expect(canGoForward(back)).toBe(true);
    expect(currentEntry(stepBack(back))).toBe("a");
    expect(canStepBack(stepBack(back))).toBe(false);
    expect(currentEntry(goForward(back))).toBe("c");
    expect(canGoForward(goForward(back))).toBe(false);
  });

  it("records the Note already showing only once", () => {
    const history = viewed("a", "b");
    expect(pushHistory(history, "b")).toBe(history);
    // Landing on a Note by going back records nothing new.
    const back = stepBack(history);
    expect(pushHistory(back, "a")).toBe(back);
  });

  it("drops what Forward held once another Note is viewed", () => {
    const history = pushHistory(stepBack(viewed("a", "b", "c")), "d");
    expect(history.entries).toEqual(["a", "b", "d"]);
    expect(canGoForward(history)).toBe(false);
  });

  it("keeps only the latest hundred Notes", () => {
    const history = viewed(...Array.from({ length: 105 }, (_, i) => `n${i}`));
    expect(history.entries).toHaveLength(100);
    expect(history.entries[0]).toBe("n5");
    expect(currentEntry(history)).toBe("n104");
  });

  it("forgets deleted Notes, staying on the same Note", () => {
    const history = stepBack(viewed("a", "b", "c", "d"));
    const pruned = pruneHistory(history, new Set(["a", "c", "d"]));
    expect(pruned.entries).toEqual(["a", "c", "d"]);
    expect(currentEntry(pruned)).toBe("c");
  });

  it("moves to the nearest earlier Note when the one showing is deleted", () => {
    const history = stepBack(viewed("a", "b", "c"));
    expect(currentEntry(pruneHistory(history, new Set(["a", "c"])))).toBe("a");
    const first = stepBack(stepBack(viewed("a", "b", "c")));
    expect(currentEntry(pruneHistory(first, new Set(["b", "c"])))).toBe("b");
    expect(pruneHistory(first, new Set())).toEqual(emptyHistory());
  });

  it("merges neighbors that meet once a Note between them goes", () => {
    const pruned = pruneHistory(viewed("a", "b", "a", "c"), new Set(["a", "c"]));
    expect(pruned.entries).toEqual(["a", "c"]);
    expect(currentEntry(pruned)).toBe("c");
  });

  it("returns the same history when nothing is missing", () => {
    const history = viewed("a", "b");
    expect(pruneHistory(history, new Set(["a", "b", "z"]))).toBe(history);
  });

  it("reopens the Note viewed last on Back from a blank tab", () => {
    const history = viewed("a", "b");
    expect(canGoBack(history, undefined)).toBe(true);
    expect(currentEntry(goBack(history, undefined))).toBe("b");
    expect(canGoBack(viewed("a"), undefined)).toBe(true);
    expect(canGoBack(emptyHistory(), undefined)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  cardsKey,
  HINT_LINES,
  hintMode,
  hintText,
  markOpen,
  readLately,
  recentRead,
  setShown,
  settle,
  showCards,
  tutorKey,
} from "./reads";
import { DEFAULT_RULES } from "../learning/rules";

const MIN = 60_000;
/** The default window, from the rules (the only place its length is said). */
const WINDOW = DEFAULT_RULES.notesMinutes * MIN;

describe("the 30-minute rule's data", () => {
  it("an open card is read now, however long ago it was written down", () => {
    const reads = markOpen({}, new Set(["idea:a"]), 0);
    expect(recentRead(reads, ["idea:a"], 5 * 60 * MIN, WINDOW)).toEqual({
      open: true,
      at: 5 * 60 * MIN,
      until: 5 * 60 * MIN + WINDOW,
    });
  });

  it("a closed card is read until 30 minutes after it closed, and not at exactly 30", () => {
    const reads = markOpen(markOpen({}, new Set(["idea:a"]), 0), new Set(), 10 * MIN);
    expect(recentRead(reads, ["idea:a"], 10 * MIN, WINDOW)).toMatchObject({
      open: false,
      at: 10 * MIN,
      until: 40 * MIN,
    });
    expect(recentRead(reads, ["idea:a"], 40 * MIN - 1, WINDOW)).not.toBeNull();
    expect(recentRead(reads, ["idea:a"], 40 * MIN, WINDOW)).toBeNull();
  });

  it("the Space's notebook counts for every idea, and the latest reading wins", () => {
    let reads = markOpen({}, new Set(["space:s"]), 0);
    reads = markOpen(reads, new Set(["idea:a"]), 5 * MIN);
    // the notebook was closed at 5 (it was not in the open set then), idea a is open
    expect(recentRead(reads, ["idea:b", "space:s"], 6 * MIN, WINDOW)).toMatchObject({ open: false, at: 5 * MIN });
    expect(recentRead(reads, ["idea:a", "space:s"], 6 * MIN, WINDOW)).toMatchObject({ open: true });
    expect(recentRead(reads, ["idea:b"], 6 * MIN, WINDOW)).toBeNull();
  });

  it("a card never opened, or a note not looked at, makes nothing practice", () => {
    expect(recentRead({}, ["idea:a", "space:s"], 1000, WINDOW)).toBeNull();
  });

  it("a start settles what was open to its last heartbeat and forgets what is past the window", () => {
    const reads = { "idea:a": { at: 100 * MIN, open: true }, "idea:b": { at: 0, open: false } };
    const after = settle(reads, 110 * MIN, WINDOW);
    expect(after).toEqual({ "idea:a": { at: 100 * MIN, open: false } });
    expect(recentRead(after, ["idea:a"], 110 * MIN, WINDOW)).toMatchObject({ open: false, until: 130 * MIN });
  });

  it("the hint is a line three times, then an icon, and only for an idea with ready points", () => {
    expect(hintMode(0, false)).toBeNull();
    expect(hintMode(99, false)).toBeNull();
    for (let seen = 0; seen < HINT_LINES; seen++) expect(hintMode(seen, true)).toBe("line");
    expect(hintMode(HINT_LINES, true)).toBe("icon");
  });

  it("the hint says the window the rules name", () => {
    expect(hintText(DEFAULT_RULES.notesMinutes)).toBe(
      "Reading this makes answers on it practice for the next 30 minutes.",
    );
    expect(hintText(45)).toContain("the next 45 minutes.");
    expect(hintText(1)).toContain("the next minute.");
  });
});

describe("lesson cards are a source of the same rule", () => {
  const idea = "i_000000000001" as never;
  it("the window is the rules' notesMinutes, and the card on screen counts until 30:00 after it left", () => {
    let reads = setShown({}, cardsKey(idea), true, 0);
    expect(recentRead(reads, [cardsKey(idea)], 99 * MIN, WINDOW)).toMatchObject({ open: true });
    reads = setShown(reads, cardsKey(idea), false, 10 * MIN);
    expect(recentRead(reads, [cardsKey(idea)], 40 * MIN - 1, WINDOW)).not.toBeNull();
    expect(recentRead(reads, [cardsKey(idea)], 40 * MIN, WINDOW)).toBeNull();
  });

  it("the notes panel's own opening and closing leaves a card on screen as it was", () => {
    let reads = setShown({}, cardsKey(idea), true, 0);
    reads = markOpen(reads, new Set(["idea:a"]), 5 * MIN);
    expect(reads[cardsKey(idea)]).toEqual({ at: 0, open: true });
    reads = markOpen(reads, new Set(), 6 * MIN);
    expect(reads[cardsKey(idea)]).toEqual({ at: 0, open: true });
  });

  it(
    "a card left open by a crash is settled to the last time it was known open, so it cannot make an " +
      "idea practice for good",
    () => {
      const reads = setShown({}, cardsKey(idea), true, 0);
      const later = settle(reads, 24 * 60 * MIN, WINDOW);
      expect(recentRead(later, [cardsKey(idea)], 24 * 60 * MIN, WINDOW)).toBeNull();
      expect(recentRead(settle(reads, 10 * MIN, WINDOW), [cardsKey(idea)], 10 * MIN, WINDOW)).toMatchObject({
        open: false,
        at: 0,
      });
    },
  );

  it("a longer or shorter window moves both edges", () => {
    const reads = setShown(setShown({}, "cards:x", true, 0), "cards:x", false, 0);
    expect(recentRead(reads, ["cards:x"], 59 * MIN, 60 * MIN)).not.toBeNull();
    expect(recentRead(reads, ["cards:x"], 10 * MIN, 10 * MIN)).toBeNull();
  });

  it(
    "a tutor's reply on screen is read like the cards: the notes panel does not close it, and it is " +
      "read until it leaves",
    () => {
      let reads = setShown({}, tutorKey("i_a" as never), true, 0);
      reads = markOpen(reads, new Set(["idea:i_a"]), 5 * MIN);
      expect(reads[tutorKey("i_a" as never)]).toEqual({ at: 0, open: true });
      expect(recentRead(reads, [tutorKey("i_a" as never)], 20 * MIN, 30 * MIN)).toMatchObject({
        open: true,
        at: 20 * MIN,
      });
      reads = setShown(reads, tutorKey("i_a" as never), false, 21 * MIN);
      expect(recentRead(reads, [tutorKey("i_a" as never)], 50 * MIN, 30 * MIN)).toMatchObject({
        open: false,
        at: 21 * MIN,
      });
      expect(recentRead(reads, [tutorKey("i_a" as never)], 51 * MIN, 30 * MIN)).toBeNull();
    },
  );
});

describe("an idea's material", () => {
  const space = "s_1" as never;
  const idea = "i_a" as never;

  it("is the Space's notebook, the idea's note, its cards and a tutor's reply, and no other idea's", () => {
    for (const key of ["space:s_1", "idea:i_a", cardsKey(idea), tutorKey(idea)])
      expect(readLately(markOpen({}, new Set([key]), 0), space, idea, MIN, WINDOW), key).not.toBeNull();
    expect(readLately(setShown({}, cardsKey("i_b" as never), true, 0), space, idea, MIN, WINDOW)).toBeNull();
  });

  it("showing the cards counts the hint's line once per opening, not on the heartbeat", () => {
    const first = showCards({ reads: {}, hintSeen: 0 }, idea, true, 0);
    expect(first.hint).toBe("line");
    const beat = showCards(first.seen, idea, true, MIN);
    expect(beat.seen.hintSeen).toBe(1);
    expect(readLately(beat.seen.reads, space, idea, 99 * MIN, WINDOW)).toMatchObject({ open: true });
    expect(showCards({ reads: {}, hintSeen: 0 }, idea, false, 0)).toMatchObject({ hint: null, seen: { hintSeen: 0 } });
  });
});

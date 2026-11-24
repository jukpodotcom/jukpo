import { describe, expect, it } from "vitest";
import { createTurns } from "./turns";

describe("the question on screen as one turn", () => {
  it("a ticket is live until the screen moves, and stays stale after", () => {
    const turns = createTurns();
    const first = turns.here();
    expect(first.live()).toBe(true);
    turns.moved();
    const second = turns.here();
    expect(first.live()).toBe(false);
    expect(second.live()).toBe(true);
    turns.moved();
    turns.moved();
    expect(first.live()).toBe(false);
    expect(second.live()).toBe(false);
  });
});

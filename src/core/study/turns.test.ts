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

  it("one answer at a time per showing: a second press while the first is under way does nothing, and a failed one can be given again", async () => {
    const turns = createTurns();
    let finish!: () => void;
    const runs: string[] = [];
    const first = turns.answer(async () => {
      runs.push("first");
      await new Promise<void>((r) => (finish = r));
    });
    await turns.answer(async () => void runs.push("second"));
    expect(runs).toEqual(["first"]);
    finish();
    await first;
    await turns.answer(async () => {
      runs.push("fails");
      throw new Error("no");
    }).catch(() => undefined);
    await turns.answer(async () => void runs.push("again"));
    expect(runs).toEqual(["first", "fails", "again"]);
  });

  it("a move frees the new showing at once, and the old answer's end does not free the new one's", async () => {
    const turns = createTurns();
    let finishOld!: () => void;
    let finishNew!: () => void;
    const runs: string[] = [];
    const old = turns.answer(async (t) => {
      await new Promise<void>((r) => (finishOld = r));
      runs.push(t.live() ? "old shown" : "old stale");
    });
    turns.moved();
    const fresh = turns.answer(async () => {
      runs.push("new");
      await new Promise<void>((r) => (finishNew = r));
    });
    finishOld();
    await old;
    await turns.answer(async () => void runs.push("second press on new"));
    expect(runs).toEqual(["new", "old stale"]);
    finishNew();
    await fresh;
  });
});

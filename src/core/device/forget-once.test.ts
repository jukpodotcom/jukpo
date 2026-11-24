import { describe, expect, it } from "vitest";
import { forgetOnce } from "./forget-once";

describe("forgetting an erased Space's leftovers once", () => {
  it("removes each Space until a removal of it succeeds, then never again; a call during a removal waits for it", async () => {
    const asked: string[][] = [];
    let open!: () => void;
    let fail = 1;
    const forget = forgetOnce(async (spaces) => {
      asked.push([...spaces]);
      if (asked.length === 1) await new Promise<void>((r) => (open = r));
      if (asked.length === 2 && fail-- > 0) throw new Error("busy");
    });
    let firstDone = false;
    const first = forget(new Set(["a"])).then(() => void (firstDone = true));
    const both = forget(new Set(["a", "b"]));
    await expect(both).rejects.toThrow("busy");
    expect(firstDone).toBe(false);
    open();
    await first;
    await forget(new Set(["a", "b"]));
    await forget(new Set(["a", "b"]));
    expect(asked).toEqual([["a"], ["b"], ["b"]]);
  });
  it("a removal that throws before it starts is a failure like any other", async () => {
    let calls = 0;
    const forget = forgetOnce(() => {
      if (calls++ === 0) throw new Error("no");
      return Promise.resolve();
    });
    await expect(forget(new Set(["a"]))).rejects.toThrow("no");
    await forget(new Set(["a"]));
    await forget(new Set(["a"]));
    expect(calls).toBe(2);
  });
});

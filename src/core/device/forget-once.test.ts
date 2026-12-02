import { describe, expect, it } from "vitest";
import { forgetOnce, removeAll } from "./forget-once";

describe("forgetting an erased Space's leftovers once", () => {
  it(
    "removes each Space until a removal of it succeeds, then never again; a call during a removal waits for " + "it",
    async () => {
      const asked: string[][] = [];
      const said: unknown[] = [];
      let open!: () => void;
      let fail = 1;
      const forget = forgetOnce(
        async (spaces) => {
          asked.push([...spaces]);
          if (asked.length === 1) await new Promise<void>((r) => (open = r));
          if (asked.length === 2 && fail-- > 0) throw new Error("busy");
        },
        (e) => said.push(e),
      );
      let firstDone = false;
      const first = forget(new Set(["a"])).then(() => void (firstDone = true));
      let bothDone = false;
      const both = forget(new Set(["a", "b"])).then(() => void (bothDone = true));
      await forget(new Set(["b"]));
      expect([firstDone, bothDone]).toEqual([false, false]);
      open();
      await Promise.all([first, both]);
      await forget(new Set(["a", "b"]));
      await forget(new Set(["a", "b"]));
      expect(asked).toEqual([["a"], ["b"], ["b"]]);
      expect(said).toEqual([new Error("busy")]);
    },
  );
  it(
    "never rejects; a removal that keeps failing, or throws before it starts, is said once per Space and tried " +
      "again silently",
    async () => {
      const said: unknown[] = [];
      let calls = 0;
      const forget = forgetOnce(
        (spaces) => {
          calls++;
          if (spaces.has("x")) throw new Error("no");
          return Promise.reject(new Error("EPERM"));
        },
        (e) => said.push(e),
      );
      await forget(new Set(["a"]));
      await forget(new Set(["a"]));
      await forget(new Set(["a", "b"]));
      await forget(new Set(["x"]));
      await forget(new Set(["x"]));
      expect(calls).toBe(5);
      expect(said).toEqual([new Error("EPERM"), new Error("EPERM"), new Error("no")]);
    },
  );
  it("removeAll tries every removal, whichever fails, and rejects with the first failure", async () => {
    let tried = 0;
    const one = (ok: boolean) => (tried++, ok ? Promise.resolve() : Promise.reject(new Error(`failed ${tried}`)));
    await expect(removeAll([one(true), one(false), one(false)])).rejects.toThrow("failed 2");
    expect(tried).toBe(3);
  });
});

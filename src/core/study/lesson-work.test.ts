import { describe, expect, it } from "vitest";
import { createSettling } from "./settling";
import type { SpaceId } from "../ids";

const A = "s_aaaaaaaaaaaa" as SpaceId;
const B = "s_bbbbbbbbbbbb" as SpaceId;

function world() {
  const runs: SpaceId[] = [];
  const gates: (() => void)[] = [];
  const settling = createSettling((space) => {
    runs.push(space);
    return new Promise<void>((r) => gates.push(r));
  });
  const open = async () => {
    while (gates.length) gates.shift()!();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { runs, settling, open };
}

describe("settling a Space", () => {
  it("runs at once, in the background: ask returns before the run ends", () => {
    const w = world();
    w.settling.ask(A);
    expect(w.runs).toEqual([A]);
  });

  it("asks made while a run is under way become one more run after it, not one each", async () => {
    const w = world();
    w.settling.ask(A);
    w.settling.ask(A);
    w.settling.ask(A);
    w.settling.ask(A);
    expect(w.runs).toEqual([A]);
    await w.open();
    expect(w.runs).toEqual([A, A]);
    await w.open();
    await w.settling.idle();
    expect(w.runs).toEqual([A, A]);
  });

  it("each Space on its own", async () => {
    const w = world();
    w.settling.ask(A);
    w.settling.ask(B);
    expect(w.runs).toEqual([A, B]);
    await w.open();
    await w.settling.idle();
  });

  it("a failed run is forgotten, and the next ask runs again", async () => {
    let fail = true;
    const runs: SpaceId[] = [];
    const settling = createSettling(async (space) => {
      runs.push(space);
      if (fail) throw new Error("no");
    });
    settling.ask(A);
    await settling.idle();
    fail = false;
    settling.ask(A);
    await settling.idle();
    expect(runs).toEqual([A, A]);
  });
});

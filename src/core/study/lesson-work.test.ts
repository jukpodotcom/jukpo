import { describe, expect, it } from "vitest";
import { createLessonWork } from "./lesson-work";
import type { AreaId, IdeaId } from "../ids";
import type { SpaceId } from "../ids";
import { settle } from "../../../tests/support/settle";

const A = "s_aaaaaaaaaaaa" as SpaceId;
const B = "s_bbbbbbbbbbbb" as SpaceId;

function world() {
  const runs: SpaceId[] = [];
  const gates: (() => void)[] = [];
  const asked = { shown: [] as (SpaceId | null)[], prepared: [] as unknown[], regenerated: [] as IdeaId[] };
  const work = createLessonWork({
    settle: (space) => {
      runs.push(space);
      return new Promise<void>((r) => gates.push(r));
    },
    show: (space) => void asked.shown.push(space),
    focus: () => undefined,
    prepare: async (space, from) => void asked.prepared.push(from ? [space, from] : [space]),
    regenerate: async (_space, idea) => void asked.regenerated.push(idea),
  });
  const open = async () => {
    while (gates.length) gates.shift()!();
    await settle();
  };
  return { runs, work, open, asked };
}

describe("settling a Space", () => {
  it("runs at once, in the background: ask returns before the run ends", () => {
    const w = world();
    w.work.recordChanged(A);
    expect(w.runs).toEqual([A]);
  });

  it("asks made while a run is under way become one more run after it, not one each", async () => {
    const w = world();
    w.work.recordChanged(A);
    w.work.recordChanged(A);
    w.work.recordChanged(A);
    w.work.recordChanged(A);
    expect(w.runs).toEqual([A]);
    await w.open();
    expect(w.runs).toEqual([A, A]);
    await w.open();
    await w.work.idle();
    expect(w.runs).toEqual([A, A]);
  });

  it("each Space on its own", async () => {
    const w = world();
    w.work.recordChanged(A);
    w.work.recordChanged(B);
    expect(w.runs).toEqual([A, B]);
    await w.open();
    await w.work.idle();
  });

  it("a failed run is forgotten, and the next ask runs again", async () => {
    let fail = true;
    const runs: SpaceId[] = [];
    const work = createLessonWork({
      settle: async (space) => {
        runs.push(space);
        if (fail) throw new Error("no");
      },
      show: () => undefined,
      focus: () => undefined,
      prepare: async () => undefined,
      regenerate: async () => undefined,
    });
    work.recordChanged(A);
    await work.idle();
    fail = false;
    work.recordChanged(A);
    await work.idle();
    expect(runs).toEqual([A, A]);
  });
});

describe("the moments that start lesson work", () => {
  it(
    "no Space is on screen at first; a Space newly opened is shown, settled and prepared from; another page of it " +
      "is only shown",
    async () => {
      const w = world();
      expect(w.asked.shown).toEqual([null]);
      w.work.opened(A, null);
      expect(w.asked.shown).toEqual([null, A]);
      expect(w.runs).toEqual([A]);
      expect(w.asked.prepared).toEqual([[A]]);
      w.work.opened(A, A);
      w.work.opened(null, A);
      expect(w.asked.shown).toEqual([null, A, A, null]);
      expect(w.runs).toEqual([A]);
      expect(w.asked.prepared).toEqual([[A]]);
      await w.open();
      await w.work.idle();
    },
  );

  it(
    "the app's start settles no Space; an area written prepares the Space's next idea; changed ideas are each " +
      "written afresh",
    async () => {
      const w = world();
      // No Space is settled until the learner opens it (what an earlier run left owed waits for that).
      expect(w.runs).toEqual([]);
      w.work.areaWritten(A, "a_aaaaaaaaaaaa" as AreaId);
      expect(w.asked.prepared).toEqual([[A]]);
      w.work.ideasChanged(A, ["i_1" as IdeaId, "i_2" as IdeaId]);
      expect(w.asked.regenerated).toEqual(["i_1", "i_2"]);
      await w.open();
      await w.work.idle();
    },
  );
});

describe("lesson work: a change arriving as a run ends", () => {
  it("is settled again, not lost between the last check and the run being forgotten", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let runs = 0;
    const work = createLessonWork({
      settle: () => (++runs === 1 ? gate : Promise.resolve()),
      show() {},
      focus() {},
      async prepare() {},
      async regenerate() {},
    });
    work.recordChanged(A);
    release();
    queueMicrotask(() => queueMicrotask(() => work.recordChanged(A)));
    await work.idle();
    expect(runs).toBe(2);
  });
});

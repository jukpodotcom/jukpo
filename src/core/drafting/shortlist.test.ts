import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import type { AreaId } from "../ids";
import { openRecord, type BridgeView } from "../record/record";
import type { SpaceState } from "../record/replay";
import { shortlist, wordsOf, MAX_PAIRS } from "./shortlist";

type World = Record<string, Record<string, [string, string[]][]>>;

/** Spaces, each with areas of ideas with key points: `{ Space: { Area: [[idea, [point…]]] } }`. */
async function build(world: World) {
  const record = await openRecord(fakePort());
  const spaces: Record<string, { id: string; handle: ReturnType<typeof record.space> }> = {};
  const ids: Record<string, string> = {};
  const areas: Record<string, AreaId> = {};
  for (const [title, areaList] of Object.entries(world)) {
    const id = await record.createSpace({ title });
    const handle = record.space(id);
    spaces[title] = { id, handle };
    for (const [area, ideas] of Object.entries(areaList)) {
      const a = await handle.outline.addArea({ title: area });
      areas[area] = a;
      for (const [idea, points] of ideas) {
        const i = await handle.outline.addIdea(a, { title: idea, kind: "concept" });
        ids[idea] = i;
        for (const p of points) await handle.outline.addKeyPoint(i, p);
      }
    }
  }
  const states = async (): Promise<Record<string, SpaceState>> =>
    Object.fromEntries(
      await Promise.all(Object.entries(spaces).map(async ([t, s]) => [t, await s.handle.state()] as const)),
    );
  /** The shortlist for the area just opened in `space`, against every other Space. */
  const list = async (space: string, area: string, bridges = [] as BridgeView[]) => {
    const all = await states();
    return shortlist(
      all[space]!,
      areas[area]!,
      Object.entries(all)
        .filter(([t]) => t !== space)
        .map(([, s]) => s),
      bridges,
    );
  };
  return { record, spaces, ids, areas, list, states };
}

const WORLD: World = {
  Plants: {
    "Light reactions": [
      ["Proton gradient", ["Protons pumped across the thylakoid membrane", "The gradient drives ATP synthase"]],
      ["Chlorophyll", ["Absorbs red and blue light"]],
    ],
    Roots: [["Root hairs", ["Absorb water and ions across a membrane using ATP"]]],
  },
  Cells: {
    "Cell transport": [
      ["Active transport", ["Pumps move ions across a membrane using ATP", "Against the gradient"]],
      ["Osmosis", ["Water moves across a membrane toward more solute"]],
      ["Mitosis", ["Chromosomes are separated in stages"]],
    ],
  },
};

describe("wordsOf", () => {
  it("lowercases, drops stop words and short ones, and reads a plural as its singular", () => {
    expect([...wordsOf("The Membranes of the cells: an ATP is used")].sort()).toEqual(["atp", "cell", "membrane"]);
  });
});

describe("the bridge shortlist", () => {
  it("pairs a new idea with likely ideas in OTHER Spaces, best first, and not with unrelated ones", async () => {
    const w = await build(WORLD);
    const pairs = await w.list("Plants", "Light reactions");
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs[0]!.a.id).toBe(w.ids["Proton gradient"]);
    expect(pairs[0]!.b.id).toBe(w.ids["Active transport"]);
    for (const p of pairs) {
      expect(p.a.spaceTitle).toBe("Plants");
      expect(p.a.area).toBe("Light reactions");
      expect(p.b.spaceTitle).toBe("Cells");
    }
    expect(pairs.some((p) => p.b.id === w.ids["Mitosis"])).toBe(false);
    for (let i = 1; i < pairs.length; i++) expect(pairs[i - 1]!.score).toBeGreaterThanOrEqual(pairs[i]!.score);
  });

  it(
    "never pairs ideas inside one Space, even when they are alike (Root hairs is like Active transport, but is in " +
      "Plants' other area)",
    async () => {
      const w = await build(WORLD);
      const pairs = await w.list("Plants", "Light reactions");
      expect(pairs.some((p) => p.b.id === w.ids["Root hairs"])).toBe(false);
      const inCells = await w.list("Cells", "Cell transport");
      expect(inCells.every((p) => p.a.spaceTitle === "Cells" && p.b.spaceTitle === "Plants")).toBe(true);
    },
  );

  it("is empty with no other Space, so no model is asked", async () => {
    const w = await build({ Plants: WORLD["Plants"]! });
    expect(await w.list("Plants", "Light reactions")).toEqual([]);
  });

  it("leaves out Spaces that are not live", async () => {
    const w = await build(WORLD);
    await w.record.archiveSpace(w.spaces["Cells"]!.id as never);
    const all = await w.states();
    expect(shortlist(all["Plants"]!, w.areas["Light reactions"]!, [all["Cells"]!], [])).toEqual([]);
  });

  it("is the same for the same Spaces, whatever else is asked in between", async () => {
    const w = await build(WORLD);
    const first = await w.list("Plants", "Light reactions");
    await w.list("Cells", "Cell transport");
    expect(await w.list("Plants", "Light reactions")).toEqual(first);
  });

  it("leaves out a pair that is already a bridge in any state, and one that builds on the other", async () => {
    const w = await build(WORLD);
    const first = (await w.list("Plants", "Light reactions"))[0]!;
    const bridge = await w.record.addBridge([first.a.id, first.b.id], "x");
    await w.record.setBridge(bridge, { state: "dismissed" });
    const views = await (await w.record.read()).bridges();
    const without = await w.list("Plants", "Light reactions", views);
    expect(without.some((p) => p.a.id === first.a.id && p.b.id === first.b.id)).toBe(false);

    const second = without[0]!;
    await w.spaces["Plants"]!.handle.outline.setBuildsOn(second.a.id, second.b.id);
    const none = await w.list("Plants", "Light reactions", views);
    expect(none.some((p) => p.a.id === second.a.id && p.b.id === second.b.id)).toBe(false);
  });

  it("is empty when nothing is alike", async () => {
    const w = await build({
      Music: { Basics: [["Rhythm", ["Beats in a bar"]]] },
      Cooking: { Heat: [["Braising", ["Slow heat in liquid"]]] },
    });
    expect(await w.list("Music", "Basics")).toEqual([]);
  });

  it("is at most twelve pairs, and at most three for one idea", async () => {
    const words = (n: number) => ["membrane gradient transport pump ion channel protein", `extra ${n}`];
    const few = await build({
      A: { New: [["Newcomer", words(0)]] },
      B: { Old: Array.from({ length: 20 }, (_, i) => [`Old ${i}`, words(i)] as [string, string[]]) },
    });
    expect(await few.list("A", "New")).toHaveLength(3);
    const crowd = await build({
      A: { New: Array.from({ length: 10 }, (_, i) => [`New ${i}`, words(i)] as [string, string[]]) },
      B: { Old: Array.from({ length: 10 }, (_, i) => [`Old ${i}`, words(i)] as [string, string[]]) },
    });
    expect((await crowd.list("A", "New")).length).toBeLessThanOrEqual(MAX_PAIRS);
  });
});

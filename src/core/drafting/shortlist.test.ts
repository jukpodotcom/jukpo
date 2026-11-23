import { describe, expect, it } from "vitest";
import { fakePort } from "../fake-port";
import { openRecord } from "../record";
import { shortlist, wordsOf, MAX_PAIRS } from "./shortlist";

async function build(areas: Record<string, [string, string[]][]>) {
  const record = await openRecord(fakePort());
  const id = await record.createSpace({ title: "Biology" });
  const space = record.space(id);
  const ids: Record<string, string> = {};
  const areaIds: Record<string, string> = {};
  for (const [area, ideas] of Object.entries(areas)) {
    const a = await space.addArea({ title: area });
    areaIds[area] = a;
    for (const [title, points] of ideas) {
      const i = await space.addIdea(a, { title, kind: "concept" });
      ids[title] = i;
      for (const p of points) await space.addKeyPoint(i, p);
    }
  }
  return { record, space, ids, areaIds };
}

describe("wordsOf", () => {
  it("lowercases, drops stop words and short ones, and reads a plural as its singular", () => {
    expect([...wordsOf("The Membranes of the cells: an ATP is used")].sort()).toEqual(["atp", "cell", "membrane"]);
  });
});

describe("the bridge shortlist", () => {
  const world = {
    "Light reactions": [
      ["Proton gradient", ["Protons pumped across the thylakoid membrane", "The gradient drives ATP synthase"]],
      ["Chlorophyll", ["Absorbs red and blue light"]],
    ],
    "Cell transport": [
      ["Active transport", ["Pumps move ions across a membrane using ATP", "Against the gradient"]],
      ["Osmosis", ["Water moves across a membrane toward more solute"]],
      ["Mitosis", ["Chromosomes are separated in stages"]],
    ],
  } as Record<string, [string, string[]][]>;

  it("pairs a new idea with likely ideas in other areas, best first, and not with unrelated ones", async () => {
    const { space, areaIds, ids } = await build(world);
    const state = await space.state();
    const pairs = shortlist(state, areaIds["Light reactions"] as never, []);
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs[0]!.a.id).toBe(ids["Proton gradient"]);
    expect(pairs[0]!.b.id).toBe(ids["Active transport"]);
    // Every pair crosses areas, with the opened area's idea first.
    for (const p of pairs) {
      expect(p.a.area).toBe("Light reactions");
      expect(p.b.area).not.toBe("Light reactions");
    }
    expect(pairs.some((p) => p.b.id === ids["Mitosis"])).toBe(false);
    for (let i = 1; i < pairs.length; i++) expect(pairs[i - 1]!.score).toBeGreaterThanOrEqual(pairs[i]!.score);
  });

  it("is the same for the same Space, whatever else is asked in between", async () => {
    const { space, areaIds } = await build(world);
    const state = await space.state();
    const first = shortlist(state, areaIds["Light reactions"] as never, []);
    shortlist(state, areaIds["Cell transport"] as never, []);
    expect(shortlist(state, areaIds["Light reactions"] as never, [])).toEqual(first);
  });

  it("leaves out a pair that is already a bridge in any state, and one that builds on the other", async () => {
    const { record, space, areaIds, ids } = await build(world);
    const all = shortlist(await space.state(), areaIds["Light reactions"] as never, []);
    const first = all[0]!;
    const bridge = await record.addBridge([first.a.id, first.b.id], "x");
    await record.setBridge(bridge, { state: "dismissed" });
    const views = await record.bridges();
    const without = shortlist(await space.state(), areaIds["Light reactions"] as never, views);
    expect(without.some((p) => p.a.id === first.a.id && p.b.id === first.b.id)).toBe(false);

    const second = without[0]!;
    await space.setBuildsOn(second.a.id, second.b.id);
    const none = shortlist(await space.state(), areaIds["Light reactions"] as never, views);
    expect(none.some((p) => p.a.id === second.a.id && p.b.id === second.b.id)).toBe(false);
    void ids;
  });

  it("is empty when nothing is alike, so no model is asked", async () => {
    const { space, areaIds } = await build({ Music: [["Rhythm", ["Beats in a bar"]]], Cooking: [["Braising", ["Slow heat in liquid"]]] });
    expect(shortlist(await space.state(), areaIds["Music"] as never, [])).toEqual([]);
  });

  it("is at most twelve pairs, and at most three for one idea", async () => {
    const words = (n: number) => ["membrane gradient transport pump ion channel protein"].concat([`extra ${n}`]);
    const many: Record<string, [string, string[]][]> = { New: [["Newcomer", words(0)]], Old: [] };
    for (let i = 0; i < 20; i++) many["Old"]!.push([`Old ${i}`, words(i)]);
    const { space, areaIds } = await build(many);
    const pairs = shortlist(await space.state(), areaIds["New"] as never, []);
    expect(pairs).toHaveLength(3);
    const crowd: Record<string, [string, string[]][]> = { New: [], Old: [] };
    for (let i = 0; i < 10; i++) crowd["New"]!.push([`New ${i}`, words(i)]);
    for (let i = 0; i < 10; i++) crowd["Old"]!.push([`Old ${i}`, words(i)]);
    const b = await build(crowd);
    expect(shortlist(await b.space.state(), b.areaIds["New"] as never, []).length).toBeLessThanOrEqual(MAX_PAIRS);
  });
});

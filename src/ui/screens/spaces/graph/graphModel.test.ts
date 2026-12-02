import { describe, expect, it } from "vitest";
import { fakePort } from "../../../../core/testing/fake-port";
import { openRecord } from "../../../../core/record/record";
import type { SpaceBridge, SpaceLearning } from "../../../../core";
import { dimmedIdeas, layoutOf, searchIdeas, signatureOf, spaceGraph } from "./graphModel";

const UNSTUDIED: SpaceLearning = { ideas: new Map(), ready: [], inProgress: [], nextNew: null, here: null };

async function world() {
  const record = await openRecord(fakePort());
  const id = await record.createSpace({ title: "Plants" });
  const space = record.space(id);
  const light = await space.outline.addArea({ title: "Light reactions" });
  const calvin = await space.outline.addArea({ title: "Calvin cycle" });
  await space.outline.addArea({ title: "Not opened yet" });
  const a = await space.outline.addIdea(light, {
    title: "Proton gradient",
    kind: "concept",
    afterThis: "Follow the protons.",
  });
  const b = await space.outline.addIdea(light, { title: "ATP synthase", kind: "concept" });
  const c = await space.outline.addIdea(calvin, { title: "Carbon fixation", kind: "concept" });
  await space.outline.setBuildsOn(b, a);
  const bridge = (n: number, idea: string, state: SpaceBridge["state"]): SpaceBridge => ({
    id: `b_00000000000${n}` as never,
    sentence: "s",
    state,
    by: "model",
    mine: idea as never,
    other: {
      idea: "i_zzzzzzzzzzzz" as never,
      title: "Proton pumps",
      space: "s_zzzzzzzzzzzz" as never,
      spaceTitle: "Cell energy",
    },
  });
  return {
    record,
    space,
    ids: { a, b, c, light, calvin },
    bridges: [bridge(1, a, "suggested"), bridge(2, b, "dismissed"), bridge(3, c, "kept")],
    id,
  };
}

describe("a Space as a graph", () => {
  it(
    "has the areas as groups (the empty one too), the ideas as nodes, builds-on as links, and a " +
      "stub for each live bridge to another Space",
    async () => {
      const w = await world();
      const model = spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges });
      expect(model.groups.map((g) => g.title)).toEqual(["Light reactions", "Calvin cycle", "Not opened yet"]);
      expect(model.nodes.map((n) => n.title)).toEqual(["Proton gradient", "ATP synthase", "Carbon fixation"]);
      expect(model.links).toEqual([{ source: w.ids.b, target: w.ids.a, kind: "builds" }]);
      // The dismissed bridge is not drawn; the others leave their own idea, labelled with the other Space.
      expect(model.stubs.map((s) => [s.idea, s.label, s.state])).toEqual([
        [w.ids.a, "Cell energy", "suggested"],
        [w.ids.c, "Cell energy", "kept"],
      ]);
    },
  );

  it(
    "does not lay out again, nor move the camera, when the Space is read again with the same " +
      "structure: the signature is what decides",
    async () => {
      const w = await world();
      const first = spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges });
      // A bridge kept, a rename, a key point: new objects, the same picture.
      await w.space.outline.set(w.ids.light, { title: "Light" });
      await w.space.outline.addKeyPoint(w.ids.a as never, "another");
      const again = spaceGraph({
        state: await w.space.state(),
        learning: UNSTUDIED,
        bridges: [{ ...w.bridges[0]!, state: "kept" }, ...w.bridges.slice(1)],
      });
      expect(again).not.toBe(first);
      expect(signatureOf(again)).toBe(signatureOf(first));
      // An idea added, or one moved to another area, is a different picture.
      await w.space.outline.addIdea(w.ids.calvin, { title: "New", kind: "fact" });
      expect(
        signatureOf(spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges })),
      ).not.toBe(signatureOf(first));
    },
  );

  it("lays out the same each time for a Space, and the area not opened yet is not drawn", async () => {
    const w = await world();
    const model = spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges });
    const first = layoutOf(model);
    expect(layoutOf(model)).toEqual(first);
    expect(first.groups).toHaveLength(model.groups.length - 1);
  });

  it("searches by the start of every word, in the idea's title, its area and its sentence", async () => {
    const w = await world();
    const model = spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges });
    const found = (q: string) =>
      [...searchIdeas(model, q, new Set())].map((id) => model.nodes.find((n) => n.id === id)!.title);
    expect(found("prot")).toEqual(["Proton gradient"]);
    expect(found("light")).toEqual(["Proton gradient", "ATP synthase"]);
    expect(found("calvin fix")).toEqual(["Carbon fixation"]);
    expect(found("follow protons")).toEqual(["Proton gradient"]);
    expect(found("zzz")).toEqual([]);
    expect(found("  ")).toEqual([]);
  });

  it("searches ignoring case and accents, as the window's search does", async () => {
    const w = await world();
    const cafe = await w.space.outline.addIdea(w.ids.light, { title: "Café crème", kind: "concept" });
    const model = spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges });
    expect([...searchIdeas(model, "cafe CREME", new Set())]).toEqual([cafe]);
    expect([...searchIdeas(model, "CAFÉ", new Set())]).toEqual([cafe]);
  });

  it("searches words split at punctuation, so a hyphen typed finds the words apart", async () => {
    const w = await world();
    const model = spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges });
    expect([...searchIdeas(model, "atp-synthase", new Set())]).toEqual([w.ids.b]);
    expect([...searchIdeas(model, "(proton)", new Set())]).toEqual([w.ids.a]);
  });

  it(
    "finds only ideas the area filter keeps, so the count, the highlights and Enter agree with " + "what is shown",
    async () => {
      const w = await world();
      const model = spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges });
      // "f" starts "Follow" (Proton gradient's sentence) and "fixation"; with only the Calvin cycle shown, only the
      // latter is found.
      expect([...searchIdeas(model, "f", new Set())].sort()).toEqual([w.ids.a, w.ids.c].sort());
      expect([...searchIdeas(model, "f", new Set([w.ids.calvin]))]).toEqual([w.ids.c]);
    },
  );

  it("dims what the area filter and the search leave out, and nothing when neither is used", async () => {
    const w = await world();
    const model = spaceGraph({ state: await w.space.state(), learning: UNSTUDIED, bridges: w.bridges });
    expect(dimmedIdeas(model, new Set(), new Set(), false).size).toBe(0);
    expect([...dimmedIdeas(model, new Set([w.ids.calvin]), new Set(), false)]).toEqual([w.ids.a, w.ids.b]);
    expect([...dimmedIdeas(model, new Set(), new Set([w.ids.a]), true)]).toEqual([w.ids.b, w.ids.c]);
    expect([...dimmedIdeas(model, new Set([w.ids.light]), new Set([w.ids.c]), true)].sort()).toEqual(
      [w.ids.a, w.ids.b, w.ids.c].sort(),
    );
  });
});

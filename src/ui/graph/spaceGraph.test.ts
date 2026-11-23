import { describe, expect, it } from "vitest";
import { fakePort } from "../../core/fake-port";
import { openRecord } from "../../core/record";
import { dimmedIdeas, layoutOf, searchIdeas, spaceGraph } from "./spaceGraph";

async function world() {
  const record = await openRecord(fakePort());
  const id = await record.createSpace({ title: "Plants" });
  const space = record.space(id);
  const light = await space.addArea({ title: "Light reactions" });
  const calvin = await space.addArea({ title: "Calvin cycle" });
  await space.addArea({ title: "Not opened yet" });
  const a = await space.addIdea(light, { title: "Proton gradient", kind: "concept", afterThis: "Follow the protons." });
  const b = await space.addIdea(light, { title: "ATP synthase", kind: "concept" });
  const c = await space.addIdea(calvin, { title: "Carbon fixation", kind: "concept" });
  await space.setBuildsOn(b, a);
  const bridge = await record.addBridge([a, c], "x");
  const gone = await record.addBridge([b, c], "y");
  await record.setBridge(gone, { state: "dismissed" });
  return { record, space, ids: { a, b, c, light, calvin }, bridge, id };
}

describe("a Space as a graph", () => {
  it("has the areas as groups (the empty one too), the ideas as nodes, builds-on and live bridges as links", async () => {
    const w = await world();
    const model = spaceGraph(await w.space.state(), await w.record.bridges());
    expect(model.groups.map((g) => g.title)).toEqual(["Light reactions", "Calvin cycle", "Not opened yet"]);
    expect(model.nodes.map((n) => n.title)).toEqual(["Proton gradient", "ATP synthase", "Carbon fixation"]);
    expect(model.links.map((l) => l.kind)).toEqual(["builds", "bridge"]);
    expect(model.links[0]).toEqual({ source: w.ids.b, target: w.ids.a, kind: "builds" });
    // The dismissed bridge (b to c) is not drawn; the live one joins a and c, whichever end the record lists first.
    expect([model.links[1]!.source, model.links[1]!.target].sort()).toEqual([w.ids.a, w.ids.c].sort());
  });

  it("lays out the same each time for a Space, and the ghost of the unopened area is there", async () => {
    const w = await world();
    const model = spaceGraph(await w.space.state(), await w.record.bridges());
    const first = layoutOf(model, w.id);
    expect(layoutOf(model, w.id)).toEqual(first);
    expect(first.nodes.filter((n) => n.ghost)).toHaveLength(1);
  });

  it("searches by the start of every word, in the idea's title, its area and its sentence", async () => {
    const w = await world();
    const model = spaceGraph(await w.space.state(), await w.record.bridges());
    const found = (q: string) => [...searchIdeas(model, q)].map((id) => model.nodes.find((n) => n.id === id)!.title);
    expect(found("prot")).toEqual(["Proton gradient"]);
    expect(found("light")).toEqual(["Proton gradient", "ATP synthase"]);
    expect(found("calvin fix")).toEqual(["Carbon fixation"]);
    expect(found("follow protons")).toEqual(["Proton gradient"]);
    expect(found("zzz")).toEqual([]);
    expect(found("  ")).toEqual([]);
  });

  it("dims what the area filter and the search leave out, and nothing when neither is used", async () => {
    const w = await world();
    const model = spaceGraph(await w.space.state(), await w.record.bridges());
    expect(dimmedIdeas(model, new Set(), new Set(), false).size).toBe(0);
    expect([...dimmedIdeas(model, new Set([w.ids.calvin]), new Set(), false)]).toEqual([w.ids.a, w.ids.b]);
    expect([...dimmedIdeas(model, new Set(), new Set([w.ids.a]), true)]).toEqual([w.ids.b, w.ids.c]);
    expect([...dimmedIdeas(model, new Set([w.ids.light]), new Set([w.ids.c]), true)].sort()).toEqual([w.ids.a, w.ids.b, w.ids.c].sort());
  });
});

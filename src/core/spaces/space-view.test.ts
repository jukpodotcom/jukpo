import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { createNotesDevice } from "../notes/notes-device";
import { createSpaceViews, FRESH } from "./space-view";

async function setup() {
  const port = fakePort();
  const errors: unknown[] = [];
  const device = createNotesDevice(
    port.device,
    () => 0,
    (e) => errors.push(e),
  );
  await device.load();
  return {
    port,
    device,
    views: createSpaceViews(device),
    reopen: async () => {
      await device.flush();
      const d = createNotesDevice(
        port.device,
        () => 0,
        () => undefined,
      );
      await d.load();
      return createSpaceViews(d);
    },
  };
}

describe("how each Space's page was left", () => {
  it("a Space never seen is fresh", async () => {
    expect((await setup()).views.get("s1")).toEqual(FRESH);
  });
  it("keeps each Space's state apart", async () => {
    const { views } = await setup();
    views.setAreaOpen("a", "x", true);
    views.set("a", { scroll: 300, graph: true, idea: "i1" });
    expect(views.get("a")).toMatchObject({ areas: { x: true }, scroll: 300, graph: true, idea: "i1" });
    expect(views.get("b")).toEqual(FRESH);
  });
  it("keeps folds, the open graph and its chosen idea across a restart, but not scroll or camera", async () => {
    const t = await setup();
    t.views.setAreaOpen("a", "x", true);
    t.views.setAreaOpen("a", "y", false);
    t.views.set("a", { scroll: 300, graph: true, camera: { at: { x: 1, y: 2, k: 1 }, layout: "l" } });
    expect(await t.reopen().then((v) => v.get("a"))).toEqual({ ...FRESH, areas: { x: true, y: false }, graph: true });
  });
  it(
    "opens a page as it was left, unless its route names an idea or an area, which wins; the " +
      "camera is the last one set, whenever it is read",
    async () => {
      const { views } = await setup();
      views.set("a", { scroll: 300, graph: true, idea: "i1", camera: { at: { x: 1, y: 2, k: 1 }, layout: "l" } });
      expect(views.opening("a", {})).toEqual({ graph: true, idea: "i1", scroll: 300 });
      expect(views.opening("a", { area: "x" })).toEqual({ graph: false, idea: null, scroll: null });
      views.set("a", { camera: { at: { x: 3, y: 4, k: 2 }, layout: "l" } });
      expect(views.get("a").camera).toEqual({ at: { x: 3, y: 4, k: 2 }, layout: "l" });
      views.set("a", { graph: false });
      expect(views.opening("a", {})).toMatchObject({ graph: false, idea: null, scroll: 300 });
    },
  );
  it("forgets Spaces that are gone, and areas that are gone", async () => {
    const t = await setup();
    t.views.setAreaOpen("a", "x", true);
    t.views.setAreaOpen("a", "y", true);
    t.views.set("a", { scroll: 5 });
    t.views.set("b", { graph: true });
    t.views.keepAreas("a", ["x"]);
    expect(t.views.get("a").areas).toEqual({ x: true });
    t.views.keepSpaces(["a"]);
    expect(t.views.get("b")).toEqual(FRESH);
    expect((await t.reopen()).get("b")).toEqual(FRESH);
    t.views.keepSpaces([]);
    expect(t.views.get("a")).toEqual(FRESH);
  });
  it("writes nothing for a Space left as the page would show it", async () => {
    const t = await setup();
    t.views.set("a", { scroll: 10, graph: true });
    t.views.set("a", { graph: false });
    await t.device.flush();
    expect(t.device.get().spaces).toEqual({});
  });
  it("one area's choice leaves the others' as they were", async () => {
    const { views } = await setup();
    views.setAreaOpen("a", "x", true);
    views.setAreaOpen("a", "y", false);
    views.setAreaOpen("a", "x", false);
    expect(views.get("a").areas).toEqual({ x: false, y: false });
    expect(views.get("b").areas).toEqual({});
  });
});

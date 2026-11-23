import { describe, expect, it } from "vitest";
import { createDrafting } from "./drafting";
import { fakePort } from "./fake-port";
import { createModels } from "./models";
import { openRecord } from "./record";
import { createSpaceWork, type SpaceWork } from "./spaces";
import type { AreaId } from "./ids";

const SPACE = JSON.stringify({ title: "Photosynthesis", areas: [{ title: "Light reactions", afterThis: "Explain light capture." }, { title: "Calvin cycle", afterThis: "Trace carbon fixation." }] });
const IDEAS = JSON.stringify({
  ideas: [
    { title: "Chloroplast", kind: "concept", afterThis: "Locate the reactions.", keyPoints: ["Two membranes", "Thylakoids"], buildsOn: [] },
    { title: "Proton gradient", kind: "concept", afterThis: "Follow the protons.", keyPoints: ["Pumped into the thylakoid", "Stores energy"], buildsOn: ["Chloroplast"] },
    { title: "ATP synthase", kind: "procedure", afterThis: "Say how ATP is made.", keyPoints: ["Gradient turns it", "Makes ATP"], buildsOn: ["Proton gradient"] },
  ],
});
const BRIDGES = '{"bridges":[{"pair":"p1","sentence":"Both rely on a gradient."}]}';

async function world(script: (task: string) => string[] | Error, onChange?: (work: ReturnType<typeof createSpaceWork>) => void) {
  const port = fakePort();
  await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
  await port.models.setTier("fast", { provider: "claude", model: "haiku" });
  port.models.script = (r) => script(r.task);
  const models = createModels(port.models);
  const record = await openRecord(port);
  const seen: SpaceWork[] = [];
  let changes = 0;
  const work = createSpaceWork({ models, drafting: createDrafting(models), record: () => record, changed: async () => void changes++, notify: () => { seen.push(work.state()); onChange?.(work); } });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { port, record, work, seen, settle, changes: () => changes };
}

describe("making a Space from a line", () => {
  it("drafts into the form, lets the learner edit it, and writes the Space and its areas only on Create", async () => {
    const w = await world(() => [SPACE.slice(0, 40), SPACE.slice(40)]);
    w.work.openNewSpace();
    await w.settle();
    expect(w.work.state().newSpace).toMatchObject({ open: true, phase: "ready", hasModel: true });
    w.work.setGoal("  how plants make food ");
    w.work.draftNewSpace();
    expect(w.work.state().newSpace.phase).toBe("drafting");
    await w.settle();
    const form = w.work.state().newSpace;
    expect(form.phase).toBe("ready");
    expect(form.title).toBe("Photosynthesis");
    expect(form.areas.map((a) => [a.title, a.by])).toEqual([["Light reactions", "model"], ["Calvin cycle", "model"]]);
    // Nothing is in the record yet.
    expect(await w.record.spaces()).toEqual([]);

    w.work.setTitle("Photosynthesis, simply");
    w.work.setAreaTitle(form.areas[1]!.key, "The Calvin cycle");
    w.work.removeArea(form.areas[0]!.key);
    w.work.addArea();
    w.work.setAreaTitle(w.work.state().newSpace.areas.at(-1)!.key, "Stomata");
    w.work.addArea(); // left blank: not written
    const id = await w.work.createNewSpace();
    expect(id).not.toBeNull();
    expect(w.work.state().newSpace.open).toBe(false);
    const state = await w.record.space(id!).state();
    expect(state.title).toBe("Photosynthesis, simply");
    expect(state.areas.map((a) => [a.title, a.by])).toEqual([["The Calvin cycle", "learner"], ["Stomata", "learner"]]);
    expect(w.changes()).toBeGreaterThan(0);
  });

  it("streams the title and areas as they arrive", async () => {
    const w = await world(() => [SPACE.slice(0, 30), SPACE.slice(30, 90), SPACE.slice(90)]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    w.work.draftNewSpace();
    await w.settle();
    const counts = w.seen.filter((s) => s.newSpace.phase === "drafting").map((s) => s.newSpace.areas.length);
    expect(counts.some((n) => n === 0)).toBe(true);
    expect(counts.some((n) => n >= 1)).toBe(true);
  });

  it("can be made by hand with no model, and says no model is chosen", async () => {
    const port = fakePort();
    const models = createModels(port.models);
    const record = await openRecord(port);
    const work = createSpaceWork({ models, drafting: createDrafting(models), record: () => record, changed: async () => {}, notify: () => {} });
    work.openNewSpace();
    await new Promise((r) => setTimeout(r, 0));
    expect(work.state().newSpace.hasModel).toBe(false);
    work.setGoal("anything");
    work.draftNewSpace();
    await new Promise((r) => setTimeout(r, 0));
    expect(work.state().newSpace.error?.code).toBe("NO_MODEL");
    expect(work.state().newSpace.phase).toBe("ready");
    work.setTitle("Chess");
    const id = await work.createNewSpace();
    expect((await record.space(id!).state()).title).toBe("Chess");
  });

  it("stops: what had arrived stays, no error is shown, nothing is written", async () => {
    const w = await world(() => [SPACE.slice(0, 60), SPACE.slice(60)]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    w.work.draftNewSpace();
    await Promise.resolve();
    await Promise.resolve();
    w.work.stopDrafting();
    await w.settle();
    expect(w.work.state().newSpace).toMatchObject({ phase: "ready", error: null });
    expect(await w.record.spaces()).toEqual([]);
  });

  it("a bad reply is an error in the form, and the form stays usable", async () => {
    const w = await world(() => ["I am sorry"]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    w.work.draftNewSpace();
    await w.settle();
    expect(w.work.state().newSpace.error).toMatchObject({ code: "INVALID" });
    expect(w.work.state().newSpace.areas).toHaveLength(1);
  });

  it("closing while it drafts ignores the late reply", async () => {
    const w = await world(() => [SPACE]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    w.work.draftNewSpace();
    w.work.closeNewSpace();
    await w.settle();
    expect(w.work.state().newSpace.open).toBe(false);
    expect(w.work.state().newSpace.title).toBe("");
  });
});

describe("opening an area", () => {
  async function withSpace(script: (task: string) => string[] | Error, onChange?: (work: ReturnType<typeof createSpaceWork>) => void) {
    const w = await world(script, onChange);
    const id = await w.record.createSpace({ title: "Photosynthesis" });
    const space = w.record.space(id);
    const light = await space.addArea({ title: "Light reactions", afterThis: "Explain light capture." });
    const calvin = await space.addArea({ title: "Calvin cycle" });
    const prior = await space.addIdea(calvin, { title: "Carbon fixation by the proton gradient", kind: "concept" });
    await space.addKeyPoint(prior, "Uses ATP from the proton gradient");
    return { ...w, id, space, light, calvin };
  }

  it("writes the drafted ideas with their key points and what they build on, as the model's", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS.slice(0, 50), IDEAS.slice(50)] : ['{"bridges":[]}']));
    await w.work.openArea(w.id, w.light);
    const light = (await w.space.state()).areas.find((a) => a.id === w.light)!;
    expect(light.ideas.map((i) => [i.title, i.by, i.afterThis])).toEqual([
      ["Chloroplast", "model", "Locate the reactions."],
      ["Proton gradient", "model", "Follow the protons."],
      ["ATP synthase", "model", "Say how ATP is made."],
    ]);
    expect(light.ideas[0]!.keyPoints.map((k) => k.text)).toEqual(["Two membranes", "Thylakoids"]);
    expect(light.ideas[1]!.buildsOn).toEqual([light.ideas[0]!.id]);
    expect(light.ideas[2]!.buildsOn).toEqual([light.ideas[1]!.id]);
    expect(w.work.state().opening).toEqual({});
  });

  it("streams the ideas as they arrive, and says it is drafting until it is written", async () => {
    const w = await withSpace(() => [IDEAS.slice(0, 120), IDEAS.slice(120, 260), IDEAS.slice(260)]);
    await w.work.openArea(w.id, w.light);
    const counts = w.seen.map((s) => s.opening[w.light]?.ideas.length ?? -1).filter((n) => n >= 0);
    expect(Math.max(...counts)).toBe(3);
    expect(counts.some((n) => n > 0 && n < 3)).toBe(true);
  });

  it("a bad reply writes nothing and is a failure with a reason; Retry is opening again", async () => {
    let good = false;
    const w = await withSpace((task) => (task === "area.open" ? (good ? [IDEAS] : ["definitely not json"]) : ['{"bridges":[]}']));
    await w.work.openArea(w.id, w.light);
    expect(w.work.state().opening[w.light]).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    expect((await w.space.state()).areas.find((a) => a.id === w.light)!.ideas).toEqual([]);
    good = true;
    await w.work.openArea(w.id, w.light);
    expect(w.work.state().opening[w.light]).toBeUndefined();
    expect((await w.space.state()).areas.find((a) => a.id === w.light)!.ideas).toHaveLength(3);
  });

  it("a stopped draft writes nothing and is not a failure", async () => {
    const pieces = Array.from({ length: 40 }, (_, i) => IDEAS.slice(i * 12, i * 12 + 12));
    let light = "";
    // The learner presses Stop as soon as the first idea has shown.
    const w = await withSpace(() => pieces, (work) => {
      if ((work.state().opening[light]?.ideas.length ?? 0) > 0) work.stopOpening(light as AreaId);
    });
    light = w.light;
    await w.work.openArea(w.id, w.light);
    expect(w.work.state().opening).toEqual({});
    expect((await w.space.state()).areas.find((a) => a.id === w.light)!.ideas).toEqual([]);
  });

  it("does nothing for an area that has ideas already, or one being opened", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : ['{"bridges":[]}']));
    await w.work.openArea(w.id, w.calvin);
    expect(w.port.models.requests).toHaveLength(0);
    const first = w.work.openArea(w.id, w.light);
    await w.work.openArea(w.id, w.light);
    await first;
    expect(w.port.models.requests.filter((r) => r.task === "area.open")).toHaveLength(1);
    await w.work.openArea(w.id, "a_000000000000" as AreaId);
    expect(w.work.state().opening).toEqual({});
  });

  it("proposes bridges afterwards from the shortlist, on the Fast tier, as the model's and suggested", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : [BRIDGES]));
    await w.work.openArea(w.id, w.light);
    await w.settle();
    await w.settle();
    const requests = w.port.models.requests.filter((r) => r.task === "bridge.suggest");
    expect(requests).toHaveLength(1);
    expect(requests[0]!.tier).toBe("fast");
    const bridges = await w.record.bridges();
    expect(bridges).toHaveLength(1);
    expect(bridges[0]).toMatchObject({ sentence: "Both rely on a gradient.", state: "suggested", by: "model" });
  });

  it("a bridge request that fails is not shown", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : new Error("FAILED: boom")));
    await w.work.openArea(w.id, w.light);
    await w.settle();
    await w.settle();
    expect(w.work.state().opening).toEqual({});
    expect(await w.record.bridges()).toEqual([]);
  });

  it("asks no model for bridges when nothing in the Space is alike", async () => {
    const w = await world((task) => (task === "area.open" ? [JSON.stringify({ ideas: [{ title: "Rhythm", keyPoints: ["Beats", "Bars"] }, { title: "Melody", keyPoints: ["Pitch", "Contour"] }, { title: "Harmony", keyPoints: ["Chords", "Keys"] }] })] : [BRIDGES]));
    const id = await w.record.createSpace({ title: "Music" });
    const a = await w.record.space(id).addArea({ title: "Basics" });
    await w.work.openArea(id, a);
    await w.settle();
    expect(w.port.models.requests.filter((r) => r.task === "bridge.suggest")).toHaveLength(0);
  });
});

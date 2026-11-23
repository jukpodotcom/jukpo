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
  const work = createSpaceWork({ models, drafting: createDrafting(models), record: () => record, changed: async () => void changes++ });
  work.subscribe(() => {
    seen.push(work.state());
    onChange?.(work);
  });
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
    const work = createSpaceWork({ models, drafting: createDrafting(models), record: () => record, changed: async () => {} });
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

  /** Another Space the learner studies, with an idea about the same thing. */
  const otherSpace = async (record: Awaited<ReturnType<typeof world>>["record"]) => {
    const id = await record.createSpace({ title: "Cell energy", areas: [{ title: "Transport" }] });
    const [area] = (await record.space(id).state()).areas;
    await record.space(id).addIdeas(area!.id as AreaId, [{ title: "Proton pumps", kind: "concept", keyPoints: ["Pumps move protons across a membrane", "A gradient stores energy"] }]);
    return id;
  };

  it("proposes bridges to ideas in OTHER Spaces afterwards, from the shortlist, on the Fast tier, as the model's and suggested", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : [BRIDGES]));
    await otherSpace(w.record);
    await w.work.openArea(w.id, w.light);
    await w.settle();
    await w.settle();
    const requests = w.port.models.requests.filter((r) => r.task === "bridge.suggest");
    expect(requests).toHaveLength(1);
    expect(requests[0]!.tier).toBe("fast");
    const bridges = await w.record.bridges();
    expect(bridges).toHaveLength(1);
    expect(bridges[0]).toMatchObject({ sentence: "Both rely on a gradient.", state: "suggested", by: "model" });
    // One end is in each Space.
    const mine = (await w.space.state()).areas.flatMap((a) => a.ideas.map((i) => i.id));
    expect(bridges[0]!.ends.filter((e) => mine.includes(e))).toHaveLength(1);
    expect(requests[0]!.messages[0]!.content).toContain('(Space: "Cell energy"');
    expect(requests[0]!.messages[0]!.content).toContain('(Space: "Photosynthesis"');
  });

  it("a bridge request that fails is not shown", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : new Error("FAILED: boom")));
    await otherSpace(w.record);
    await w.work.openArea(w.id, w.light);
    await w.settle();
    await w.settle();
    expect(w.work.state().opening).toEqual({});
    expect(await w.record.bridges()).toEqual([]);
  });

  it("asks no model for bridges when there is no other Space", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : [BRIDGES]));
    await w.work.openArea(w.id, w.light);
    await w.settle();
    expect(w.port.models.requests.filter((r) => r.task === "bridge.suggest")).toHaveLength(0);
  });

  it("asks no model for bridges when nothing in the Space is alike", async () => {
    const w = await world((task) => (task === "area.open" ? [JSON.stringify({ ideas: [{ title: "Rhythm", keyPoints: ["Beats", "Bars"] }, { title: "Melody", keyPoints: ["Pitch", "Contour"] }, { title: "Harmony", keyPoints: ["Chords", "Keys"] }] })] : [BRIDGES]));
    const id = await w.record.createSpace({ title: "Music" });
    await w.record.createSpace({ title: "Cooking" });
    const a = await w.record.space(id).addArea({ title: "Basics" });
    await w.work.openArea(id, a);
    await w.settle();
    expect(w.port.models.requests.filter((r) => r.task === "bridge.suggest")).toHaveLength(0);
  });
});

describe("writes are all or nothing", () => {
  /** Makes the next `n` appends to the record fail, with a message that names a path, as a disk would. */
  const failAppends = (w: Awaited<ReturnType<typeof world>>, n: number) => {
    const real = w.port.record.appendText.bind(w.port.record);
    let left = n;
    w.port.record.appendText = async (path: string, text: string) => {
      if (left-- > 0) throw new Error("ENOSPC: no space left on device, write '/home/someone/record/spaces/x'");
      return real(path, text);
    };
  };

  it("a Space and its areas are one append: a failure leaves no Space, and the second Create makes exactly one", async () => {
    const w = await world(() => [SPACE]);
    w.work.openNewSpace();
    w.work.setTitle("Chess");
    w.work.setAreaTitle(w.work.state().newSpace.areas[0]!.key, "Openings");
    w.work.addArea();
    w.work.setAreaTitle(w.work.state().newSpace.areas[1]!.key, "Endgames");
    failAppends(w, 1);
    expect(await w.work.createNewSpace()).toBeNull();
    const form = w.work.state().newSpace;
    expect(form.open).toBe(true);
    expect(form.creating).toBe(false);
    expect(form.error?.message).toBe("Something went wrong while saving, so nothing was changed. Try again.");
    expect(JSON.stringify(form.error)).not.toContain("/home");
    expect(await w.record.spaces()).toEqual([]);
    const id = await w.work.createNewSpace();
    const entries = await w.record.spaces();
    expect(entries).toHaveLength(1);
    expect((await w.record.space(id!).state()).areas.map((a) => a.title)).toEqual(["Openings", "Endgames"]);
  });

  it("an area's ideas are one append: a failure leaves the area empty and draftable", async () => {
    const w = await world((task) => (task === "area.open" ? [IDEAS] : ['{"bridges":[]}']));
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
    const area = (await w.record.space(id).state()).areas[0]!.id as AreaId;
    failAppends(w, 1);
    await w.work.openArea(id, area);
    expect(w.work.state().opening[area]).toMatchObject({ phase: "failed", error: { code: "RECORD" } });
    expect((await w.record.space(id).state()).areas[0]!.ideas).toEqual([]);
    await w.work.openArea(id, area);
    expect((await w.record.space(id).state()).areas[0]!.ideas).toHaveLength(3);
  });

  it("another device filling the area while it drafts: nothing is written, and the learner is told", async () => {
    let filled = false;
    let ids: [string, AreaId] | null = null;
    const w = await world(
      (task) => (task === "area.open" ? [IDEAS.slice(0, 100), IDEAS.slice(100)] : ['{"bridges":[]}']),
      (work) => {
        // Once the first of the ideas has shown, someone else opens the same area.
        if (!filled && ids && (work.state().opening[ids[1]]?.ideas.length ?? 0) > 0) {
          filled = true;
          void other();
        }
      },
    );
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
    const area = (await w.record.space(id).state()).areas[0]!.id as AreaId;
    ids = [id, area];
    const other = () => w.record.space(id).addIdeas(area, [{ title: "Theirs", kind: "fact", keyPoints: ["a", "b"] }]);
    await w.work.openArea(id, area);
    await new Promise((r) => setTimeout(r, 0));
    const ideas = (await w.record.space(id).state()).areas[0]!.ideas;
    expect(ideas.map((i) => i.title)).toEqual(["Theirs"]);
    expect(w.work.state().notice).toBe("“Light” was opened or removed somewhere else while it was being drafted, so nothing was written.");
    expect(w.work.state().opening).toEqual({});
    w.work.dismissNotice();
    expect(w.work.state().notice).toBeNull();
  });
});

describe("addIdeas and createSpace in the record", () => {
  it("writes a Space with its areas in one append, and an area's ideas with their key points and builds-on in one", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    let appends = 0;
    const real = port.record.appendText.bind(port.record);
    port.record.appendText = async (p: string, t: string) => (appends++, real(p, t));
    const id = await record.createSpace({ title: "S", areas: [{ title: "A" }, { title: "B", by: "model" }] });
    expect(appends).toBe(1);
    const [a] = (await record.space(id).state()).areas;
    appends = 0;
    const made = await record.space(id).addIdeas(a!.id as AreaId, [
      { title: "One", kind: "fact", keyPoints: ["1a", "1b"] },
      { title: "Two", kind: "concept", keyPoints: ["2a", "2b"], buildsOn: ["One", "Nothing", "Two"] },
    ], { ifEmpty: true });
    expect(appends).toBe(1);
    expect(made).toHaveLength(2);
    const ideas = (await record.space(id).state()).areas[0]!.ideas;
    expect(ideas.map((i) => [i.title, i.keyPoints.map((k) => k.text), i.buildsOn.length])).toEqual([["One", ["1a", "1b"], 0], ["Two", ["2a", "2b"], 1]]);
    expect(await record.space(id).addIdeas(a!.id as AreaId, [{ title: "Three", kind: "fact", keyPoints: [] }], { ifEmpty: true })).toBeNull();
    expect((await record.space(id).state()).areas[0]!.ideas).toHaveLength(2);
  });
});

describe("opening several areas, and a Space that goes", () => {
  const LIGHT_ONLY = JSON.stringify({ ideas: [
    { title: "Chloroplast", keyPoints: ["Two membranes", "Thylakoids"] },
    { title: "Photosystem II", keyPoints: ["Splits water", "Releases oxygen"], buildsOn: ["Chloroplast"] },
    { title: "Proton gradient", keyPoints: ["Pumped in", "Stores energy"] },
  ] });
  const CALVIN_ONLY = JSON.stringify({ ideas: [
    { title: "Carbon fixation", keyPoints: ["RuBisCO", "CO2"], buildsOn: ["Proton gradient"] },
    { title: "Reduction", keyPoints: ["ATP", "NADPH"] },
    { title: "Regeneration", keyPoints: ["RuBP", "G3P"] },
  ] });
  const script = (r: string) => (r === "area.open" ? [LIGHT_ONLY] : ['{"bridges":[]}']);

  async function two(onChange?: (work: ReturnType<typeof createSpaceWork>) => void) {
    const w = await world(script, onChange);
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }, { title: "Calvin" }] });
    const [light, calvin] = (await w.record.space(id).state()).areas.map((a) => a.id as AreaId);
    return { ...w, id, light: light!, calvin: calvin! };
  }

  it("opens one area at a time: the second waits, shows as queued, and sees the first's ideas as ones it may build on", async () => {
    const w = await two();
    w.port.models.script = (r) => (r.task === "area.open" ? (r.messages[0]!.content.includes('Area to open: "Calvin"') ? [CALVIN_ONLY] : [LIGHT_ONLY]) : ['{"bridges":[]}']);
    const first = w.work.openArea(w.id, w.light);
    const second = w.work.openArea(w.id, w.calvin);
    expect(w.work.state().opening[w.light]?.phase).toBe("drafting");
    expect(w.work.state().opening[w.calvin]?.phase).toBe("queued");
    await Promise.all([first, second]);
    const asked = w.port.models.requests.filter((r) => r.task === "area.open");
    expect(asked).toHaveLength(2);
    expect(asked[0]!.messages[0]!.content).toContain('"Light"');
    expect(asked[1]!.messages[0]!.content).toContain('- "Proton gradient"');
    const state = await w.record.space(w.id).state();
    // Its idea builds on the first area's: the title resolved to an id across areas.
    const fixation = state.areas[1]!.ideas[0]!;
    expect(fixation.buildsOn).toEqual([state.areas[0]!.ideas[2]!.id]);
  });

  it("Stop on a queued area takes it out of the line; nothing is asked or written for it", async () => {
    const w = await two();
    const first = w.work.openArea(w.id, w.light);
    const second = w.work.openArea(w.id, w.calvin);
    w.work.stopOpening(w.calvin);
    expect(w.work.state().opening[w.calvin]).toBeUndefined();
    await Promise.all([first, second]);
    expect(w.port.models.requests.filter((r) => r.task === "area.open")).toHaveLength(1);
    expect((await w.record.space(w.id).state()).areas[1]!.ideas).toEqual([]);
  });

  it("a Space deleted while its area drafts: the draft is ended, its job dropped, nothing written, no failure shown", async () => {
    const pieces = Array.from({ length: 40 }, (_, i) => LIGHT_ONLY.slice(i * 8, i * 8 + 8));
    let id = "";
    let gone = false;
    const w = await two((work) => {
      if (!gone && id && Object.values(work.state().opening).some((o) => o.ideas.length > 0)) {
        gone = true;
        work.forgetSpace(id as never);
      }
    });
    id = w.id;
    w.port.models.script = () => pieces;
    await w.work.openArea(w.id, w.light);
    await w.record.deleteSpace(w.id);
    expect(w.work.state().opening).toEqual({});
    expect(w.work.state().notice).toBeNull();
    expect((await w.record.space(w.id).state()).areas.flatMap((a) => a.ideas)).toEqual([]);
  });

  it("the work has its own subscription: it is told of every streamed chunk, and the workspace's snapshot is not", async () => {
    const { createWorkspace } = await import("./workspace");
    const port = fakePort();
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    port.models.script = () => Array.from({ length: 30 }, (_, i) => IDEAS.slice(i * 8, i * 8 + 8));
    const ws = createWorkspace(port);
    await ws.start();
    ws.work.openNewSpace();
    await new Promise((r) => setTimeout(r, 0));
    ws.work.setGoal("x");
    let snapshots = 0;
    let works = 0;
    ws.subscribe(() => snapshots++);
    ws.work.subscribe(() => works++);
    ws.work.draftNewSpace();
    await new Promise((r) => setTimeout(r, 10));
    expect(works).toBeGreaterThan(2);
    expect(snapshots).toBe(0);
  });
});

describe("a Space that goes, or an area removed, while its ideas are drafted", () => {
  const pieces = Array.from({ length: 40 }, (_, i) => IDEAS.slice(i * 14, i * 14 + 14));

  it("when the Space is forgotten as the reply ends: no failed job, no notice, no write, no bridge request", async () => {
    const w = await world((t) => (t === "area.open" ? [IDEAS] : [BRIDGES]));
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
    await w.record.createSpace({ title: "Other", areas: [{ title: "Proton gradient things" }] });
    const area = (await w.record.space(id as never).state()).areas[0]!.id as AreaId;
    // The Space is deleted while the write is in flight: forgetting it, then the write failing as read-only.
    const opening = w.work.openArea(id as never, area);
    await w.record.deleteSpace(id as never);
    w.work.forgetSpace(id as never);
    await opening;
    await w.settle();
    expect(w.work.state().opening).toEqual({});
    expect(w.work.state().notice).toBeNull();
    expect(w.port.models.requests.filter((r) => r.task === "bridge.suggest")).toEqual([]);
  });

  it("an area another device removed meanwhile: nothing is written, and the learner is told", async () => {
    let id = "";
    let area = "";
    let removed = false;
    const w = await world(() => pieces, (work) => {
      if (!removed && id && (work.state().opening[area]?.ideas.length ?? 0) > 0) {
        removed = true;
        void w2.record.space(id as never).remove(area as never);
      }
    });
    const w2 = w;
    id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }, { title: "Other" }] });
    area = (await w.record.space(id as never).state()).areas[0]!.id;
    await w.work.openArea(id as never, area as AreaId);
    await w.settle();
    expect(w.work.state().notice).toBe("“Light” was opened or removed somewhere else while it was being drafted, so nothing was written.");
    expect((await w.record.space(id as never).state()).areas.flatMap((a) => a.ideas)).toEqual([]);
  });
});

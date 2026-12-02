import { describe, expect, it } from "vitest";
import { createDrafting } from "../drafting";
import { fakePort } from "../testing/fake-port";
import { createModels, NEAR, type Work } from "../models/models";
import { TASKS } from "../tasks";
import { openRecord } from "../record/record";
import { createSpaceWork } from "./spaces";
import type { SpaceWork } from "./jobs";
import type { AreaId, SpaceId } from "../ids";
import { settle } from "../../../tests/support/settle";

const SPACE = JSON.stringify({
  title: "Photosynthesis",
  contexts: ["a lab", "a garden", "a classroom", "a farm", "a kitchen", "a hospital"],
  areas: [
    { title: "Light reactions", afterThis: "Explain light capture." },
    { title: "Calvin cycle", afterThis: "Trace carbon fixation." },
  ],
});
const IDEAS = JSON.stringify({
  ideas: [
    {
      title: "Chloroplast",
      kind: "concept",
      afterThis: "Locate the reactions.",
      sampleQuestion: "Why?",
      keyPoints: ["Two membranes", "Thylakoids"],
      buildsOn: [],
    },
    {
      title: "Proton gradient",
      kind: "concept",
      afterThis: "Follow the protons.",
      sampleQuestion: "Why?",
      keyPoints: ["Pumped into the thylakoid", "Stores energy"],
      buildsOn: ["Chloroplast"],
    },
    {
      title: "ATP synthase",
      kind: "procedure",
      afterThis: "Say how ATP is made.",
      sampleQuestion: "Why?",
      keyPoints: ["Gradient turns it", "Makes ATP"],
      buildsOn: ["Proton gradient"],
    },
  ],
});
const BRIDGES = '{"bridges":[{"pair":"p1","sentence":"Both rely on a gradient."}]}';

async function world(
  script: (task: string) => string[] | Error,
  onChange?: (work: ReturnType<typeof createSpaceWork>) => void,
  shown?: () => SpaceId | null,
) {
  const port = fakePort();
  await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
  await port.models.setTier("fast", { provider: "claude", model: "haiku" });
  port.models.script = (r) => script(r.task);
  const models = createModels(port.models, TASKS);
  const record = await openRecord(port);
  const seen: SpaceWork[] = [];
  let changes = 0;
  const written: [string, string][] = [];
  const work = createSpaceWork({
    modelSettings: models.settings,
    modelWork: models.work,
    drafting: createDrafting(models.asking),
    random: port.random,
    record: () => record,
    changed: async () => void changes++,
    areaWritten: (space, area) => void written.push([space, area]),
    ...(shown ? { shown } : {}),
  });
  work.subscribe(() => {
    seen.push(work.state());
    onChange?.(work);
  });
  return { port, record, models, work, seen, settle, changes: () => changes, written };
}

describe("making a Space from a line", () => {
  it(
    "sketches the Space (title, icon, areas) and saves it itself, in one change, when the " + "whole reply is in",
    async () => {
      const reply = JSON.stringify({
        title: "Photosynthesis",
        icon: "leaf",
        contexts: ["a lab", "a garden", "a classroom", "a farm", "a kitchen", "a hospital"],
        areas: [
          { title: "Light reactions", afterThis: "Explain light capture." },
          { title: "Calvin cycle", afterThis: "Trace carbon fixation." },
        ],
      });
      const w = await world(() => [reply.slice(0, 40), reply.slice(40)]);
      w.work.openNewSpace();
      await w.settle();
      expect(w.work.state().newSpace).toMatchObject({ open: true, stage: "write", hasModel: true });
      w.work.setGoal("  how plants make leaf food ");
      const made = w.work.startNewSpace();
      expect(w.work.state().newSpace).toMatchObject({ stage: "sketch", phase: "drafting" });
      // Nothing is in the record while it is being drafted.
      expect((await w.record.read()).spaces).toEqual([]);
      const result = await made;
      expect(result).toMatchObject({ here: true });
      expect(w.work.state().newSpace.open).toBe(false);
      const state = await w.record.space(result!.id).state();
      expect(state.title).toBe("Photosynthesis");
      expect(state.icon).toBe("leaf");
      expect(state.areas.map((a) => [a.title, a.by])).toEqual([
        ["Light reactions", "model"],
        ["Calvin cycle", "model"],
      ]);
      expect(w.changes()).toBeGreaterThan(0);
    },
  );

  it("keeps an icon the model chose only if it was offered, and a Space with none has none", async () => {
    const w = await world(() => [
      JSON.stringify({
        title: "Chess",
        icon: "rocket",
        contexts: ["a lab", "a garden", "a classroom", "a farm", "a kitchen", "a hospital"],
        areas: [{ title: "Openings" }],
      }),
    ]);
    w.work.openNewSpace();
    w.work.setGoal("chess");
    const made = await w.work.startNewSpace();
    expect((await w.record.space(made!.id).state()).icon).toBeNull();
  });

  it("writes the model's hue as the Space's colour, and ignores one that is not a step of the ring", async () => {
    const ctx = ["a lab", "a garden", "a classroom", "a farm", "a kitchen", "a hospital"];
    const made = async (hue: unknown) => {
      const w = await world(() => [
        JSON.stringify({ title: "Chess", hue, contexts: ctx, areas: [{ title: "Openings" }] }),
      ]);
      w.work.openNewSpace();
      w.work.setGoal("chess");
      const r = await w.work.startNewSpace();
      return (await w.record.space(r!.id).state()).colour;
    };
    expect(await made(210)).toBe("hue:210");
    expect(await made("40")).toBe("hue:40");
    // Not a hue: the core picks one, still a hue on the ring.
    expect(await made(213)).toMatch(/^hue:\d+0$/);
    expect(await made("teal")).toMatch(/^hue:\d+0$/);
  });

  it("gives each Space the model did not colour a hue the learner's other live Spaces use least", async () => {
    const w = await world(() => [
      JSON.stringify({
        title: "Chess",
        contexts: ["a lab", "a garden", "a classroom", "a farm", "a kitchen", "a hospital"],
        areas: [{ title: "Openings" }],
      }),
    ]);
    const colours: string[] = [];
    for (let i = 0; i < 36; i++) {
      w.work.openNewSpace();
      w.work.setGoal(`chess ${i}`);
      const r = await w.work.startNewSpace();
      colours.push((await w.record.space(r!.id).state()).colour!);
    }
    // 36 Spaces, 36 hues: none repeats until every hue is used.
    expect(new Set(colours).size).toBe(36);
  });

  it("streams the title and areas as they arrive", async () => {
    const w = await world(() => [SPACE.slice(0, 30), SPACE.slice(30, 90), SPACE.slice(90)]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    await w.work.startNewSpace();
    const counts = w.seen.filter((s) => s.newSpace.phase === "drafting").map((s) => s.newSpace.areas.length);
    expect(counts.some((n) => n === 0)).toBe(true);
    expect(counts.some((n) => n >= 1)).toBe(true);
  });

  it("with no model chosen says so and offers the way back to the words", async () => {
    const port = fakePort();
    const models = createModels(port.models, TASKS);
    const record = await openRecord(port);
    const work = createSpaceWork({
      modelSettings: models.settings,
      modelWork: models.work,
      drafting: createDrafting(models.asking),
      random: port.random,
      record: () => record,
      changed: async () => {},
    });
    work.openNewSpace();
    await settle();
    expect(work.state().newSpace.hasModel).toBe(false);
    work.setGoal("anything");
    expect(await work.startNewSpace()).toBeNull();
    expect(work.state().newSpace).toMatchObject({ stage: "failed", error: { code: "NO_MODEL" } });
    work.changeWords();
    expect(work.state().newSpace).toMatchObject({ stage: "write", goal: "anything", error: null });
    expect((await record.read()).spaces).toEqual([]);
  });

  it("stops: back to the words as they were, no error, nothing written", async () => {
    const w = await world(() => [SPACE.slice(0, 60), SPACE.slice(60)]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    const made = w.work.startNewSpace();
    await Promise.resolve();
    await Promise.resolve();
    w.work.stopDrafting();
    expect(await made).toBeNull();
    expect(w.work.state().newSpace).toMatchObject({ stage: "write", goal: "x", error: null, title: "", areas: [] });
    expect((await w.record.read()).spaces).toEqual([]);
  });

  it("stopping at once, before the draft has even been asked for, is honoured: the draft never starts", async () => {
    const w = await world(() => [SPACE]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    const made = w.work.startNewSpace();
    w.work.stopDrafting(); // synchronously: the icon names are still being loaded
    expect(await made).toBeNull();
    expect(w.work.state().newSpace).toMatchObject({ stage: "write", goal: "x", error: null });
    expect((await w.record.read()).spaces).toEqual([]);
  });

  it("a bad reply is a failure with the reason; Try again (start again) works once the model answers", async () => {
    let answers: string[] = ["I am sorry"];
    const w = await world(() => answers);
    w.work.openNewSpace();
    w.work.setGoal("x");
    expect(await w.work.startNewSpace()).toBeNull();
    expect(w.work.state().newSpace).toMatchObject({ stage: "failed", error: { code: "INVALID" } });
    answers = [SPACE];
    expect(await w.work.startNewSpace()).not.toBeNull();
    expect((await w.record.read()).spaces).toHaveLength(1);
  });

  it("leaving the page while it is sketched does not stop it; a page not yet started is thrown away", async () => {
    const w = await world(() => [SPACE]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    const made = w.work.startNewSpace();
    w.work.closeNewSpace();
    expect(w.work.state().newSpace).toMatchObject({ open: false, stage: "sketch" });
    expect(await made).toMatchObject({ here: false });
    expect((await w.record.read()).spaces).toHaveLength(1);
    expect(w.work.state().newSpace.open).toBe(false);

    w.work.openNewSpace();
    w.work.setGoal("never started");
    w.work.closeNewSpace();
    expect(w.work.state().newSpace).toMatchObject({ open: false, goal: "" });
  });

  it("opening the page again while a Space is being sketched shows that sketch: it is never thrown away", async () => {
    const w = await world(() => [SPACE.slice(0, 60), SPACE.slice(60)]);
    w.work.openNewSpace();
    w.work.setGoal("x");
    const first = w.work.startNewSpace();
    w.work.closeNewSpace(); // left the page
    expect(w.work.state().newSpace.open).toBe(false);
    w.work.openNewSpace(); // New space again
    expect(w.work.state().newSpace).toMatchObject({ open: true, stage: "sketch", goal: "x" });
    expect(await w.work.startNewSpace()).toBeNull(); // one at a time
    expect(await first).toMatchObject({ here: true });
    expect((await w.record.read()).spaces).toHaveLength(1);
  });
});

describe("drafting the areas of a Space that has none", () => {
  it("sketches them from its title and writes them, with the model as their author", async () => {
    const w = await world(() => [SPACE]);
    const id = await w.record.createSpace({ title: "Photosynthesis" });
    await w.work.draftAreas(id);
    expect((await w.record.space(id).state()).areas.map((a) => [a.title, a.by])).toEqual([
      ["Light reactions", "model"],
      ["Calvin cycle", "model"],
    ]);
    expect(w.work.state().areaDrafts).toEqual({});
  });
  it("streams what has arrived, says why when it fails, and writes nothing then", async () => {
    const w = await world(() => ["no JSON here"]);
    const id = await w.record.createSpace({ title: "Chess" });
    await w.work.draftAreas(id);
    expect(w.work.state().areaDrafts[id]).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    expect((await w.record.space(id).state()).areas).toEqual([]);
  });
  it("stops: nothing is written and the job is gone", async () => {
    const w = await world(() => [SPACE.slice(0, 60), SPACE.slice(60)]);
    const id = await w.record.createSpace({ title: "Chess" });
    const done = w.work.draftAreas(id);
    await Promise.resolve();
    await Promise.resolve();
    w.work.stopAreaDraft(id);
    await done;
    expect(w.work.state().areaDrafts).toEqual({});
    expect((await w.record.space(id).state()).areas).toEqual([]);
  });
  it("Stop pressed while the Space is still being read asks no model", async () => {
    const w = await world(() => [SPACE]);
    const id = await w.record.createSpace({ title: "Chess" });
    const done = w.work.draftAreas(id);
    w.work.stopAreaDraft(id);
    await done;
    expect(w.port.models.requests).toEqual([]);
    expect(w.work.state().areaDrafts).toEqual({});
  });
  it("writes nothing when areas arrived while it drafted", async () => {
    const w = await world(() => [SPACE]);
    const id = await w.record.createSpace({ title: "Chess" });
    const done = w.work.draftAreas(id);
    await w.record.space(id).outline.addArea({ title: "Openings" });
    await done;
    expect((await w.record.space(id).state()).areas.map((a) => a.title)).toEqual(["Openings"]);
  });
});

describe("opening an area", () => {
  async function withSpace(
    script: (task: string) => string[] | Error,
    onChange?: (work: ReturnType<typeof createSpaceWork>) => void,
    shown?: () => SpaceId | null,
  ) {
    const w = await world(script, onChange, shown);
    const id = await w.record.createSpace({ title: "Photosynthesis" });
    const space = w.record.space(id);
    const light = await space.outline.addArea({ title: "Light reactions", afterThis: "Explain light capture." });
    const calvin = await space.outline.addArea({ title: "Calvin cycle" });
    const prior = await space.outline.addIdea(calvin, {
      title: "Carbon fixation by the proton gradient",
      kind: "concept",
    });
    await space.outline.addKeyPoint(prior, "Uses ATP from the proton gradient");
    return { ...w, id, space, light, calvin };
  }

  it("writes the drafted ideas with their key points and what they build on, as the model's", async () => {
    const w = await withSpace((task) =>
      task === "area.open" ? [IDEAS.slice(0, 50), IDEAS.slice(50)] : ['{"bridges":[]}'],
    );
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

  it(
    "says an area's ideas were written, once they are in the record (so the lessons met first " +
      "can be written ahead), and not when it fails",
    async () => {
      const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : ['{"bridges":[]}']));
      await w.work.openArea(w.id, w.light);
      expect(w.written).toEqual([[w.id, w.light]]);
      const failing = await withSpace(() => ["not ideas"]);
      await failing.work.openArea(failing.id, failing.light);
      expect(failing.written).toEqual([]);
    },
  );

  it("streams the ideas as they arrive, and says it is drafting until it is written", async () => {
    const w = await withSpace(() => [IDEAS.slice(0, 120), IDEAS.slice(120, 260), IDEAS.slice(260)]);
    await w.work.openArea(w.id, w.light);
    const counts = w.seen.map((s) => s.opening[w.light]?.ideas.length ?? -1).filter((n) => n >= 0);
    expect(Math.max(...counts)).toBe(3);
    expect(counts.some((n) => n > 0 && n < 3)).toBe(true);
  });

  it("a bad reply writes nothing and is a failure with a reason; Retry is opening again", async () => {
    let good = false;
    const w = await withSpace((task) =>
      task === "area.open" ? (good ? [IDEAS] : ["definitely not json"]) : ['{"bridges":[]}'],
    );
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
    const w = await withSpace(
      () => pieces,
      (work) => {
        if ((work.state().opening[light]?.ideas.length ?? 0) > 0) work.stopOpening(light as AreaId);
      },
    );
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
    await record.space(id).outline.batch.addIdeas(area!.id as AreaId, [
      {
        title: "Proton pumps",
        kind: "concept",
        keyPoints: ["Pumps move protons across a membrane", "A gradient stores energy"],
      },
    ]);
    return id;
  };

  it(
    "proposes bridges to ideas in OTHER Spaces afterwards, from the shortlist, on the Fast " +
      "tier, as the model's and suggested",
    async () => {
      const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : [BRIDGES]));
      await otherSpace(w.record);
      await w.work.openArea(w.id, w.light);
      await w.settle();
      await w.settle();
      const requests = w.port.models.requests.filter((r) => r.task === "bridge.suggest");
      expect(requests).toHaveLength(1);
      expect(requests[0]!.model).toEqual({ provider: "claude", model: "haiku" });
      const bridges = await (await w.record.read()).bridges();
      expect(bridges).toHaveLength(1);
      expect(bridges[0]).toMatchObject({ sentence: "Both rely on a gradient.", state: "suggested", by: "model" });
      // One end is in each Space.
      const mine = (await w.space.state()).areas.flatMap((a) => a.ideas.map((i) => i.id));
      expect(bridges[0]!.ends.filter((e) => mine.includes(e))).toHaveLength(1);
      expect(requests[0]!.messages[0]!.content).toContain('(Space: "Cell energy"');
      expect(requests[0]!.messages[0]!.content).toContain('(Space: "Photosynthesis"');
    },
  );

  it("a bridge request is prepared ahead, nearer when its Space is on screen, read live", async () => {
    let on: SpaceId | null = null;
    const w = await withSpace(
      (task) => (task === "area.open" ? [IDEAS] : [BRIDGES]),
      undefined,
      () => on,
    );
    const works: Work[] = [];
    const ask = w.models.asking.ask.bind(w.models.asking);
    w.models.asking.ask = (task, system, messages, options) => {
      if (task === "bridge.suggest" && options?.work) works.push(options.work);
      return ask(task, system, messages, options);
    };
    await otherSpace(w.record);
    await w.work.openArea(w.id, w.light);
    await w.settle();
    await w.settle();
    expect(works).toHaveLength(1);
    expect(works[0]!.demand()).toBe("ahead");
    expect(works[0]!.distance()).toBe(NEAR.elsewhere);
    on = w.id;
    expect(works[0]!.distance()).toBe(NEAR.space);
  });

  it("a bridge request that fails is not shown", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : new Error("FAILED: boom")));
    await otherSpace(w.record);
    await w.work.openArea(w.id, w.light);
    await w.settle();
    await w.settle();
    expect(w.work.state().opening).toEqual({});
    expect(await (await w.record.read()).bridges()).toEqual([]);
  });

  it("asks no model for bridges when there is no other Space", async () => {
    const w = await withSpace((task) => (task === "area.open" ? [IDEAS] : [BRIDGES]));
    await w.work.openArea(w.id, w.light);
    await w.settle();
    expect(w.port.models.requests.filter((r) => r.task === "bridge.suggest")).toHaveLength(0);
  });

  it("asks no model for bridges when nothing in the Space is alike", async () => {
    const w = await world((task) =>
      task === "area.open"
        ? [
            JSON.stringify({
              ideas: [
                { title: "Rhythm", sampleQuestion: "Why?", keyPoints: ["Beats", "Bars"] },
                { title: "Melody", sampleQuestion: "Why?", keyPoints: ["Pitch", "Contour"] },
                { title: "Harmony", sampleQuestion: "Why?", keyPoints: ["Chords", "Keys"] },
              ],
            }),
          ]
        : [BRIDGES],
    );
    const id = await w.record.createSpace({ title: "Music" });
    await w.record.createSpace({ title: "Cooking" });
    const a = await w.record.space(id).outline.addArea({ title: "Basics" });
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

  it(
    "a Space and its areas are one append: a failure leaves no Space and says so without a " +
      "path, and the second try makes exactly one",
    async () => {
      const w = await world(() => [SPACE]);
      w.work.openNewSpace();
      w.work.setGoal("chess");
      failAppends(w, 1);
      expect(await w.work.startNewSpace()).toBeNull();
      const form = w.work.state().newSpace;
      expect(form.stage).toBe("failed");
      expect(form.error?.message).toBe("Something went wrong while saving, so nothing was changed. Try again.");
      expect(JSON.stringify(form.error)).not.toContain("/home");
      expect((await w.record.read()).spaces).toEqual([]);
      const made = await w.work.startNewSpace();
      const entries = (await w.record.read()).spaces;
      expect(entries).toHaveLength(1);
      expect((await w.record.space(made!.id).state()).areas.map((a) => a.title)).toEqual([
        "Light reactions",
        "Calvin cycle",
      ]);
    },
  );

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
    const other = () =>
      w.record.space(id).outline.batch.addIdeas(area, [{ title: "Theirs", kind: "fact", keyPoints: ["a", "b"] }]);
    await w.work.openArea(id, area);
    await settle();
    const ideas = (await w.record.space(id).state()).areas[0]!.ideas;
    expect(ideas.map((i) => i.title)).toEqual(["Theirs"]);
    expect(w.work.state().notice).toBe(
      "“Light” was opened or removed somewhere else while it was being drafted, so nothing was written.",
    );
    expect(w.work.state().opening).toEqual({});
    w.work.dismissNotice();
    expect(w.work.state().notice).toBeNull();
  });
});

describe("addIdeas and createSpace in the record", () => {
  it(
    "writes a Space with its areas in one append, and an area's ideas with their key points " + "and builds-on in one",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      let appends = 0;
      const real = port.record.appendText.bind(port.record);
      port.record.appendText = async (p: string, t: string) => (appends++, real(p, t));
      const id = await record.createSpace({ title: "S", areas: [{ title: "A" }, { title: "B", by: "model" }] });
      expect(appends).toBe(1);
      const [a] = (await record.space(id).state()).areas;
      appends = 0;
      const made = await record.space(id).outline.batch.fillArea(a!.id as AreaId, {
        ideas: [
          { title: "One", kind: "fact", keyPoints: ["1a", "1b"] },
          { title: "Two", kind: "concept", keyPoints: ["2a", "2b"], buildsOn: ["One", "Nothing", "Two"] },
        ],
      });
      expect(appends).toBe(1);
      expect(made).toHaveLength(2);
      const ideas = (await record.space(id).state()).areas[0]!.ideas;
      expect(ideas.map((i) => [i.title, i.keyPoints.map((k) => k.text), i.buildsOn.length])).toEqual([
        ["One", ["1a", "1b"], 0],
        ["Two", ["2a", "2b"], 1],
      ]);
      expect(
        await record
          .space(id)
          .outline.batch.fillArea(a!.id as AreaId, { ideas: [{ title: "Three", kind: "fact", keyPoints: [] }] }),
      ).toBeNull();
      expect((await record.space(id).state()).areas[0]!.ideas).toHaveLength(2);
    },
  );

  it(
    "a backlink makes an existing idea build on a new one in the same single append, and " +
      "touches nothing else of it",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const id = await record.createSpace({ title: "S", areas: [{ title: "A" }, { title: "B" }] });
      const [a, b] = (await record.space(id).state()).areas;
      await record.space(id).outline.batch.addIdeas(b!.id as AreaId, [
        { title: "Old", kind: "procedure", afterThis: "Do it.", keyPoints: ["x", "y"] },
        { title: "Other", kind: "fact", keyPoints: ["x", "y"] },
      ]);
      const before = (await record.space(id).state()).areas[1]!.ideas.find((i) => i.title === "Old")!;
      let appends = 0;
      const real = port.record.appendText.bind(port.record);
      port.record.appendText = async (p: string, t: string) => (appends++, real(p, t));
      const made = await record.space(id).outline.batch.fillArea(a!.id as AreaId, {
        ideas: [{ title: "New", kind: "concept", keyPoints: ["1", "2"] }],
        backlinks: [
          { from: "Old", to: "New" },
          { from: "Nobody", to: "New" },
          { from: "Old", to: "Nothing" },
        ],
      });
      expect(appends).toBe(1);
      const state = await record.space(id).state();
      const old = state.areas[1]!.ideas.find((i) => i.title === "Old")!;
      expect(old.buildsOn).toEqual([made![0]]);
      expect({ ...old, buildsOn: [] }).toEqual({ ...before, buildsOn: [] });
      expect(state.areas[1]!.ideas.find((i) => i.title === "Other")!.buildsOn).toEqual([]);
      // Not written at all when the area was not empty: no backlink either.
      appends = 0;
      expect(
        await record.space(id).outline.batch.fillArea(a!.id as AreaId, {
          ideas: [{ title: "Again", kind: "fact", keyPoints: ["1", "2"] }],
          backlinks: [{ from: "Other", to: "Again" }],
        }),
      ).toBeNull();
      expect(appends).toBe(0);
      expect((await record.space(id).state()).areas[1]!.ideas.find((i) => i.title === "Other")!.buildsOn).toEqual([]);
    },
  );
});

describe("areas of a Space, written in one change", () => {
  it(
    "fillSpace writes all of them in one append, in order after the last, or none when it " + "finds areas",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const id = await record.createSpace({ title: "S" });
      let appends = 0;
      const real = port.record.appendText.bind(port.record);
      port.record.appendText = async (p: string, t: string) => (appends++, real(p, t));
      const ids = await record
        .space(id)
        .outline.batch.fillSpace([
          { title: "One", by: "model" },
          { title: "Two", afterThis: "Say it." },
          { title: "Three" },
        ]);
      expect(appends).toBe(1);
      expect(ids).toHaveLength(3);
      expect((await record.space(id).state()).areas.map((a) => [a.title, a.afterThis, a.by])).toEqual([
        ["One", "", "model"],
        ["Two", "Say it.", "learner"],
        ["Three", "", "learner"],
      ]);
      appends = 0;
      expect(await record.space(id).outline.batch.fillSpace([{ title: "Late" }])).toBeNull();
      expect(appends).toBe(0);
      await record.space(id).outline.batch.addAreas([{ title: "Four" }]);
      expect((await record.space(id).state()).areas.map((a) => a.title)).toEqual(["One", "Two", "Three", "Four"]);
    },
  );
  it("Draft its areas that fails while writing leaves none of them", async () => {
    const w = await world(() => [SPACE]);
    const id = await w.record.createSpace({ title: "Chess" });
    const real = w.port.record.appendText.bind(w.port.record);
    w.port.record.appendText = async () => {
      throw new Error("ENOSPC");
    };
    await w.work.draftAreas(id);
    expect(w.work.state().areaDrafts[id]).toMatchObject({ phase: "failed" });
    w.port.record.appendText = real;
    expect((await w.record.space(id).state()).areas).toEqual([]);
  });
});

describe("opening areas in the order the learner likes", () => {
  it(
    "an idea of an area opened first builds on a new idea of an area opened later, when the " + "reply says so",
    async () => {
      const reply = (title: string, backlinks: unknown[] = []) =>
        JSON.stringify({
          ideas: [
            { title, kind: "concept", sampleQuestion: "Why?", keyPoints: ["a", "b"], buildsOn: [] },
            {
              title: `${title} two`,
              kind: "concept",
              sampleQuestion: "Why?",
              keyPoints: ["a", "b"],
              buildsOn: [title],
            },
            { title: `${title} three`, kind: "fact", sampleQuestion: "Why?", keyPoints: ["a", "b"], buildsOn: [] },
          ],
          backlinks,
        });
      let next = reply("Later");
      const w = await world((task) => (task === "area.open" ? [next] : [BRIDGES]));
      const id = await w.record.createSpace({ title: "S", areas: [{ title: "First" }, { title: "Second" }] });
      const [first, second] = (await w.record.space(id).state()).areas;
      // The second area is opened first.
      next = reply("Earlier");
      await w.work.openArea(id, second!.id as AreaId);
      // Then the first: one of the second's ideas cannot be learned without one of the first's new ones.
      next = reply("Later", [
        { from: "Earlier two", to: "Later" },
        { from: "Earlier two", to: "Later three" },
      ]);
      await w.work.openArea(id, first!.id as AreaId);
      const state = await w.record.space(id).state();
      const later = state.areas[0]!.ideas.find((i) => i.title === "Later")!;
      const laterThree = state.areas[0]!.ideas.find((i) => i.title === "Later three")!;
      const earlierTwo = state.areas[1]!.ideas.find((i) => i.title === "Earlier two")!;
      expect(earlierTwo.buildsOn).toEqual(
        expect.arrayContaining([later.id, laterThree.id, state.areas[1]!.ideas.find((i) => i.title === "Earlier")!.id]),
      );
      expect(earlierTwo.buildsOn).toHaveLength(3);
    },
  );
});

describe("an idea's name is its own in its Space: what builds on what is said by name", () => {
  const idea = (title: string, buildsOn: string[] = []) => ({
    title,
    kind: "concept",
    afterThis: "Explain it.",
    sampleQuestion: "Why?",
    keyPoints: ["a", "b"],
    buildsOn,
  });
  const OPENED = JSON.stringify({ ideas: [idea("pump"), idea("Turbine", ["Pump"])] });

  it(
    "a drafted idea named like one the Space has is redrafted, never written twice, and what " +
      "builds on the name builds on the Space's",
    async () => {
      const w = await world((task) =>
        task === "area.open" ? [OPENED] : task === "area.redraft" ? ['{"ideas":[]}'] : [BRIDGES],
      );
      const id = await w.record.createSpace({ title: "Power", areas: [{ title: "Water" }, { title: "Wind" }] });
      const [water, wind] = (await w.record.space(id).state()).areas;
      const [pump] = (await w.record
        .space(id)
        .outline.batch.addIdeas(water!.id as AreaId, [{ title: "Pump", kind: "concept", keyPoints: ["x", "y"] }]))!;
      await w.work.openArea(id, wind!.id as AreaId);
      // The redraft was asked to replace it, naming the idea the Space has.
      expect(w.port.models.requests.find((r) => r.task === "area.redraft")!.messages[0]!.content).toContain(
        "already has an idea called",
      );
      const state = await w.record.space(id).state();
      expect(state.areas.flatMap((a) => a.ideas.map((i) => i.title))).toEqual(["Pump", "Turbine"]);
      expect(state.areas[1]!.ideas[0]!.buildsOn).toEqual([pump]);
    },
  );

  it(
    "a name the Space came to have while the ideas were drafted is refused where they are " + "written, and nothing is",
    async () => {
      let go!: () => void;
      const gate = new Promise<void>((r) => (go = r));
      const w = await world((task) =>
        task === "area.open" ? [JSON.stringify({ ideas: [idea("Rotor"), idea("Turbine", ["Rotor"])] })] : [BRIDGES],
      );
      const real = w.port.models.complete.bind(w.port.models);
      w.port.models.complete = (request, onText, onStatus) => {
        const inner = real(request, onText, onStatus);
        return { ...inner, result: gate.then(() => inner.result) };
      };
      const id = await w.record.createSpace({ title: "Power", areas: [{ title: "Water" }, { title: "Wind" }] });
      const [water, wind] = (await w.record.space(id).state()).areas;
      const opening = w.work.openArea(id, wind!.id as AreaId);
      while (w.port.models.requests.length === 0) await w.settle();
      await w.record
        .space(id)
        .outline.batch.addIdeas(water!.id as AreaId, [{ title: "turbine", kind: "concept", keyPoints: ["x", "y"] }]);
      go();
      await opening;
      expect(w.work.state().opening[wind!.id]).toMatchObject({
        phase: "failed",
        error: { code: "RECORD", message: "This Space already has an idea called “turbine”." },
      });
      expect((await w.record.space(id).state()).areas[1]!.ideas).toEqual([]);
    },
  );
});

describe("opening several areas, and a Space that goes", () => {
  const LIGHT_ONLY = JSON.stringify({
    ideas: [
      { title: "Chloroplast", kind: "concept", sampleQuestion: "Why?", keyPoints: ["Two membranes", "Thylakoids"] },
      {
        title: "Photosystem II",
        kind: "concept",
        sampleQuestion: "Why?",
        keyPoints: ["Splits water", "Releases oxygen"],
        buildsOn: ["Chloroplast"],
      },
      { title: "Proton gradient", kind: "concept", sampleQuestion: "Why?", keyPoints: ["Pumped in", "Stores energy"] },
    ],
  });
  const CALVIN_ONLY = JSON.stringify({
    ideas: [
      {
        title: "Carbon fixation",
        kind: "concept",
        sampleQuestion: "Why?",
        keyPoints: ["RuBisCO", "CO2"],
        buildsOn: ["Proton gradient"],
      },
      { title: "Reduction", kind: "concept", sampleQuestion: "Why?", keyPoints: ["ATP", "NADPH"] },
      { title: "Regeneration", kind: "concept", sampleQuestion: "Why?", keyPoints: ["RuBP", "G3P"] },
    ],
  });
  const script = (r: string) => (r === "area.open" ? [LIGHT_ONLY] : ['{"bridges":[]}']);

  async function two(onChange?: (work: ReturnType<typeof createSpaceWork>) => void) {
    const w = await world(script, onChange);
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }, { title: "Calvin" }] });
    const [light, calvin] = (await w.record.space(id).state()).areas.map((a) => a.id as AreaId);
    return { ...w, id, light: light!, calvin: calvin! };
  }

  it(
    "opens one area at a time: the second waits, shows as queued, and sees the first's ideas " +
      "as ones it may build on",
    async () => {
      const w = await two();
      w.port.models.script = (r) =>
        r.task === "area.open"
          ? r.messages[0]!.content.includes('Area to open: "Calvin"')
            ? [CALVIN_ONLY]
            : [LIGHT_ONLY]
          : ['{"bridges":[]}'];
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
    },
  );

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

  it(
    "Stop pressed the moment an area shows as drafting, before the Space has been read, asks " +
      "nothing and writes nothing",
    async () => {
      const w = await two();
      const turn = w.work.openArea(w.id, w.light);
      expect(w.work.state().opening[w.light]?.phase).toBe("drafting");
      w.work.stopOpening(w.light);
      await turn;
      expect(w.work.state().opening).toEqual({});
      expect(w.port.models.requests.filter((r) => r.task === "area.open")).toHaveLength(0);
      expect((await w.record.space(w.id).state()).areas[0]!.ideas).toEqual([]);
    },
  );

  it(
    "a Space deleted while its area drafts: the draft is ended, its job dropped, nothing " +
      "written, no failure shown",
    async () => {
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
      await w.record.archiveSpace(w.id);
      expect(w.work.state().opening).toEqual({});
      expect(w.work.state().notice).toBeNull();
      expect((await w.record.space(w.id).state()).areas.flatMap((a) => a.ideas)).toEqual([]);
    },
  );

  it(
    "the work has its own subscription: it is told of every streamed chunk, and the " + "workspace's snapshot is not",
    async () => {
      const { createWorkspace } = await import("../workspace/workspace");
      const port = fakePort();
      await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
      port.models.script = () => Array.from({ length: 30 }, (_, i) => IDEAS.slice(i * 8, i * 8 + 8));
      const ws = createWorkspace(port);
      await ws.start();
      ws.work.openNewSpace();
      await settle();
      ws.work.setGoal("x");
      let snapshots = 0;
      let works = 0;
      ws.subscribe(() => snapshots++);
      ws.work.subscribe(() => works++);
      void ws.work.startNewSpace();
      await settle();
      expect(works).toBeGreaterThan(2);
      expect(snapshots).toBe(0);
    },
  );
});

describe("a Space that goes, or an area removed, while its ideas are drafted", () => {
  const pieces = Array.from({ length: 40 }, (_, i) => IDEAS.slice(i * 14, i * 14 + 14));

  it(
    "when the Space is forgotten as the reply ends: no failed job, no notice, no write, no " + "bridge request",
    async () => {
      const w = await world((t) => (t === "area.open" ? [IDEAS] : [BRIDGES]));
      const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
      await w.record.createSpace({ title: "Other", areas: [{ title: "Proton gradient things" }] });
      const area = (await w.record.space(id as never).state()).areas[0]!.id as AreaId;
      // The Space is deleted while the write is in flight: forgetting it, then the write failing as read-only.
      const opening = w.work.openArea(id as never, area);
      await w.record.archiveSpace(id as never);
      w.work.forgetSpace(id as never);
      await opening;
      await w.settle();
      expect(w.work.state().opening).toEqual({});
      expect(w.work.state().notice).toBeNull();
      expect(w.port.models.requests.filter((r) => r.task === "bridge.suggest")).toEqual([]);
    },
  );

  it("an area another device removed meanwhile: nothing is written, and the learner is told", async () => {
    let id = "";
    let area = "";
    let removed = false;
    const w = await world(
      () => pieces,
      (work) => {
        if (!removed && id && (work.state().opening[area]?.ideas.length ?? 0) > 0) {
          removed = true;
          void w2.record.space(id as never).outline.remove(area as never);
        }
      },
    );
    const w2 = w;
    id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }, { title: "Other" }] });
    area = (await w.record.space(id as never).state()).areas[0]!.id;
    await w.work.openArea(id as never, area as AreaId);
    await w.settle();
    expect(w.work.state().notice).toBe(
      "“Light” was opened or removed somewhere else while it was being drafted, so nothing was written.",
    );
    expect((await w.record.space(id as never).state()).areas.flatMap((a) => a.ideas)).toEqual([]);
  });
});

describe("drafting by kind: contexts, sample questions and the big picture", () => {
  const idea = (title: string, extra: Record<string, unknown> = {}) => ({
    title,
    kind: "concept",
    afterThis: "Explain it.",
    sampleQuestion: `Why ${title}?`,
    keyPoints: ["a", "b"],
    buildsOn: [],
    ...extra,
  });
  const WORDS = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
  const CONTEXTS = ["a lab", "a garden", "a classroom", "a farm", "a kitchen", "a hospital"];

  it("saves the Space's contexts with the Space, in the same change as its areas", async () => {
    const w = await world((task) => (task === "space.create" ? [SPACE] : [WORDS]));
    w.work.openNewSpace();
    await w.settle();
    w.work.setGoal("photosynthesis");
    const made = await w.work.startNewSpace();
    const state = await w.record.space(made!.id).state();
    expect(state.contexts).toEqual(CONTEXTS);
    // One write: the Space, its settings and its areas.
    expect(w.port.models.requests[0]!.task).toBe("space.create");
  });

  it("writes the contexts of a Space whose areas are drafted later, in the same change as the areas", async () => {
    const w = await world(() => [SPACE]);
    const id = await w.record.createSpace({ title: "Photosynthesis" });
    await w.work.draftAreas(id);
    const state = await w.record.space(id).state();
    expect(state.contexts).toEqual(CONTEXTS);
    expect(state.areas).toHaveLength(2);
  });

  it("a large Space (30 areas) and a 20-idea area are drafted and written whole", async () => {
    const areas = Array.from({ length: 30 }, (_, n) => ({ title: `Chapter ${n + 1}`, afterThis: "Explain it." }));
    const space = JSON.stringify({ title: "A Big Book", contexts: CONTEXTS, areas });
    const twenty = JSON.stringify({ ideas: Array.from({ length: 20 }, (_, n) => idea(`Idea ${n + 1}`)) });
    const w = await world((task) => (task === "space.create" ? [space] : task === "area.open" ? [twenty] : [WORDS]));
    const id = await w.record.createSpace({ title: "A Big Book" });
    await w.work.draftAreas(id);
    const made = (await w.record.space(id).state()).areas;
    expect(made).toHaveLength(30);
    await w.work.openArea(id, made[0]!.id as AreaId);
    expect((await w.record.space(id).state()).areas[0]!.ideas).toHaveLength(20);
  });

  it("a reply past the sanity cap saves the first ideas and tells the learner", async () => {
    const big = JSON.stringify({ ideas: Array.from({ length: 70 }, (_, n) => idea(`Idea ${n + 1}`)) });
    const w = await world((task) => (task === "area.open" ? [big] : ['{"bridges":[]}']));
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
    const area = (await w.record.space(id).state()).areas[0]!.id as AreaId;
    await w.work.openArea(id, area);
    expect((await w.record.space(id).state()).areas[0]!.ideas).toHaveLength(60);
    expect(w.work.state().notice).toMatch(
      /more ideas than Jukpo keeps in one area; the first 60 are saved\. You can split the area from its menu/,
    );
  });

  it("keeps each idea's sample question with it", async () => {
    const w = await world((task) => (task === "area.open" ? [IDEAS] : ['{"bridges":[]}']));
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
    const area = (await w.record.space(id).state()).areas[0]!.id as AreaId;
    await w.work.openArea(id, area);
    const ideas = (await w.record.space(id).state()).areas[0]!.ideas;
    expect(ideas.map((i) => i.sampleQuestion)).toEqual(["Why?", "Why?", "Why?"]);
  });

  it(
    "refused ideas are redrafted once before anything is written; an area with nothing left " + "writes nothing",
    async () => {
      const broad = idea("Broad", { keyPoints: ["1", "2", "3", "4", "5"] });
      const w = await world((task) =>
        task === "area.redraft"
          ? [JSON.stringify({ ideas: [idea("Narrower", { replaces: "Broad" })] })]
          : task === "area.open"
            ? [JSON.stringify({ ideas: [idea("A"), idea("B"), broad] })]
            : ['{"bridges":[]}'],
      );
      const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
      const area = (await w.record.space(id).state()).areas[0]!.id as AreaId;
      await w.work.openArea(id, area);
      expect((await w.record.space(id).state()).areas[0]!.ideas.map((i) => i.title)).toEqual(["A", "B", "Narrower"]);

      const bad = await world((task) => (task === "area.open" ? [JSON.stringify({ ideas: [broad] })] : ["no"]));
      const id2 = await bad.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
      const area2 = (await bad.record.space(id2).state()).areas[0]!.id as AreaId;
      await bad.work.openArea(id2, area2);
      expect(bad.work.state().opening[area2]).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
      expect((await bad.record.space(id2).state()).areas[0]!.ideas).toEqual([]);
    },
  );

  it("writes the big picture once the Space is made, from the Standard model, and never a second", async () => {
    const w = await world((task) => (task === "space.create" ? [SPACE] : [WORDS]));
    w.work.openNewSpace();
    await w.settle();
    w.work.setGoal("photosynthesis");
    const made = await w.work.startNewSpace();
    await w.settle();
    await w.work.ensureOverview(made!.id); // already written (or being): nothing more is asked
    expect(w.port.models.requests.filter((r) => r.task === "space.overview")).toHaveLength(1);
    const space = w.record.space(made!.id);
    expect(await space.teaching.overview()).toBe(WORDS);
    expect((await space.state()).overview).toMatchObject({ by: { provider: "claude-code", model: "sonnet" } });
    await w.work.ensureOverview(made!.id);
    expect(w.port.models.requests.filter((r) => r.task === "space.overview")).toHaveLength(1);
  });

  it(
    "starts the big picture the moment the Space is written, as the learner's work: it runs " +
      "with Prepare ahead off, and the Space does not wait for it",
    async () => {
      const w = await world((task) => (task === "space.create" ? [SPACE] : [WORDS]));
      const models = createModels(w.port.models, TASKS);
      await models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
      const work = createSpaceWork({
        modelSettings: models.settings,
        modelWork: models.work,
        drafting: createDrafting(models.asking),
        random: w.port.random,
        record: () => w.record,
        changed: async () => {},
      });
      work.openNewSpace();
      await w.settle();
      work.setGoal("photosynthesis");
      const made = await work.startNewSpace();
      // The Space is there and the page may open; the big picture is being written, not yet in the record.
      expect(made).not.toBeNull();
      expect(await w.record.space(made!.id).teaching.overview()).toBeNull();
      for (let i = 0; i < 20 && !(await w.record.space(made!.id).state()).overview; i++) await w.settle();
      expect(w.port.models.requests.map((r) => r.task)).toEqual(["space.create", "space.overview"]);
      expect(await w.record.space(made!.id).teaching.overview()).toBe(WORDS);
      // The feed counts it as the learner's: what they started by making the Space.
      expect(models.work.activity.view().recent.find((c) => c.task === "space.overview")).toMatchObject({
        demand: "asked",
        outcome: { kind: "done" },
      });
    },
  );

  it(
    "a Space saved whose listing then fails is still the learner's: it is landed on, its big " +
      "picture is started, and the failure is said",
    async () => {
      const w = await world((task) => (task === "space.create" ? [SPACE] : [WORDS]));
      const work = createSpaceWork({
        modelSettings: w.models.settings,
        modelWork: w.models.work,
        drafting: createDrafting(w.models.asking),
        random: w.port.random,
        record: () => w.record,
        changed: async () => {
          throw new Error("the disk went away");
        },
      });
      work.openNewSpace();
      await w.settle();
      work.setGoal("photosynthesis");
      const made = await work.startNewSpace();
      expect(made).toMatchObject({ here: true });
      expect(work.state().notice).not.toBeNull();
      for (let i = 0; i < 20 && !(await w.record.space(made!.id).state()).overview; i++) await w.settle();
      expect(await w.record.space(made!.id).teaching.overview()).toBe(WORDS);
    },
  );

  it("two windows starting an existing Space at once write one big picture", async () => {
    const w = await world(() => [WORDS]);
    const second = createSpaceWork({
      modelSettings: createModels(w.port.models, TASKS).settings,
      modelWork: createModels(w.port.models, TASKS).work,
      drafting: createDrafting(createModels(w.port.models, TASKS).asking),
      random: w.port.random,
      record: () => w.record,
      changed: async () => {},
    });
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light", afterThis: "Explain light." }] });
    await Promise.all([w.work.ensureOverview(id), second.ensureOverview(id)]);
    const log = (await w.record.space(id).state()).overview;
    expect(log).not.toBeNull();
    // Both windows asked the model, but only the first to reach the record wrote.
    expect(await w.record.space(id).teaching.overview()).toBe(WORDS);
    const again = await w.record
      .space(id)
      .teaching.setOverview("other", { provider: "claude-code", model: "x" }, { ifMissing: true });
    expect(again).toBeNull();
  });

  it("a big picture that fails its check is not written, and nothing is shown", async () => {
    const w = await world(() => ["too short"]);
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light" }] });
    await w.work.ensureOverview(id);
    expect(await w.record.space(id).teaching.overview()).toBeNull();
    expect(w.work.state().notice).toBeNull();
  });

  it("records the model that answered the call, even if the learner changes the task meanwhile", async () => {
    const w = await world(() => [WORDS]);
    const id = await w.record.createSpace({ title: "A", areas: [{ title: "One" }] });
    const tiers = w.port.models.tiers.bind(w.port.models);
    let reads = 0;
    w.port.models.tiers = async () => {
      const chosen = await tiers();
      if (++reads === 1) await w.port.models.setTier("standard", { provider: "claude", model: "opus" });
      return chosen;
    };
    await w.work.ensureOverview(id);
    const answered = w.port.models.requests.at(-1)!.model.model;
    expect((await w.record.space(id).state()).overview?.by.model).toBe(answered);
  });

  it(
    "opening its page asks for it prepared ahead: nothing with Prepare ahead off; on, a Start " +
      "meanwhile makes it the learner's",
    async () => {
      const w = await world(() => [WORDS]);
      const models = createModels(w.port.models, TASKS);
      await models.work.setSettings({ callsAtOnce: 4, prepareAhead: false });
      const work = createSpaceWork({
        modelSettings: models.settings,
        modelWork: models.work,
        drafting: createDrafting(models.asking),
        random: w.port.random,
        record: () => w.record,
        changed: async () => {},
      });
      const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light", afterThis: "Explain light." }] });
      await work.prepareOverview(id);
      expect(w.port.models.requests.filter((r) => r.task === "space.overview")).toHaveLength(0);
      // On: the page's retry is prepared ahead; the learner's Start while it runs makes it theirs, with no second call.
      await models.work.setSettings({ callsAtOnce: 4, prepareAhead: true });
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const base = w.port.models.complete.bind(w.port.models);
      w.port.models.complete = (...args) => {
        const reply = base(...args);
        return { result: held.then(() => reply.result), stop: reply.stop };
      };
      const opened = work.prepareOverview(id);
      for (let i = 0; i < 20 && models.work.activity.view().running.length === 0; i++) await w.settle();
      expect(models.work.activity.view().running.map((c) => [c.task, c.demand === "asked"])).toEqual([
        ["space.overview", false],
      ]);
      await work.ensureOverview(id);
      for (let i = 0; i < 5; i++) await w.settle();
      expect(models.work.activity.view().running.map((c) => [c.task, c.demand === "asked"])).toEqual([
        ["space.overview", true],
      ]);
      release();
      await opened;
      expect(w.port.models.requests.filter((r) => r.task === "space.overview")).toHaveLength(1);
      expect(await w.record.space(id).teaching.overview()).toBe(WORDS);
    },
  );

  it("a Start while the page's try reads the settings, with Prepare ahead off, still has it written", async () => {
    const w = await world(() => [WORDS]);
    const models = createModels(w.port.models, TASKS);
    await models.work.setSettings({ callsAtOnce: 4, prepareAhead: false });
    const work = createSpaceWork({
      modelSettings: models.settings,
      modelWork: models.work,
      drafting: createDrafting(models.asking),
      random: w.port.random,
      record: () => w.record,
      changed: async () => {},
    });
    const id = await w.record.createSpace({ title: "P", areas: [{ title: "Light", afterThis: "Explain light." }] });
    const opened = work.prepareOverview(id);
    await work.ensureOverview(id);
    await opened;
    expect(w.port.models.requests.filter((r) => r.task === "space.overview")).toHaveLength(1);
    expect(await w.record.space(id).teaching.overview()).toBe(WORDS);
  });

  it("is asked for after the areas of a Space that had none are written", async () => {
    const w = await world((task) => (task === "space.create" ? [SPACE] : [WORDS]));
    const id = await w.record.createSpace({ title: "Photosynthesis" });
    await w.work.draftAreas(id);
    await w.settle();
    expect(await w.record.space(id).teaching.overview()).toBe(WORDS);
  });
});

describe("narrowing a whole discipline at entry", () => {
  const ask = JSON.stringify({
    ask: { question: "Which part of chemistry first?", choices: ["General chemistry", "Organic chemistry"] },
  });
  /** Asks about "Chemistry" if it may; maps anything else. Records what each request said. */
  const script =
    (seen: string[]) =>
    (task: string, content = "") => {
      void task;
      seen.push(content);
      return [content.includes("is allowed.") ? ask : SPACE];
    };
  async function asking(seen: string[]) {
    const w = await world(() => ["{}"]);
    w.port.models.script = (r) => script(seen)(r.task, r.messages[0]!.content);
    w.work.openNewSpace();
    await w.settle();
    w.work.setGoal("Chemistry");
    return w;
  }

  it("shows the question, and a choice is one new request with the line as context that cannot ask again", async () => {
    const seen: string[] = [];
    const w = await asking(seen);
    expect(await w.work.startNewSpace()).toBeNull();
    expect(w.work.state().newSpace).toMatchObject({
      stage: "ask",
      goal: "Chemistry",
      question: { choices: ["General chemistry", "Organic chemistry"] },
    });
    expect((await w.record.read()).spaces).toEqual([]);
    const made = await w.work.answerQuestion({ choice: 1 });
    expect(made).toMatchObject({ here: true });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain(JSON.stringify("Organic chemistry"));
    expect(seen[1]).toContain(`first wrote, as a JSON string: ${JSON.stringify("Chemistry")}`);
    expect(seen[1]).toContain("not allowed.");
    expect((await w.record.space(made!.id).state()).title).toBe("Photosynthesis");
  });

  it("Keep maps the broad line without asking; so does words of their own", async () => {
    const seen: string[] = [];
    const w = await asking(seen);
    await w.work.startNewSpace();
    expect(await w.work.answerQuestion({ keep: true })).not.toBeNull();
    expect(seen[1]).toContain(JSON.stringify("Chemistry"));
    expect(seen[1]).not.toContain("first wrote");
    expect(seen[1]).toContain("not allowed.");
    const other = await asking([]);
    await other.work.startNewSpace();
    expect(await other.work.answerQuestion({ words: "   " })).toBeNull();
    expect(other.work.state().newSpace.stage).toBe("ask");
    expect(await other.work.answerQuestion({ words: " the periodic table " })).not.toBeNull();
  });

  it("asks once for a line: Back and Create again maps it; a nonsense choice does nothing", async () => {
    const seen: string[] = [];
    const w = await asking(seen);
    await w.work.startNewSpace();
    expect(await w.work.answerQuestion({ choice: 5 })).toBeNull();
    w.work.changeWords();
    expect(w.work.state().newSpace).toMatchObject({ stage: "write", goal: "Chemistry", question: null });
    expect(await w.work.startNewSpace()).not.toBeNull();
    expect(seen[1]).toContain("not allowed.");
  });

  it("keeps the question when the page is left, and a failed choice is tried again without asking", async () => {
    let failed = false;
    const w = await world(() => ["{}"]);
    w.port.models.script = (r) =>
      r.messages[0]!.content.includes("is allowed.") ? [ask] : !failed && (failed = true) ? new Error("boom") : [SPACE];
    w.work.openNewSpace();
    await w.settle();
    w.work.setGoal("Chemistry");
    await w.work.startNewSpace();
    w.work.closeNewSpace();
    expect(w.work.state().newSpace).toMatchObject({ open: false, stage: "ask" });
    w.work.openNewSpace();
    expect(w.work.state().newSpace).toMatchObject({ open: true, stage: "ask" });
    expect(await w.work.answerQuestion({ choice: 0 })).toBeNull();
    expect(w.work.state().newSpace.stage).toBe("failed");
    expect(await w.work.startNewSpace()).not.toBeNull();
  });
});

it("forgetting a Space ends the big picture being written for it", async () => {
  const words = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
  const { work, record, port } = await world(() => [words]);
  const id = await record.createSpace({ title: "A", areas: [{ title: "One" }] });
  const complete = port.models.complete.bind(port.models);
  let open!: () => void;
  const hold = new Promise<void>((r) => {
    open = r;
  });
  let began!: () => void;
  const started = new Promise<void>((r) => {
    began = r;
  });
  let stopped = false;
  port.models.complete = (...args) => {
    const reply = complete(...args);
    began();
    return {
      result: hold.then(() => reply.result),
      stop: () => {
        stopped = true;
        reply.stop();
      },
    };
  };
  const drafting = work.ensureOverview(id);
  await started;
  work.forgetSpace(id);
  await record.archiveSpace(id);
  try {
    expect(stopped).toBe(true);
  } finally {
    open();
    await drafting;
  }
});

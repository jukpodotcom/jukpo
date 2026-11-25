/** Adding the learner's own area or idea to a Space (`addArea`, `addIdea` in spaces.ts), through the fake model and an in-memory record. */
import { describe, expect, it } from "vitest";
import { createDrafting } from "../drafting";
import { fakePort } from "../testing/fake-port";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { openRecord } from "../record/record";
import { ADD_LIMITS, createSpaceWork, newAreaProblem, newIdeaProblem, type SpaceWork } from "./spaces";
import type { AreaId } from "../ids";
import type { CompleteRequest } from "../port";
import { readEvents } from "../record/log";

const IDEAS = JSON.stringify({
  ideas: [
    { title: "Leaf layers", kind: "concept", afterThis: "Describe a leaf's layers.", sampleQuestion: "What are a leaf's layers?", keyPoints: ["The epidermis covers it", "The mesophyll holds the chloroplasts"], buildsOn: [] },
    { title: "Stomata", kind: "concept", afterThis: "Explain what stomata do.", sampleQuestion: "What do stomata do?", keyPoints: ["They let gases in and out", "Guard cells open and close them"], buildsOn: ["Leaf layers"] },
  ],
});
const IDEA = (extra: Record<string, unknown> = {}) => JSON.stringify({ idea: { kind: "concept", afterThis: "Explain why leaves look green.", sampleQuestion: "Why do most leaves look green?", keyPoints: ["Chlorophyll absorbs red and blue light", "Green light is reflected"], buildsOn: ["Photosystem II"], ...extra } });

async function world(script: (request: CompleteRequest) => readonly string[] | Error) {
  const port = fakePort();
  await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
  await port.models.setTier("fast", { provider: "claude", model: "haiku" });
  port.models.script = script;
  const models = createModels(port.models, TASKS);
  const record = await openRecord(port);
  const seen: SpaceWork[] = [];
  const work = createSpaceWork({ models, drafting: createDrafting(models), random: port.random, record: () => record, changed: async () => {} });
  work.subscribe(() => seen.push(work.state()));
  const id = await record.createSpace({ title: "Photosynthesis" });
  const space = record.space(id);
  const light = await space.addArea({ title: "Light reactions", afterThis: "Explain light capture.", by: "model" });
  await space.addIdeas(light, [{ title: "Photosystem II", kind: "concept", keyPoints: ["Light excites chlorophyll", "Water is split"], by: "model" }]);
  return { port, record, work, seen, id, space, light };
}
const areaOf = async (w: Awaited<ReturnType<typeof world>>, area: string) => (await w.space.state()).areas.find((a) => a.id === area)!;

describe("adding an area", () => {
  it("writes the learner's area, with what it should cover, and opens it: its ideas drafted as for any area", async () => {
    const w = await world((r) => (r.task === "area.open" ? [IDEAS] : ['{"bridges":[]}']));
    const added = await w.work.addArea(w.id, { title: "  Leaf   structure ", covers: "Where in the leaf it all happens." });
    expect(added).toMatchObject({ area: expect.stringMatching(/^a_/) });
    const area = (added as { area: AreaId }).area;
    // Opened at once, as the learner's Open would: the row shows its draft the moment it appears.
    expect(w.work.state().opening[area]).toBeDefined();
    await new Promise((r) => setTimeout(r, 20));
    const state = await w.space.state();
    expect(state.areas.map((a) => [a.title, a.by])).toEqual([["Light reactions", "model"], ["Leaf structure", "learner"]]);
    expect(state.areas[1]!.afterThis).toBe("Where in the leaf it all happens.");
    expect(state.areas[1]!.ideas.map((i) => [i.title, i.by])).toEqual([["Leaf layers", "model"], ["Stomata", "model"]]);
    // The request is the open-area request, with the learner's words as data.
    const open = w.port.models.requests.find((r) => r.task === "area.open")!;
    expect(open.messages[0]!.content).toContain('Area to open: "Leaf structure"');
    expect(open.messages[0]!.content).toContain('What it covers: "Where in the leaf it all happens."');
    // History reads it naturally: the learner's area, then the model's ideas.
    const lines = (await w.space.history()).map((h) => h.text);
    expect(lines).toContain("Added the area “Leaf structure”");
    expect(lines).toContain("Opened “Leaf structure”: 2 ideas drafted");
  });

  it("a stopped or failed draft of the added area leaves the area, not opened, with Open again", async () => {
    let good = false;
    const w = await world((r) => (r.task === "area.open" ? (good ? [IDEAS] : ["no"]) : ['{"bridges":[]}']));
    const { area } = (await w.work.addArea(w.id, { title: "Leaf structure", covers: "" })) as { area: AreaId };
    await new Promise((r) => setTimeout(r, 20));
    expect(w.work.state().opening[area]).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    expect((await areaOf(w, area)).ideas).toEqual([]);
    good = true;
    await w.work.openArea(w.id, area);
    expect((await areaOf(w, area)).ideas).toHaveLength(2);
  });

  it("refuses an empty name or one the Space has (ignoring case and spacing), and writes nothing", async () => {
    const w = await world(() => [IDEAS]);
    expect(await w.work.addArea(w.id, { title: "   ", covers: "x" })).toEqual({ problem: "Give the area a name." });
    expect(await w.work.addArea(w.id, { title: "light  REACTIONS", covers: "" })).toEqual({ problem: "This Space already has an area called “Light reactions”." });
    expect((await w.space.state()).areas).toHaveLength(1);
    expect(w.port.models.requests).toHaveLength(0);
    const state = await w.space.state();
    expect(newAreaProblem(state, "Calvin cycle")).toBeNull();
  });

  it("keeps at most the caps of the learner's name and line", async () => {
    const w = await world(() => new Error("offline"));
    const { area } = (await w.work.addArea(w.id, { title: "n".repeat(ADD_LIMITS.area.name + 5), covers: "c".repeat(ADD_LIMITS.area.line + 5) })) as { area: AreaId };
    const added = await areaOf(w, area);
    expect(added.title).toHaveLength(ADD_LIMITS.area.name);
    expect(added.afterThis).toHaveLength(ADD_LIMITS.area.line);
  });
});

describe("adding an idea", () => {
  it("drafts its key points within the Space and the area, then writes it last in the area: named by the learner, its key points by the model, a New idea", async () => {
    const w = await world((r) => (r.task === "idea.draft" ? [IDEA()] : ["?"]));
    const id = await w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "The colour of chlorophyll." });
    expect(id).toMatch(/^i_/);
    const area = await areaOf(w, w.light);
    expect(area.ideas.map((i) => i.title)).toEqual(["Photosystem II", "Why leaves are green"]);
    const idea = area.ideas[1]!;
    expect(idea).toMatchObject({ id, by: "learner", kind: "concept", afterThis: "Explain why leaves look green.", sampleQuestion: "Why do most leaves look green?" });
    expect(idea.keyPoints.map((k) => k.text)).toEqual(["Chlorophyll absorbs red and blue light", "Green light is reflected"]);
    // In the record: the idea is the learner's, its key points the model's.
    const events = await readEvents(w.port, [`spaces/${w.id}`]);
    expect(events.filter((e) => e.kind === "idea.create" && e.idea === id).map((e) => (e as { by?: string }).by)).toEqual(["learner"]);
    expect(events.filter((e) => e.kind === "keyPoint.create" && e.idea === id).map((e) => (e as { by?: string }).by)).toEqual(["model", "model"]);
    expect(idea.buildsOn).toEqual([area.ideas[0]!.id]);
    expect(w.work.state().adding).toEqual({});
    const request = w.port.models.requests[0]!;
    expect(request.task).toBe("idea.draft");
    expect(request.messages[0]!.content).toContain(`The learner's line on what it is: "The colour of chlorophyll."`);
    expect((await w.space.history()).map((h) => h.text)).toContain("Added the idea “Why leaves are green” to “Light reactions”");
  });

  it("shows the key points as they stream, and writes nothing until the whole draft has passed", async () => {
    const text = IDEA();
    const counts: number[] = [];
    const w = await world(() => Array.from({ length: 10 }, (_, i) => text.slice(Math.floor((text.length * i) / 10), Math.floor((text.length * (i + 1)) / 10))));
    w.work.subscribe(() => {
      const job = w.work.state().adding[w.light];
      if (job?.phase === "drafting") counts.push(job.keyPoints.length);
    });
    const before = (await areaOf(w, w.light)).ideas.length;
    const going = w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "" });
    expect(w.work.state().adding[w.light]).toMatchObject({ phase: "drafting", title: "Why leaves are green" });
    expect((await areaOf(w, w.light)).ideas).toHaveLength(before);
    await going;
    expect(counts.some((n) => n === 1)).toBe(true);
    expect((await areaOf(w, w.light)).ideas).toHaveLength(before + 1);
  });

  it("a failure writes nothing and says why; Try again sends the learner's words again", async () => {
    let reply = "not json";
    const w = await world(() => [reply]);
    expect(await w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "Colour" })).toBeNull();
    expect(w.work.state().adding[w.light]).toMatchObject({ phase: "failed", title: "Why leaves are green", about: "Colour", error: { code: "INVALID", message: expect.stringContaining("did not answer") } });
    expect((await areaOf(w, w.light)).ideas).toHaveLength(1);
    reply = IDEA();
    expect(await w.work.retryIdea(w.light)).toMatch(/^i_/);
    expect(w.port.models.requests.at(-1)!.messages[0]!.content).toContain(`"Colour"`);
    expect((await areaOf(w, w.light)).ideas.map((i) => i.title)).toEqual(["Photosystem II", "Why leaves are green"]);
  });

  it("a draft the size test refuses twice fails with a sentence for the learner, and writes nothing", async () => {
    const w = await world(() => [IDEA({ keyPoints: ["1", "2", "3", "4", "5"] })]);
    await w.work.addIdea(w.id, w.light, { title: "Everything about leaves", about: "" });
    expect(w.work.state().adding[w.light]).toMatchObject({ phase: "failed", error: { code: "INVALID", message: "The model could not draft “Everything about leaves” as one small idea. A narrower name may help." } });
    expect(w.port.models.requests).toHaveLength(2);
    expect((await areaOf(w, w.light)).ideas).toHaveLength(1);
  });

  it("Stop ends the draft: nothing is written and it is not a failure; Cancel puts a failure away", async () => {
    const w = await world(() => Array.from({ length: 40 }, () => " "));
    // Ended the moment the model has been asked, before its reply is whole.
    let once = true;
    const off = w.work.subscribe(() => {
      if (once && w.port.models.requests.length > 0 && w.work.state().adding[w.light]?.phase === "drafting") {
        once = false;
        w.work.stopIdea(w.light);
      }
    });
    const going = w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "" });
    expect(await going).toBeNull();
    off();
    expect(w.work.state().adding).toEqual({});
    expect(w.seen.some((s) => s.adding[w.light]?.phase === "failed")).toBe(false);
    expect((await areaOf(w, w.light)).ideas).toHaveLength(1);

    w.port.models.script = () => new Error("offline");
    await w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "" });
    expect(w.work.state().adding[w.light]?.phase).toBe("failed");
    w.work.stopIdea(w.light);
    expect(w.work.state().adding).toEqual({});
  });

  it("one idea at a time per area: a second while one drafts does nothing", async () => {
    const w = await world(() => [IDEA()]);
    const first = w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "" });
    expect(await w.work.addIdea(w.id, w.light, { title: "Another", about: "" })).toBeNull();
    await first;
    expect(w.port.models.requests).toHaveLength(1);
  });

  it("refuses a name the Space has, by the core's own check, before asking", async () => {
    const w = await world(() => [IDEA()]);
    const state = await w.space.state();
    expect(newIdeaProblem(state, "photosystem  ii")).toBe("This Space already has an idea called “Photosystem II”.");
    expect(newIdeaProblem(state, " ")).toBe("Give the idea a name.");
    expect(newIdeaProblem(state, "Why leaves are green")).toBeNull();
    await w.work.addIdea(w.id, w.light, { title: "Photosystem II", about: "" });
    expect(w.work.state().adding[w.light]).toMatchObject({ phase: "failed", error: { message: "This Space already has an idea called “Photosystem II”." } });
    expect(w.port.models.requests).toHaveLength(0);
  });

  it("a Space that goes while the idea drafts ends it: nothing is written or reported", async () => {
    const w = await world(() => Array.from({ length: 40 }, () => " "));
    // Ended the moment the model has been asked, before its reply is whole.
    let once = true;
    const off = w.work.subscribe(() => {
      if (once && w.port.models.requests.length > 0 && w.work.state().adding[w.light]?.phase === "drafting") {
        once = false;
        w.work.forgetSpace(w.id);
      }
    });
    const going = w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "" });
    expect(await going).toBeNull();
    off();
    expect(w.work.state().adding).toEqual({});
    expect(w.seen.some((s) => s.adding[w.light]?.phase === "failed")).toBe(false);
  });

  it("an area removed meanwhile is a failure that says so, and nothing is written", async () => {
    const w = await world(() => [IDEA()]);
    await w.space.remove(w.light);
    expect(await w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "" })).toBeNull();
    expect(w.work.state().adding[w.light]).toMatchObject({ phase: "failed", error: { message: "That Space or area is no longer there, so nothing was saved." } });
  });

  /** The draft waits for `go()` before it answers, so a test can change the record while it is in flight. */
  const held = () => {
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    return { go, gate };
  };

  it("an area removed, split or merged away while the idea drafts takes nothing: the save fails and says so", async () => {
    for (const change of ["remove", "split", "merge"] as const) {
      const { go, gate } = held();
      const w = await world(() => [IDEA()]);
      const other = await w.space.addArea({ title: "Calvin cycle" });
      const real = w.port.models.complete.bind(w.port.models);
      w.port.models.complete = (request, onText, onStatus) => {
        const inner = real(request, onText, onStatus);
        return { ...inner, result: gate.then(() => inner.result) };
      };
      const going = w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "" });
      while (w.port.models.requests.length === 0) await new Promise((r) => setTimeout(r, 0));
      const ideas = (await areaOf(w, w.light)).ideas.map((i) => i.id);
      if (change === "remove") await w.space.remove(w.light);
      else if (change === "split") await w.space.splitArea(w.light, [{ title: "A", ideas }, { title: "B", ideas: [] }]);
      else await w.space.mergeAreas([w.light], other);
      go();
      expect(await going, change).toBeNull();
      expect(w.work.state().adding[w.light], change).toMatchObject({ phase: "failed", error: { code: "RECORD", message: "That Space or area is no longer there, so nothing was saved." } });
      const titles = (await w.space.state()).areas.flatMap((a) => a.ideas.map((i) => i.title));
      expect(titles, change).not.toContain("Why leaves are green");
    }
  });

  it("an idea of the same name that came while it drafted (another device, another area) is not written twice", async () => {
    const { go, gate } = held();
    const w = await world(() => [IDEA()]);
    const real = w.port.models.complete.bind(w.port.models);
    w.port.models.complete = (request, onText, onStatus) => {
      const inner = real(request, onText, onStatus);
      return { ...inner, result: gate.then(() => inner.result) };
    };
    const going = w.work.addIdea(w.id, w.light, { title: "Why leaves are green", about: "" });
    while (w.port.models.requests.length === 0) await new Promise((r) => setTimeout(r, 0));
    const other = await w.space.addArea({ title: "Pigments" });
    await w.space.addIdea(other, { title: "why leaves  are GREEN", kind: "concept" });
    go();
    expect(await going).toBeNull();
    expect(w.work.state().adding[w.light]).toMatchObject({ phase: "failed", error: { message: "This Space already has an idea called “why leaves  are GREEN”." } });
    expect((await areaOf(w, w.light)).ideas).toHaveLength(1);
  });

  it("Stop then an immediate second Add leaves one draft: the first, settling late, neither writes nor clears the second", async () => {
    const { go, gate } = held();
    const w = await world((r) => [r.messages[0]!.content.includes('"First"') ? IDEA({ afterThis: "Explain the first." }) : IDEA()]);
    const real = w.port.models.complete.bind(w.port.models);
    let n = 0;
    w.port.models.complete = (request, onText, onStatus) => {
      const inner = real(request, onText, onStatus);
      // The first draft ignores Stop until let go: as a slow provider might.
      return n++ === 0 ? { ...inner, result: gate.then(() => inner.result) } : inner;
    };
    const first = w.work.addIdea(w.id, w.light, { title: "First", about: "" });
    while (w.port.models.requests.length === 0) await new Promise((r) => setTimeout(r, 0));
    w.work.stopIdea(w.light);
    const second = w.work.addIdea(w.id, w.light, { title: "Second", about: "" });
    go();
    expect(await first).toBeNull();
    expect(await second).toMatch(/^i_/);
    expect((await areaOf(w, w.light)).ideas.map((i) => i.title)).toEqual(["Photosystem II", "Second"]);
    expect(w.work.state().adding).toEqual({});
  });
});

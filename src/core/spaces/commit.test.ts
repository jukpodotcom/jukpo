/**
 * Every Spaces workflow that writes: once the record has the change, what only follows it (the record read again so the
 * window shows it) failing is said beside it, never shown as a failure to try again (Try again would write it twice).
 */
import { describe, expect, it } from "vitest";
import { createDrafting } from "../drafting";
import { fakePort } from "../testing/fake-port";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { openRecord } from "../record/record";
import { createSpaceWork } from "./spaces";
import type { CompleteRequest } from "../port";
import { settle } from "../../../tests/support/settle";

const IDEAS = JSON.stringify({
  name: "Leaf structure",
  ideas: [
    {
      title: "Leaf layers",
      kind: "concept",
      afterThis: "Describe a leaf's layers.",
      sampleQuestion: "What are a leaf's layers?",
      keyPoints: ["The epidermis covers it", "The mesophyll holds the chloroplasts"],
      buildsOn: [],
    },
    {
      title: "Stomata",
      kind: "concept",
      afterThis: "Explain what stomata do.",
      sampleQuestion: "What do stomata do?",
      keyPoints: ["They let gases in and out", "Guard cells open and close them"],
      buildsOn: ["Leaf layers"],
    },
  ],
});
const IDEA = JSON.stringify({
  idea: {
    name: "Why leaves are green",
    kind: "concept",
    afterThis: "Explain why leaves look green.",
    sampleQuestion: "Why do most leaves look green?",
    keyPoints: ["Chlorophyll absorbs red and blue light", "Green light is reflected"],
    buildsOn: [],
  },
});
const AREAS = JSON.stringify({
  title: "Chess",
  contexts: ["a club", "a park", "a school", "a cafe", "a train", "a tournament"],
  areas: [
    { title: "Openings", afterThis: "Start a game well." },
    { title: "Endgames", afterThis: "Finish a won game." },
  ],
});
/** The window is told it could not read the record again: the change is saved, and may not show yet. */
const UNREAD = /could not be read again/;

async function world(script: (request: CompleteRequest) => readonly string[] | Error) {
  const port = fakePort();
  await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
  await port.models.setTier("fast", { provider: "claude", model: "haiku" });
  port.models.script = script;
  const models = createModels(port.models, TASKS);
  const record = await openRecord(port);
  let unreadable = false;
  const work = createSpaceWork({
    modelSettings: models.settings,
    modelWork: models.work,
    drafting: createDrafting(models.asking),
    random: port.random,
    record: () => record,
    changed: async () => {
      if (unreadable) throw new Error("EACCES: permission denied, scandir '/home/someone/record/spaces'");
    },
  });
  const id = await record.createSpace({ title: "Photosynthesis" });
  const space = record.space(id);
  const light = await space.outline.addArea({
    title: "Light reactions",
    afterThis: "Explain light capture.",
    by: "model",
  });
  return { record, work, id, space, light, unreadable: () => void (unreadable = true) };
}

describe("a change written whose record then cannot be read again", () => {
  it("an added area is added, and opened: no problem to fix and no failed draft, only the notice", async () => {
    const w = await world((r) => (r.task === "area.open" ? [IDEAS] : ['{"bridges":[]}']));
    w.unreadable();
    const added = await w.work.addArea(w.id, { title: "Leaf structure", covers: "" });
    expect(added).toMatchObject({ area: expect.stringMatching(/^a_/) });
    if (!("area" in added)) throw new Error(added.problem);
    const area = added.area;
    await settle();
    expect(w.work.state().opening[area]).toBeUndefined();
    expect((await w.space.state()).areas.find((a) => a.id === area)!.ideas).toHaveLength(2);
    expect(w.work.state().notice).toMatch(UNREAD);
    expect(w.work.state().notice).not.toContain("/home/someone");
  });

  it("an opened area's ideas are written, and the area is not shown as failed", async () => {
    const w = await world((r) => (r.task === "area.open" ? [IDEAS] : ['{"bridges":[]}']));
    w.unreadable();
    await w.work.openArea(w.id, w.light);
    expect(w.work.state().opening[w.light]).toBeUndefined();
    expect((await w.space.state()).areas[0]!.ideas).toHaveLength(2);
    expect(w.work.state().notice).toMatch(UNREAD);
  });

  it("an added idea is added: it answers the idea, with no failed draft to try again", async () => {
    const w = await world((r) => (r.task === "idea.draft" ? [IDEA] : ["?"]));
    w.unreadable();
    const id = await w.work.addIdea(w.id, w.light, { title: "why leafs are grene", about: "" });
    expect(id).toMatch(/^i_/);
    expect(w.work.state().adding[w.light]).toBeUndefined();
    expect((await w.space.state()).areas[0]!.ideas.map((i) => i.id)).toEqual([id]);
    expect(w.work.state().notice).toMatch(UNREAD);
  });

  it("a Space's drafted areas are written, and the draft is not shown as failed", async () => {
    const w = await world(() => [AREAS]);
    const chess = await w.record.createSpace({ title: "Chess" });
    w.unreadable();
    await w.work.draftAreas(chess);
    expect(w.work.state().areaDrafts[chess]).toBeUndefined();
    expect((await w.record.space(chess).state()).areas.map((a) => a.title)).toEqual(["Openings", "Endgames"]);
    expect(w.work.state().notice).toMatch(UNREAD);
  });

  it(
    "Keep puts the learner's name back and puts the tidied notice away, never saying the name " + "could not be kept",
    async () => {
      const w = await world((r) => (r.task === "idea.draft" ? [IDEA] : ["?"]));
      const id = (await w.work.addIdea(w.id, w.light, { title: "why leafs are grene", about: "" }))!;
      w.unreadable();
      await w.work.keepName(id);
      expect((await w.space.state()).areas[0]!.ideas[0]!.title).toBe("why leafs are grene");
      expect(w.work.state().tidied).toEqual({});
      expect(w.work.state().notice).toMatch(UNREAD);
    },
  );
});

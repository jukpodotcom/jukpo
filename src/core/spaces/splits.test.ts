import { describe, expect, it } from "vitest";
import { createDrafting } from "../drafting";
import { fakePort } from "../testing/fake-port";
import { learningOf } from "../learning";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { openRecord } from "../record/record";
import { createSplits } from "./splits";
import type { IdeaId, KeyPointId, SpaceId } from "../ids";
import type { SpaceState } from "../record/replay";

const DAY = 86_400_000;

async function world(
  reply: (task: string) => string | Error = () => "{}",
  refresh: () => Promise<void> = async () => undefined,
) {
  const port = fakePort({}, { now: 1_000 * DAY });
  await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
  port.models.script = (r) => {
    const out = reply(r.task);
    return out instanceof Error ? out : [out];
  };
  const record = await openRecord(port);
  const calls: string[] = [];
  const folders: { name: string; spaces: readonly SpaceId[] }[] = [];
  const regenerated: IdeaId[] = [];
  let changes = 0;
  const splits = createSplits({
    drafting: createDrafting(createModels(port.models, TASKS).asking),
    record: () => record,
    device: port.device,
    now: () => port.time.now,
    utcOffset: () => 0,
    changed: async () => (changes++, await refresh()),
    regenerate: (_s, ideas) => void regenerated.push(...ideas),
    folder: (name, spaces) => void folders.push({ name, spaces }),
  });
  void calls;
  return { port, record, splits, folders, regenerated, changes: () => changes };
}
type World = Awaited<ReturnType<typeof world>>;

const ideasOf = (s: SpaceState) => s.areas.flatMap((a) => a.ideas);

/** A Space with one area and one idea of `n` key points, each answered once (cold, code-graded) at the given marks. */
async function seeded(w: World, n = 5, marks: ("gotIt" | "partly" | "notYet")[] = []) {
  const id = await w.record.createSpace({ title: "Chemistry", icon: "flask", colour: "teal" });
  const space = w.record.space(id);
  const [area] = (await space.outline.batch.addAreas([{ title: "Bonds" }]))!;
  const idea = await space.outline.addIdea(area!, {
    title: "Bonding",
    kind: "concept",
    afterThis: "Explain bonds.",
    by: "learner",
  });
  const kps: KeyPointId[] = [];
  for (let i = 0; i < n; i++) kps.push(await space.outline.addKeyPoint(idea, `Point ${i + 1}`));
  await space.outline.set(idea, { opened: true });
  for (const [i, mark] of marks.entries()) {
    await space.evidence.recordAttempt({
      idea,
      keyPoints: [kps[i]!],
      question: "q_000000000001",
      prompt: "p",
      form: "tap",
      answer: { options: [] },
      counts: "cold",
      via: "sitting",
      grades: [{ by: { kind: "code" }, points: { [kps[i]!]: { mark } } }],
    });
  }
  return { id, space, area: area!, idea, kps };
}

const splitReply = (...groups: string[][]) =>
  JSON.stringify({
    ideas: groups.map((g, i) => ({ title: `Part ${i + 1}`, kind: "concept", afterThis: "Explain it.", points: g })),
  });

describe("an idea split", () => {
  it("shows the plan and levels first and writes nothing until the learner says yes", async () => {
    const w = await world(() => splitReply(["P1", "P2"], ["P3", "P4", "P5"]));
    const s = await seeded(w, 5, ["gotIt", "partly"]);
    const before = await s.space.state();
    await w.splits.propose(s.id, { kind: "splitIdea", idea: s.idea, why: "points" });
    const p = w.splits.state().proposal!;
    expect(p.phase).toBe("ready");
    expect(p.parts.map((x) => x.items)).toEqual([
      ["Point 1", "Point 2"],
      ["Point 3", "Point 4", "Point 5"],
    ]);
    expect(p.parts.every((x) => x.level !== null)).toBe(true);
    expect(await s.space.state()).toBe(before);
    expect(w.changes()).toBe(0);
    w.splits.cancel();
    expect(w.splits.state().proposal).toBeNull();
    expect(await s.space.state()).toBe(before);
  });

  it(
    "on yes moves every key point with its evidence; each new idea's level is what learningOf " +
      "says of its points, as the proposal said",
    async () => {
      const w = await world(() => splitReply(["P1", "P2"], ["P3", "P4", "P5"]));
      const s = await seeded(w, 5, ["gotIt", "partly", "gotIt", "notYet"]);
      const before = await s.space.state();
      const evidenceBefore = new Map(ideasOf(before)[0]!.keyPoints.map((k) => [k.id, k.evidence.map((e) => e.id)]));
      await w.splits.propose(s.id, { kind: "splitIdea", idea: s.idea, why: "points" });
      const promised = w.splits.state().proposal!.parts.map((x) => x.level);
      await w.splits.accept();
      expect(w.splits.state().proposal).toBeNull();
      expect(w.changes()).toBe(1);
      expect(w.regenerated).toHaveLength(2);

      const after = await s.space.state();
      const ideas = ideasOf(after);
      // the learner's own title is kept on the first part
      expect(ideas.map((i) => i.title)).toEqual(["Bonding", "Part 2"]);
      expect(ideas.map((i) => i.keyPoints.map((k) => k.text))).toEqual([
        ["Point 1", "Point 2"],
        ["Point 3", "Point 4", "Point 5"],
      ]);
      for (const k of ideas.flatMap((i) => i.keyPoints))
        expect(k.evidence.map((e) => e.id)).toEqual(evidenceBefore.get(k.id));
      const learning = learningOf(after, w.record.rules, w.port.time.now);
      expect(ideas.map((i) => learning.ideas.get(i.id)!.level)).toEqual(promised);
      // The second part builds on the first.
      expect(ideas[1]!.buildsOn).toEqual([ideas[0]!.id]);
    },
  );

  it(
    "a yes being written cannot be cancelled: the proposal stays until the write says how it " +
      "went, and no other starts",
    async () => {
      const w = await world(() => splitReply(["P1", "P2"], ["P3", "P4", "P5"]));
      const s = await seeded(w, 5);
      await w.splits.propose(s.id, { kind: "splitIdea", idea: s.idea, why: "points" });
      const writing = w.splits.accept();
      expect(w.splits.state().proposal!.phase).toBe("writing");
      w.splits.cancel();
      expect(w.splits.state().proposal!.phase).toBe("writing");
      await w.splits.propose(s.id, { kind: "splitIdea", idea: s.idea, why: "points" });
      expect(w.splits.state().proposal!.phase).toBe("writing");
      await writing;
      expect(w.splits.state()).toMatchObject({ proposal: null, notice: "Done. Nothing you answered was lost." });
      expect(ideasOf(await s.space.state())).toHaveLength(2);
    },
  );

  it("a refused plan, a stopped draft and a model that fails write nothing", async () => {
    for (const reply of [
      splitReply(["P1", "P2"], ["P2", "P3", "P4", "P5"]),
      splitReply(["P1"], ["P3", "P4", "P5"]),
      new Error("boom"),
    ]) {
      const w = await world(() => reply);
      const s = await seeded(w);
      const before = await s.space.state();
      await w.splits.propose(s.id, { kind: "splitIdea", idea: s.idea, why: "points" });
      expect(w.splits.state().proposal!.phase).toBe("failed");
      await w.splits.accept();
      expect(await s.space.state()).toBe(before);
      expect(w.changes()).toBe(0);
    }
  });
});

describe("a merge", () => {
  it(
    "says before the learner accepts that the neighbour's level goes down, and on yes joins " +
      "the point and its notes",
    async () => {
      const w = await world();
      const s = await seeded(w, 1);
      const other = await s.space.outline.addIdea(s.area, { title: "Neighbour", kind: "concept" });
      const k = await s.space.outline.addKeyPoint(other, "Neighbour point");
      await s.space.outline.set(other, { opened: true });
      void k;
      await w.splits.propose(s.id, { kind: "mergeIdea", idea: s.idea, into: other });
      const p = w.splits.state().proposal!;
      expect(p.phase).toBe("ready");
      expect(p.merge).toMatchObject({ into: "Neighbour" });
      expect(w.port.models.requests).toHaveLength(0); // a merge asks no model
      await w.splits.accept();
      const ideas = ideasOf(await s.space.state());
      expect(ideas.map((i) => [i.title, i.keyPoints.length])).toEqual([["Neighbour", 2]]);
      expect(w.regenerated).toEqual([other]);
    },
  );
});

describe("a merge into an idea that shows another lesson", () => {
  it(
    "leaves the moved key point's must-haves and bank inactive (none yet) and asks for the " +
      "target's lesson to be written again",
    async () => {
      const w = await world();
      const s = await seeded(w, 1);
      const other = await s.space.outline.addIdea(s.area, { title: "Neighbour", kind: "concept" });
      const k = await s.space.outline.addKeyPoint(other, "Neighbour point");
      const by = { provider: "claude-code", model: "m" } as const;
      const teach = (idea: IdeaId, kp: KeyPointId) =>
        s.space.teaching.setTeaching(idea, {
          lesson: { opener: { kind: "hook", text: "h" }, cards: [{ text: "c", keyPoints: [kp] }], by },
          criteria: [
            {
              keyPoint: kp,
              mustHaves: ["the must-have"],
              wrongs: [],
              targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
            },
          ],
          checklist: [],
          questions: [{ questions: [], by: by }],
        });
      await teach(s.idea, s.kps[0]!);
      await teach(other, k);
      await w.splits.propose(s.id, { kind: "mergeIdea", idea: s.idea, into: other });
      await w.splits.accept();
      const merged = ideasOf(await s.space.state())[0]!;
      expect(merged.keyPoints.map((p) => [p.text, p.mustHaves.length])).toEqual([
        ["Neighbour point", 1],
        ["Point 1", 0],
      ]);
      expect(w.regenerated).toEqual([other]);
    },
  );
});

describe("an area split", () => {
  it(
    "makes sibling areas that keep their ideas' ids, and the learner's own area keeps its " + "title on the first",
    async () => {
      const reply = JSON.stringify({
        areas: [
          { title: "X", afterThis: "a", ideas: ["I1", "I2", "I3"] },
          { title: "Y", afterThis: "b", ideas: ["I4", "I5", "I6", "I7"] },
        ],
      });
      const w = await world(() => reply);
      const id = await w.record.createSpace({ title: "S" });
      const space = w.record.space(id);
      const [area] = (await space.outline.batch.addAreas([{ title: "Mine", afterThis: "Mine words" }]))!;
      const ideas: IdeaId[] = [];
      for (let i = 1; i <= 7; i++) ideas.push(await space.outline.addIdea(area!, { title: `Idea ${i}`, kind: "fact" }));
      await w.splits.propose(id, { kind: "splitArea", area: area! });
      expect(w.splits.state().proposal!.parts.map((p) => p.title)).toEqual(["Mine", "Y"]);
      await w.splits.accept();
      const after = await space.state();
      expect(after.areas.map((a) => [a.title, a.ideas.map((i) => i.id)])).toEqual([
        ["Mine", ideas.slice(0, 3)],
        ["Y", ideas.slice(3)],
      ]);
      expect(after.areas[0]!.afterThis).toBe("Mine words");
    },
  );
});

describe("a Space split", () => {
  it(
    "makes Spaces that take the colour and icon, copy the notes with the heading, keep " + "bridges and offer a folder",
    async () => {
      const reply = JSON.stringify({
        spaces: [
          { title: "Left", areas: ["A1", "A2"] },
          { title: "Right", areas: ["A3", "A4"] },
        ],
      });
      const w = await world(() => reply);
      const id = await w.record.createSpace({ title: "Big", icon: "flask", colour: "teal" });
      const other = await w.record.createSpace({ title: "Elsewhere" });
      const space = w.record.space(id);
      const areas = (await space.outline.batch.addAreas([
        { title: "a1" },
        { title: "a2" },
        { title: "a3" },
        { title: "a4" },
      ]))!;
      const first = await space.outline.addIdea(areas[0]!, { title: "First", kind: "fact" });
      const last = await space.outline.addIdea(areas[3]!, { title: "Last", kind: "fact" });
      const otherIdea = await w.record
        .space(other)
        .outline.addIdea((await w.record.space(other).outline.batch.addAreas([{ title: "o" }]))![0]!, {
          title: "Far",
          kind: "fact",
        });
      const bridge = await w.record.addBridge([first, otherIdea], "Linked.");
      // Notes: the notebook and an idea's note.
      const book = await space.notes.start("space");
      await space.notes.write("space", `${book.text}Mine about everything.\n`, book);
      const note = await space.notes.start({ idea: last });
      await space.notes.write({ idea: last }, `${note.text}About the last.\n`, note);

      await w.splits.propose(id, { kind: "splitSpace", space: id });
      await w.splits.accept({ folder: true });
      const made = w.folders[0]!;
      expect(made.name).toBe("Big");
      expect(made.spaces).toHaveLength(2);
      const [left, right] = made.spaces as [SpaceId, SpaceId];
      const l = await w.record.space(left).state();
      const r = await w.record.space(right).state();
      expect([l.title, l.colour, l.icon]).toEqual(["Left", "teal", "flask"]);
      expect([r.title, r.colour, r.icon]).toEqual(["Right", "teal", "flask"]);
      expect(ideasOf(l).map((i) => i.id)).toEqual([first]);
      expect(ideasOf(r).map((i) => i.id)).toEqual([last]);
      const nb = await w.record.space(right).notes.read("space");
      // The fake clock's day.
      expect(nb.text).toContain("Copied from the Big notebook when it was split on 1972-09-27.");
      expect(nb.text).toContain("Mine about everything.");
      expect((await w.record.space(right).notes.read({ idea: last })).text).toContain("About the last.");
      // The old Space's notes are still there.
      expect((await space.notes.read({ idea: last })).text).toContain("About the last.");
      expect((await (await w.record.read()).bridges()).map((b) => [b.id, b.ends])).toEqual([
        [bridge, [first, otherIdea]],
      ]);
    },
  );

  it(
    "keeps every answer: each key point's evidence and the levels are the same in the new " + "Spaces as in the old",
    async () => {
      const reply = JSON.stringify({
        spaces: [
          { title: "L", areas: ["A1", "A2"] },
          { title: "R", areas: ["A3"] },
        ],
      });
      const w = await world(() => reply);
      const id = await w.record.createSpace({ title: "Big" });
      const space = w.record.space(id);
      const areas = (await space.outline.batch.addAreas([{ title: "a1" }, { title: "a2" }, { title: "a3" }]))!;
      const made: IdeaId[] = [];
      for (const a of areas) {
        const idea = await space.outline.addIdea(a, { title: `I of ${a}`, kind: "fact" });
        const k = await space.outline.addKeyPoint(idea, "K");
        await space.outline.set(idea, { opened: true });
        await space.evidence.recordAttempt({
          idea,
          keyPoints: [k],
          question: "q_000000000001",
          prompt: "p",
          form: "tap",
          answer: { options: [] },
          counts: "cold",
          via: "sitting",
          grades: [{ by: { kind: "code" }, points: { [k]: { mark: "gotIt" } } }],
        });
        made.push(idea);
      }
      const before = await space.state();
      const had = learningOf(before, w.record.rules, w.port.time.now);
      await w.splits.propose(id, { kind: "splitSpace", space: id });
      await w.splits.accept();
      const [left, right] = (await w.record.read()).spaces.filter((e) => e.status === "live").map((e) => e.id);
      const states = [await w.record.space(left!).state(), await w.record.space(right!).state()];
      const all = states.flatMap(ideasOf);
      expect(all.map((i) => i.id).sort()).toEqual([...made].sort());
      for (const st of states) {
        const now = learningOf(st, w.record.rules, w.port.time.now);
        for (const idea of ideasOf(st)) {
          const orig = ideasOf(before).find((i) => i.id === idea.id)!;
          expect(idea.keyPoints.map((k) => k.evidence.map((e) => e.id))).toEqual(
            orig.keyPoints.map((k) => k.evidence.map((e) => e.id)),
          );
          expect(now.ideas.get(idea.id)).toEqual(had.ideas.get(idea.id));
        }
      }
    },
  );
});

describe("dismissing an offer", () => {
  it("is remembered on the device for 30 days, then the offer returns", async () => {
    const w = await world();
    const s = await seeded(w, 5);
    const offer = { kind: "splitIdea" as const, idea: s.idea, why: "points" as const };
    expect(w.splits.offers(await s.space.state())).toEqual([offer]);
    await w.splits.dismiss(offer);
    expect(w.splits.offers(await s.space.state())).toEqual([]);
    expect(await w.port.device.readText("offers.json")).toContain(s.idea);
    w.port.time.now += 29 * DAY;
    expect(w.splits.offers(await s.space.state())).toEqual([]);
    w.port.time.now += 2 * DAY;
    expect(w.splits.offers(await s.space.state())).toEqual([offer]);
    // A new window reads it again.
    w.port.time.now -= 10 * DAY;
    await w.splits.load();
    expect(w.splits.offers(await s.space.state())).toEqual([]);
  });
});

describe("the notes of a Space split", () => {
  async function split() {
    const reply = JSON.stringify({
      spaces: [
        { title: "One", areas: ["A1", "A2"] },
        { title: "Two", areas: ["A3", "A4"] },
      ],
    });
    const w = await world(() => reply);
    const id = await w.record.createSpace({ title: "Big" });
    const space = w.record.space(id);
    const areas = (await space.outline.batch.addAreas([
      { title: "a1" },
      { title: "a2" },
      { title: "a3" },
      { title: "a4" },
      { title: "gone" },
    ]))!;
    const note = async (idea: IdeaId, text: string) => {
      const n = await space.notes.start({ idea });
      await space.notes.write({ idea }, `${n.text}${text}\n`, n);
    };
    const book = await space.notes.start("space");
    await space.notes.write("space", `${book.text}notebook words\n`, book);
    const orphan = await space.outline.addIdea(areas[4]!, { title: "Orphan", kind: "fact" });
    await note(orphan, "orphan note");
    await space.outline.remove(areas[4]!); // the orphan is now Unsorted, and goes to the first new Space
    const removed = await space.outline.addIdea(areas[0]!, { title: "Removed", kind: "fact" });
    await note(removed, "removed note");
    await space.outline.remove(removed);
    return { w, id, space, areas, orphan, removed };
  }

  it("copies the notes of Unsorted ideas, and those of removed ideas go to the first new Space", async () => {
    const { w, orphan, removed, id } = await split();
    await w.splits.propose(id, { kind: "splitSpace", space: id });
    await w.splits.accept();
    const live = (await w.record.read()).spaces
      .filter((e) => e.status === "live")
      .map((e) => e.id)
      .sort();
    expect(live).toHaveLength(2);
    expect((await w.record.space(live[0]!).notes.read({ idea: orphan })).text).toContain("orphan note");
    const first = await w.record.space(live[0]!).notes.removed();
    expect(first.map((r) => r.idea)).toEqual([removed]);
    expect((await w.record.space(live[0]!).notes.read({ idea: removed })).text).toContain("removed note");
  });

  it("a copy that could not be made at the time is made when the Space is next read", async () => {
    const { w, orphan, id } = await split();
    const files = w.port.record;
    const write = files.writeText.bind(files);
    // The write of any copy fails, as if the app had stopped right after the split event.
    files.writeText = async (path: string, text: string, expect: Parameters<typeof write>[2]) => {
      if (path.includes("/notes/") && !path.startsWith(`spaces/${id}/`)) throw new Error("stopped");
      return write(path, text, expect);
    };
    await w.splits.propose(id, { kind: "splitSpace", space: id });
    await w.splits.accept();
    expect(w.splits.state().proposal).toBeNull(); // the split itself stands
    files.writeText = write;
    const live = (await w.record.read()).spaces
      .filter((e) => e.status === "live")
      .map((e) => e.id)
      .sort();
    expect((await w.record.space(live[0]!).notes.read({ idea: orphan })).text).toContain("orphan note");
    expect((await w.record.space(live[0]!).notes.read("space")).text).toContain("Copied from the Big notebook");
  });

  it(
    "a part archived before its copies were made keeps its ideas' notes: the first part does " +
      "not take them as removed ones",
    async () => {
      const { w, id, space, areas } = await split();
      const ideas: IdeaId[] = [];
      for (const area of [areas[0]!, areas[2]!]) {
        const idea = await space.outline.addIdea(area, { title: `In ${area}`, kind: "fact" });
        const n = await space.notes.start({ idea });
        await space.notes.write({ idea }, `${n.text}its note\n`, n);
        ideas.push(idea);
      }
      const files = w.port.record;
      const write = files.writeText.bind(files);
      files.writeText = async (path: string, text: string, expect: Parameters<typeof write>[2]) => {
        if (path.includes("/notes/") && !path.startsWith(`spaces/${id}/`)) throw new Error("stopped");
        return write(path, text, expect);
      };
      await w.splits.propose(id, { kind: "splitSpace", space: id });
      await w.splits.accept();
      files.writeText = write;
      const [first, other] = (await w.record.read()).spaces
        .filter((e) => e.status === "live")
        .map((e) => e.id)
        .sort() as [SpaceId, SpaceId];
      const theirs = ideasOf(await w.record.space(other).state())
        .map((i) => i.id)
        .filter((i) => ideas.includes(i));
      expect(theirs).toHaveLength(1);
      await w.record.archiveSpace(other);
      expect((await w.record.space(first).notes.removed()).map((r) => r.idea)).not.toContain(theirs[0]);
    },
  );
});

describe("what is added to a split that was written", () => {
  /** From the split's own write on, every append whose text holds `part` fails, as a disk that fills up would. */
  const failingAfterSplit = (w: World, part: string) => {
    const files = w.port.record;
    const append = files.appendText.bind(files);
    files.appendText = async (path: string, text: string) => {
      if (text.includes(part)) throw new Error("disk full");
      return append(path, text);
    };
  };

  it("an idea's split whose order of ideas could not be saved is still done, and says so", async () => {
    const w = await world(() => splitReply(["P1", "P2"], ["P3", "P4", "P5"]));
    const s = await seeded(w, 5);
    await w.splits.propose(s.id, { kind: "splitIdea", idea: s.idea, why: "points" });
    failingAfterSplit(w, "buildsOn.set");
    await w.splits.accept();
    expect(ideasOf(await s.space.state())).toHaveLength(2); // the split stands
    expect(ideasOf(await s.space.state())[1]!.buildsOn).toEqual([]);
    const { proposal, notice } = w.splits.state();
    expect(proposal).toBeNull(); // not a failure to retry: that would split twice
    expect(notice).toContain("order the new ideas build on one another could not be saved");
    expect(notice).not.toBe("Done. Nothing you answered was lost.");
  });

  it("a Space's split whose colour and icon could not be copied is still done, and says so", async () => {
    const reply = JSON.stringify({
      spaces: [
        { title: "Left", areas: ["A1"] },
        { title: "Right", areas: ["A2"] },
      ],
    });
    const w = await world(() => reply);
    const id = await w.record.createSpace({ title: "Big", icon: "flask", colour: "teal" });
    await w.record.space(id).outline.batch.addAreas([{ title: "a1" }, { title: "a2" }]);
    await w.splits.propose(id, { kind: "splitSpace", space: id });
    failingAfterSplit(w, '"colour"');
    await w.splits.accept();
    expect((await w.record.read()).spaces.filter((e) => e.status === "live")).toHaveLength(2);
    expect(w.splits.state().notice).toContain("colour and icon could not be copied");
  });
});

describe("a split written whose Spaces cannot then be read again", () => {
  it(
    "is done, not failed: no Try again that would split twice, and the notice says the record " + "was not read again",
    async () => {
      let unreadable = false;
      const w = await world(
        () => splitReply(["P1", "P2"], ["P3", "P4", "P5"]),
        async () => {
          if (unreadable) throw new Error("EACCES: permission denied, scandir '/home/someone/record/spaces'");
        },
      );
      const s = await seeded(w, 5);
      await w.splits.propose(s.id, { kind: "splitIdea", idea: s.idea, why: "points" });
      unreadable = true;
      await w.splits.accept();
      expect(ideasOf(await s.space.state())).toHaveLength(2); // the split stands
      const { proposal, notice } = w.splits.state();
      expect(proposal).toBeNull();
      expect(notice).toContain("Done. Nothing you answered was lost.");
      expect(notice).toContain("could not be read again");
      expect(notice).not.toContain("/home/someone");
    },
  );
});

describe("a split that cannot be written", () => {
  it("writes nothing and says so in words for the learner, never the system's (they name paths)", async () => {
    const w = await world(() => splitReply(["P1", "P2"], ["P3", "P4", "P5"]));
    const s = await seeded(w, 5);
    const before = await s.space.state();
    await w.splits.propose(s.id, { kind: "splitIdea", idea: s.idea, why: "points" });
    w.port.record.appendText = async () => {
      throw new Error("ENOSPC: no space left on device, write '/home/someone/record/spaces/x'");
    };
    await w.splits.accept();
    const p = w.splits.state().proposal!;
    expect(p.phase).toBe("failed");
    expect(p.error).toEqual({
      code: "RECORD",
      message: "Something went wrong while saving, so nothing was changed. Try again.",
    });
    expect(await s.space.state()).toBe(before);
  });
});

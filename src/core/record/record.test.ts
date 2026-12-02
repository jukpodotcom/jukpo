import { describe, expect, it } from "vitest";
import { fakePort, FakeRecordFiles } from "../testing/fake-port";
import { openRecord, RecordError, type LearningRecord, type SpaceHandle } from "./record";
import { Simulation, type SimDevice } from "../testing/simulator";
import type { AreaId, IdeaId, KeyPointId, SpaceId } from "../ids";
import { ev, putLegacyDelete, tid } from "../testing/testkit";
import { replay, type SpaceState } from "./replay";
import { hashText } from "./sha256";
import { lessonId } from "./lesson-id";
import { parseLine, type Parsed } from "./events";

const YEAR = 365 * 86_400_000;
const logPaths = (files: { paths(): string[] }) => files.paths().filter((p) => p.includes("/log/"));
const ideas = (s: SpaceState) => s.areas.flatMap((a) => a.ideas);
const model = { provider: "openai", model: "m" } as const;

interface OneSpace {
  readonly id: SpaceId;
  readonly space: SpaceHandle;
  readonly area: AreaId;
  readonly idea: IdeaId;
  readonly kp: KeyPointId;
}

async function oneSpace(record: LearningRecord): Promise<OneSpace> {
  const id = await record.createSpace({ title: "Stoicism" });
  const space = record.space(id);
  const area = await space.outline.addArea({ title: "Control" });
  const idea = await space.outline.addIdea(area, { title: "Dichotomy", kind: "concept" });
  const kp = await space.outline.addKeyPoint(idea, "Some things are up to us");
  return { id, space, area, idea, kp };
}

describe("opening the record", () => {
  it("makes the marker once and this device's id, and a second open finds both", async () => {
    const port = fakePort();
    const a = await openRecord(port);
    expect(JSON.parse(port.record.text("jukpo-record.json")!)).toMatchObject({ format: 1, id: a.id });
    expect(JSON.parse(port.device.text("device.json")!)).toMatchObject({ id: a.device, machine: "machine-1" });
    const b = await openRecord(port);
    expect([b.id, b.device]).toEqual([a.id, a.device]);
    expect(port.record.calls.filter((c) => c.op === "write").map((c) => c.path)).toEqual([
      "jukpo-record.json",
      ".stignore",
    ]);
  });

  it("a marker that does not parse stops the record from opening and is left alone", async () => {
    const port = fakePort({ "jukpo-record.json": "{ torn" });
    await expect(openRecord(port)).rejects.toMatchObject({ code: "damaged" });
    expect(port.record.text("jukpo-record.json")).toBe("{ torn");
    expect(port.record.calls).toEqual([]);
  });

  it("a new record gets a .stignore that keeps .tmp from syncing", async () => {
    const port = fakePort();
    await openRecord(port);
    expect(port.record.text(".stignore")).toBe(".tmp\n");
    const again = await openRecord(port);
    expect(again.id).toBeTruthy();
    expect(port.record.calls.filter((c) => c.op === "write" && c.path === ".stignore")).toHaveLength(1);
  });

  it(
    "a marker is made only on a first run: this device never wrote, and the folder is " +
      "empty; anything else is refused and nothing is made",
    async () => {
      // a folder with something in it, and no marker (a sync folder not yet mounted shows an empty or foreign folder)
      const foreign = fakePort({ "hello.txt": "hi" });
      await expect(openRecord(foreign)).rejects.toMatchObject({ code: "missing" });
      expect(foreign.record.paths()).toEqual(["hello.txt"]);
      expect(foreign.record.calls).toEqual([]);
      // a device that has written before, finding the marker gone from an empty folder
      const port = fakePort();
      const record = await openRecord(port);
      await record.createSpace({ title: "Mine" });
      const gone = fakePort({}, { device: port.device });
      await expect(openRecord(gone)).rejects.toMatchObject({ code: "missing" });
      expect(gone.record.paths()).toEqual([]);
      // a device that never wrote, on an empty folder: a first run
      expect((await openRecord(fakePort())).id).toMatch(/^r_/);
    },
  );

  it("a record in a newer format opens read-only: nothing in it is written", async () => {
    const port = fakePort({ "jukpo-record.json": JSON.stringify({ format: 2, id: "r_000000000001", created: 1 }) });
    const record = await openRecord(port);
    expect(record.readOnly).toBe(true);
    await expect(record.createSpace({ title: "x" })).rejects.toMatchObject({ code: "read-only" });
    expect(port.record.calls).toEqual([]);
  });
});

describe("a Space is a log of events and its state is their replay", () => {
  it("a Space made in the app is a log file named for this device and the month, one event per line", async () => {
    const port = fakePort({}, { now: Date.UTC(2026, 10, 22, 12) });
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    const path = `spaces/${id}/log/${record.device}/2026-11.jsonl`;
    expect(logPaths(port.record)).toEqual([path]);
    const lines = port.record
      .text(path)!
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { kind: string; map?: boolean; v: number });
    expect(lines.map((l) => l.kind)).toEqual(["space.create", "area.create", "idea.create", "keyPoint.create"]);
    expect(lines.every((l) => l.map === true && l.v === 1)).toBe(true);
  });

  it(
    "reads back what was written: areas, ideas and key points in order, with each " + "placed where it was asked",
    async () => {
      const record = await openRecord(fakePort());
      const { space, area, idea } = await oneSpace(record);
      const second = await space.outline.addIdea(area, { title: "Second", kind: "fact" });
      const first = await space.outline.addIdea(area, { title: "First", kind: "fact", at: "first" });
      const between = await space.outline.addIdea(area, { title: "Between", kind: "fact", at: { after: first } });
      expect(ideas(await space.state()).map((i) => i.id)).toEqual([first, between, idea, second]);
      await space.outline.moveIdea(second, area, "first");
      expect(ideas(await space.state())[0]?.id).toBe(second);
      const k2 = await space.outline.addKeyPoint(idea, "Second point", { at: "first" });
      expect((await space.state()).areas[0]?.ideas.find((i) => i.id === idea)?.keyPoints.map((k) => k.id)[0]).toBe(k2);
    },
  );

  it("creating a Space lists it; its icon and colour are set; a rename is one event and moves no file", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Stoicism", icon: "🏛", colour: "#036" });
    const files = port.record.paths();
    await record.space(id).outline.set(record.space(id).id, { title: "Stoic philosophy" });
    expect(port.record.paths()).toEqual(files);
    expect((await record.read()).spaces).toMatchObject([
      { id, status: "live", title: "Stoic philosophy", icon: "🏛", colour: "#036" },
    ]);
  });

  it("a torn last line, and lines of a kind or shape it does not know, are skipped and never rewritten", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, space } = await oneSpace(record);
    const path = `spaces/${id}/log/${record.device}/${new Date(port.time.now).toISOString().slice(0, 7)}.jsonl`;
    const before = port.record.text(path)!;
    port.record.put(
      path,
      `${before}{"id":"e_00000000000a","kind":"idea.set","v":1,"h":[1,0],"dev":"${record.device}","at":1,"tz":0,` +
        `"idea":"nope","set":{}}\n{ torn`,
    );
    const again = await openRecord(port);
    expect(ideas(await again.space(id).state())).toHaveLength(1);
    await space.outline.set(space.id, { title: "After the torn line" });
    const after = port.record.text(path)!;
    expect(after.startsWith(before)).toBe(true);
    expect(after).toContain("{ torn\n");
    expect((await again.space(id).state()).title).toBe("After the torn line");
  });

  it(
    "a change of several events is written whole or not at all: any prefix of its " +
      "write shows none of it, and the retry writes it",
    async () => {
      const areas = [{ title: "Control" }, { title: "Judgement" }];
      const setUp = async () => {
        const port = fakePort();
        const record = await openRecord(port);
        return { port, record, id: await record.createSpace({ title: "Stoicism" }) };
      };
      // What the change appends, cut nowhere.
      const whole = await setUp();
      let text = "";
      const appendWhole = whole.port.record.appendText.bind(whole.port.record);
      whole.port.record.appendText = async (path, t) => ((text = t), appendWhole(path, t));
      await whole.record.space(whole.id).outline.batch.fillSpace(areas, ["work"]);
      expect(text).not.toBe("");
      // Cut anywhere short of the line's end: a crash part-way, or a sync tool that has copied that much so far.
      for (let cut = 1; cut < text.trimEnd().length; cut++) {
        const { port, record, id } = await setUp();
        const append = port.record.appendText.bind(port.record);
        port.record.appendText = async (path, t) => {
          await append(path, t.slice(0, cut));
          throw new Error(`EIO: appendText ${path}`);
        };
        await expect(record.space(id).outline.batch.fillSpace(areas, ["work"])).rejects.toThrow(/EIO/);
        port.record.appendText = append;
        const reopened = await openRecord(port);
        const torn = await reopened.space(id).state();
        expect({ cut, areas: torn.areas.length, contexts: torn.contexts }).toEqual({ cut, areas: 0, contexts: [] });
        expect(await reopened.space(id).outline.batch.fillSpace(areas, ["work"])).toHaveLength(2);
        const retried = await (await openRecord(port)).space(id).state();
        expect({ cut, areas: retried.areas.map((a) => a.title), contexts: retried.contexts }).toEqual({
          cut,
          areas: ["Control", "Judgement"],
          contexts: ["work"],
        });
      }
    },
  );
});

describe("the API's edits", () => {
  it("an id that is not in this Space is refused, and nothing is written; one deleted elsewhere is not", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { space, idea, kp } = await oneSpace(record);
    const other = await record.createSpace({ title: "Other" });
    const calls = port.record.calls.length;
    await expect(space.outline.set(tid("i", "nope"), { title: "x" })).rejects.toMatchObject({ code: "not-found" });
    await expect(space.outline.set(other, { title: "x" })).rejects.toMatchObject({ code: "not-found" });
    await expect(space.outline.addKeyPoint(tid("i", "nope"), "x")).rejects.toMatchObject({ code: "not-found" });
    await expect(space.outline.remove(tid("k", "nope"))).rejects.toMatchObject({ code: "not-found" });
    await expect(
      space.teaching.setLesson(tid("i", "nope"), { opener: { kind: "hook", text: "t" }, cards: [], by: model }),
    ).rejects.toMatchObject({ code: "not-found" });
    expect(port.record.calls.length).toBe(calls);
    await space.outline.remove(idea);
    await expect(space.outline.set(kp, { text: "after the delete" })).resolves.toBeUndefined();
  });

  it("set(idea) carries the learner's acts on it, and only the fields it knows", async () => {
    const record = await openRecord(fakePort());
    const { space, idea } = await oneSpace(record);
    const file = "a".repeat(32);
    const card = tid("c", 1);
    await space.outline.set(idea, {
      title: "Renamed",
      opened: true,
      mastered: true,
      take: "my take",
      size: "tooBig",
      progress: { lesson: file, card },
      junk: 1,
    } as never);
    expect(ideas(await space.state())[0]).toMatchObject({
      title: "Renamed",
      opened: true,
      mastered: true,
      take: "my take",
      size: "tooBig",
      progress: { lesson: file, card },
    });
    const item = await space.outline.addChecklistItem(idea, "step");
    await space.outline.set(item, { ticked: true });
    expect(ideas(await space.state())[0]?.checklist[0]?.ticked).toBe(true);
  });

  it("a highlight is added and removed by its id", async () => {
    const record = await openRecord(fakePort());
    const { space, idea } = await oneSpace(record);
    const h = await space.evidence.highlight({
      idea,
      lesson: lessonId("b".repeat(32)),
      card: tid("c", 2),
      quote: "a line",
    });
    expect(ideas(await space.state())[0]?.highlights.map((x) => x.id)).toEqual([h]);
    await space.evidence.unhighlight(h);
    expect(ideas(await space.state())[0]?.highlights).toEqual([]);
  });

  it("the words beside a highlight are the latest margin, else what it was made with; blank is none", async () => {
    const record = await openRecord(fakePort());
    const { space, idea } = await oneSpace(record);
    const made = await space.evidence.highlight({
      idea,
      lesson: lessonId("b".repeat(32)),
      card: tid("c", 2),
      quote: "a line",
      note: "first",
    });
    const bare = await space.evidence.highlight({
      idea,
      lesson: lessonId("b".repeat(32)),
      card: tid("c", 2),
      quote: "another",
    });
    const notes = async () => ideas(await space.state())[0]?.highlights.map((x) => [x.quote, x.note]);
    expect(await notes()).toEqual([
      ["a line", "first"],
      ["another", null],
    ]);
    await space.evidence.margin(bare, "why?");
    await space.evidence.margin(made, "second");
    expect(await notes()).toEqual([
      ["a line", "second"],
      ["another", "why?"],
    ]);
    await space.evidence.margin(made, "");
    expect(await notes()).toEqual([
      ["a line", null],
      ["another", "why?"],
    ]);
    // Only a highlight of this Space can have words beside it.
    await expect(space.evidence.margin(tid("e", 999) as never, "x")).rejects.toMatchObject({ code: "not-found" });
  });

  it(
    "the same words beside a highlight again write nothing, and a highlight taken off " + "cannot be written beside",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { space, idea } = await oneSpace(record);
      const h = await space.evidence.highlight({
        idea,
        lesson: lessonId("b".repeat(32)),
        card: tid("c", 2),
        quote: "a line",
        note: "made",
      });
      const before = port.record.calls.length;
      await space.evidence.margin(h, "made");
      expect(port.record.calls.length).toBe(before);
      await space.evidence.unhighlight(h);
      await expect(space.evidence.margin(h, "later")).rejects.toMatchObject({ code: "not-found" });
      expect(ideas(await space.state())[0]?.highlights).toEqual([]);
    },
  );

  it(
    "a margin line carries no map: a reader that does not know it ignores it, and the " + "Space stays editable",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, space, idea } = await oneSpace(record);
      const h = await space.evidence.highlight({
        idea,
        lesson: lessonId("b".repeat(32)),
        card: tid("c", 2),
        quote: "a line",
      });
      await space.evidence.margin(h, "beside");
      const lines = logPaths(port.record)
        .flatMap((p) => port.record.text(p)!.trim().split("\n"))
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      const margin = lines.find((l) => l["kind"] === "margin")!;
      expect(margin["map"]).toBeUndefined();
      // What an older reader sees: a valid envelope of a kind it lacks.
      expect(parseLine(JSON.stringify({ ...margin, kind: "notYetKnown" }))).toEqual({
        kind: "unknown",
        structural: false,
      });
      expect((await space.state()).readOnly).toBe(false);
      expect(id).toBeTruthy();
    },
  );
});

describe("no record file is ever rewritten", () => {
  it(
    "every call the core makes to the record is an append, or a write that expected " +
      "the file absent, or (a note only) unchanged",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, space, idea, kp, area } = await oneSpace(record);
      await space.teaching.setLesson(idea, {
        opener: { kind: "hook", text: "Hello" },
        cards: [{ text: "Card", keyPoints: [kp] }],
        by: model,
      });
      await space.teaching.setOverview("# Overview", model);
      const note = await space.notes.start({ idea });
      await space.notes.write({ idea }, `${note.text}more`, note);
      const [a, b] = await space.outline.reshape.splitIdea(idea, [
        { title: "A", keyPoints: [kp] },
        { title: "B", keyPoints: [] },
      ]);
      await space.outline.reshape.mergeIdeas([a!], b!);
      await space.outline.reshape.mergeAreas([area], area);
      await record.archiveSpace(id);
      await record.read();
      for (const call of port.record.calls) {
        if (call.op === "erase") throw new Error("nothing here erases");
        if (call.op === "append") expect(call.path).toMatch(/\/log\/d_[0-9a-z]{12}\/\d{4}-\d{2}\.jsonl$|^log\//);
        else if (call.expect === "absent")
          expect(call.path).toMatch(/lessons\/|overview\/|notes\/|jukpo-record\.json|^\.stignore$/);
        else expect(call.path).toMatch(/\/notes\//);
      }
      expect(port.record.calls.some((c) => c.op === "write" && c.expect !== "absent" && c.written)).toBe(true);
      // The port has no remove and no unconditional write, so nothing else could have changed a record file.
      expect(Object.keys(port.record).filter((k) => ["remove", "exists"].includes(k))).toEqual([]);
    },
  );
});

describe("two devices", () => {
  it("each writes its own log, and after full delivery both show the same Space", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id, space, area, idea } = await oneSpace(ra);
    sim.deliver(a, b);
    const rb = await b.open();
    const sb = rb.space(id);
    await sb.outline.set(idea, { title: "From b" });
    await space.outline.addIdea(area, { title: "From a", kind: "fact" });
    sim.advance(1000);
    sim.syncAll();
    expect(logPaths(a.record).filter((p) => p.includes(rb.device))).toHaveLength(1);
    expect(await space.state()).toEqual(await sb.state());
    expect(
      ideas(await sb.state())
        .map((i) => i.title)
        .sort(),
    ).toEqual(["From a", "From b"]);
  });

  it(
    "a sibling added after one of two that tie (each device made the first) goes " +
      "right after it, for areas, ideas, key points and splits",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const id = await ra.createSpace({ title: "Ties" });
      sim.syncAll();
      const sa = ra.space(id);
      const sb = (await b.open()).space(id);
      // each device adds the first of a kind of sibling: equal positions, ordered by id
      await sa.outline.addArea({ title: "from a" });
      await sb.outline.addArea({ title: "from b" });
      sim.syncAll();
      const [first, second] = (await sa.state()).areas.map((x) => x.id as AreaId);
      await sa.outline.addArea({ title: "between", at: { after: first! } });
      expect((await sa.state()).areas.map((x) => x.id)).toEqual([first, expect.any(String), second]);
      sim.syncAll();
      await sa.outline.addIdea(first!, { title: "i from a", kind: "fact" });
      await sb.outline.addIdea(first!, { title: "i from b", kind: "fact" });
      sim.syncAll();
      const [i1, i2] = (await sa.state()).areas[0]!.ideas.map((x) => x.id);
      await sa.outline.addIdea(first!, { title: "i between", kind: "fact", at: { after: i1! } });
      expect((await sa.state()).areas[0]!.ideas.map((x) => x.id)).toEqual([i1, expect.any(String), i2]);
      sim.syncAll();
      await sa.outline.addKeyPoint(i1!, "k from a");
      await sb.outline.addKeyPoint(i1!, "k from b");
      sim.syncAll();
      const [k1, k2] = ideas(await sa.state())
        .find((x) => x.id === i1)!
        .keyPoints.map((x) => x.id);
      await sa.outline.addKeyPoint(i1!, "k between", { at: { after: k1! } });
      expect(
        ideas(await sa.state())
          .find((x) => x.id === i1)!
          .keyPoints.map((x) => x.id),
      ).toEqual([k1, expect.any(String), k2]);
      // a split of the first of two tied ideas puts its parts in its place, before the other
      sim.syncAll();
      await sb.outline.addIdea(second!, { title: "j from b", kind: "fact" });
      await sa.outline.addIdea(second!, { title: "j from a", kind: "fact" });
      sim.syncAll();
      const [j1, j2] = (await sa.state()).areas.find((x) => x.id === second)!.ideas.map((x) => x.id);
      const parts = await sa.outline.reshape.splitIdea(j1!, [
        { title: "p1", keyPoints: [] },
        { title: "p2", keyPoints: [] },
      ]);
      expect((await sa.state()).areas.find((x) => x.id === second)!.ideas.map((x) => x.id)).toEqual([...parts, j2]);
      sim.syncAll();
      expect(await sb.state()).toEqual(await sa.state());
    },
  );

  it(
    "of margins written on two devices, the later in the order wins on both, even " + "with one device's clock behind",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const { id, space, idea } = await oneSpace(await a.open());
      const h = await space.evidence.highlight({
        idea,
        lesson: lessonId("b".repeat(32)),
        card: tid("c", 2),
        quote: "a line",
      });
      sim.syncAll();
      const sb = (await b.open()).space(id);
      await sb.state();
      // b's clock is a day behind: its margin, written first, is earlier in the order; a's, written after, wins.
      b.skew = -86_400_000;
      await sb.evidence.margin(h, "from b");
      sim.advance(1000);
      await space.evidence.margin(h, "from a");
      sim.syncAll();
      expect(ideas(await space.state())[0]?.highlights[0]?.note).toBe("from a");
      expect(ideas(await sb.state())[0]?.highlights[0]?.note).toBe("from a");
      // b, having seen a's, writes after it: its clock is moved past what it saw, so its newer words win.
      await sb.evidence.margin(h, "b again");
      sim.syncAll();
      expect(ideas(await space.state())[0]?.highlights[0]?.note).toBe("b again");
      expect(await space.state()).toEqual(await sb.state());
    },
  );

  it("a delete on one device wins over an edit on another, whichever arrives first", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const { id, space, idea } = await oneSpace(await a.open());
    sim.syncAll();
    const sb = (await b.open()).space(id);
    await sb.outline.set(idea, { title: "edited" });
    sim.advance(5000);
    await space.outline.remove(idea);
    sim.syncAll();
    expect(ideas(await space.state())).toEqual([]);
    expect(await space.state()).toEqual(await sb.state());
  });

  it("an edit of an idea another device deleted is harmless: it does not fail and shows nothing", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const { id, space, idea, kp } = await oneSpace(await a.open());
    sim.syncAll();
    await space.outline.remove(idea);
    sim.syncAll();
    const sb = (await b.open()).space(id);
    await sb.outline.set(kp, { text: "edit after" });
    await sb.outline.addKeyPoint(idea, "new after");
    expect(ideas(await sb.state())).toEqual([]);
  });

  it(
    "a split on one device and a key point added on another that had not seen it: the " +
      "key point follows the first part",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const { id, space, idea, kp } = await oneSpace(await a.open());
      sim.syncAll();
      const sb = (await b.open()).space(id);
      await sb.state();
      const [first, second] = await space.outline.reshape.splitIdea(idea, [
        { title: "One", keyPoints: [kp] },
        { title: "Two", keyPoints: [] },
      ]);
      sim.advance(1000);
      const late = await sb.outline.addKeyPoint(idea, "late");
      sim.syncAll();
      const state = await space.state();
      expect(state).toEqual(await sb.state());
      expect(ideas(state).map((i) => i.id)).toEqual([first, second]);
      expect(ideas(state)[0]?.keyPoints.map((k) => k.id)).toContain(late);
    },
  );

  it("a delivery cut in the middle of a line shows what arrived whole, and the rest when it comes", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const { id } = await oneSpace(await a.open());
    const path = logPaths(a.record)[0]!;
    sim.deliver(a, b, "jukpo-record.json");
    sim.deliver(a, b, path, 0.5);
    const sb = (await b.open()).space(id);
    const half = await sb.state();
    expect(["live", "waiting"]).toContain(half.status);
    sim.deliver(a, b, path);
    expect(ideas(await sb.state())).toHaveLength(1);
  });

  it("only the files that changed are read again", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const { id, space } = await oneSpace(await a.open());
    sim.syncAll();
    const sb = (await b.open()).space(id);
    await sb.state();
    const reads = b.record.reads;
    await sb.state();
    expect(b.record.reads).toBe(reads);
    await space.outline.set(space.id, { title: "changed" });
    sim.syncAll();
    await sb.state();
    expect(b.record.reads).toBe(reads + 1);
  });
});

describe("the clock", () => {
  it("a device's events never go backwards, even when its clock jumps back", async () => {
    const sim = new Simulation(1);
    const d = sim.devices[0]!;
    const { id, space } = await oneSpace(await d.open());
    d.skew = -3 * 86_400_000;
    await space.outline.set(space.id, { title: "after a jump back" });
    const hs = d.record
      .text(logPaths(d.record)[0]!)!
      .trim()
      .split("\n")
      .map((l) => (JSON.parse(l) as { h: [number, number] }).h);
    for (let i = 1; i < hs.length; i++)
      expect(hs[i]![0] > hs[i - 1]![0] || (hs[i]![0] === hs[i - 1]![0] && hs[i]![1] > hs[i - 1]![1])).toBe(true);
    expect((await space.state()).title).toBe("after a jump back");
    expect(id).toBeTruthy();
  });

  it(
    "a clock a year ahead: state converges and no other device's clock is moved, " +
      "though its edits win until real time passes them",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const { id, space, idea } = await oneSpace(await a.open());
      sim.syncAll();
      const sb = (await b.open()).space(id);
      await sb.state();
      b.skew = YEAR;
      await sb.outline.set(idea, { title: "from the future" });
      sim.advance(60_000);
      sim.syncAll();
      await space.outline.set(idea, { title: "from the present" });
      sim.syncAll();
      // a's new event is not adopted past b's far-future one: it is ordered by its own clock, before b's
      const ownLines = a.record
        .text(
          logPaths(a.record).find((p) =>
            p.includes((a.port.device.text("device.json") ?? "").match(/d_[0-9a-z]{12}/)![0]),
          )!,
        )!
        .trim()
        .split("\n");
      const lastH = (JSON.parse(ownLines[ownLines.length - 1]!) as { h: [number, number] }).h;
      expect(lastH[0]).toBeLessThan(sim.time + 86_400_000);
      const state = await space.state();
      expect(state).toEqual(await sb.state());
      expect(ideas(state)[0]?.title).toBe("from the future");
      const entry = (await (await a.open()).read()).spaces[0]!;
      expect(entry.clockAhead).toHaveLength(1);
      // real time passes it:
      sim.advance(YEAR + 2 * 86_400_000);
      await space.outline.set(idea, { title: "now it wins" });
      sim.syncAll();
      expect(ideas(await sb.state())[0]?.title).toBe("now it wins");
    },
  );
});

describe("devices", () => {
  it("a device folder copied to another computer makes a new id at start", async () => {
    const sim = new Simulation(1);
    const d = sim.devices[0]!;
    const first = await d.open();
    await oneSpace(first);
    const copy = fakePort(
      {},
      { record: d.record, device: d.device, machine: "another-machine", now: sim.time, seed: 99 },
    );
    const second = await openRecord(copy);
    expect(second.device).not.toBe(first.device);
    expect(second.deviceNotice()).toBe("machine");
    expect(JSON.parse(copy.device.text("device.json")!).machine).toBe("another-machine");
    expect(first.deviceNotice()).toBeNull();
  });

  it("a record-level write (a new Space) from a device whose clone has been seen goes under a new id", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id } = await oneSpace(ra);
    for (const p of a.device.paths()) b.device.store.set(p, a.device.store.get(p)!);
    Object.assign(b.port, { machine: async () => "machine-0" });
    sim.syncAll();
    const rb = await b.open();
    const old = ra.device;
    await rb.space(id).outline.set(rb.space(id).id, { title: "written by the clone" });
    sim.syncAll();
    await ra.createSpace({ title: "a new Space, written after the clone was seen" });
    expect(ra.device).not.toBe(old);
    expect(ra.deviceNotice()).toBe("clone");
  });

  it(
    "a clone writing under the same id while running is noticed: the next write goes " +
      "under a new id, and the old events stay valid",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const { id, space } = await oneSpace(ra);
      // b is a restored copy of a's device folder, on the same machine id, with its own record copy.
      for (const p of a.device.paths()) b.device.store.set(p, a.device.store.get(p)!);
      Object.assign(b.port, { machine: async () => "machine-0" });
      sim.syncAll();
      const rb = await b.open();
      expect(rb.device).toBe(ra.device);
      await rb.space(id).outline.set(rb.space(id).id, { title: "written by the clone" });
      sim.advance(1000);
      sim.syncAll();
      const old = ra.device;
      await space.outline.set(space.id, { title: "a writes next" });
      expect(ra.device).not.toBe(old);
      expect(ra.deviceNotice()).toBe("clone");
      // the first to notice gives its id up, which leaves the other the only writer under the old one
      sim.advance(1000);
      await rb.space(id).outline.set(rb.space(id).id, { title: "b carries on" });
      expect(rb.device).toBe(old);
      sim.syncAll();
      const state = await space.state();
      expect(state).toEqual(await rb.space(id).state());
    },
  );

  it(
    "a device never writes below what it wrote last, in any Space: one that adopted a " +
      "clock ahead is not its own clone after a restart",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      b.skew = 3_600_000; // b's clock is an hour ahead
      const ra = await a.open();
      const one = await oneSpace(ra);
      const two = await ra.createSpace({ title: "Unrelated" });
      sim.syncAll();
      const rb = await b.open();
      await rb.space(one.id).outline.set(one.idea, { title: "from an hour ahead" });
      sim.syncAll();
      // a writes after b's event in the first Space (adopting b's clock), then in the second, which has seen nothing of
      // b's.
      await one.space.outline.set(one.idea, { title: "after it" });
      await ra.space(two).outline.addArea({ title: "elsewhere" });
      const before = ra.device;
      const again = await a.restart();
      await again.space(one.id).outline.set(one.idea, { title: "after a restart" });
      expect(again.device).toBe(before);
      expect(again.deviceNotice()).toBeNull();
    },
  );
});

describe("generated content", () => {
  it("a lesson is a file named by the hash of its bytes, written once, then the event naming it", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, space, idea, kp } = await oneSpace(record);
    const file = await space.teaching.setLesson(idea, {
      opener: { kind: "problem", text: "Your flight is cancelled." },
      cards: [{ text: "Up to us.", keyPoints: [kp] }],
      by: model,
    });
    const path = `spaces/${id}/lessons/${idea}/${file}.md`;
    expect(hashText(port.record.text(path)!)).toBe(file);
    expect(port.record.text(path)).toMatch(
      /^<!-- jukpo:opener problem -->\nYour flight is cancelled\.\n<!-- jukpo:card c_[0-9a-z]{12} -->\nUp to us\.\n$/,
    );
    const read = await space.teaching.lesson(idea);
    expect(read).toMatchObject({
      id: file,
      syncing: false,
      stale: false,
      opener: { kind: "problem", text: "Your flight is cancelled." },
      cards: [{ text: "Up to us.", keyPoints: [kp] }],
    });
    // what a reader gets is the lesson, not where it is kept: no folder, no path, no file name (its id is opaque)
    expect(Object.keys(read!).sort()).toEqual(["cards", "id", "markdown", "opener", "stale", "syncing"]);
    // the same content written again is the same file, and nothing is rewritten
    const writes = port.record.calls.filter((c) => c.op === "write" && !c.written).length;
    const same = await space.teaching.setLesson(idea, {
      opener: { kind: "problem", text: "Your flight is cancelled." },
      cards: [{ text: "Up to us.", keyPoints: [kp] }],
      by: model,
    });
    expect(same).not.toBe(file); // card ids differ, so the bytes do
    expect(port.record.calls.filter((c) => c.op === "write" && !c.written).length).toBe(writes);
  });

  it(
    "a lesson written again with its criteria, checklist and questions is all or " +
      "none: every torn prefix of the write shows the old lesson whole or the new one " +
      "whole",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, space, idea, kp } = await oneSpace(record);
      const teaching = (word: string) => ({
        lesson: {
          opener: { kind: "problem" as const, text: word },
          cards: [{ text: word, keyPoints: [kp] }],
          by: model,
        },
        criteria: [{ keyPoint: kp, mustHaves: [`${word} must`], wrongs: [{ text: `${word} wrong`, why: "because" }] }],
        checklist: [`${word} item`],
        questions: [
          {
            by: model,
            questions: [
              {
                form: "typed" as const,
                keyPoints: [kp],
                type: "recall" as const,
                prompt: `${word}?`,
                reference: word,
                taughtBy: { card: 0, sentence: word },
              },
            ],
          },
        ],
      });
      await space.teaching.setTeaching(idea, teaching("old"));
      const [log] = logPaths(port.record);
      const before = port.record.text(log!)!;
      await space.teaching.setTeaching(idea, teaching("new"));
      const written = port.record.text(log!)!.slice(before.length);
      const shown = (text: string) => {
        const lines = text
          .split("\n")
          .filter((l) => l.trim() !== "")
          .map((l) => ({ ...parseLine(l), log: id }) as Parsed);
        return ideas(replay(lines, id)).find((i) => i.id === idea)!;
      };
      const old = shown(before);
      const next = shown(before + written);
      expect(next.lesson?.id).not.toBe(old.lesson?.id);
      for (let cut = 0; cut < written.length; cut++) {
        const got = shown(before + written.slice(0, cut));
        // A line whole but for its newline is the event whole: only then does the new lesson show, with everything
        // beside it.
        expect(got, `torn after ${cut} of ${written.length}`).toEqual(
          written.slice(0, cut).trim() === written.trim() ? next : old,
        );
      }
    },
  );

  it(
    "teaching expecting no lesson writes nothing when another device's lesson arrives " + "while its file is written",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, idea, kp } = await oneSpace(record);
      const other = await openRecord(fakePort({}, { record: port.record, seed: 2, machine: "machine-2" }));
      const teaching = (text: string) => ({
        lesson: { opener: { kind: "problem" as const, text }, cards: [{ text, keyPoints: [kp] }], by: model },
        criteria: [],
        checklist: [],
        questions: [],
      });
      const write = port.record.writeText.bind(port.record);
      let theirs: Promise<unknown> | null = null;
      port.record.writeText = async (path, text, expect) => {
        if (theirs === null && path.includes("/lessons/"))
          await (theirs = other.space(id).teaching.setTeaching(idea, teaching("Theirs.")));
        return write(path, text, expect);
      };
      expect(await record.space(id).teaching.setTeaching(idea, teaching("Mine."), { expect: null })).toBeNull();
      const shown = (await record.space(id).state()).areas.flatMap((a) => a.ideas).find((i) => i.id === idea)!;
      expect(shown.lesson?.id).toBe(await theirs);
    },
  );

  it(
    "an overview whose file could not be put in place is not named: the change throws " + "and writes no event",
    async () => {
      class Losing extends FakeRecordFiles {
        override async writeText(
          path: string,
          text: string,
          expect: Parameters<FakeRecordFiles["writeText"]>[2],
        ): Promise<boolean> {
          return path.includes("/overview/") ? false : super.writeText(path, text, expect);
        }
      }
      const port = fakePort({}, { record: new Losing() });
      const record = await openRecord(port);
      const { space } = await oneSpace(record);
      const appends = port.record.calls.filter((c) => c.op === "append").length;
      await expect(space.teaching.setOverview("# Overview\n", model)).rejects.toBeInstanceOf(RecordError);
      expect(port.record.calls.filter((c) => c.op === "append").length).toBe(appends);
      expect((await space.state()).overview).toBeNull();
    },
  );

  it("a split part that shows its source's lesson reads it from the source's folder", async () => {
    const record = await openRecord(fakePort());
    const { space, idea, kp } = await oneSpace(record);
    const file = await space.teaching.setLesson(idea, {
      opener: { kind: "problem", text: "Your flight is cancelled." },
      cards: [{ text: "Up to us.", keyPoints: [kp] }],
      by: model,
    });
    const [one, two] = await space.outline.reshape.splitIdea(idea, [
      { title: "One", keyPoints: [kp] },
      { title: "Two", keyPoints: [] },
    ]);
    for (const part of [one!, two!])
      expect(await space.teaching.lesson(part)).toMatchObject({
        id: file,
        stale: true,
        markdown: expect.stringContaining("Your flight is cancelled."),
      });
  });

  it(
    "a device with the event but not the file shows the previous lesson, syncing; and " +
      "the new one when the file arrives",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const { id, space, idea, kp } = await oneSpace(await a.open());
      const first = await space.teaching.setLesson(idea, {
        opener: { kind: "hook", text: "one" },
        cards: [],
        by: model,
      });
      sim.syncAll();
      const second = await space.teaching.setLesson(idea, {
        opener: { kind: "hook", text: "two" },
        cards: [{ text: "c", keyPoints: [kp] }],
        by: model,
      });
      for (const p of a.record.paths()) if (!p.includes(second)) sim.deliver(a, b, p);
      const sb = (await b.open()).space(id);
      expect(await sb.teaching.lesson(idea)).toMatchObject({ id: first, syncing: true, opener: { text: "one" } });
      sim.syncAll();
      expect(await sb.teaching.lesson(idea)).toMatchObject({ id: second, syncing: false });
    },
  );

  it(
    "a file whose bytes do not match its name is set aside in damaged/ and read as " +
      "absent; writing the same content again replaces it",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, space, idea } = await oneSpace(record);
      const file = await space.teaching.setLesson(idea, {
        opener: { kind: "hook", text: "real" },
        cards: [],
        by: model,
      });
      const path = `spaces/${id}/lessons/${idea}/${file}.md`;
      const real = port.record.text(path)!;
      port.record.put(path, "damaged bytes");
      expect(await space.teaching.lesson(idea)).toBeNull();
      expect(port.device.paths().filter((p) => p.startsWith("damaged/"))).toHaveLength(1);
      // reading it again does not set another copy aside
      expect(await space.teaching.lesson(idea)).toBeNull();
      expect(port.device.paths().filter((p) => p.startsWith("damaged/"))).toHaveLength(1);
      // regenerating the same bytes puts the right ones back under the same name
      const { writeContent } = await import("../content/content");
      expect(await writeContent(port, `spaces/${id}/lessons/${idea}`, real)).toBe(file);
      expect(port.record.text(path)).toBe(real);
      expect(await space.teaching.lesson(idea)).toMatchObject({ id: file });
    },
  );

  it("an overview is the same, under overview/", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, space } = await oneSpace(record);
    const file = await space.teaching.setOverview("# The big picture", model);
    expect(port.record.text(`spaces/${id}/overview/${file}.md`)).toBe("# The big picture");
    expect(await space.teaching.overview()).toBe("# The big picture");
  });

  it(
    "questions are events: a key point's bank is its added, unretired questions, and " +
      "each carries the ids the core made",
    async () => {
      const record = await openRecord(fakePort());
      const { space, kp } = await oneSpace(record);
      const q1 = await space.teaching.addQuestion(
        {
          form: "tap",
          shape: "choose",
          type: "recall",
          prompt: "Which?",
          keyPoints: [kp],
          taughtBy: { sentence: "s" },
          options: [{ text: "a" }, { text: "b" }],
          key: [1],
        },
        model,
      );
      const q2 = await space.teaching.addQuestion(
        {
          form: "typed",
          type: "apply",
          prompt: "Say it",
          reference: "ref",
          keyPoints: [kp],
          taughtBy: { sentence: "s" },
        },
        model,
      );
      const bank = (await space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank;
      expect(bank.map((q) => q.id)).toEqual([q1, q2]);
      const tap = bank[0]!;
      expect(tap.form === "tap" && tap.key).toEqual([tap.form === "tap" ? tap.options[1]!.id : ""]);
      await space.teaching.retireQuestion(q1, "spent");
      expect((await space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank.map((q) => q.id)).toEqual([q2]);
    },
  );
});

describe("notes", () => {
  it(
    "a note is created with its title, written only if unchanged since read, and a " +
      "change that arrived is refused, not overwritten",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, space, idea } = await oneSpace(record);
      const note = await space.notes.start({ idea });
      expect(note.text).toBe("# Dichotomy\n\n");
      expect(await space.notes.write({ idea }, "# Dichotomy\n\nmine", note)).toBe(true);
      // the same stale read again is refused
      expect(await space.notes.write({ idea }, "overwrite", note)).toBe(false);
      // a sync tool changes the file under an editor that has already read it
      const read = await space.notes.read({ idea });
      port.record.put(`spaces/${id}/notes/ideas/${idea}.md`, "# Dichotomy\n\nfrom another device");
      expect(await space.notes.write({ idea }, "mine again", read)).toBe(false);
      expect((await space.notes.read({ idea })).text).toBe("# Dichotomy\n\nfrom another device");
    },
  );

  it("conflict copies a sync tool leaves are returned with the note, never merged", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, space, idea } = await oneSpace(record);
    await space.notes.start({ idea });
    port.record.put(`spaces/${id}/notes/ideas/${idea}.sync-conflict-20261122-120000-ABC.md`, "other");
    port.record.put(`spaces/${id}/notes/ideas/${idea} (conflicted copy 2026-11-22).md`, "dropbox");
    port.record.put(`spaces/${id}/notes/ideas/${idea}-other.md`, "not a copy");
    const note = await space.notes.read({ idea });
    expect(note.conflicts.map((c) => c.text).sort()).toEqual(["dropbox", "other"]);
    expect(note.text).toBe("# Dichotomy\n\n");
  });

  it(
    "a split copies the note to each new idea, a merge appends each part under its " +
      "title, and a note outlives its idea",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, space, idea, kp } = await oneSpace(record);
      const note = await space.notes.start({ idea });
      await space.notes.write({ idea }, `${note.text}source words`, note);
      const [one, two] = await space.outline.reshape.splitIdea(idea, [
        { title: "One", keyPoints: [kp] },
        { title: "Two", keyPoints: [] },
      ]);
      expect((await space.notes.read({ idea: one! })).text).toContain("source words");
      expect((await space.notes.read({ idea: two! })).text).toContain("source words");
      const into = await space.notes.start({ idea: one! });
      await space.notes.write({ idea: one! }, `${into.text}\nonly one`, into);
      await space.outline.reshape.mergeIdeas([two!], one!);
      const merged = (await space.notes.read({ idea: one! })).text;
      expect(merged).toContain("only one");
      expect(merged).toContain("## Two");
      expect((await space.state()).areas[0]!.ideas.map((i) => i.id)).toEqual([one]);
      expect((await space.notes.removed()).map((n) => n.idea).sort()).toEqual([idea, two!].sort());
      void id;
    },
  );

  it(
    "an idea made by a split shows its source's note, read-only, until the copy " + "arrives or it has its own",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const { id, space, idea, kp } = await oneSpace(await a.open());
      const note = await space.notes.start({ idea });
      await space.notes.write({ idea }, `${note.text}precious`, note);
      const [one] = await space.outline.reshape.splitIdea(idea, [{ title: "One", keyPoints: [kp] }]);
      // b receives the log and the source's note, but not the copy
      for (const p of a.record.paths()) if (!p.includes(`${one}.md`)) sim.deliver(a, b, p);
      const sb = (await b.open()).space(id);
      expect(await sb.notes.read({ idea: one! })).toMatchObject({
        inherited: true,
        text: expect.stringContaining("precious"),
      });
    },
  );

  it(
    "a split or merge whose notes cannot be written is still written, and says so by " +
      "answering: what the notes show follows from the record",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { space, idea, kp } = await oneSpace(record);
      const note = await space.notes.start({ idea });
      await space.notes.write({ idea }, `${note.text}source words`, note);
      const [one, two] = await space.outline.reshape.splitIdea(idea, [
        { title: "One", keyPoints: [kp] },
        { title: "Two", keyPoints: [] },
      ]);
      const write = port.record.writeText.bind(port.record);
      port.record.writeText = async (path, text, expect) => {
        if (path.includes("/notes/")) throw new Error("disk full");
        return write(path, text, expect);
      };
      const [three, four] = await space.outline.reshape.splitIdea(one!, [
        { title: "Three", keyPoints: [kp] },
        { title: "Four", keyPoints: [] },
      ]);
      expect((await space.state()).areas[0]!.ideas.map((i) => i.id)).toEqual([three, four, two]);
      // the copy that failed is not needed to read it: a split idea shows its source's note until it has its own
      expect(await space.notes.read({ idea: four! })).toMatchObject({
        inherited: true,
        text: expect.stringContaining("source words"),
      });
      await expect(space.outline.reshape.mergeIdeas([two!], three!)).resolves.toBeUndefined();
      expect((await space.state()).areas[0]!.ideas.map((i) => i.id)).toEqual([three, four]);
      // the merged idea's note, not appended, stays among the removed ones
      expect((await space.notes.removed()).map((n) => n.idea)).toContain(two);
    },
  );
});

describe("Spaces: splits, merges, deletion", () => {
  it(
    "a split retires the source, which stays and is read by each new Space; the new " +
      "Spaces hold the named areas with their ideas and evidence",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const id = await record.createSpace({ title: "Big" });
      const space = record.space(id);
      const a1 = await space.outline.addArea({ title: "One" });
      const a2 = await space.outline.addArea({ title: "Two" });
      const i1 = await space.outline.addIdea(a1, { title: "I1", kind: "fact" });
      await space.outline.addIdea(a2, { title: "I2", kind: "fact" });
      const k1 = await space.outline.addKeyPoint(i1, "k1");
      const [s1, s2] = await record.splitSpace(id, [
        { title: "Part one", areas: [a1] },
        { title: "Part two", areas: [a2] },
      ]);
      const list = (await record.read()).spaces;
      expect(list.find((e) => e.id === id)).toMatchObject({ status: "retired", successor: s1 });
      expect((await record.space(s1!).state()).areas.map((a) => a.title)).toEqual(["One"]);
      expect(ideas(await record.space(s2!).state()).map((i) => i.title)).toEqual(["I2"]);
      await expect(space.outline.addArea({ title: "late" })).rejects.toMatchObject({ code: "read-only" });
      // evidence logged in the source before the split is still the key point's
      expect(ideas(await record.space(s1!).state())[0]?.keyPoints.map((k) => k.id)).toEqual([k1]);
      expect(port.record.paths().filter((p) => p.startsWith(`spaces/${id}/`)).length).toBeGreaterThan(0);
    },
  );

  it(
    "a split is one event: the successors exist from it, with no folder until their " +
      "first write, and a restart finds them",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const id = await record.createSpace({ title: "Big" });
      const area = await record.space(id).outline.addArea({ title: "One" });
      const area2 = await record.space(id).outline.addArea({ title: "Two" });
      const before = port.record.paths().length;
      const [s1, s2] = await record.splitSpace(id, [
        { title: "Part one", areas: [area] },
        { title: "Part two", areas: [area2] },
      ]);
      expect(port.record.paths()).toHaveLength(before); // one more line in the source's log, no new file
      expect(port.record.paths().some((p) => p.startsWith(`spaces/${s1}/`))).toBe(false);
      const again = await openRecord(port);
      expect(
        (await again.read()).spaces
          .filter((e) => e.status === "live")
          .map((e) => [e.id, e.title])
          .sort(),
      ).toEqual(
        [
          [s1, "Part one"],
          [s2, "Part two"],
        ].sort(),
      );
      await again.space(s1!).outline.addArea({ title: "first write" });
      expect(port.record.paths().some((p) => p.startsWith(`spaces/${s1}/log/`))).toBe(true);
    },
  );

  it(
    "an event written in one part of a split about a thing that ends up in the other " + "lands there, on every device",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const id = await ra.createSpace({ title: "Big" });
      const area = await ra.space(id).outline.addArea({ title: "One" });
      const area2 = await ra.space(id).outline.addArea({ title: "Two" });
      const idea = await ra.space(id).outline.addIdea(area, { title: "In one", kind: "fact" });
      const [p1, p2] = await ra.splitSpace(id, [
        { title: "P1", areas: [area] },
        { title: "P2", areas: [area2] },
      ]);
      sim.syncAll();
      const rb = await b.open();
      await rb.read();
      // a lesson event that sits in P2's log, about an idea that lives in P1 (the API refuses to write it; a sync can
      // bring it)
      const file = hashText(`<!-- jukpo:opener hook -->\nstranded?\n`);
      b.record.put(`spaces/${id}/lessons/${idea}/${file}.md`, `<!-- jukpo:opener hook -->\nstranded?\n`);
      const path = `spaces/${p2}/log/${rb.device}/2026-11.jsonl`;
      const event = {
        id: tid("e", "strand"),
        v: 1,
        h: [sim.time + 9, 0],
        dev: rb.device,
        at: sim.time,
        tz: 0,
        map: true,
        kind: "lesson.set",
        idea,
        file,
        opener: "hook",
        cards: [],
        by: model,
      };
      b.record.put(path, `${b.record.text(path) ?? ""}${JSON.stringify(event)}\n`);

      sim.syncAll();
      for (const r of [ra, rb]) {
        expect(ideas(await r.space(p1!).state())[0]?.lesson).not.toBeNull();
        expect(await r.space(p1!).teaching.lesson(idea)).toMatchObject({ opener: { text: "stranded?" } });
        expect(ideas(await r.space(p2!).state())).toEqual([]);
      }
    },
  );

  it(
    "a merge is one event with one id in the target's log and each source's; the " +
      "target reads the sources, which are retired",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const a = await record.createSpace({ title: "A" });
      const b = await record.createSpace({ title: "B" });
      const area = await record.space(a).outline.addArea({ title: "from a" });
      await record.space(b).outline.addArea({ title: "from b" });
      await record.mergeSpaces([a], b);
      const lines = (id: string) =>
        port.record
          .text(`spaces/${id}/log/${record.device}/${new Date(port.time.now).toISOString().slice(0, 7)}.jsonl`)!
          .split("\n")
          .filter((l) => l.includes("space.merge"));
      expect(lines(a)).toHaveLength(1);
      expect(lines(a)).toEqual(lines(b));
      expect((await record.space(b).state()).areas.map((x) => x.title).sort()).toEqual(["from a", "from b"]);
      expect((await record.read()).spaces.find((e) => e.id === a)).toMatchObject({ status: "retired", successor: b });
      expect(area).toBeTruthy();
    },
  );

  it(
    "a delete hides the Space on every device as it arrives, keeps its folder, and " +
      "sets aside what a device wrote after it, without deleting anything",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const { id } = await oneSpace(ra);
      sim.syncAll();
      const rb = await b.open();
      await rb.space(id).state();
      sim.advance(1000);
      putLegacyDelete(a.record, id, sim.time);
      sim.advance(1000);
      // b has not seen the delete and keeps working
      await rb.space(id).outline.addArea({ title: "written after the delete" });
      sim.syncAll();
      const entry = (await ra.read()).spaces.find((e) => e.id === id)!;
      expect(entry.status).toBe("deleted");
      expect(entry.keptAside).toMatchObject({ events: 1, firstTime: true, devices: [rb.device] });
      expect((await ra.read()).spaces.find((e) => e.id === id)!.keptAside?.firstTime).toBe(false);
      const aside = a.device.paths().filter((p) => p.startsWith(`orphans/${id}/`));
      expect(aside).toHaveLength(1);
      expect(a.device.text(aside[0]!)).toContain("written after the delete");
      expect(a.record.paths().some((p) => p.startsWith(`spaces/${id}/log/`))).toBe(true);
      await expect(ra.space(id).outline.addArea({ title: "x" })).rejects.toBeInstanceOf(RecordError);
    },
  );
});

describe("a Space's lineage", () => {
  const twoDevices = async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    return { sim, a, b };
  };

  it("a split successor's handle finds its own lineage after a restart, without read() having run", async () => {
    const { sim, a, b } = await twoDevices();
    const ra = await a.open();
    const { id, area } = await oneSpace(ra);
    const area2 = await ra.space(id).outline.addArea({ title: "Two" });
    const [p, q] = await ra.splitSpace(id, [
      { title: "P", areas: [area] },
      { title: "Q", areas: [area2] },
    ]);
    sim.syncAll();
    const rb = await b.restart();
    expect(await rb.space(p!).state()).toMatchObject({ status: "live", title: "P" });
    expect((await rb.space(p!).state()).areas.map((x) => x.id)).toEqual([area]);
    await rb.space(q!).outline.addArea({ title: "first write after a restart" });
    const again = await b.restart();
    expect((await again.space(q!).state()).areas.map((x) => x.title)).toEqual(["Two", "first write after a restart"]);
  });

  it("a split racing a merge of the same Space loses nothing, on every device", async () => {
    const { sim, a, b } = await twoDevices();
    const ra = await a.open();
    const { id, area } = await oneSpace(ra);
    const area2 = await ra.space(id).outline.addArea({ title: "Two" });
    await ra.space(id).outline.addIdea(area2, { title: "second", kind: "fact" });
    const y = await ra.createSpace({ title: "Y" });
    sim.syncAll();
    const rb = await b.open();
    await rb.read();
    sim.advance(1000);
    await ra.splitSpace(id, [
      { title: "P", areas: [area] },
      { title: "Q", areas: [area2] },
    ]);
    await rb.mergeSpaces([id], y);
    sim.syncAll();
    for (const r of [ra, rb]) {
      let n = 0;
      for (const e of (await r.read()).spaces) n += ideas(await r.space(e.id).state()).length;
      expect(n).toBe(2);
    }
    expect(await world(ra)).toEqual(await world(rb));
  });

  it("an idea whose area never arrived shows in Unsorted of the Space its place names, and in no sibling", async () => {
    const { sim, a, b } = await twoDevices();
    const ra = await a.open();
    const { id, area } = await oneSpace(ra);
    const area2 = await ra.space(id).outline.addArea({ title: "Two" });
    const [p, q] = await ra.splitSpace(id, [
      { title: "P", areas: [area] },
      { title: "Q", areas: [area2] },
    ]);
    await ra.read();
    // an area made on a device that has not delivered it yet: the idea names an area nobody here has
    orphanIdea(a, ra, q!, q, "orphan");
    sim.syncAll();
    const rb = await b.open();
    for (const r of [ra, rb]) {
      expect(ideas(await r.space(q!).state()).map((i) => i.title)).toEqual(["orphan"]);
      expect((await r.space(q!).state()).areas.map((x) => x.id)).toContain("unsorted");
      expect(ideas(await r.space(p!).state()).map((i) => i.title)).not.toContain("orphan");
    }
  });

  it("an idea placed into a Space that was merged away follows the merge target", async () => {
    const { sim, a, b } = await twoDevices();
    const ra = await a.open();
    const x = await ra.createSpace({ title: "X" });
    const y = await ra.createSpace({ title: "Y" });
    await ra.space(x).outline.addArea({ title: "AX" });
    sim.syncAll();
    const rb = await b.open();
    await rb.read();
    await ra.mergeSpaces([x], y);
    sim.advance(1000);
    orphanIdea(b, rb, x, x, "lateorphan"); // b had not seen the merge
    sim.syncAll();
    expect(ideas(await ra.space(y).state()).map((i) => i.title)).toEqual(["lateorphan"]);
    expect(await world(ra)).toEqual(await world(rb));
  });
});

/**
 * An idea made by a device whose area never reached this one: the event written straight into a Space's log, as a sync
 * would bring it.
 */
function orphanIdea(d: SimDevice, r: LearningRecord, log: SpaceId, space: SpaceId | undefined, title: string) {
  const path = `spaces/${log}/log/${r.device}/2026-11.jsonl`;
  const event = {
    id: tid("e", title),
    v: 1,
    h: [d.sim.time + d.skew, 7],
    dev: r.device,
    at: d.sim.time,
    tz: 0,
    map: true,
    kind: "idea.create",
    idea: tid("i", title),
    area: "a_00000000zzzz",
    ...(space ? { space } : {}),
    pos: "m",
    title,
    ideaKind: "fact",
    afterThis: "",
    by: "learner",
  };
  d.record.put(path, `${d.record.text(path) ?? ""}${JSON.stringify(event)}\n`);
}

async function world(r: LearningRecord) {
  const list = (await r.read()).spaces.map((e) => ({ ...e, clockAhead: undefined, keptAside: undefined }));
  return { list, states: await Promise.all(list.map((e) => r.space(e.id).state())) };
}

describe("deleting what others were split or merged into", () => {
  it("a split is never undone by deleting a successor: the other stays, the source stays retired", async () => {
    const record = await openRecord(fakePort());
    const id = await record.createSpace({ title: "Big" });
    const area = await record.space(id).outline.addArea({ title: "One" });
    const area2 = await record.space(id).outline.addArea({ title: "Two" });
    await record.space(id).outline.addIdea(area2, { title: "kept", kind: "fact" });
    const [p, q] = await record.splitSpace(id, [
      { title: "P", areas: [area] },
      { title: "Q", areas: [area2] },
    ]);
    await record.archiveSpace(p!);
    const list = (await record.read()).spaces;
    expect(list.map((e) => [e.title, e.status])).toEqual(
      expect.arrayContaining([
        ["Big", "retired"],
        ["P", "archived"],
        ["Q", "live"],
      ]),
    );
    expect(ideas(await record.space(q!).state()).map((i) => i.title)).toEqual(["kept"]);
  });

  it("a split idea or area is not undone by deleting one part", async () => {
    const record = await openRecord(fakePort());
    const { space, area, idea, kp } = await oneSpace(record);
    const [n1, n2] = await space.outline.reshape.splitIdea(idea, [
      { title: "n1", keyPoints: [kp] },
      { title: "n2", keyPoints: [] },
    ]);
    await space.outline.remove(n1!);
    expect(ideas(await space.state()).map((i) => i.title)).toEqual(["n2"]);
    const [a1, a2] = await space.outline.reshape.splitArea(area, [
      { title: "a1", ideas: [n2!] },
      { title: "a2", ideas: [] },
    ]);
    await space.outline.remove(a1!);
    const state = await space.state();
    expect(state.areas.map((a) => a.title)).toEqual(["a2", "Unsorted"]);
    expect(a2).toBeTruthy();
  });

  it("an archived merge target keeps its sources retired into it: unarchived, it is whole again", async () => {
    const record = await openRecord(fakePort());
    const { id, space, area } = await oneSpace(record);
    const y = await record.createSpace({ title: "Y" });
    await record.mergeSpaces([id], y);
    await record.archiveSpace(y);
    expect((await record.read()).spaces.map((e) => [e.title, e.status]).sort()).toEqual([
      ["Stoicism", "retired"],
      ["Y", "archived"],
    ]);
    await record.unarchiveSpace(y);
    expect((await record.space(y).state()).areas.map((a) => a.id)).toContain(area);
    expect(space).toBeTruthy();
  });

  it(
    "(a record from before the Archive) a deleted merge target and the sources " +
      "deleted with it stay deleted, a month later too",
    async () => {
      const sim = new Simulation(1);
      const record = await sim.devices[0]!.open();
      const { id, space, area, idea } = await oneSpace(record);
      const y = await record.createSpace({ title: "Y" });
      const area2 = await space.outline.addArea({ title: "Second" });
      const idea2 = await space.outline.addIdea(area2, { title: "two", kind: "fact" });
      await space.outline.reshape.mergeIdeas([idea], idea2);
      await space.outline.reshape.mergeAreas([area], area2);
      await record.mergeSpaces([id], y);
      sim.advance(30 * 86_400_000);
      // What the app wrote then: a delete for the target and one for each source it saw merged into it.
      putLegacyDelete(sim.devices[0]!.record, y, sim.time);
      putLegacyDelete(sim.devices[0]!.record, id, sim.time);
      expect((await record.read()).spaces.map((e) => [e.title, e.status]).sort()).toEqual([
        ["Stoicism", "deleted"],
        ["Y", "deleted"],
      ]);
      const again = await sim.devices[0]!.restart();
      expect((await again.read()).spaces.every((e) => e.status === "deleted")).toBe(true);
    },
  );

  it("deleting an idea or area others were merged into deletes them too", async () => {
    const record = await openRecord(fakePort());
    const { space, area, idea } = await oneSpace(record);
    const target = await space.outline.addIdea(area, { title: "target", kind: "fact" });
    await space.outline.reshape.mergeIdeas([idea], target);
    await space.outline.remove(target);
    expect(ideas(await space.state())).toEqual([]);
    const a2 = await space.outline.addArea({ title: "A2" });
    await space.outline.reshape.mergeAreas([area], a2);
    await space.outline.remove(a2);
    expect((await space.state()).areas).toEqual([]);
  });

  it("a merge the deleting device never saw keeps its source live", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id, area, idea } = await oneSpace(ra);
    const second = await ra.space(id).outline.addArea({ title: "Second" });
    sim.syncAll();
    const rb = await b.open();
    await rb.read();
    await ra.space(id).outline.reshape.mergeAreas([area], second);
    sim.advance(1000);
    await rb.space(id).outline.remove(second); // b has not seen the merge
    sim.syncAll();
    expect((await ra.space(id).state()).areas.map((x) => x.id)).toEqual([area]);
    expect(ideas(await ra.space(id).state()).map((i) => i.id)).toEqual([idea]);
  });
});

describe("a split that lost", () => {
  it("leaves its empty successors hidden, and they reappear as soon as anything lands in them", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const id = await ra.createSpace({ title: "S" });
    const area = await ra.space(id).outline.addArea({ title: "One" });
    const area2 = await ra.space(id).outline.addArea({ title: "Two" });
    await ra.space(id).outline.addIdea(area, { title: "i", kind: "fact" });
    const y = await ra.createSpace({ title: "Y" });
    sim.syncAll();
    const rb = await b.open();
    await rb.read();
    await rb.mergeSpaces([id], y); // earlier in the order
    sim.advance(5000);
    const [p, q] = await ra.splitSpace(id, [
      { title: "P", areas: [area] },
      { title: "Q", areas: [area2] },
    ]);
    sim.syncAll();
    for (const r of [ra, rb]) {
      const list = (await r.read()).spaces;
      expect(list.find((e) => e.id === p)?.status).toBe("hidden");
      expect(list.find((e) => e.id === q)?.status).toBe("hidden");
      expect(list.find((e) => e.id === id)?.status).toBe("retired");
      expect(ideas(await r.space(y).state()).map((i) => i.title)).toEqual(["i"]);
    }
    orphanIdea(a, ra, p!, p, "landed");
    sim.syncAll();
    expect((await ra.read()).spaces.find((e) => e.id === p)?.status).toBe("live");
    expect((await rb.read()).spaces.find((e) => e.id === q)?.status).toBe("hidden");
  });
});

describe("what hidden depends on", () => {
  it("not on which copy of a merge, present in two logs, arrives first", async () => {
    const sim = new Simulation(3);
    const [d0, d1, d2] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0], (typeof sim.devices)[0]];
    const r0 = await d0.open();
    const s = await r0.createSpace({ title: "S" });
    const a1 = await r0.space(s).outline.addArea({ title: "A1" });
    const a2 = await r0.space(s).outline.addArea({ title: "A2" });
    sim.syncAll();
    const r1 = await d1.open();
    await r1.read();
    await r0.splitSpace(s, [
      { title: "P", areas: [a1] },
      { title: "Q", areas: [a2] },
    ]);
    sim.advance(1000);
    const [r, z] = await r1.splitSpace(s, [
      { title: "R", areas: [a1] },
      { title: "Z", areas: [a2] },
    ]);
    await r1.mergeSpaces([z!], r!);
    const r2 = await d2.open();
    for (const from of [d0, d1])
      for (const p of from.record.paths()) if (!p.startsWith(`spaces/${r}/`)) d2.receive(from, p);
    await r2.read();
    sim.syncAll();
    const after = await world(r2);
    expect(await world(r0)).toEqual(after);
    expect(await world(r1)).toEqual(after);
    expect(await world(await d2.restart())).toEqual(after);
  });

  it("an idea of a lost split that holds anything is shown, and no builds-on points at a hidden one", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const id = await ra.createSpace({ title: "S" });
    const sp = ra.space(id);
    const area = await sp.outline.addArea({ title: "A" });
    const i = await sp.outline.addIdea(area, { title: "i", kind: "fact" });
    const j = await sp.outline.addIdea(area, { title: "j", kind: "fact" });
    sim.syncAll();
    const rb = await b.open();
    await sp.outline.reshape.splitIdea(i, [
      { title: "w1", keyPoints: [] },
      { title: "w2", keyPoints: [] },
    ]);
    const [l1, l2] = await rb.space(id).outline.reshape.splitIdea(i, [
      { title: "l1", keyPoints: [] },
      { title: "l2", keyPoints: [] },
    ]);
    await rb.space(id).outline.setBuildsOn(j, l1!);
    await rb.space(id).outline.addChecklistItem(l2!, "holds something");
    sim.syncAll();
    const state = await sp.state();
    const shown = ideas(state);
    expect(shown.some((x) => x.id === l1)).toBe(false);
    expect(shown.some((x) => x.id === l2)).toBe(true);
    expect(shown.every((x) => x.buildsOn.length === 0 && x.buildsOnElsewhere.length === 0)).toBe(true);
  });
});

describe("evidence belongs by key point", () => {
  it("a grade, a dispute or a report on an attempt is accepted in the Space its key points are in now", async () => {
    const record = await openRecord(fakePort());
    const id = await record.createSpace({ title: "Big" });
    const space = record.space(id);
    const area = await space.outline.addArea({ title: "One" });
    const idea = await space.outline.addIdea(area, { title: "i", kind: "fact" });
    const kp = await space.outline.addKeyPoint(idea, "k");
    const attempt = await space.evidence.recordAttempt({
      idea,
      keyPoints: [kp],
      question: tid("q", 1),
      prompt: "p",
      form: "typed",
      answer: { text: "t" },
      counts: "cold",
      via: "sitting",
      grades: [],
    });
    const [p] = await record.splitSpace(id, [{ title: "P", areas: [area] }]);
    await record.read();
    const inP = record.space(p!);
    await inP.evidence.addGrade(attempt, { by: { kind: "learner" }, points: {} });
    await inP.evidence.dispute(attempt, kp);
    await inP.evidence.report({ what: "error", idea: tid("i", "gone"), attempt });
    await expect(inP.evidence.report({ what: "error", idea: tid("i", "gone") })).rejects.toMatchObject({
      code: "not-found",
    });
  });
});

describe("ownership and ids", () => {
  it("set, move and remove need an id that belongs to this Space now, not to a sibling in its lineage", async () => {
    const record = await openRecord(fakePort());
    const id = await record.createSpace({ title: "Big" });
    const area = await record.space(id).outline.addArea({ title: "One" });
    const area2 = await record.space(id).outline.addArea({ title: "Two" });
    const idea1 = await record.space(id).outline.addIdea(area, { title: "in P", kind: "fact" });
    const idea2 = await record.space(id).outline.addIdea(area2, { title: "in Q", kind: "fact" });
    const [p, q] = await record.splitSpace(id, [
      { title: "P", areas: [area] },
      { title: "Q", areas: [area2] },
    ]);
    await record.read();
    await expect(record.space(p!).outline.set(idea2, { title: "x" })).rejects.toMatchObject({ code: "not-found" });
    await expect(record.space(p!).outline.remove(idea2)).rejects.toMatchObject({ code: "not-found" });
    await expect(record.space(p!).outline.moveIdea(idea2, area, "first")).rejects.toMatchObject({ code: "not-found" });
    await expect(record.space(q!).outline.set(idea1, { title: "x" })).rejects.toMatchObject({ code: "not-found" });
    await record.space(p!).outline.set(idea1, { title: "mine" });
    await record.space(p!).outline.remove(idea1); // and a deleted one is still its own
    await expect(record.space(p!).outline.set(idea1, { title: "again" })).resolves.toBeUndefined();
  });

  it("an attempt's id is not a thing remove() can remove, and a highlight has its own unhighlight", async () => {
    const record = await openRecord(fakePort());
    const { space, idea, kp } = await oneSpace(record);
    const attempt = await space.evidence.recordAttempt({
      idea,
      keyPoints: [kp],
      question: tid("q", 1),
      prompt: "p",
      form: "typed",
      answer: { text: "t" },
      counts: "cold",
      via: "sitting",
      grades: [],
    });
    await expect(space.outline.remove(attempt as never)).rejects.toMatchObject({ code: "invalid" });
    const h = await space.evidence.highlight({ idea, lesson: lessonId("b".repeat(32)), card: tid("c", 2), quote: "q" });
    await expect(space.evidence.unhighlight(attempt)).rejects.toMatchObject({ code: "not-found" });
    await space.evidence.unhighlight(h);
    expect(ideas(await space.state())[0]?.highlights).toEqual([]);
  });
});

describe("finding a successor's lineage during a partial sync", () => {
  it("does not ask again, or read the other Spaces again, until the list of Spaces changes", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id, area } = await oneSpace(ra);
    const [p] = await ra.splitSpace(id, [{ title: "P", areas: [area] }]);
    await ra.space(p!).outline.addArea({ title: "first write" });
    const other = await ra.createSpace({ title: "Unrelated" });
    await ra.space(other).outline.addArea({ title: "x" });
    // b gets only P's log and the unrelated Space: the source's log has not arrived
    sim.deliver(a, b, "jukpo-record.json");
    for (const path of a.record.paths())
      if (path.startsWith(`spaces/${p}/`) || path.startsWith(`spaces/${other}/`)) sim.deliver(a, b, path);
    const rb = await b.open();
    expect((await rb.space(p!).state()).status).toBe("waiting");
    b.record.listed.length = 0;
    await rb.space(p!).state();
    await rb.space(p!).state();
    expect(b.record.listed.filter((l) => l.startsWith(`spaces/${other}`))).toEqual([]);
    // the source arrives: the list of Spaces changes, and it is asked again
    sim.syncAll();
    expect((await rb.space(p!).state()).status).toBe("live");
  });
});

describe("merging into itself", () => {
  it("mergeIdeas, mergeAreas and mergeSpaces with the target among the sources retire only the others", async () => {
    const record = await openRecord(fakePort());
    const { id, space, area, idea, kp } = await oneSpace(record);
    const other = await space.outline.addIdea(area, { title: "Other", kind: "fact" });
    await space.outline.reshape.mergeIdeas([idea, other], other);
    expect(ideas(await space.state()).map((i) => i.id)).toEqual([other]);
    expect(ideas(await space.state())[0]?.keyPoints.map((k) => k.id)).toEqual([kp]);
    const second = await space.outline.addArea({ title: "Second" });
    await space.outline.reshape.mergeAreas([area, second], second);
    expect((await space.state()).areas.map((a) => a.id)).toEqual([second]);
    const y = await record.createSpace({ title: "Y" });
    await record.mergeSpaces([id, y], y);
    expect((await record.read()).spaces.map((e) => [e.title, e.status]).sort()).toEqual([
      ["Stoicism", "retired"],
      ["Y", "live"],
    ]);
  });
});

describe("bridges", () => {
  it(
    "live between ideas in different Spaces, shown while both ideas are live, and one " + "per pair (the earlier)",
    async () => {
      const record = await openRecord(fakePort());
      const a = await oneSpace(record);
      const second = await record.createSpace({ title: "Other" });
      const area = await record.space(second).outline.addArea({ title: "x" });
      const idea = await record.space(second).outline.addIdea(area, { title: "Other idea", kind: "fact" });
      const first = await record.addBridge([idea, a.idea], "Both are about control", "model");
      await record.addBridge([a.idea, idea], "A duplicate");
      expect(await (await record.read()).bridges()).toMatchObject([
        { id: first, sentence: "Both are about control", state: "suggested", by: "model" },
      ]);
      await record.setBridge(first, { state: "kept" });
      expect((await (await record.read()).bridges())[0]?.state).toBe("kept");
      await record.space(second).outline.remove(idea);
      expect(await (await record.read()).bridges()).toEqual([]);
    },
  );

  it(
    "bridgesOf a Space lists those with one end among its ideas, from either side, " + "with the other end found",
    async () => {
      const record = await openRecord(fakePort());
      const a = await oneSpace(record);
      const second = await record.createSpace({ title: "Other" });
      const area = await record.space(second).outline.addArea({ title: "x" });
      const idea = await record.space(second).outline.addIdea(area, { title: "Other idea", kind: "fact" });
      const near = await record.space(a.id).outline.addIdea(a.area, { title: "Near", kind: "fact" });
      const across = await record.addBridge([idea, a.idea], "Both are about control", "model");
      await record.addBridge([a.idea, near], "Within one Space");
      expect(await (await record.read()).bridgesOf(await record.space(a.id).state())).toEqual([
        {
          id: across,
          sentence: "Both are about control",
          state: "suggested",
          by: "model",
          mine: a.idea,
          other: { idea, title: "Other idea", space: second, spaceTitle: "Other" },
        },
      ]);
      expect(await (await record.read()).bridgesOf(await record.space(second).state())).toMatchObject([
        { id: across, mine: idea, other: { idea: a.idea, title: "Dichotomy", space: a.id, spaceTitle: "Stoicism" } },
      ]);
      await record.archiveSpace(second);
      expect(await (await record.read()).bridgesOf(await record.space(a.id).state())).toEqual([]);
    },
  );

  it(
    "bridgesOf takes a Space's ends from the state it is given: an idea added since, " +
      "and its bridges, are not among them",
    async () => {
      const record = await openRecord(fakePort());
      const a = await oneSpace(record);
      const second = await record.createSpace({ title: "Other" });
      const idea = await record
        .space(second)
        .outline.addIdea(await record.space(second).outline.addArea({ title: "x" }), {
          title: "Other idea",
          kind: "fact",
        });
      const across = await record.addBridge([idea, a.idea], "Both are about control");
      const read = await record.space(a.id).state();
      const late = await record.space(a.id).outline.addIdea(a.area, { title: "Arrived late", kind: "fact" });
      await record.addBridge([late, idea], "Both arrived");
      expect((await (await record.read()).bridgesOf(read)).map((b) => [b.id, b.mine])).toEqual([[across, a.idea]]);
    },
  );
});

describe("what is unknown", () => {
  const line = (extra: object) =>
    JSON.stringify({
      id: "e_00000000zzzz",
      v: 1,
      h: [9_999_999_999_999, 0],
      dev: "d_00000000zzzz",
      at: 1,
      tz: 0,
      ...extra,
    });

  it("an unknown structural kind opens the Space read-only; an unknown evidence kind is only ignored", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, space } = await oneSpace(record);
    port.record.put(`spaces/${id}/log/d_00000000zzzz/2026-11.jsonl`, `${line({ kind: "telemetry", n: 1 })}\n`);
    await space.outline.set(space.id, { title: "still editable" });
    expect((await space.state()).readOnly).toBe(false);
    port.record.put(
      `spaces/${id}/log/d_00000000zzzz/2026-12.jsonl`,
      `${line({ id: "e_00000000zzzy", kind: "idea.explode", map: true })}\n`,
    );
    expect((await space.state()).readOnly).toBe(true);
    const before = port.record.calls.length;
    await expect(space.outline.set(space.id, { title: "nope" })).rejects.toMatchObject({ code: "read-only" });
    expect(port.record.calls.length).toBe(before);
    expect(parseLine(line({ kind: "telemetry" })).kind).toBe("unknown");
  });
});

describe("splitting and merging Spaces that cannot be changed", () => {
  const newer = JSON.stringify({
    id: "e_00000000zzzy",
    v: 1,
    h: [9_999_999_999_999, 0],
    dev: "d_00000000zzzz",
    at: 1,
    tz: 0,
    kind: "idea.explode",
    map: true,
  });

  it(
    "an archived Space, or one made by a newer Jukpo, is neither split, merged, nor " +
      "merged into: nothing is written",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const archived = await oneSpace(record);
      const live = await oneSpace(record);
      const fromNewer = await oneSpace(record);
      await record.archiveSpace(archived.id);
      port.record.put(`spaces/${fromNewer.id}/log/d_00000000zzzz/2026-11.jsonl`, `${newer}\n`);
      const before = port.record.calls.length;
      for (const source of [archived, fromNewer]) {
        await expect(record.splitSpace(source.id, [{ title: "P", areas: [source.area] }])).rejects.toMatchObject({
          code: "read-only",
        });
        await expect(record.mergeSpaces([source.id], live.id)).rejects.toMatchObject({ code: "read-only" });
        await expect(record.mergeSpaces([live.id], source.id)).rejects.toMatchObject({ code: "read-only" });
      }
      expect(port.record.calls.length).toBe(before);
      expect((await record.read()).spaces.map((e) => [e.id, e.status]).sort()).toEqual(
        [
          [archived.id, "archived"],
          [live.id, "live"],
          [fromNewer.id, "live"],
        ].sort(),
      );
    },
  );

  it(
    "a Space archived on another device at any read before the split or merge is " +
      "written is not split, merged, or merged into: nothing is written",
    async () => {
      for (const which of ["split", "merged", "merged into"] as const) {
        // The archive arrives as the Space's log is listed the nth time: each read the call makes, in turn, up to the
        // write.
        for (let nth = 1; ; nth++) {
          const port = fakePort();
          const record = await openRecord(port);
          const source = await oneSpace(record);
          const target = await oneSpace(record);
          const archived = which === "merged into" ? target.id : source.id;
          const appended = () => port.record.calls.filter((c) => c.op === "append").length;
          const before = appended();
          const list = port.record.list.bind(port.record);
          let seen = 0;
          let arrivedAt: number | null = null;
          const archive = ev({ kind: "space.archive", space: archived }, { h: 9_999_999_999_998, dev: "zzzz" });
          port.record.list = async (path) => {
            if (path === `spaces/${archived}/log` && ++seen === nth) {
              port.record.put(`spaces/${archived}/log/d_00000000zzzz/2026-11.jsonl`, `${JSON.stringify(archive)}\n`);
              arrivedAt = appended();
            }
            return list(path);
          };
          const call =
            which === "split"
              ? record.splitSpace(source.id, [{ title: "P", areas: [source.area] }])
              : record.mergeSpaces([source.id], target.id);
          const outcome = await call.then(
            () => "written",
            (e: unknown) => e,
          );
          // it arrived after the write, or not at all: every read before the write is covered
          if (arrivedAt !== before) break;
          expect(outcome, `${which}, read ${nth}`).toMatchObject({ code: "read-only" });
          expect(appended(), `${which}, read ${nth}`).toBe(before);
        }
      }
    },
  );
});

describe("an edit decided from the Space as it is when written", () => {
  /**
   * Runs `edit` once for each read it makes of `log` (a folder of logs), with `line` arriving at that read; answers
   * each outcome and whether it appended.
   */
  async function atEveryRead(
    log: (s: OneSpace) => string,
    line: (s: OneSpace) => string,
    edit: (record: LearningRecord, s: OneSpace) => Promise<unknown>,
  ) {
    const out: { outcome: unknown; appended: boolean }[] = [];
    for (let nth = 1; ; nth++) {
      const port = fakePort();
      const record = await openRecord(port);
      const s = await oneSpace(record);
      const appended = () => port.record.calls.filter((c) => c.op === "append").length;
      const before = appended();
      const list = port.record.list.bind(port.record);
      let seen = 0;
      let arrivedAt: number | null = null;
      port.record.list = async (path) => {
        if (path === log(s) && ++seen === nth) {
          port.record.put(`${log(s)}/d_00000000zzzz/2026-11.jsonl`, `${line(s)}\n`);
          arrivedAt = appended();
        }
        return list(path);
      };
      const outcome = await edit(record, s).then(
        () => "written",
        (e: unknown) => e,
      );
      // it arrived after the write, or not at all: every read before the write is covered
      if (arrivedAt !== before) return out;
      out.push({ outcome, appended: appended() !== before });
    }
  }
  const archive = (s: { id: SpaceId }) =>
    JSON.stringify(ev({ kind: "space.archive", space: s.id }, { h: 9_999_999_999_998, dev: "zzzz" }));
  const edits: Record<string, (record: LearningRecord, s: OneSpace) => Promise<unknown>> = {
    "an area added": (_r, s) => s.space.outline.addArea({ title: "More" }),
    "a rename": (_r, s) => s.space.outline.set(s.id, { title: "Renamed" }),
    "a key point added": (_r, s) => s.space.outline.addKeyPoint(s.idea, "More"),
    "a big picture": (_r, s) => s.space.teaching.setOverview("# Big picture", model),
    "an answer": (_r, s) =>
      s.space.evidence.recordAttempt({
        idea: s.idea,
        keyPoints: [s.kp],
        question: tid("q", 1),
        prompt: "p",
        form: "typed",
        answer: { text: "t" },
        counts: "cold",
        via: "free",
        grades: [],
      }),
  };

  it.each(Object.keys(edits))(
    "%s, of a Space archived on another device at any read before it is written, is refused: nothing is written",
    async (name) => {
      const runs = await atEveryRead((s) => `spaces/${s.id}/log`, archive, edits[name]!);
      expect(runs.length).toBeGreaterThan(0);
      for (const [n, run] of runs.entries())
        expect(run, `read ${n + 1}`).toMatchObject({ outcome: { code: "read-only" }, appended: false });
    },
  );

  it(
    "a bridge, when the bridges' log gets a line of a newer Jukpo at any read before " +
      "it is written, is refused: nothing is written",
    async () => {
      const newer = JSON.stringify({
        id: "e_00000000zzzy",
        v: 1,
        h: [9_999_999_999_999, 0],
        dev: "d_00000000zzzz",
        at: 1,
        tz: 0,
        kind: "bridge.explode",
        map: true,
      });
      const runs = await atEveryRead(
        () => "log",
        () => newer,
        (record, s) => record.addBridge([s.idea, tid("i", 9)], "both"),
      );
      expect(runs.length).toBeGreaterThan(0);
      for (const [n, run] of runs.entries())
        expect(run, `read ${n + 1}`).toMatchObject({ outcome: { code: "read-only" }, appended: false });
    },
  );

  it(
    "a split that keeps a name or a line worked out before it changed writes nothing, " +
      "so it cannot undo the rename",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { space, area, idea, kp } = await oneSpace(record);
      const appended = () => port.record.calls.filter((c) => c.op === "append").length;
      await space.outline.set(idea, { title: "Renamed" });
      await space.outline.set(area, { afterThis: "A new line" });
      const before = appended();
      const keepsIdea = (title: string) => ({ expect: { [idea]: [kp] }, keeps: { [idea]: { title, afterThis: "" } } });
      await expect(
        space.outline.reshape.splitIdea(idea, [{ title: "Dichotomy", keyPoints: [kp] }], keepsIdea("Dichotomy")),
      ).rejects.toMatchObject({ code: "stale" });
      await expect(
        space.outline.reshape.splitArea(area, [{ title: "Control", ideas: [idea] }], {
          keeps: { [area]: { title: "Control", afterThis: "" } },
        }),
      ).rejects.toMatchObject({ code: "stale" });
      expect(appended()).toBe(before);
      // worked out from what it holds now, it is written
      const [part] = await space.outline.reshape.splitIdea(
        idea,
        [{ title: "Renamed", keyPoints: [kp] }],
        keepsIdea("Renamed"),
      );
      expect(ideas(await space.state()).map((i) => i.title)).toEqual(["Renamed"]);
      expect(part).toBeDefined();
    },
  );
});

describe("a question of a shape a reader does not know", () => {
  const line = (question: object) =>
    JSON.stringify({
      id: "e_00000000zzzz",
      v: 1,
      h: [9_999_999_999_999, 0],
      dev: "d_00000000zzzz",
      at: 1,
      tz: 0,
      kind: "question.add",
      map: true,
      by: { provider: "openai", model: "m" },
      question,
    });
  const base = { id: "q_00000000zzzz", keyPoints: ["k_000000000001"], type: "recall", taughtBy: { sentence: "s" } };

  it(
    "is read when this app knows the shape, and is skipped (not a read-only Space) " +
      "when it does not: what an older app does with a sort, a label or a fill",
    () => {
      const fill = { ...base, form: "fill", prompt: "[[1]]", gaps: [{ kind: "text", accepted: ["a"] }] };
      expect(parseLine(line(fill)).kind).toBe("event");
      expect(parseLine(line({ ...fill, gaps: [{ kind: "text" }] })).kind).toBe("skip");
      expect(parseLine(line({ ...base, form: "tap", shape: "zigzag", prompt: "p", options: [], key: [] })).kind).toBe(
        "skip",
      );
      expect(parseLine(line({ ...base, form: "tap", shape: "sort", prompt: "p", options: [], key: [] })).kind).toBe(
        "event",
      );
    },
  );
});

describe("a Space's times, for the sidebar's sort", () => {
  it("created is when it was made; lastActivity is its latest answer, and null before any", async () => {
    const port = fakePort({}, { now: 1_000_000 });
    const record = await openRecord(port);
    const { id, idea, kp, space } = await oneSpace(record);
    const [made] = (await record.read()).spaces;
    expect(made).toMatchObject({ id, created: 1_000_000, lastActivity: null });
    port.time.now = 5_000_000;
    await space.evidence.recordAttempt({
      idea,
      keyPoints: [kp],
      question: tid("q", 1),
      prompt: "p",
      form: "typed",
      answer: { text: "t" },
      counts: "cold",
      via: "sitting",
      grades: [],
    });
    const [later] = (await record.read()).spaces;
    expect(later).toMatchObject({ created: 1_000_000, lastActivity: 5_000_000 });
  });
});

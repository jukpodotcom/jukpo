import { describe, expect, it } from "vitest";
import { fakePort, FakeRecordFiles } from "../testing/fake-port";
import { openRecord, RecordError, type LearningRecord } from "./record";
import { learnerMessage } from "../learner-message";
import { replay } from "./replay";
import { Simulation } from "../testing/simulator";
import { ev, parsedOf, putLegacyDelete, tid } from "../testing/testkit";
import { eraseCheck, eraseSpaceWith, markerPath, markerText, writeGuard } from "./erase";
import { checkArgs } from "../../desktop/bridge";
import type { AreaId, SpaceId } from "../ids";
import { SPACE_NOTEBOOK } from "../notes/notes";

const S = tid("s", 1);
const create = ev({ kind: "space.create", space: S, title: "Stoicism" }, { h: 1 });

async function oneSpace(record: LearningRecord, title = "Stoicism") {
  const id = await record.createSpace({ title });
  const space = record.space(id);
  const area = await space.outline.addArea({ title: "Ethics" });
  const idea = await space.outline.addIdea(area, { title: "Dichotomy", kind: "concept" });
  return { id, space, area, idea };
}
const folderOf = (files: { paths(): string[] }, id: SpaceId) =>
  files.paths().filter((p) => p.startsWith(`spaces/${id}/`));

describe("archive and unarchive in replay", () => {
  it("the later of archive and unarchive in the order wins, whichever arrives first", () => {
    const archive = ev({ kind: "space.archive", space: S }, { h: 5, at: 5_000 });
    const unarchive = ev({ kind: "space.unarchive", space: S }, { h: 6, dev: "b" });
    for (const events of [
      [create, archive, unarchive],
      [unarchive, archive, create],
    ])
      expect(replay(parsedOf(events), S).status).toBe("live");
    const later = ev({ kind: "space.archive", space: S }, { h: 7, at: 7_000 });
    for (const events of [
      [create, archive, unarchive, later],
      [later, unarchive, create, archive],
    ]) {
      // When it went is the event's place in the order, not its writer's wall clock.
      expect(replay(parsedOf(events), S)).toMatchObject({ status: "archived", archivedAt: 7, areas: [] });
    }
  });

  it("an archived Space keeps everything: unarchived, it is as it was", () => {
    const area = tid("a", 1);
    const events = [
      create,
      ev({ kind: "area.create", area, space: S, pos: "i", title: "Ethics", afterThis: "", by: "learner" }, { h: 2 }),
      ev({ kind: "space.archive", space: S }, { h: 3 }),
    ];
    expect(replay(parsedOf(events), S).areas).toEqual([]);
    const back = replay(parsedOf([...events, ev({ kind: "space.unarchive", space: S }, { h: 4 })]), S);
    expect(back.areas.map((a) => a.id)).toEqual([area]);
  });

  it("a delete written before the Archive wins over both; a retirement wins over archiving", () => {
    const del = ev({ kind: "space.delete", space: S }, { h: 3, at: 3_000 });
    expect(replay(parsedOf([create, del, ev({ kind: "space.unarchive", space: S }, { h: 9 })]), S)).toMatchObject({
      status: "deleted",
      archivedAt: 3,
    });
    const into = tid("s", 2);
    const merged = [
      create,
      ev({ kind: "space.archive", space: S }, { h: 3 }),
      ev({ kind: "space.create", space: into, title: "Y" }, { h: 1, dev: "b" }),
      ev({ kind: "space.merge", from: [S], into }, { h: 4, dev: "b" }),
    ];
    expect(replay(parsedOf(merged), S)).toMatchObject({ status: "retired", archivedAt: null });
  });

  it(
    "only a Space whose own logs say archived, deleted or retired may be marked; a " +
      "newer Jukpo's line, and what it was split or merged into, are said",
    () => {
      const lines = (...events: ReturnType<typeof ev>[]) => [events.map((e) => JSON.stringify(e)).join("\n")];
      const gone = (...events: ReturnType<typeof ev>[]) => eraseCheck(S, lines(...events)).gone;
      expect(gone(create)).toBe(false);
      expect(gone(create, ev({ kind: "space.archive", space: S }, { h: 2 }))).toBe(true);
      expect(
        gone(
          create,
          ev({ kind: "space.archive", space: S }, { h: 2 }),
          ev({ kind: "space.unarchive", space: S }, { h: 3 }),
        ),
      ).toBe(false);
      expect(gone(create, ev({ kind: "space.delete", space: S }, { h: 2 }))).toBe(true);
      expect(eraseCheck(S, ["not json", ""]).gone).toBe(false);
      const newer = JSON.stringify({
        id: tid("e", "nw"),
        kind: "space.reshape",
        v: 1,
        h: [9, 0],
        dev: tid("d", "b"),
        at: 9,
        tz: 0,
        map: true,
      });
      expect(eraseCheck(S, [...lines(create, ev({ kind: "space.archive", space: S }, { h: 2 })), newer]).newer).toBe(
        true,
      );
      const into = tid("s", 2);
      expect(eraseCheck(S, lines(create, ev({ kind: "space.merge", from: [S], into }, { h: 2 }))).successors).toEqual([
        into,
      ]);
    },
  );
});

describe("the record's Archive", () => {
  it(
    "archiving hides a Space and makes it read-only; unarchiving brings it back " + "whole; both are idempotent",
    async () => {
      const port = fakePort({}, { now: 10_000 });
      const record = await openRecord(port);
      const { id, space, idea } = await oneSpace(record);
      port.time.now = 20_000;
      await record.archiveSpace(id);
      await record.archiveSpace(id);
      expect((await record.read()).spaces.find((e) => e.id === id)).toMatchObject({
        status: "archived",
        archivedAt: 20_000,
      });
      await expect(space.outline.set(idea, { title: "x" })).rejects.toMatchObject({ code: "read-only" });
      await record.unarchiveSpace(id);
      await record.unarchiveSpace(id);
      const back = await space.state();
      expect(back.status).toBe("live");
      expect(back.areas.flatMap((a) => a.ideas).map((i) => i.title)).toEqual(["Dichotomy"]);
      const kinds = port.record
        .paths()
        .flatMap((p) => (port.record.text(p) ?? "").split("\n"))
        .filter((l) => l.includes('"space.archive"') || l.includes('"space.unarchive"'));
      expect(kinds).toHaveLength(2);
    },
  );

  it("an archived Space's notes can be read, but not written or started", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, space, idea } = await oneSpace(record);
    const note = await space.notes.start(SPACE_NOTEBOOK);
    await record.archiveSpace(id);
    const files = new Map(port.record.paths().map((p) => [p, port.record.text(p)]));
    expect((await space.notes.read(SPACE_NOTEBOOK)).text).toBe(note.text);
    await expect(space.notes.write(SPACE_NOTEBOOK, "# Stoicism\n\nmine\n", note)).rejects.toMatchObject({
      code: "read-only",
    });
    await expect(space.notes.start({ idea })).rejects.toMatchObject({ code: "read-only" });
    expect(new Map(port.record.paths().map((p) => [p, port.record.text(p)]))).toEqual(files);
  });

  it("Delete forever refuses a live Space, says why, and touches nothing", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    const before = port.record.paths();
    const refused = await record.eraseSpace(id).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(RecordError);
    expect(learnerMessage(refused)).toContain("only an archived Space can be deleted forever");
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^NOT_ARCHIVED/);
    expect(port.record.paths()).toEqual(before);
  });

  it(
    "Delete forever writes the marker, then removes the Space's whole folder, and the " +
      "lines this device kept aside for it when asked, and nothing else",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, space, idea } = await oneSpace(record);
      const other = await oneSpace(record, "Other");
      await space.notes.start({ idea });
      await space.teaching.setOverview("# The big picture", { provider: "openai", model: "m" });
      await port.device.writeText(`orphans/${id}/x.jsonl`, "{}");
      await port.device.writeText(
        `drafts/${other.idea}.json`,
        JSON.stringify({ question: "q_000000000001", text: "mine", space: other.id }),
      );
      expect(folderOf(port.record, id).some((p) => p.includes("/notes/"))).toBe(true);
      await record.archiveSpace(id);
      const recordBefore = port.record.paths().filter((p) => !p.startsWith(`spaces/${id}/`));

      expect(await record.eraseSpace(id)).toEqual([id]);
      expect(folderOf(port.record, id)).toEqual([]);
      expect(port.record.text(markerPath(id))).toBe(`{"format":1,"space":"${id}"}\n`);
      expect(port.record.paths().filter((p) => p !== markerPath(id))).toEqual(recordBefore);
      expect(port.device.text(`orphans/${id}/x.jsonl`)).toBe("{}");
      await record.forgetKeptAside(new Set([id]));
      expect(port.device.paths().filter((p) => p.startsWith(`orphans/${id}/`))).toEqual([]);
      expect(port.device.text(`drafts/${other.idea}.json`)).toContain("mine");
      expect((await record.read()).spaces.map((e) => e.id)).toEqual([other.id]);
      expect((await record.sweep()).erased).toEqual(new Set([id]));
      // Gone means gone: no write can make the folder again, and nothing can be erased a second time to any effect.
      await expect(space.outline.addArea({ title: "x" })).rejects.toThrow();
      await expect(port.record.appendText(`spaces/${id}/log/x.jsonl`, "{}\n")).rejects.toThrow(/^ERASED/);
      expect(folderOf(port.record, id)).toEqual([]);
    },
  );

  it("a Space deleted before the Archive existed is listed with it, and can be deleted forever", async () => {
    const port = fakePort({}, { now: 50_000 });
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    putLegacyDelete(port.record, id, 60_000);
    expect((await record.read()).spaces[0]).toMatchObject({ status: "deleted", archivedAt: 60_000 });
    await expect(record.unarchiveSpace(id)).rejects.toBeInstanceOf(RecordError);
    expect(await record.eraseSpace(id)).toEqual([id]);
    expect((await record.read()).spaces).toEqual([]);
  });
});

describe("erasure across devices", () => {
  it(
    "a device that had not seen it archived keeps writing; on the marker it erases " +
      "its copy, drops what it wrote, and never makes the folder again",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const { id, area } = await oneSpace(ra);
      sim.syncAll();
      const rb = await b.open();
      await rb.space(id).state();

      sim.advance(1000);
      await ra.archiveSpace(id);
      await ra.eraseSpace(id);
      expect(folderOf(a.record, id)).toEqual([]);

      // b has seen nothing yet and answers on.
      sim.advance(1000);
      await rb.space(id).outline.addIdea(area, { title: "written after the erase", kind: "fact" });
      // Sync carries b's log back to a (a sync tool does not know it was erased) and a's marker to b.
      sim.syncAll();
      expect(folderOf(a.record, id).length).toBeGreaterThan(0);
      // Neither lists it, even before it is swept.
      expect((await ra.read()).spaces.map((e) => e.id)).toEqual([]);
      expect((await rb.read()).spaces.map((e) => e.id)).toEqual([]);
      // b's next write is refused; its sweep erases its copy, and a's sweep erases what sync brought back.
      await expect(rb.space(id).outline.addArea({ title: "again" })).rejects.toThrow();
      expect((await rb.sweep()).forgettable).toEqual(new Set([id]));
      expect((await ra.sweep()).forgettable).toEqual(new Set([id]));
      for (const d of [a, b]) {
        expect(folderOf(d.record, id)).toEqual([]);
        expect(d.device.paths().filter((p) => p.startsWith("orphans/"))).toEqual([]);
      }
      sim.syncAll();
      expect(folderOf(a.record, id)).toEqual([]);
      expect(folderOf(b.record, id)).toEqual([]);
      expect((await rb.sweep()).forgettable).toEqual(new Set([id]));
    },
  );

  it("a marker that arrives before the archive event is obeyed all the same", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id } = await oneSpace(ra);
    sim.syncAll();
    const rb = await b.open();
    await ra.archiveSpace(id);
    await ra.eraseSpace(id);
    sim.deliver(a, b, markerPath(id));
    expect((await rb.read()).spaces.map((e) => e.id)).toEqual([]);
    expect((await rb.sweep()).forgettable).toEqual(new Set([id]));
    expect(folderOf(b.record, id)).toEqual([]);
  });

  it("two devices erasing at once write the same marker: one file, no conflict", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id } = await oneSpace(ra);
    await ra.archiveSpace(id);
    sim.syncAll();
    const rb = await b.open();
    await ra.eraseSpace(id);
    await rb.eraseSpace(id);
    expect(a.record.text(markerPath(id))).toBe(b.record.text(markerPath(id)));
  });

  it("an erasure cut short after its marker is finished at the next start", async () => {
    class Crashing extends FakeRecordFiles {
      crash = true;
      override async eraseSpace(space: string) {
        if (!this.crash) return super.eraseSpace(space);
        // The marker is written, then the process ends before the folder goes.
        await eraseSpaceWith(
          {
            readText: (p) => this.readText(p),
            list: (p) => this.list(p),
            writeAbsent: async (p, t) => (this.put(p, t), true),
            removeFolder: async () => {
              throw new Error("crashed");
            },
          },
          space,
        );
      }
    }
    const files = new Crashing();
    const port = fakePort({}, { record: files });
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    await record.archiveSpace(id);
    await expect(record.eraseSpace(id)).rejects.toThrow("crashed");
    expect(files.text(markerPath(id))).not.toBeNull();
    expect(folderOf(files, id).length).toBeGreaterThan(0);
    files.crash = false;
    const again = await openRecord(fakePort({}, { record: files, device: port.device }));
    expect((await again.read()).spaces.map((e) => e.id)).toEqual([]);
    expect((await again.sweep()).forgettable).toEqual(new Set([id]));
    expect(folderOf(files, id)).toEqual([]);
  });
});

describe("erasure and a Space's lineage", () => {
  it("what was merged into a Space goes with it, once nothing else reads it", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    const y = await record.createSpace({ title: "Y" });
    await record.space(y).outline.addArea({ title: "own" });
    await record.mergeSpaces([id], y);
    await record.archiveSpace(y);
    expect((await record.eraseSpace(y)).sort()).toEqual([id, y].sort());
    expect(port.record.paths().filter((p) => p.startsWith("spaces/"))).toEqual([]);
  });

  it("a split's source stays while one of its parts does; it goes with the last", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Big" });
    const one = await record.space(id).outline.addArea({ title: "One" });
    const two = await record.space(id).outline.addArea({ title: "Two" });
    await record.space(id).outline.addIdea(two, { title: "kept", kind: "fact" });
    const [p, q] = (await record.splitSpace(id, [
      { title: "P", areas: [one] },
      { title: "Q", areas: [two] },
    ])) as [SpaceId, SpaceId];
    await record.space(p).outline.addArea({ title: "P's own" });
    await record.archiveSpace(p);
    expect(await record.eraseSpace(p)).toEqual([p]);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
    expect((await record.space(q).state()).areas.flatMap((a) => a.ideas).map((i) => i.title)).toEqual(["kept"]);
    await record.archiveSpace(q);
    expect((await record.eraseSpace(q)).sort()).toEqual([id, q].sort());
    expect(port.record.paths().filter((x) => x.startsWith("spaces/"))).toEqual([]);
    expect((await record.read()).spaces).toEqual([]);
    void (two as AreaId);
  });

  it("a part of a split with answers only in its own key points is erased; the other part is as it was", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Big" });
    const one = await record.space(id).outline.addArea({ title: "One" });
    const two = await record.space(id).outline.addArea({ title: "Two" });
    const kept = await record.space(id).outline.addIdea(one, { title: "kept", kind: "fact" });
    await record.space(id).outline.addKeyPoint(kept, "kept's point");
    const gone = await record.space(id).outline.addIdea(two, { title: "gone", kind: "fact" });
    const kp = await record.space(id).outline.addKeyPoint(gone, "gone's point");
    const [p, q] = (await record.splitSpace(id, [
      { title: "P", areas: [one] },
      { title: "Q", areas: [two] },
    ])) as [SpaceId, SpaceId];
    port.time.now += 60_000;
    await record.space(q).evidence.recordAttempt({
      idea: gone,
      keyPoints: [kp],
      question: tid("q", 1),
      prompt: "p",
      form: "typed",
      answer: { text: "t" },
      counts: "cold",
      via: "sitting",
      grades: [],
    });
    const before = await record.space(p).state();
    expect(before.lastActivity).toBeNull();
    await record.archiveSpace(q);
    expect(await record.eraseSpace(q)).toEqual([q]);
    expect(await record.space(p).state()).toEqual(before);
  });

  it("a handle kept across the erasure of a sibling shows what is written after it", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Big" });
    const one = await record.space(id).outline.addArea({ title: "One" });
    const two = await record.space(id).outline.addArea({ title: "Two" });
    const [p, q] = (await record.splitSpace(id, [
      { title: "P", areas: [one] },
      { title: "Q", areas: [two] },
    ])) as [SpaceId, SpaceId];
    // Q's own log holds one line, its archive: erased, P's fold holds one line fewer, and one new area makes up the
    // count.
    await record.archiveSpace(q);
    const kept = record.space(p);
    expect((await kept.state()).areas.map((a) => a.title)).toEqual(["One"]);
    expect(await record.eraseSpace(q)).toEqual([q]);
    await record.space(p).outline.addArea({ title: "New" });
    expect((await kept.state()).areas.map((a) => a.title)).toEqual(["One", "New"]);
  });

  it(
    "a part of a split whose log holds an idea the other part shows is still read: " +
      "not erased, and the other part keeps it",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const id = await ra.createSpace({ title: "Big" });
      const one = await ra.space(id).outline.addArea({ title: "One" });
      const two = await ra.space(id).outline.addArea({ title: "Two" });
      sim.syncAll();
      const rb = await b.open();
      await rb.space(id).state();

      sim.advance(1000);
      const [p, q] = (await ra.splitSpace(id, [
        { title: "P", areas: [one] },
        { title: "Q", areas: [two] },
      ])) as [SpaceId, SpaceId];
      // b has not seen the split and moves "Two" in the old Space: by replay's rules that puts it in the first part, P.
      sim.advance(1000);
      await rb.space(id).outline.moveArea(two, "first");
      // a has not seen the move: "Two" is in Q, and the idea is written to Q's log.
      sim.advance(1000);
      await ra.space(q).outline.addIdea(two, { title: "only in Q's log", kind: "fact" });
      sim.syncAll();

      const ideas = async (r: LearningRecord, s: SpaceId) =>
        (await r.space(s).state()).areas.flatMap((x) => x.ideas).map((i) => i.title);
      expect(await ideas(ra, p)).toEqual(["only in Q's log"]);
      expect(await ideas(ra, q)).toEqual([]);
      await ra.archiveSpace(q);
      const before = await ra.space(p).state();
      const files = a.record.paths();
      await expect(ra.eraseSpace(q)).rejects.toThrow(new RegExp(`still read by ${p}`));
      expect(a.record.paths()).toEqual(files);
      expect(await ra.space(p).state()).toEqual(before);
    },
  );

  /**
   * A Space split into P and Q while another device moved "Two" in the old Space: "Two" ends in P, and its idea is in
   * Q's log.
   */
  async function siblingReadsQ() {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const id = await ra.createSpace({ title: "Big" });
    const one = await ra.space(id).outline.addArea({ title: "One" });
    const two = await ra.space(id).outline.addArea({ title: "Two" });
    sim.syncAll();
    const rb = await b.open();
    await rb.space(id).state();

    sim.advance(1000);
    const [p, q] = (await ra.splitSpace(id, [
      { title: "P", areas: [one] },
      { title: "Q", areas: [two] },
    ])) as [SpaceId, SpaceId];
    sim.advance(1000);
    await rb.space(id).outline.moveArea(two, "first");
    sim.advance(1000);
    await ra.space(q).outline.addIdea(two, { title: "only in Q's log", kind: "fact" });
    sim.syncAll();
    return { a, ra, p, q };
  }

  it(
    "an archived part of a split whose sibling's log holds an idea it shows keeps it: " + "the sibling is not erased",
    async () => {
      const { a, ra, p, q } = await siblingReadsQ();
      const before = await ra.space(p).state();
      expect(before.areas.flatMap((x) => x.ideas).map((i) => i.title)).toEqual(["only in Q's log"]);
      await ra.archiveSpace(p);
      await ra.archiveSpace(q);
      const files = a.record.paths();
      await expect(ra.eraseSpace(q)).rejects.toThrow(new RegExp(`still read by ${p}`));
      expect(a.record.paths()).toEqual(files);
      await ra.unarchiveSpace(p);
      expect((await ra.space(p).state()).areas).toEqual(before.areas);
    },
  );

  it("the port refuses it too: a sibling that reads a Space's log keeps it, however the erasure is asked", async () => {
    const { a, ra, p, q } = await siblingReadsQ();
    const before = await ra.space(p).state();
    await ra.archiveSpace(q);
    const files = a.record.paths();
    await expect(a.record.eraseSpace(q)).rejects.toThrow(/^STILL_READ/);
    expect(a.record.paths()).toEqual(files);
    expect(await ra.space(p).state()).toEqual(before);
  });

  it("an archived part of a split is whole when it comes back after its sibling is erased", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Big" });
    const one = await record.space(id).outline.addArea({ title: "One" });
    const two = await record.space(id).outline.addArea({ title: "Two" });
    const idea = await record.space(id).outline.addIdea(one, { title: "kept", kind: "fact" });
    const kp = await record.space(id).outline.addKeyPoint(idea, "kept's point");
    await record.space(id).outline.addMustHave(kp, "says it");
    await record.space(id).outline.addWrong(kp, { text: "a slip", why: "why not" });
    await record.space(id).evidence.recordAttempt({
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
    const other = await record.space(id).outline.addIdea(two, { title: "gone", kind: "fact" });
    const otherKp = await record.space(id).outline.addKeyPoint(other, "gone's point");
    const [p, q] = (await record.splitSpace(id, [
      { title: "P", areas: [one] },
      { title: "Q", areas: [two] },
    ])) as [SpaceId, SpaceId];
    port.time.now += 60_000;
    await record.space(p).evidence.recordAttempt({
      idea,
      keyPoints: [kp],
      question: tid("q", 2),
      prompt: "p",
      form: "typed",
      answer: { text: "u" },
      counts: "practice",
      via: "free",
      grades: [],
    });
    port.time.now += 60_000;
    await record.space(q).evidence.recordAttempt({
      idea: other,
      keyPoints: [otherKp],
      question: tid("q", 3),
      prompt: "p",
      form: "typed",
      answer: { text: "v" },
      counts: "cold",
      via: "sitting",
      grades: [],
    });
    const before = await record.space(p).state();
    expect(before.areas.flatMap((x) => x.ideas.flatMap((i) => i.keyPoints.map((k) => k.evidence.length)))).toEqual([2]);
    expect(Object.keys(before.criteria)).toHaveLength(2);

    await record.archiveSpace(p);
    await record.archiveSpace(q);
    expect(await record.eraseSpace(q)).toEqual([q]);
    await record.unarchiveSpace(p);
    const { areas, criteria, lastActivity } = await record.space(p).state();
    expect({ areas, criteria, lastActivity }).toEqual({
      areas: before.areas,
      criteria: before.criteria,
      lastActivity: before.lastActivity,
    });
  });

  it(
    "a part of a split is not erased while a Space of its lineage is waiting for its " +
      "create; it is once that arrives",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const id = await ra.createSpace({ title: "Big" });
      const one = await ra.space(id).outline.addArea({ title: "One" });
      const two = await ra.space(id).outline.addArea({ title: "Two" });
      const [p, q] = (await ra.splitSpace(id, [
        { title: "P", areas: [one] },
        { title: "Q", areas: [two] },
      ])) as [SpaceId, SpaceId];
      await ra.space(q).outline.addIdea(two, { title: "Q's own", kind: "fact" });
      sim.syncAll();
      const rb = await b.open();
      await rb.read();
      sim.advance(1000);
      const m = await rb.createSpace({ title: "M" });
      await rb.mergeSpaces([p], m);
      // a gets P's log, which says P went into M, but not M's own log, which made it: M is waiting here.
      const pLog = b.record.paths().filter((x) => x.startsWith(`spaces/${p}/`));
      for (const path of pLog) sim.deliver(b, a, path);
      await ra.archiveSpace(q);
      const files = a.record.paths();
      await expect(ra.eraseSpace(q)).rejects.toThrow(new RegExp(`still read by .*${m}`));
      expect(a.record.paths()).toEqual(files);

      sim.syncAll();
      expect(await ra.eraseSpace(q)).toEqual([q]);
    },
  );

  it(
    "a part of a split whose log only mentions what the other part shows, changing " + "nothing there, is erased",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const id = await ra.createSpace({ title: "Big" });
      const one = await ra.space(id).outline.addArea({ title: "One" });
      const two = await ra.space(id).outline.addArea({ title: "Two" });
      const idea = await ra.space(id).outline.addIdea(two, { title: "kept", kind: "fact" });
      const kp = await ra.space(id).outline.addKeyPoint(idea, "point");
      await ra.space(id).outline.addMustHave(kp, "first");
      const second = await ra.space(id).outline.addMustHave(kp, "second");
      sim.syncAll();
      const rb = await b.open();
      await rb.space(id).state();

      sim.advance(1000);
      const [p, q] = (await ra.splitSpace(id, [
        { title: "P", areas: [one] },
        { title: "Q", areas: [two] },
      ])) as [SpaceId, SpaceId];
      // b moves "Two" in the old Space before it sees the split: it ends in P.
      sim.advance(1000);
      await rb.space(id).outline.moveArea(two, "first");
      // a, not having seen the move, edits the second must-have in Q: Q's log mentions it, and nothing before it.
      sim.advance(1000);
      await ra.space(q).outline.set(second, { text: "edited in Q" });
      sim.syncAll();
      // A later edit in P makes Q's line count for nothing.
      sim.advance(1000);
      await ra.space(p).outline.set(second, { text: "edited in P" });
      const before = await ra.space(p).state();
      expect(Object.keys(before.criteria).length).toBe(2);

      await ra.archiveSpace(q);
      expect(await ra.eraseSpace(q)).toEqual([q]);
      expect(await ra.space(p).state()).toEqual(before);
    },
  );

  it(
    "a Space that goes with another is still read if its sibling would change after " +
      "the first of them is gone, though not after both",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const id = await ra.createSpace({ title: "Big" });
      const one = await ra.space(id).outline.addArea({ title: "One" });
      const two = await ra.space(id).outline.addArea({ title: "Two" });
      const idea = await ra.space(id).outline.addIdea(two, { title: "Orig", kind: "fact" });
      sim.syncAll();
      const rb = await b.open();
      await rb.space(id).state();

      sim.advance(1000);
      const [p, q] = (await ra.splitSpace(id, [
        { title: "P", areas: [one] },
        { title: "Q", areas: [two] },
      ])) as [SpaceId, SpaceId];
      // b moves "Two" in the old Space before it sees the split: it ends in P.
      sim.advance(1000);
      await rb.space(id).outline.moveArea(two, "first");
      // a, not having seen the move, renames the idea in Q, merges Q into T, and names it back in T.
      sim.advance(1000);
      await ra.space(q).outline.set(idea, { title: "Renamed" });
      sim.advance(1000);
      const t = await ra.createSpace({ title: "T" });
      await ra.mergeSpaces([q], t);
      sim.advance(1000);
      await ra.space(t).outline.set(idea, { title: "Orig" });
      sim.syncAll();

      const titles = async () => (await ra.space(p).state()).areas.flatMap((x) => x.ideas).map((i) => i.title);
      expect(await titles()).toEqual(["Orig"]);
      await ra.archiveSpace(t);
      // T's folder goes first and Q's after it: between the two, Q's rename would show in P.
      const files = a.record.paths();
      await expect(a.record.eraseSpace(t)).rejects.toThrow(/^STILL_READ/);
      await expect(ra.eraseSpace(t)).rejects.toThrow(new RegExp(`still read by ${p}`));
      expect(a.record.paths()).toEqual(files);
      expect(await titles()).toEqual(["Orig"]);
    },
  );

  it(
    "a Space that would go with another but whose marker file is damaged stays: " +
      "nothing is refused once a folder is gone",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id } = await oneSpace(record);
      const y = await record.createSpace({ title: "Y" });
      await record.space(y).outline.addArea({ title: "own" });
      await record.mergeSpaces([id], y);
      port.record.put(markerPath(id), "");
      await record.archiveSpace(y);
      expect(await record.eraseSpace(y)).toEqual([y]);
      expect(folderOf(port.record, y)).toEqual([]);
      expect(folderOf(port.record, id).length).toBeGreaterThan(0);
    },
  );

  it("a Space that would go with another but has a folder where its marker goes stays", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    const y = await record.createSpace({ title: "Y" });
    await record.space(y).outline.addArea({ title: "own" });
    await record.mergeSpaces([id], y);
    port.record.put(`${markerPath(id)}/stray`, "");
    await record.archiveSpace(y);
    expect(await record.eraseSpace(y)).toEqual([y]);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
  });
});

describe("the erase port is a boundary", () => {
  it("takes a Space's id and nothing else", async () => {
    const port = fakePort();
    for (const bad of ["../x", "spaces/s_000000000001", "s_000000000001/..", "", "S_000000000001"]) {
      await expect(port.record.eraseSpace(bad)).rejects.toThrow(/^INVALID/);
      expect(() => checkArgs("record:eraseSpace", [bad])).toThrow();
    }
    expect(() => checkArgs("record:eraseSpace", [S])).not.toThrow();
    expect(() => checkArgs("record:eraseSpace", [S, "extra"])).toThrow();
  });

  it(
    "a marker can be made only by eraseSpace, and nothing is written into a marked " +
      "Space, however the path is spelt",
    async () => {
      const port = fakePort();
      await expect(port.record.writeText(markerPath(S), "{}", "absent")).rejects.toThrow(/^DENIED/);
      await expect(port.record.appendText(`erased/x`, "{}")).rejects.toThrow(/^DENIED/);
      expect(writeGuard(`spaces/${S}/log/a.jsonl`)).toEqual({ kind: "space", space: S });
      // A path not spelt as a record path, and other spellings a file system may read as the same folder, are refused
      // outright.
      for (const odd of [
        `./Erased/${S}.json`,
        `spaces/x/../${S}/log/a.jsonl`,
        `spaces/x\\..\\../../spaces/${S}/log/a.jsonl`,
        `spaces//${S}/log/a.jsonl`,
        `SPACES/${S}/notes/space.md`,
        `spaces/${S.toUpperCase()}/notes/space.md`,
        `spaces/${S}./log/a.jsonl`,
        `spaces/${S} /log/a.jsonl`,
        `erased./${S}.json`,
        `spaces/S_0000~1/log/a.jsonl`,
        `spaces/${S}/notes/space.md:stream`,
        "spaces/notanid/x",
      ]) {
        expect(writeGuard(odd), odd).not.toEqual({ kind: "space", space: S });
        expect(writeGuard(odd), odd).not.toBeNull();
        await expect(port.record.appendText(odd, "x"), odd).rejects.toThrow(/^(UNSAFE|DENIED)/);
      }
      expect(writeGuard("log/d/2026-11.jsonl")).toBeNull();
    },
  );

  it("the undo seconds are a rule, tunable on the device", async () => {
    const { parseRules } = await import("../learning/rules");
    expect(parseRules('{"undoSeconds": 2}')).toMatchObject({ undoSeconds: 2 });
    expect(parseRules('{"undoSeconds": 0}')).toMatchObject({ undoSeconds: 10 });
  });
});

describe("when in doubt, nothing is erased", () => {
  it("the port refuses a Space split into parts that are not all erased, however it is asked", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Big" });
    const one = await record.space(id).outline.addArea({ title: "One" });
    const two = await record.space(id).outline.addArea({ title: "Two" });
    const [p] = (await record.splitSpace(id, [
      { title: "P", areas: [one] },
      { title: "Q", areas: [two] },
    ])) as [SpaceId, SpaceId];
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^STILL_READ/);
    await expect(record.eraseSpace(id)).rejects.toBeInstanceOf(RecordError);
    await record.archiveSpace(p);
    await record.eraseSpace(p);
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^STILL_READ/);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
  });

  it("a line from a newer Jukpo stops erasing: by the learner, by the port, and by the days", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    await record.archiveSpace(id);
    const newer = JSON.stringify({
      id: tid("e", "nw"),
      kind: "space.reshape",
      v: 1,
      h: [Number.MAX_SAFE_INTEGER - 1, 0],
      dev: tid("d", "b"),
      at: 1,
      tz: 0,
      map: true,
    });
    port.record.put(`spaces/${id}/log/${tid("d", "b")}/2026-11.jsonl`, `${newer}\n`);
    expect((await record.read()).spaces[0]).toMatchObject({ status: "archived", readOnly: true });
    await expect(record.eraseSpace(id)).rejects.toBeInstanceOf(RecordError);
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^NEWER/);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
  });

  it("a newer Jukpo's line in a log this one does not recognise as one still stops erasing", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    await record.archiveSpace(id);
    const newer = JSON.stringify({
      id: tid("e", "nw"),
      kind: "space.reshape",
      v: 1,
      h: [Number.MAX_SAFE_INTEGER - 1, 0],
      dev: tid("d", "b"),
      at: 1,
      tz: 0,
      map: true,
    });
    port.record.put(`spaces/${id}/log/not-a-device/2026-11.events`, `${newer}\n`);
    await expect(record.eraseSpace(id)).rejects.toThrow(/^NEWER/);
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^NEWER/);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
  });

  it(
    "an archive only in a log this one does not read erases nothing: such a log may " + "stop erasing, never allow it",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id } = await oneSpace(record);
      await record.archiveSpace(id);
      const [log] = port.record.paths().filter((p) => p.startsWith(`spaces/${id}/log/`));
      const lines = port.record.text(log!)!.split("\n");
      port.record.put(log!, lines.filter((l) => !l.includes('"space.archive"')).join("\n"));
      port.record.put(`spaces/${id}/log/backup/old.jsonl`, `${lines.find((l) => l.includes('"space.archive"'))!}\n`);
      expect((await (await openRecord(port)).read()).spaces.find((e) => e.id === id)).toMatchObject({
        status: "live",
      });
      await expect(port.record.eraseSpace(id)).rejects.toThrow(/^NOT_ARCHIVED/);
      expect(folderOf(port.record, id).length).toBeGreaterThan(0);
    },
  );

  it(
    "a Space deleted on one device while another merged it into a live Space is still " +
      "read: not offered, not erased",
    async () => {
      const sim = new Simulation(2);
      const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
      const ra = await a.open();
      const { id } = await oneSpace(ra);
      const t = await ra.createSpace({ title: "T" });
      sim.syncAll();
      const rb = await b.open();
      await rb.read();
      await ra.mergeSpaces([id], t);
      putLegacyDelete(b.record, id, sim.time + 1);
      sim.syncAll();
      const entry = (await ra.read()).spaces.find((e) => e.id === id)!;
      expect(entry).toMatchObject({ stillRead: true });
      await expect(ra.eraseSpace(id)).rejects.toBeInstanceOf(RecordError);
      await expect(a.record.eraseSpace(id)).rejects.toThrow(/^STILL_READ/);
    },
  );

  it(
    "a marker file that is not exactly a marker erases nothing, is set aside, and " +
      "still stops writes into the folder",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id, space } = await oneSpace(record);
      port.record.put(markerPath(id), "");
      expect(await record.sweep()).toEqual({ erased: new Set(), forgettable: new Set() });
      expect(folderOf(port.record, id).length).toBeGreaterThan(0);
      expect(port.device.text(`damaged/erased-${id}.json`)).toBe("");
      await expect(port.record.eraseSpace(id)).rejects.toThrow(/^MARKER_DAMAGED/);
      await expect(space.outline.addArea({ title: "x" })).rejects.toThrow(/ERASED/);
      port.record.put(markerPath(id), markerText(id));
      expect((await record.sweep()).forgettable).toEqual(new Set([id]));
    },
  );

  it(
    "a marker write that loses to a file that arrived meanwhile erases only if that " + "file is exactly the marker",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const torn = await oneSpace(record);
      const whole = await oneSpace(record, "Other");
      await record.archiveSpace(torn.id);
      await record.archiveSpace(whole.id);
      /**
       * The port's ops, with `arrived` put in the marker's place just before the conditional write, as a sync tool
       * might.
       */
      const racing = (arrived: (space: SpaceId) => string) => ({
        readText: (p: string) => port.record.readText(p),
        list: (p: string) => port.record.list(p),
        writeAbsent: async (p: string) => (
          port.record.put(p, arrived(p.slice("erased/".length, -".json".length) as SpaceId)),
          false
        ),
        removeFolder: async (p: string) => {
          for (const key of [...port.record.store.keys()]) if (key.startsWith(`${p}/`)) port.record.store.delete(key);
        },
      });
      await expect(
        eraseSpaceWith(
          racing(() => ""),
          torn.id,
        ),
      ).rejects.toThrow(/^MARKER_DAMAGED/);
      expect(folderOf(port.record, torn.id).length).toBeGreaterThan(0);
      await eraseSpaceWith(racing(markerText), whole.id);
      expect(folderOf(port.record, whole.id)).toEqual([]);
    },
  );

  it(
    "lines kept aside for a Space erased elsewhere may be cleared here, even when " +
      "sync took the folder away before this device looked",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id } = await oneSpace(record);
      await port.device.writeText(`orphans/${id}/x.jsonl`, "{}");
      await record.archiveSpace(id);
      await port.record.eraseSpace(id);
      // The folder is gone already (another device's erasure, and the sync tool's removal); this device only sees the
      // marker.
      const { forgettable } = await record.sweep();
      expect(forgettable).toEqual(new Set([id]));
      await record.forgetKeptAside(forgettable);
      expect(port.device.paths().filter((p) => p.startsWith(`orphans/${id}/`))).toEqual([]);
    },
  );

  it("the port erases nothing in a record made by a newer Jukpo, marked or not", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    const other = await oneSpace(record, "Other");
    await record.archiveSpace(id);
    await record.archiveSpace(other.id);
    port.record.put(markerPath(other.id), markerText(other.id));
    const marker = JSON.parse(port.record.text("jukpo-record.json")!) as Record<string, unknown>;
    port.record.put("jukpo-record.json", JSON.stringify({ ...marker, format: 2 }));
    for (const s of [id, other.id]) {
      await expect(port.record.eraseSpace(s)).rejects.toThrow(/^NEWER/);
      expect(folderOf(port.record, s).length).toBeGreaterThan(0);
    }
    expect(port.record.text(markerPath(id))).toBeNull();
  });

  it(
    "a record made by a newer Jukpo sweeps nothing and says nothing may be forgotten, " + "whatever its markers say",
    async () => {
      const port = fakePort();
      const record = await openRecord(port);
      const { id } = await oneSpace(record);
      const other = await oneSpace(record, "Other");
      await port.device.writeText(`orphans/${id}/x.jsonl`, "{}");
      await record.archiveSpace(id);
      await record.archiveSpace(other.id);
      await port.record.eraseSpace(id);
      // Erased on another device that had not swept here yet: a marker, the folder still here.
      await eraseSpaceWith(
        {
          readText: (p) => port.record.readText(p),
          list: (p) => port.record.list(p),
          writeAbsent: async (p, t) => (port.record.put(p, t), true),
          removeFolder: async () => undefined,
        },
        other.id,
      );
      const marker = JSON.parse(port.record.text("jukpo-record.json")!) as Record<string, unknown>;
      port.record.put("jukpo-record.json", JSON.stringify({ ...marker, format: 2 }));
      const frozen = await openRecord(fakePort({}, { record: port.record, device: port.device }));
      expect(frozen.readOnly).toBe(true);
      expect(await frozen.sweep()).toEqual({ erased: new Set([id, other.id]), forgettable: new Set() });
      expect(folderOf(port.record, other.id).length).toBeGreaterThan(0);
      expect(port.device.text(`orphans/${id}/x.jsonl`)).toBe("{}");
    },
  );
});

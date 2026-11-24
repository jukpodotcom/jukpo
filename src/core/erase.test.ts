import { describe, expect, it } from "vitest";
import { fakePort, FakeRecordFiles } from "./fake-port";
import { openRecord, RecordError, type LearningRecord } from "./record";
import { replay } from "./replay";
import { Simulation } from "./simulator";
import { ev, parsedOf, putLegacyDelete, tid } from "./testkit";
import { eraseCheck, eraseSpaceWith, markerPath, markerText, writeGuard } from "./erase";
import { checkArgs } from "../desktop/bridge";
import type { AreaId, SpaceId } from "./ids";

const S = tid("s", 1);
const DAY = 86_400_000;
const create = ev({ kind: "space.create", space: S, title: "Stoicism" }, { h: 1 });

async function oneSpace(record: LearningRecord, title = "Stoicism") {
  const id = await record.createSpace({ title });
  const space = record.space(id);
  const area = await space.addArea({ title: "Ethics" });
  const idea = await space.addIdea(area, { title: "Dichotomy", kind: "concept" });
  return { id, space, area, idea };
}
const folderOf = (files: { paths(): string[] }, id: SpaceId) => files.paths().filter((p) => p.startsWith(`spaces/${id}/`));

describe("trash and untrash in replay", () => {
  it("the later of trash and untrash in the order wins, whichever arrives first", () => {
    const trash = ev({ kind: "space.trash", space: S }, { h: 5, at: 5_000 });
    const untrash = ev({ kind: "space.untrash", space: S }, { h: 6, dev: "b" });
    for (const events of [[create, trash, untrash], [untrash, trash, create]]) expect(replay(parsedOf(events), S).status).toBe("live");
    const later = ev({ kind: "space.trash", space: S }, { h: 7, at: 7_000 });
    for (const events of [[create, trash, untrash, later], [later, untrash, create, trash]]) {
      // When it went is the event's place in the order, not its writer's wall clock.
      expect(replay(parsedOf(events), S)).toMatchObject({ status: "trashed", trashedAt: 7, areas: [] });
    }
  });

  it("a trashed Space keeps everything: restored, it is as it was", () => {
    const area = tid("a", 1);
    const events = [create, ev({ kind: "area.create", area, space: S, pos: "i", title: "Ethics", afterThis: "", by: "learner" }, { h: 2 }), ev({ kind: "space.trash", space: S }, { h: 3 })];
    expect(replay(parsedOf(events), S).areas).toEqual([]);
    const back = replay(parsedOf([...events, ev({ kind: "space.untrash", space: S }, { h: 4 })]), S);
    expect(back.areas.map((a) => a.id)).toEqual([area]);
  });

  it("a delete written before Recently deleted wins over both; a retirement wins over the trash", () => {
    const del = ev({ kind: "space.delete", space: S }, { h: 3, at: 3_000 });
    expect(replay(parsedOf([create, del, ev({ kind: "space.untrash", space: S }, { h: 9 })]), S)).toMatchObject({ status: "deleted", trashedAt: 3 });
    const into = tid("s", 2);
    const merged = [create, ev({ kind: "space.trash", space: S }, { h: 3 }), ev({ kind: "space.create", space: into, title: "Y" }, { h: 1, dev: "b" }), ev({ kind: "space.merge", from: [S], into }, { h: 4, dev: "b" })];
    expect(replay(parsedOf(merged), S)).toMatchObject({ status: "retired", trashedAt: null });
  });

  it("only a Space whose own logs say trashed, deleted or retired may be marked; a newer Jukpo's line, and what it was split or merged into, are said", () => {
    const lines = (...events: ReturnType<typeof ev>[]) => [events.map((e) => JSON.stringify(e)).join("\n")];
    const gone = (...events: ReturnType<typeof ev>[]) => eraseCheck(S, lines(...events)).gone;
    expect(gone(create)).toBe(false);
    expect(gone(create, ev({ kind: "space.trash", space: S }, { h: 2 }))).toBe(true);
    expect(gone(create, ev({ kind: "space.trash", space: S }, { h: 2 }), ev({ kind: "space.untrash", space: S }, { h: 3 }))).toBe(false);
    expect(gone(create, ev({ kind: "space.delete", space: S }, { h: 2 }))).toBe(true);
    expect(eraseCheck(S, ["not json", ""]).gone).toBe(false);
    const newer = JSON.stringify({ id: tid("e", "nw"), kind: "space.reshape", v: 1, h: [9, 0], dev: tid("d", "b"), at: 9, tz: 0, map: true });
    expect(eraseCheck(S, [...lines(create, ev({ kind: "space.trash", space: S }, { h: 2 })), newer]).newer).toBe(true);
    const into = tid("s", 2);
    expect(eraseCheck(S, lines(create, ev({ kind: "space.merge", from: [S], into }, { h: 2 }))).successors).toEqual([into]);
  });
});

describe("the record's trash", () => {
  it("trash hides a Space and makes it read-only; restore brings it back whole; both are idempotent", async () => {
    const port = fakePort({}, { now: 10_000 });
    const record = await openRecord(port);
    const { id, space, idea } = await oneSpace(record);
    port.time.now = 20_000;
    await record.trashSpace(id);
    await record.trashSpace(id);
    expect((await record.spaces()).find((e) => e.id === id)).toMatchObject({ status: "trashed", trashedAt: 20_000 });
    await expect(space.set(idea, { title: "x" })).rejects.toMatchObject({ code: "read-only" });
    await record.restoreSpace(id);
    await record.restoreSpace(id);
    const back = await space.state();
    expect(back.status).toBe("live");
    expect(back.areas.flatMap((a) => a.ideas).map((i) => i.title)).toEqual(["Dichotomy"]);
    const kinds = port.record.paths().flatMap((p) => (port.record.text(p) ?? "").split("\n")).filter((l) => l.includes('"space.trash"') || l.includes('"space.untrash"'));
    expect(kinds).toHaveLength(2);
  });

  it("Delete forever refuses a live Space, and touches nothing", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    const before = port.record.paths();
    await expect(record.eraseSpace(id)).rejects.toBeInstanceOf(RecordError);
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^NOT_TRASHED/);
    expect(port.record.paths()).toEqual(before);
  });

  it("Delete forever writes the marker, then removes the Space's whole folder and this device's leftovers for it, and nothing else", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, space, idea } = await oneSpace(record);
    const other = await oneSpace(record, "Other");
    await space.startNote({ idea });
    await space.setOverview("# The big picture", { provider: "openai", model: "m" });
    // Unsent answers and guesses name their Space, so they are found once its folder (which said which ideas were its) is gone.
    await port.device.writeText(`drafts/${idea}.json`, JSON.stringify({ question: "q_000000000001", text: "half", space: id }));
    await port.device.writeText(`drafts/${idea}.guess.json`, JSON.stringify({ lesson: "x", text: "guess", space: id }));
    await port.device.writeText(`drafts/notes-${id}.json`, "{}");
    await port.device.writeText(`orphans/notes-${id}.json`, "{}");
    await port.device.writeText(`orphans/${id}/x.jsonl`, "{}");
    await port.device.writeText(`drafts/${other.idea}.json`, JSON.stringify({ question: "q_000000000001", text: "mine", space: other.id }));
    expect(folderOf(port.record, id).some((p) => p.includes("/notes/"))).toBe(true);
    await record.trashSpace(id);
    const recordBefore = port.record.paths().filter((p) => !p.startsWith(`spaces/${id}/`));

    expect(await record.eraseSpace(id)).toEqual([id]);
    expect(folderOf(port.record, id)).toEqual([]);
    expect(port.record.text(markerPath(id))).toBe(`{"format":1,"space":"${id}"}\n`);
    expect(port.record.paths().filter((p) => p !== markerPath(id))).toEqual(recordBefore);
    expect(port.device.paths().filter((p) => p.includes(id) || p.includes(idea))).toEqual([]);
    expect(port.device.text(`drafts/${other.idea}.json`)).toContain("mine");
    expect((await record.spaces()).map((e) => e.id)).toEqual([other.id]);
    expect(await record.erased()).toEqual(new Set([id]));
    // Gone means gone: no write can make the folder again, and nothing can be erased a second time to any effect.
    await expect(space.addArea({ title: "x" })).rejects.toThrow();
    await expect(port.record.appendText(`spaces/${id}/log/x.jsonl`, "{}\n")).rejects.toThrow(/^ERASED/);
    expect(folderOf(port.record, id)).toEqual([]);
  });

  it("a Space deleted before Recently deleted existed is in the trash list, and can be erased", async () => {
    const port = fakePort({}, { now: 50_000 });
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    putLegacyDelete(port.record, id, 60_000);
    expect((await record.spaces())[0]).toMatchObject({ status: "deleted", trashedAt: 60_000 });
    await expect(record.restoreSpace(id)).rejects.toBeInstanceOf(RecordError);
    expect(await record.eraseSpace(id)).toEqual([id]);
    expect(await record.spaces()).toEqual([]);
  });
});

describe("erasure across devices", () => {
  it("a device that had not seen the trash keeps writing; on the marker it erases its copy, drops what it wrote, and never makes the folder again", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id, area } = await oneSpace(ra);
    sim.syncAll();
    const rb = await b.open();
    await rb.space(id).state();

    sim.advance(1000);
    await ra.trashSpace(id);
    await ra.eraseSpace(id);
    expect(folderOf(a.record, id)).toEqual([]);

    // b has seen nothing yet and answers on.
    sim.advance(1000);
    await rb.space(id).addIdea(area, { title: "written after the erase", kind: "fact" });
    // Sync carries b's log back to a (a sync tool does not know it was erased) and a's marker to b.
    sim.syncAll();
    expect(folderOf(a.record, id).length).toBeGreaterThan(0);
    // Neither lists it, even before it is swept.
    expect((await ra.spaces()).map((e) => e.id)).toEqual([]);
    expect((await rb.spaces()).map((e) => e.id)).toEqual([]);
    // b's next write is refused; its sweep erases its copy, and a's sweep erases what sync brought back.
    await expect(rb.space(id).addArea({ title: "again" })).rejects.toThrow();
    expect(await rb.sweep()).toEqual([id]);
    expect(await ra.sweep()).toEqual([id]);
    for (const d of [a, b]) {
      expect(folderOf(d.record, id)).toEqual([]);
      expect(d.device.paths().filter((p) => p.startsWith("orphans/"))).toEqual([]);
    }
    sim.syncAll();
    expect(folderOf(a.record, id)).toEqual([]);
    expect(folderOf(b.record, id)).toEqual([]);
    expect(await rb.sweep()).toEqual([]);
  });

  it("a marker that arrives before the trash event is obeyed all the same", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id } = await oneSpace(ra);
    sim.syncAll();
    const rb = await b.open();
    await ra.trashSpace(id);
    await ra.eraseSpace(id);
    sim.deliver(a, b, markerPath(id));
    expect((await rb.spaces()).map((e) => e.id)).toEqual([]);
    expect(await rb.sweep()).toEqual([id]);
    expect(folderOf(b.record, id)).toEqual([]);
  });

  it("two devices erasing at once write the same marker: one file, no conflict", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id } = await oneSpace(ra);
    await ra.trashSpace(id);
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
        await eraseSpaceWith({ readText: (p) => this.readText(p), list: (p) => this.list(p), writeAbsent: async (p, t) => (this.put(p, t), true), removeFolder: async () => { throw new Error("crashed"); } }, space);
      }
    }
    const files = new Crashing();
    const port = fakePort({}, { record: files });
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    await record.trashSpace(id);
    await expect(record.eraseSpace(id)).rejects.toThrow("crashed");
    expect(files.text(markerPath(id))).not.toBeNull();
    expect(folderOf(files, id).length).toBeGreaterThan(0);
    files.crash = false;
    const again = await openRecord(fakePort({}, { record: files, device: port.device }));
    expect((await again.spaces()).map((e) => e.id)).toEqual([]);
    expect(await again.sweep()).toEqual([id]);
    expect(folderOf(files, id)).toEqual([]);
  });
});

describe("erasure and a Space's lineage", () => {
  it("what was merged into a Space goes with it, once nothing else reads it", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    const y = await record.createSpace({ title: "Y" });
    await record.space(y).addArea({ title: "own" });
    await record.mergeSpaces([id], y);
    await record.trashSpace(y);
    expect((await record.eraseSpace(y)).sort()).toEqual([id, y].sort());
    expect(port.record.paths().filter((p) => p.startsWith("spaces/"))).toEqual([]);
  });

  it("a split's source stays while one of its parts does; it goes with the last", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Big" });
    const one = await record.space(id).addArea({ title: "One" });
    const two = await record.space(id).addArea({ title: "Two" });
    await record.space(id).addIdea(two, { title: "kept", kind: "fact" });
    const [p, q] = (await record.splitSpace(id, [{ title: "P", areas: [one] }, { title: "Q", areas: [two] }])) as [SpaceId, SpaceId];
    await record.space(p).addArea({ title: "P's own" });
    await record.trashSpace(p);
    expect(await record.eraseSpace(p)).toEqual([p]);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
    expect((await record.space(q).state()).areas.flatMap((a) => a.ideas).map((i) => i.title)).toEqual(["kept"]);
    await record.trashSpace(q);
    expect((await record.eraseSpace(q)).sort()).toEqual([id, q].sort());
    expect(port.record.paths().filter((x) => x.startsWith("spaces/"))).toEqual([]);
    expect(await record.spaces()).toEqual([]);
    void (two as AreaId);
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

  it("a marker can be made only by eraseSpace, and nothing is written into a marked Space, however the path is spelt", async () => {
    const port = fakePort();
    await expect(port.record.writeText(markerPath(S), "{}", "absent")).rejects.toThrow(/^DENIED/);
    await expect(port.record.writeText(`./Erased/${S}.json`, "{}", "absent")).rejects.toThrow(/^DENIED/);
    await expect(port.record.appendText(`erased/x`, "{}")).rejects.toThrow(/^DENIED/);
    expect(writeGuard(`spaces/x/../${S}/log/a.jsonl`)).toEqual({ kind: "space", space: S });
    // Other spellings a file system may read as the same folder are refused outright.
    for (const odd of [`SPACES/${S}/notes/space.md`, `spaces/${S.toUpperCase()}/notes/space.md`, `spaces/${S}./log/a.jsonl`, `spaces/${S} /log/a.jsonl`, `erased./${S}.json`, `spaces/S_0000~1/log/a.jsonl`, `spaces/${S}/notes/space.md:stream`, "spaces/notanid/x"]) {
      expect(writeGuard(odd), odd).not.toEqual({ kind: "space", space: S });
      expect(writeGuard(odd), odd).not.toBeNull();
      await expect(port.record.appendText(odd, "x"), odd).rejects.toThrow(/^(UNSAFE|DENIED)/);
    }
    expect(writeGuard("log/d/2026-11.jsonl")).toBeNull();
  });

  it("the 30 days and the undo seconds are rules, tunable on the device", async () => {
    const { parseRules } = await import("./learning/rules");
    expect(parseRules('{"trashDays": 1, "undoSeconds": 2}')).toMatchObject({ trashDays: 1, undoSeconds: 2 });
    // Never 0: an override must not erase everything in the trash at the next open.
    expect(parseRules('{"trashDays": 0, "undoSeconds": 0}')).toMatchObject({ trashDays: 30, undoSeconds: 10 });
    void DAY;
  });
});

describe("when in doubt, nothing is erased", () => {
  it("the port refuses a Space split into parts that are not all erased, however it is asked", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "Big" });
    const one = await record.space(id).addArea({ title: "One" });
    const two = await record.space(id).addArea({ title: "Two" });
    const [p] = (await record.splitSpace(id, [{ title: "P", areas: [one] }, { title: "Q", areas: [two] }])) as [SpaceId, SpaceId];
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^STILL_READ/);
    await expect(record.eraseSpace(id)).rejects.toBeInstanceOf(RecordError);
    await record.trashSpace(p);
    await record.eraseSpace(p);
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^STILL_READ/);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
  });

  it("a line from a newer Jukpo stops erasing: by the learner, by the port, and by the days", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id } = await oneSpace(record);
    await record.trashSpace(id);
    const newer = JSON.stringify({ id: tid("e", "nw"), kind: "space.reshape", v: 1, h: [Number.MAX_SAFE_INTEGER - 1, 0], dev: tid("d", "b"), at: 1, tz: 0, map: true });
    port.record.put(`spaces/${id}/log/${tid("d", "b")}/2026-11.jsonl`, `${newer}\n`);
    expect((await record.spaces())[0]).toMatchObject({ status: "trashed", readOnly: true });
    await expect(record.eraseSpace(id)).rejects.toBeInstanceOf(RecordError);
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^NEWER/);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
  });

  it("a Space deleted on one device while another merged it into a live Space is still read: not offered, not erased", async () => {
    const sim = new Simulation(2);
    const [a, b] = sim.devices as [(typeof sim.devices)[0], (typeof sim.devices)[0]];
    const ra = await a.open();
    const { id } = await oneSpace(ra);
    const t = await ra.createSpace({ title: "T" });
    sim.syncAll();
    const rb = await b.open();
    await rb.spaces();
    await ra.mergeSpaces([id], t);
    putLegacyDelete(b.record, id, sim.time + 1);
    sim.syncAll();
    const entry = (await ra.spaces()).find((e) => e.id === id)!;
    expect(entry).toMatchObject({ stillRead: true });
    await expect(ra.eraseSpace(id)).rejects.toBeInstanceOf(RecordError);
    await expect(a.record.eraseSpace(id)).rejects.toThrow(/^STILL_READ/);
  });

  it("a marker file that is not exactly a marker erases nothing, is set aside, and still stops writes into the folder", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, space } = await oneSpace(record);
    port.record.put(markerPath(id), "");
    expect(await record.erased()).toEqual(new Set());
    expect(await record.sweep()).toEqual([]);
    expect(folderOf(port.record, id).length).toBeGreaterThan(0);
    expect(port.device.text(`damaged/erased-${id}.json`)).toBe("");
    await expect(port.record.eraseSpace(id)).rejects.toThrow(/^MARKER_DAMAGED/);
    await expect(space.addArea({ title: "x" })).rejects.toThrow(/ERASED/);
    port.record.put(markerPath(id), markerText(id));
    expect(await record.sweep()).toEqual([id]);
  });

  it("unsent answers of a Space erased elsewhere are cleared here, even when sync took the folder away before this device looked", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const { id, idea } = await oneSpace(record);
    await port.device.writeText(`drafts/${idea}.json`, JSON.stringify({ question: "q_000000000001", text: "half", space: id }));
    await record.trashSpace(id);
    await port.record.eraseSpace(id);
    // The folder is gone already (another device's erasure, and the sync tool's removal); this device only sees the marker.
    expect(await record.sweep()).toEqual([]);
    expect(port.device.text(`drafts/${idea}.json`)).toBeNull();
  });
});

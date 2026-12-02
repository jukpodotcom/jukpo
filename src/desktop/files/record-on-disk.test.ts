/**
 * The core's record on the real adapter: real files in temp folders, with Node's
 * crypto as the random source and a hand-set clock. Two devices share one record
 * folder (a synced folder) and each has its own device folder.
 */
import { appendFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { randomFillSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openRecord } from "../../core/record/record";
import { FakeModels, FakeShell, FakeWindow, FakeMenu, FakeUpdates } from "../../core/testing/fake-port";
import type { Port } from "../../core/port";
import { createDeviceFiles, createRecordFiles } from "./files";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-disk-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

function device(name: string, clock: { now: number }, machine = name): Port {
  return {
    record: createRecordFiles(join(root, "record")),
    device: createDeviceFiles(join(root, name)),
    clock: { now: () => clock.now, utcOffset: () => 0 },
    random: { bytes: (n) => randomFillSync(new Uint8Array(n)) },
    machine: async () => machine,
    models: new FakeModels(),
    shell: new FakeShell(),
    updates: new FakeUpdates(),
    window: new FakeWindow(),
    menu: new FakeMenu(),
  };
}

const model = { provider: "openai", model: "m" } as const;

describe("the record on disk", () => {
  it("makes the folders and files the format names, and nothing else in the record", async () => {
    const clock = { now: Date.UTC(2026, 10, 22) };
    const record = await openRecord(device("dev-a", clock));
    const id = await record.createSpace({ title: "Stoicism" });
    const space = record.space(id);
    const area = await space.outline.addArea({ title: "Control" });
    const idea = await space.outline.addIdea(area, { title: "Dichotomy", kind: "concept" });
    const kp = await space.outline.addKeyPoint(idea, "Up to us");
    const file = await space.teaching.setLesson(idea, {
      opener: { kind: "hook", text: "Hello" },
      cards: [{ text: "c", keyPoints: [kp] }],
      by: model,
    });
    await space.notes.start({ idea });
    expect((await readdir(root)).sort()).toEqual(["dev-a", "record"]);
    expect((await readdir(join(root, "record"))).sort()).toEqual([".stignore", ".tmp", "jukpo-record.json", "spaces"]);
    expect((await readdir(join(root, "record", "spaces", id))).sort()).toEqual(["lessons", "log", "notes"]);
    expect(await readdir(join(root, "record", "spaces", id, "lessons", idea))).toEqual([`${file}.md`]);
    expect(await readdir(join(root, "record", "spaces", id, "notes", "ideas"))).toEqual([`${idea}.md`]);
    const log = join(root, "record", "spaces", id, "log", record.device, "2026-11.jsonl");
    const lines = (await readFile(log, "utf8")).trim().split("\n");
    expect(lines.map((l) => (JSON.parse(l) as { kind: string }).kind)).toEqual([
      "space.create",
      "area.create",
      "idea.create",
      "keyPoint.create",
      "lesson.set",
    ]);
    expect(JSON.parse(await readFile(join(root, "dev-a", "device.json"), "utf8"))).toMatchObject({
      id: record.device,
      machine: "dev-a",
    });
    expect(await readdir(join(root, "record", ".tmp"))).toEqual([]);
  });

  it("two devices append to their own log files in one record folder and both read the same Space", async () => {
    const clock = { now: Date.UTC(2026, 10, 22) };
    const a = await openRecord(device("dev-a", clock));
    const b = await openRecord(device("dev-b", clock));
    const id = await a.createSpace({ title: "Shared" });
    clock.now += 1000;
    const area = await a.space(id).outline.addArea({ title: "From a" });
    clock.now += 1000;
    await b.space(id).outline.addIdea(area, { title: "From b", kind: "fact" });
    clock.now += 1000;
    await a.space(id).outline.set(a.space(id).id, { title: "Renamed by a" });
    expect((await readdir(join(root, "record", "spaces", id, "log"))).sort()).toEqual([a.device, b.device].sort());
    const [sa, sb] = [await a.space(id).state(), await b.space(id).state()];
    expect(sb).toEqual(sa);
    expect(sa.title).toBe("Renamed by a");
    expect(sa.areas[0]?.ideas.map((i) => i.title)).toEqual(["From b"]);
  });

  it("an append after a torn last line starts a new line, the torn one is skipped and never rewritten", async () => {
    const clock = { now: Date.UTC(2026, 10, 22) };
    const record = await openRecord(device("dev-a", clock));
    const id = await record.createSpace({ title: "Torn" });
    const log = join(root, "record", "spaces", id, "log", record.device, "2026-11.jsonl");
    const before = await readFile(log, "utf8");
    await appendFile(log, '{"id":"e_00000000torn","kind":"idea.cre');
    clock.now += 1000;
    const again = await openRecord(device("dev-a", clock));
    await again.space(id).outline.set(again.space(id).id, { title: "After the tear" });
    const after = await readFile(log, "utf8");
    expect(after.startsWith(`${before}{"id":"e_00000000torn","kind":"idea.cre\n`)).toBe(true);
    expect((await again.space(id).state()).title).toBe("After the tear");
  });

  it("a note is written only if unchanged since it was read, on the real file system", async () => {
    const clock = { now: Date.UTC(2026, 10, 22) };
    const record = await openRecord(device("dev-a", clock));
    const id = await record.createSpace({ title: "Notes" });
    const space = record.space(id);
    const note = await space.notes.start("space");
    expect(await space.notes.write("space", `${note.text}mine`, note)).toBe(true);
    const read = await space.notes.read("space");
    await writeFile(
      join(root, "record", "spaces", id, "notes", "space.md"),
      "changed by a sync tool, and longer than before",
    );
    expect(await space.notes.write("space", "overwrite", read)).toBe(false);
    expect(await readFile(join(root, "record", "spaces", id, "notes", "space.md"), "utf8")).toBe(
      "changed by a sync tool, and longer than before",
    );
  });

  it("a copied device folder on another machine takes a new id", async () => {
    const clock = { now: Date.UTC(2026, 10, 22) };
    const first = await openRecord(device("dev-a", clock, "machine-1"));
    const copied = await openRecord(device("dev-a", clock, "machine-2"));
    expect(copied.device).not.toBe(first.device);
    expect(copied.deviceNotice()).toBe("machine");
  });
});

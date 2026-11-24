import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { createNotesDevice, DEFAULT_NOTES, PANEL_WIDTH, parseKept, parseNotes } from "./notes-device";

describe("what the notes keep on this device", () => {
  it("a missing, torn or odd file is the defaults, field by field", () => {
    expect(parseNotes(null, 0)).toEqual(DEFAULT_NOTES);
    expect(parseNotes("{ torn", 0)).toEqual(DEFAULT_NOTES);
    expect(parseNotes('{"panelOpen":"yes","hintSeen":-3,"reads":5,"dismissed":[1]}', 0)).toEqual(DEFAULT_NOTES);
    expect(parseNotes('{"panelOpen":false,"hintSeen":2,"reads":{"idea:a":{"at":100,"open":true},"idea:b":"x"},"dismissed":{"k":"h","j":3}}', 100)).toEqual({ panelOpen: false, panelWidth: 360, hintSeen: 2, reads: { "idea:a": { at: 100, open: false } }, dismissed: { k: "h" }, spaces: {} });
  });
  it("a width out of bounds is the nearest bound, and one that is not a number the initial width", () => {
    expect(parseNotes('{"panelWidth":10}', 0).panelWidth).toBe(PANEL_WIDTH.min);
    expect(parseNotes('{"panelWidth":5000}', 0).panelWidth).toBe(PANEL_WIDTH.max);
    expect(parseNotes('{"panelWidth":412.4}', 0).panelWidth).toBe(412);
    expect(parseNotes('{"panelWidth":"wide"}', 0).panelWidth).toBe(PANEL_WIDTH.initial);
    expect(DEFAULT_NOTES.panelOpen).toBe(false);
  });
  it("reads older than the window are forgotten at a start", () => {
    expect(parseNotes('{"reads":{"idea:a":{"at":0,"open":false}}}', 31 * 60_000).reads).toEqual({});
  });
  it("is written after every change, in order, and read back; a failed write is reported", async () => {
    const port = fakePort();
    const errors: unknown[] = [];
    const device = createNotesDevice(port.device, () => 0, (e) => errors.push(e));
    await device.load();
    device.update((d) => ({ ...d, panelOpen: false }));
    device.update((d) => ({ ...d, hintSeen: 3 }));
    await device.flush();
    const again = createNotesDevice(port.device, () => 0, () => undefined);
    await again.load();
    expect(again.get()).toMatchObject({ panelOpen: false, hintSeen: 3 });
    port.device.writeText = async () => {
      throw new Error("disk full");
    };
    device.update((d) => ({ ...d, hintSeen: 4 }));
    await device.flush();
    expect(errors).toHaveLength(1);
    expect(device.get().hintSeen).toBe(4);
  });
  it("forgets what it keeps for erased Spaces (page, the Space's reads, dismissed copies), and writes nothing when there is none", async () => {
    const port = fakePort();
    const device = createNotesDevice(port.device, () => 0, () => undefined);
    await device.load();
    const kept = { areas: {}, revisitsOnly: true, graph: false, idea: null };
    device.update((d) => ({ ...d, spaces: { s_a: kept, s_b: kept }, reads: { "space:s_a": { at: 0, open: false }, "idea:i_a": { at: 0, open: false }, "space:s_b": { at: 0, open: false } }, dismissed: { "s_a/n/x.md": "h", "s_b/n/y.md": "h" } }));
    await device.flush();
    let writes = 0;
    const write = port.device.writeText.bind(port.device);
    port.device.writeText = async (path, text) => {
      writes++;
      return write(path, text);
    };
    device.forgetSpaces(new Set(["s_c"]));
    device.forgetSpaces(new Set());
    await device.flush();
    expect(writes).toBe(0);
    device.forgetSpaces(new Set(["s_a"]));
    await device.flush();
    expect(writes).toBe(1);
    expect(device.get()).toMatchObject({ spaces: { s_b: kept }, reads: { "idea:i_a": { at: 0, open: false }, "space:s_b": { at: 0, open: false } }, dismissed: { "s_b/n/y.md": "h" } });
    expect(Object.keys(device.get().spaces)).toEqual(["s_b"]);
  });
  it("removes an erased Space's unsaved text, kept and orphaned, once while it lives, before what is asked for after", async () => {
    const port = fakePort();
    const device = createNotesDevice(port.device, () => 0, () => undefined);
    await device.load();
    for (const s of ["s_a", "s_b"]) device.writeStash(s, { space: { text: "words", base: "h" } });
    device.writeOrphan("s_a", { space: { text: "words", base: "h" } });
    await device.flush();
    await device.forgetSpaces(new Set(["s_a"]));
    expect(port.device.paths().filter((p) => p.includes("s_a"))).toEqual([]);
    expect(port.device.paths()).toContain("drafts/notes-s_b.json");
    // Orphaned again after (a notebook of the Space still had text): kept until the next start.
    device.writeOrphan("s_a", { space: { text: "more", base: "h" } });
    await device.forgetSpaces(new Set(["s_a"]));
    expect(port.device.paths()).toContain("orphans/notes-s_a.json");
    const next = createNotesDevice(port.device, () => 0, () => undefined);
    await next.load();
    await next.forgetSpaces(new Set(["s_a"]));
    expect(port.device.paths().filter((p) => p.includes("s_a"))).toEqual([]);
  });
  it("a second ask while an erased Space's text is being removed waits for that removal, and does not start another", async () => {
    const port = fakePort();
    const device = createNotesDevice(port.device, () => 0, () => undefined);
    await device.load();
    device.writeStash("s_a", { space: { text: "words", base: "h" } });
    await device.flush();
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let reached!: () => void;
    const started = new Promise<void>((r) => (reached = r));
    const removed: string[] = [];
    const remove = port.device.remove.bind(port.device);
    port.device.remove = async (path) => {
      removed.push(path);
      reached();
      await gate;
      return remove(path);
    };
    const first = device.forgetSpaces(new Set(["s_a"]));
    let secondDone = false;
    const second = device.forgetSpaces(new Set(["s_a"])).then(() => void (secondDone = true));
    await started;
    expect(secondDone).toBe(false);
    open();
    await second;
    expect(port.device.paths().filter((p) => p.includes("s_a"))).toEqual([]);
    await first;
    expect(removed).toEqual(["drafts/notes-s_a.json", "orphans/notes-s_a.json"]);
  });
  it("an erased Space's text whose removal failed is removed at the next ask, and its orphan is removed all the same", async () => {
    const port = fakePort();
    const errors: unknown[] = [];
    const device = createNotesDevice(port.device, () => 0, (e) => errors.push(e));
    await device.load();
    device.writeStash("s_a", { space: { text: "words", base: "h" } });
    device.writeOrphan("s_a", { space: { text: "older", base: "h" } });
    await device.flush();
    let fail = true;
    const remove = port.device.remove.bind(port.device);
    port.device.remove = async (path) => {
      if (fail && path.startsWith("drafts/")) {
        fail = false;
        throw new Error("busy");
      }
      return remove(path);
    };
    await device.forgetSpaces(new Set(["s_a"]));
    expect(errors).toHaveLength(1);
    expect(port.device.paths().filter((p) => p.includes("s_a"))).toEqual(["drafts/notes-s_a.json"]);
    await device.forgetSpaces(new Set(["s_a"]));
    expect(port.device.paths().filter((p) => p.includes("s_a"))).toEqual([]);
    expect(errors).toHaveLength(1);
  });
});

describe("how each Space's page was left, as the file keeps it", () => {
  it("reads what is odd as the default, field by field", () => {
    expect(parseKept(null)).toEqual({});
    expect(parseKept([1])).toEqual({});
    expect(parseKept({ a: 3, b: { areas: { x: "yes", y: false }, revisitsOnly: "true" }, c: { areas: [], revisitsOnly: true } })).toEqual({ b: { areas: { y: false }, revisitsOnly: false, graph: false, idea: null }, c: { areas: {}, revisitsOnly: true, graph: false, idea: null } });
  });
});

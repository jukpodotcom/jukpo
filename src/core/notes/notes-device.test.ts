import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { createNotesDevice, DEFAULT_NOTES, PANEL_WIDTH, parseKept, parseNotes } from "./notes-device";

describe("what the notes keep on this device", () => {
  it("a missing, torn or odd file is the defaults, field by field", () => {
    expect(parseNotes(null, 0)).toEqual(DEFAULT_NOTES);
    expect(parseNotes("{ torn", 0)).toEqual(DEFAULT_NOTES);
    expect(parseNotes('{"panelOpen":"yes","hintSeen":-3,"reads":5,"dismissed":[1]}', 0)).toEqual(DEFAULT_NOTES);
    expect(
      parseNotes(
        '{"panelOpen":false,"hintSeen":2,"reads":{"idea:a":{"at":100,"open":true},"idea:b":"x"},' +
          '"dismissed":{"k":"h","j":3}}',
        100,
      ),
    ).toEqual({
      panelOpen: false,
      panelWidth: 360,
      hintSeen: 2,
      pageHintDismissed: false,
      reads: { "idea:a": { at: 100, open: false } },
      dismissed: { k: "h" },
      spaces: {},
    });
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
    const device = createNotesDevice(
      port.device,
      () => 0,
      (e) => errors.push(e),
    );
    await device.load();
    device.update((d) => ({ ...d, panelOpen: false }));
    device.update((d) => ({ ...d, hintSeen: 3, pageHintDismissed: true }));
    await device.flush();
    const again = createNotesDevice(
      port.device,
      () => 0,
      () => undefined,
    );
    await again.load();
    expect(again.get()).toMatchObject({ panelOpen: false, hintSeen: 3, pageHintDismissed: true });
    port.device.writeText = async () => {
      throw new Error("disk full");
    };
    device.update((d) => ({ ...d, hintSeen: 4 }));
    await device.flush();
    expect(errors).toHaveLength(1);
    expect(device.get().hintSeen).toBe(4);
  });
  it(
    "forgets what it keeps for erased Spaces (page, the Space's reads, dismissed copies), and writes " +
      "nothing when there is none",
    async () => {
      const port = fakePort();
      const device = createNotesDevice(
        port.device,
        () => 0,
        () => undefined,
      );
      await device.load();
      const kept = { areas: {}, graph: true, idea: null };
      device.update((d) => ({
        ...d,
        spaces: { s_a: kept, s_b: kept },
        reads: {
          "space:s_a": { at: 0, open: false },
          "idea:i_a": { at: 0, open: false },
          "space:s_b": { at: 0, open: false },
        },
        dismissed: { "s_a/n/x.md": "h", "s_b/n/y.md": "h" },
      }));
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
      expect(device.get()).toMatchObject({
        spaces: { s_b: kept },
        reads: { "idea:i_a": { at: 0, open: false }, "space:s_b": { at: 0, open: false } },
        dismissed: { "s_b/n/y.md": "h" },
      });
      expect(Object.keys(device.get().spaces)).toEqual(["s_b"]);
    },
  );
  it(
    "removes an erased Space's orphaned copy from an older version, and leaves its unsaved text to the " + "rescue",
    async () => {
      const port = fakePort();
      const device = createNotesDevice(
        port.device,
        () => 0,
        () => undefined,
      );
      await device.load();
      device.writeStash("s_a", { space: { text: "words", base: "h" } });
      await port.device.writeText("orphans/notes-s_a.json", "{}");
      await device.flush();
      await device.forgetSpaces(new Set(["s_a"]));
      await device.flush();
      expect(port.device.paths().filter((p) => p.includes("s_a"))).toEqual(["drafts/notes-s_a.json"]);
    },
  );
  it("rejects without saying it when the orphaned copy cannot go, and the queue goes on", async () => {
    const port = fakePort();
    const errors: unknown[] = [];
    const device = createNotesDevice(
      port.device,
      () => 0,
      (e) => errors.push(e),
    );
    await device.load();
    await port.device.writeText("orphans/notes-s_a.json", "{}");
    port.device.remove = async () => {
      throw new Error("busy");
    };
    await expect(device.forgetSpaces(new Set(["s_a"]))).rejects.toThrow("busy");
    device.update((d) => ({ ...d, hintSeen: 1 }));
    await device.flush();
    expect(port.device.text("notes.json")).toContain('"hintSeen": 1');
    expect(errors).toEqual([]);
  });
});

describe("how each Space's page was left, as the file keeps it", () => {
  it("reads what is odd as the default, field by field", () => {
    expect(parseKept(null)).toEqual({});
    expect(parseKept([1])).toEqual({});
    expect(
      parseKept({ a: 3, b: { areas: { x: "yes", y: false }, graph: "true" }, c: { areas: [], graph: true } }),
    ).toEqual({ b: { areas: { y: false }, graph: false, idea: null }, c: { areas: {}, graph: true, idea: null } });
  });

  it("ignores a key an older Jukpo kept and no longer means anything", () => {
    expect(parseKept({ a: { areas: {}, revisitsOnly: true }, b: { areas: { x: true }, revisitsOnly: true } })).toEqual({
      b: { areas: { x: true }, graph: false, idea: null },
    });
  });
});

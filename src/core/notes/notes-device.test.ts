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
});

describe("how each Space's page was left, as the file keeps it", () => {
  it("reads what is odd as the default, field by field", () => {
    expect(parseKept(null)).toEqual({});
    expect(parseKept([1])).toEqual({});
    expect(parseKept({ a: 3, b: { areas: { x: "yes", y: false }, revisitsOnly: "true" }, c: { areas: [], revisitsOnly: true } })).toEqual({ b: { areas: { y: false }, revisitsOnly: false, graph: false, idea: null }, c: { areas: {}, revisitsOnly: true, graph: false, idea: null } });
  });
});

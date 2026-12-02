import { describe, expect, it } from "vitest";
import { DEFAULT_WORK_SETTINGS, isWorkSettings, mergeWorkSettings, parseWorkSettings } from "./model-work-settings";
import { createModels } from "./models";
import { TASKS } from "../tasks";
import { fakePort } from "../testing/fake-port";
import { DEVICE_FILES } from "../device/device-files";

describe("per-device model work settings", () => {
  it("uses defaults for missing, malformed and non-object files", () => {
    for (const text of [null, "", "{", "[]", "null", "3"])
      expect(parseWorkSettings(text)).toEqual(DEFAULT_WORK_SETTINGS);
  });

  it("validates each field independently", () => {
    for (const callsAtOnce of [1, 7, 2.5, "4", null]) {
      expect(parseWorkSettings(JSON.stringify({ callsAtOnce, background: false }))).toEqual({
        callsAtOnce: 4,
        prepareAhead: false,
      });
    }
    expect(parseWorkSettings('{"callsAtOnce":2,"background":"false"}')).toEqual({ callsAtOnce: 2, prepareAhead: true });
    expect(parseWorkSettings('{"callsAtOnce":6,"background":false}')).toEqual({ callsAtOnce: 6, prepareAhead: false });
  });

  it("keeps Prepare ahead under the file's earlier key, apart from the learning rules' count of the same name", () => {
    // A file written before the rename keeps its meaning; the rules' `prepareAhead` (a number) is not this setting.
    expect(parseWorkSettings('{"background":false,"prepareAhead":2}')).toEqual({ callsAtOnce: 4, prepareAhead: false });
    expect(JSON.parse(mergeWorkSettings(null, { callsAtOnce: 3, prepareAhead: false }))).toEqual({
      callsAtOnce: 3,
      background: false,
    });
  });

  it("validates writes and reads back what was written", () => {
    const settings = { callsAtOnce: 3, prepareAhead: false };
    expect(isWorkSettings(settings)).toBe(true);
    expect(isWorkSettings({ callsAtOnce: 3, prepareAhead: 0 })).toBe(false);
    expect(isWorkSettings({ callsAtOnce: 7, prepareAhead: true })).toBe(false);
    expect(parseWorkSettings(mergeWorkSettings(null, settings))).toEqual(settings);
  });

  it("writes over its own keys and keeps the rules file's others; a torn or non-object file keeps nothing", () => {
    const settings = { callsAtOnce: 5, prepareAhead: true };
    expect(JSON.parse(mergeWorkSettings('{"format":1,"prepareAhead":2,"callsAtOnce":2}', settings))).toEqual({
      format: 1,
      prepareAhead: 2,
      callsAtOnce: 5,
      background: true,
    });
    for (const text of ["{", "[1]", "3"])
      expect(JSON.parse(mergeWorkSettings(text, settings))).toEqual({ callsAtOnce: 5, background: true });
  });

  it(
    "are kept in the device folder: another Models on the same device, as after a restart, reads them " + "back",
    async () => {
      const port = fakePort();
      const before = createModels(port.models, TASKS, port.device);
      expect(await before.work.settings()).toEqual(DEFAULT_WORK_SETTINGS);
      await before.work.setSettings({ callsAtOnce: 6, prepareAhead: false });
      const after = createModels(port.models, TASKS, port.device);
      expect(await after.work.settings()).toEqual({ callsAtOnce: 6, prepareAhead: false });
    },
  );

  it(
    "that cannot be read are said where they are shown and read again next time; calls meanwhile run " +
      "on the defaults",
    async () => {
      const port = fakePort();
      await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
      await port.device.writeText(DEVICE_FILES.rules, JSON.stringify({ callsAtOnce: 6, background: false }));
      let unreadable = true;
      const read = port.device.readText.bind(port.device);
      port.device.readText = async (path) => {
        if (unreadable && path === DEVICE_FILES.rules) throw new Error("EACCES: permission denied");
        return read(path);
      };
      const models = createModels(port.models, TASKS, port.device);
      await expect(models.work.settings()).rejects.toThrow(/permission denied/);
      expect(
        (
          await models.asking.ask("idea.lesson", { instructions: "", contract: "" }, [{ role: "user", content: "hi" }])
            .result
        ).value,
      ).toBe("ok");
      unreadable = false;
      expect(await models.work.settings()).toEqual({ callsAtOnce: 6, prepareAhead: false });
    },
  );
});

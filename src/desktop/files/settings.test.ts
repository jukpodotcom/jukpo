import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The file system, with two seams for settings.json: a read of it is done
 * without waiting on the disk (so a writer that reads has read once the
 * pending promise callbacks have run), and, when the gate is armed, its next
 * replacement says it has been reached and waits until the test lets it land.
 */
const gate = vi.hoisted(() => ({ armed: false, reached: () => undefined as void, release: () => undefined as void }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const isSettings = (p: unknown) => typeof p === "string" && p.endsWith("settings.json");
  return {
    ...real,
    readFile: ((path: string, options: unknown) => (isSettings(path) ? Promise.resolve().then(() => readFileSync(path, options as BufferEncoding)) : real.readFile(path, options as BufferEncoding))) as typeof real.readFile,
    rename: async (from: string, to: string) => {
      if (isSettings(to) && gate.armed) {
        gate.armed = false;
        const landed = new Promise<void>((resolve) => (gate.release = resolve));
        gate.reached();
        await landed;
      }
      return real.rename(from, to);
    },
  };
});

const { createStore } = await import("../models/store");
const { requestRecordFolder } = await import("./places");

let device: string;
beforeEach(async () => {
  device = await mkdtemp(join(tmpdir(), "jukpo-settings-"));
  await writeFile(join(device, "settings.json"), JSON.stringify({ format: 1, appearance: { theme: "dark" } }));
});
afterEach(() => rm(device, { recursive: true, force: true }));

describe("settings.json, written by the models' settings and by the record's place", () => {
  const turnClaudeOff = () => createStore(device).change((s) => ({ ...s, enabled: { ...s.enabled, claude: false } }));
  const chooseFolder = () => requestRecordFolder(device, join(device, "elsewhere"));

  for (const [first, second] of [
    [turnClaudeOff, chooseFolder],
    [chooseFolder, turnClaudeOff],
  ] as const) {
    it(`keeps both changes when the second starts while the first is being written (${first === turnClaudeOff ? "models first" : "place first"})`, async () => {
      const reached = new Promise<void>((resolve) => (gate.reached = resolve));
      gate.armed = true;
      const a = first();
      await reached; // the first has read the file and waits to put its copy in place
      const b = second();
      // Every pending callback runs before this: a second writer that does not wait for the first has read the file by now.
      await new Promise((resolve) => setImmediate(resolve));
      gate.release();
      await Promise.all([a, b]);
      const saved = JSON.parse(await readFile(join(device, "settings.json"), "utf8")) as Record<string, Record<string, unknown>>;
      expect(saved["appearance"]).toEqual({ theme: "dark" });
      expect(saved["record"]?.["next"]).toBe(join(device, "elsewhere"));
      expect(saved["models"]?.["providers"]).toMatchObject({ claude: { enabled: false } });
    });
  }
});

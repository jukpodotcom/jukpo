/**
 * The notes' cache on the real adapter: what a note reads as when a sync tool replaces its file on a real disk, where
 * size is bytes and a modified time can be put back. The in-memory port cannot show this, so it is proved here on files
 * in a temp folder.
 */
import { mkdtemp, readFile, rm, stat, utimes, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readNote } from "../../core/notes/notes";
import { FakeDeviceFiles, fakePort } from "../../core/testing/fake-port";
import type { Port } from "../../core/port";
import { createRecordFiles } from "./files";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-notes-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const home = "spaces/s_x";
const file = () => join(root, home, "notes", "space.md");
const clock = { now: 0 };
const port = (): Port => ({
  ...fakePort(),
  record: createRecordFiles(root),
  device: new FakeDeviceFiles(),
  clock: { now: () => clock.now, utcOffset: () => 0 },
});

describe("notes on a real disk", () => {
  it(
    "reads the new text, within a minute, when a sync tool replaces a note with " +
      "other text of the same size and puts its modified time back",
    async () => {
      await mkdir(join(root, home, "notes"), { recursive: true });
      const when = new Date(1_700_000_000_000);
      await writeFile(file(), "# Title\n\nalpha\n");
      await utimes(file(), when, when);
      const p = port();
      expect((await readNote(p, home, "space", null)).text).toBe("# Title\n\nalpha\n");
      const before = await stat(file());
      await writeFile(file(), "# Title\n\nomega\n");
      await utimes(file(), when, when);
      const after = await stat(file());
      expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);
      expect(await readFile(file(), "utf8")).toBe("# Title\n\nomega\n");
      clock.now += 60_000;
      expect((await readNote(p, home, "space", null)).text).toBe("# Title\n\nomega\n");
    },
  );
});

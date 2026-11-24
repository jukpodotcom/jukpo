/**
 * The Space on screen is prepared first: another Space's bank upkeep, slow and under way, never holds up the lesson of the
 * next idea in the Space the learner opens. The call in flight for the other Space gives up its turn, and is asked again after.
 */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { LESSON_MARKER, REFILL_MARKER } from "../../src/core";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { slowModel } from "../support/slow";
import { space, windowUp } from "../support/ui";

test.setTimeout(120_000);

/** Each refill takes this long: far longer than the test waits for the other Space's lesson. */
const REFILL_MS = 40_000;

test("with another Space's refills under way, opening a Space writes its next idea's lesson first", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-on-screen-"));
  const model = await slowModel(scratch, { pieceMs: 5, bankMs: 100, refillMs: REFILL_MS });
  let quiet = "";
  const launched = await launch({
    env: model.env,
    before: async (h) => {
      await model.choose(h);
      await seed(h, async (s) => {
        const made = async (title: string, ideas: string[]) => {
          const id = await s.record.createSpace({ title });
          const handle = s.record.space(id);
          const area = await handle.addArea({ title: `${title} basics` });
          for (const idea of ideas) {
            const i = await handle.addIdea(area, { title: idea, kind: "concept" });
            for (const n of [1, 2, 3]) await handle.addKeyPoint(i, `${idea} point ${n}`);
          }
          return id;
        };
        await made("Busy", ["Bone", "Brick"]);
        quiet = await made("Quiet", ["Quill", "Quartz"]);
      });
    },
  });
  const calls = async () => (await model.claude.calls()).map((c) => ({ system: c.system ?? "", input: c.input ?? "" }));
  const busyRefills = async () => (await calls()).filter((c) => c.system.includes(REFILL_MARKER) && /Idea: "B(one|rick)"/.test(c.input)).length;
  const quillLessons = async () => (await calls()).filter((c) => c.system.includes(LESSON_MARKER) && c.input.includes('Idea: "Quill"')).length;
  const quillWritten = async () => (await readdir(join(launched.home, "record", "spaces", quiet, "lessons")).catch(() => [])).length > 0;
  try {
    const win = await launched.app.firstWindow();
    await windowUp(win);
    // Busy is opened: its first ideas are written ahead, with first banks, and their upkeep asks for slow refills.
    await space(win, "Busy").getByRole("button").first().click();
    await expect.poll(busyRefills, { timeout: 30_000 }).toBeGreaterThan(0);
    // The learner goes Home, then opens Quiet, while Busy's refill is under way and more wait behind it.
    await win.getByRole("button", { name: "Home", exact: true }).click();
    await windowUp(win);
    const before = await busyRefills();
    await space(win, "Quiet").getByRole("button").first().click();
    // Quill's lesson is asked for at once and written, long before a refill could have finished.
    await expect.poll(quillLessons, { timeout: 15_000 }).toBe(1);
    await expect.poll(quillWritten, { timeout: 15_000 }).toBe(true);
    // No further refill for Busy was started in the meantime.
    expect(await busyRefills()).toBe(before);
  } finally {
    await launched.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

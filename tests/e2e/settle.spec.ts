/**
 * Lesson work a Space owes is done when the learner opens the Space again after a restart, never before: a "This wasn't
 * taught" report whose rewrite failed (the model was busy) is not lost, and the lesson is written again, told about it,
 * with no one opening the idea.
 */
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { ring3 } from "../support/objections";
import { seed } from "../support/seed";
import { space, windowUp } from "../support/ui";
import { scratchDir } from "../support/scratch";

test.setTimeout(90_000);

const REWRITE = "a question the learner met and the lesson had not taught";

/** How many lessons the record holds for each idea that has any. */
async function lessonFiles(home: string): Promise<number[]> {
  const out: number[] = [];
  const spaces = join(home, "record", "spaces");
  for (const space of await readdir(spaces).catch(() => [])) {
    const lessons = join(spaces, space, "lessons");
    for (const idea of await readdir(lessons).catch(() => [])) out.push((await readdir(join(lessons, idea))).filter((f) => f.endsWith(".md")).length);
  }
  return out;
}

test("a not-taught report whose rewrite failed is written for after a restart, once its Space is opened, without the idea being opened", async () => {
  const scratch = await scratchDir("jukpo-e2e-settle-");
  const model = await fakeSpacesModel(scratch, 10);
  const config = await model.claude.config();
  // The first run: the model is busy whenever the lesson is to be written again.
  await model.claude.configure({ ...config, replies: [{ when: REWRITE, reply: [], error: "the service is busy" }, ...(config.replies ?? [])] });
  const launched = await launch({
    env: model.env,
    before: async (h) => {
      await model.choose(h);
      await seed(h, async (s) => {
        await ring3(s);
        const handle = s.record.space((await s.record.spaces())[0]!.id as never);
        const idea = (await handle.state()).areas[0]!.ideas[0]!;
        await handle.report({ what: "notTaught", idea: idea.id, question: idea.keyPoints[0]!.bank.find((q) => q.card === undefined)!.id, note: "never said what moves" });
      });
    },
  });
  const rewrites = async () => (await model.claude.calls()).filter((c) => (c.input ?? "").includes(REWRITE)).length;
  const openSpace = async (win: Page) => {
    await windowUp(win);
    await space(win, "Hashing").getByRole("button").first().click();
    await expect(win.locator("[data-area]").first()).toBeVisible();
  };
  try {
    const win = await launched.app.firstWindow();
    await windowUp(win);
    // At start nothing is asked: a Space not opened this session has no background work.
    await win.waitForTimeout(2000);
    expect(await rewrites()).toBe(0);
    // Opened: the owed rewrite is asked for, in the background, and fails: the record keeps the one lesson.
    await openSpace(win);
    await expect.poll(rewrites, { timeout: 30_000 }).toBe(1);
    expect(await lessonFiles(launched.home)).toEqual([1]);

    // The model is back; the learner closes the app and opens it again, and goes nowhere near the idea.
    await model.claude.configure(config);
    const app = await launched.reopen();
    await openSpace(await app.firstWindow());
    await expect.poll(rewrites, { timeout: 30_000 }).toBe(2);
    await expect.poll(() => lessonFiles(launched.home), { timeout: 30_000 }).toEqual([2]);
    // It was told what the learner said.
    const told = (await model.claude.calls()).filter((c) => (c.input ?? "").includes(REWRITE)).at(-1)!;
    expect(told.input).toContain('"never said what moves"');
  } finally {
    await launched.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

/**
 * What the learner asked for always finishes: they start an idea's lesson, and while the model is still writing it they
 * go to another Space, with Prepare ahead off. The lesson and its questions are written all the same, with one call
 * each and nothing started again, and are there when they come back. The fake model holds every lesson open until the
 * test lets it go, so nothing depends on timing. Every place they may go (the Space's page, Home, another Space,
 * another idea), with Prepare ahead on and off, is the core's matrix in src/core/study/lessons.test.ts ("work asked for
 * always finishes, wherever the learner goes"); this is the window telling the core where the learner went.
 */
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { BANK_MARKER, LESSON_MARKER } from "../../src/core/teaching";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { bare, open } from "../support/ring";
import { seed } from "../support/seed";
import { space } from "../support/ui";
import { scratchDir } from "../support/scratch";

test.setTimeout(120_000);

/** An idea of Hashing's from its page. */
async function idea(win: Page, title: string) {
  await win.locator("[data-area]").first().waitFor();
  const toggle = win.getByRole("button", { name: "Show the ideas of Partitioning" });
  if (await toggle.isVisible()) await toggle.click();
  await win.getByRole("button", { name: title, exact: true }).click();
  await expect(win.getByTestId("idea-head")).toBeVisible();
}

test(
  "Start the lesson, then another " +
    "Space, with Prepare ahead off: " +
    "the lesson and its questions " +
    "are there on " +
    "return, written once",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-asked-");
    const model = await fakeSpacesModel(scratch);
    // Every lesson streams its pieces and then waits for the test to let it end.
    const config = await model.claude.config();
    await model.claude.configure({
      ...config,
      replies: (config.replies ?? []).map((r) => (r.when.startsWith("Kind: ") ? { ...r, holdUntil: "lessons" } : r)),
    });
    const launched = await launch({
      env: model.env,
      before: async (h) => {
        await model.choose(h);
        await writeFile(join(h, "rules.json"), JSON.stringify({ callsAtOnce: 4, background: false }));
        await seed(h, async (s) => {
          await bare(s);
          await s.space("Optics", { Light: ["Refraction", "Lenses"] }, Date.now() - 10 * 86_400_000);
        });
      },
    });
    const calls = async (marker: string) =>
      (await model.claude.calls()).filter(
        (c) => (c.system ?? "").includes(marker) && (c.input ?? "").includes('Idea: "Vnodes"'),
      ).length;
    try {
      const win = await launched.app.firstWindow();
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await expect.poll(() => calls(LESSON_MARKER), { timeout: 20_000 }).toBe(1);
      // The model is at work on it; the learner looks away.
      await space(win, "Optics").getByRole("button").first().click();
      await expect(win.getByTestId("space-title")).toHaveText("Optics");
      await model.claude.release("lessons");
      // The lesson, then its questions, are written though the learner is elsewhere.
      await expect.poll(() => calls(BANK_MARKER), { timeout: 30_000 }).toBe(1);
      const pill = win.getByTestId("activity-pill");
      await expect(pill).toHaveText("Nothing running", { timeout: 30_000 });
      // Back on the idea: the lesson is there to read, and nothing was asked again.
      await space(win, "Hashing").getByRole("button").first().click();
      const head = win.getByTestId("idea-head");
      // Hashing's page or the idea it reopens: Optics' title is still on screen for a moment after the click, and must
      // not count.
      await expect(head.or(win.getByTestId("space-title").filter({ hasText: "Hashing" }))).toBeVisible();
      if (!(await head.isVisible())) await idea(win, "Vnodes");
      await expect(head).toContainText("Vnodes");
      await win.getByRole("button", { name: /^(Start|Continue) the lesson$/ }).click();
      await expect(win.getByTestId("opener")).toBeVisible({ timeout: 10_000 });
      expect(await calls(LESSON_MARKER)).toBe(1);
      expect(await calls(BANK_MARKER)).toBe(1);
      await pill.click();
      const list = win.getByTestId("activity-list");
      await expect(list.locator('[data-testid="activity-call"][data-outcome="failed"]')).toHaveCount(0);
      // Each ended once, as done. (The list leaves out a stopped call, so a stop would show as a missing "done" here,
      // and a restart as a second call above.)
      await expect(
        list.locator('[data-testid="activity-call"][data-outcome="done"]', {
          hasText: "Writing the lesson for Vnodes",
        }),
      ).toHaveCount(1);
      await expect(
        list.locator('[data-testid="activity-call"][data-outcome="done"]', { hasText: "Writing questions for Vnodes" }),
      ).toHaveCount(1);
    } finally {
      await launched.close();
      await rm(scratch, { recursive: true, force: true });
    }
  },
);

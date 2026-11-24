/**
 * Lessons written ahead: once an area's ideas are written, its first idea's lesson and first bank are written in the
 * background, so the learner who opens it finds the lesson there and starts it with no wait.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { LESSON_MARKER, REFILL_MARKER } from "../../src/core";
import { lessonReply, question, refillReply, whole } from "../../src/core/teaching/fixtures";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { windowUp } from "../support/ui";

test.setTimeout(90_000);

/** The canned area's first idea has two key points: a lesson of two cards, and a first bank on P1 and P2. */
const twoPointLesson = (() => {
  const full = JSON.parse(lessonReply()) as { cards: unknown[]; points: Record<string, unknown> };
  return JSON.stringify({ ...full, cards: full.cards.slice(0, 2), points: { P1: full.points["P1"], P2: full.points["P2"] } });
})();
const twoPointBank = JSON.stringify({ questions: [question(1, 0), question(1, 1), question(2, 0), question(2, 1), whole({ points: ["P1", "P2"] })] });

test("an area's first idea is written ahead once the area is opened: the learner starts its lesson with no wait", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-ahead-"));
  const model = await fakeSpacesModel(scratch, 30);
  const config = await model.claude.config();
  await model.claude.configure({
    ...config,
    replies: [
      { when: 'Idea: "Photosystem II"\nKind:', reply: [twoPointLesson] },
      { when: REFILL_MARKER, reply: [refillReply(1, 4, true)] },
      { when: 'Idea: "Photosystem II" (concept)', reply: [twoPointBank] },
      ...(config.replies ?? []),
    ],
  });
  const { app, close } = await launch({ env: model.env, before: async (h) => model.choose(h) });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await win.getByRole("button", { name: "New space", exact: true }).click();
    await win.getByRole("textbox", { name: "What do you want to learn?" }).fill("the basics of photosynthesis");
    await win.getByRole("button", { name: "Create space" }).click();
    await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis", { timeout: 20_000 });
    const light = win.locator('[data-area]:has(h3:text-is("Light reactions"))');
    await light.getByRole("button", { name: "Open area" }).click();
    await expect(light.getByTestId("area-status")).toHaveText("4 ideas", { timeout: 15_000 });
    // Nobody opened an idea, and its lesson is asked for: the area's first idea, in the background.
    const lessons = async () => (await model.claude.calls()).filter((c) => (c.system ?? "").includes(LESSON_MARKER) && (c.input ?? "").includes('Idea: "Photosystem II"')).length;
    await expect.poll(lessons, { timeout: 15_000 }).toBe(1);
    // Give the background its moment (the learner reading the area), then open the idea: its lesson is there.
    await light.getByRole("button", { name: "Photosystem II", exact: true }).click();
    await expect(win.getByTestId("idea-head")).toBeVisible();
    await expect(win.getByText("Writing a lesson…")).toHaveCount(0, { timeout: 15_000 });
    await win.getByRole("button", { name: "Start the lesson" }).click();
    // The opener at once, the kept lesson's (no lesson being written, no "Getting your questions ready").
    await expect(win.getByTestId("opener")).toBeVisible();
    await expect(win.getByTestId("writing-status")).toHaveCount(0);
    await expect(win.getByTestId("questions-waiting")).toHaveCount(0);
    expect(await lessons()).toBe(1);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

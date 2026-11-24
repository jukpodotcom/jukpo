/**
 * The first bank is small and the rest of it comes in the background: the fake model writes the lesson and a first
 * bank quickly, and takes a long time over each refill. Practice is there as soon as the first bank is, and the rest
 * (with the unseen cases "I already know this" needs) arrives later, without the learner waiting for it.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { REFILL_MARKER } from "../../src/core";
import { launch } from "../support/launch";
import { bare } from "../support/ring";
import { seed } from "../support/seed";
import { slowModel, startWritten } from "../support/slow";

test.describe.configure({ timeout: 240_000 });

const knowIt = async (win: Page) => {
  await win.getByRole("button", { name: "More for this idea" }).click();
  await win.getByRole("menuitem", { name: "I already know this" }).click();
};

test("Practice comes with the small first bank, and the rest of the bank arrives later in the background", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-first-bank-"));
  const fake = await slowModel(scratch, { pieceMs: 20, bankMs: 200, refillMs: 15_000 });
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  const refills = async () => (await fake.claude.calls()).filter((c) => (c.system ?? "").includes(REFILL_MARKER) && (c.input ?? "").includes('"Vnodes"')).length;
  try {
    const win = await app.firstWindow();
    await startWritten(win);
    const card = win.getByTestId("lesson-card");
    await expect(card).toContainText("Card 1 begins.", { timeout: 60_000 });
    for (const n of [2, 3]) {
      await win.getByRole("button", { name: "Next card" }).click();
      await expect(card).toContainText(`Card ${n} begins.`, { timeout: 30_000 });
    }
    // The questions come with the first bank (the bank's wait is short): the card checks, then Explain it with its whole-idea question.
    await expect(win.getByTestId("writing-status")).toHaveCount(0, { timeout: 60_000 });
    await win.getByRole("button", { name: "On to the quick checks" }).click();
    for (let i = 0; i < 3; i++) {
      await win.getByText(/^Right answer \d$/).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await win.getByRole("button", { name: i < 2 ? "Next check" : "Explain it" }).click();
    }
    await expect(win.getByTestId("explain")).toContainText("Whole: use all three together.");
    // None of this waited for the rest of the bank: at most the first of its three refills has started, and none has come back.
    expect(await refills()).toBeLessThanOrEqual(1);
    await win.getByRole("button", { name: "Back to this idea" }).click();
    // Practice is offered: the first bank is what it asks from.
    await expect(win.getByRole("button", { name: "Practice" })).toBeVisible();
    // "I already know this" needs an unseen case, which the rest of the bank brings: not yet, and it says so.
    await knowIt(win);
    await expect(win.getByTestId("idea-notice")).toContainText("has not been written yet");
    await expect(win.getByTestId("know")).toHaveCount(0);
    // Later, in the background, the rest of the bank arrives, and the run can be taken.
    await expect(async () => {
      await knowIt(win);
      await expect(win.getByTestId("know")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 150_000, intervals: [2000] });
    expect(await refills()).toBeGreaterThan(0);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

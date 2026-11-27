/**
 * The first bank is small and the rest of it is written only when it is needed: the fake model writes the lesson and a
 * first bank quickly, and takes a long time over each refill. Practice is there as soon as the first bank is; nothing more
 * is asked for while the learner reads, and the rest (with the unseen cases "I already know this" needs) is written, in
 * one call, when they ask for it.
 */
import { rm } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { REFILL_MARKER } from "../../src/core/teaching";
import { launch } from "../support/launch";
import { bare } from "../support/ring";
import { seed } from "../support/seed";
import { slowModel, startWritten } from "../support/slow";
import { scratchDir } from "../support/scratch";

test.describe.configure({ timeout: 240_000 });

const knowIt = async (win: Page) => {
  await win.getByRole("button", { name: "More for this idea" }).click();
  await win.getByRole("menuitem", { name: "I already know this" }).click();
};

test("Practice comes with the small first bank, and the rest of the bank is written when the learner asks for it", async () => {
  const scratch = await scratchDir("jukpo-e2e-first-bank-");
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
      await win.getByRole("button", { name: i < 2 ? "Next check" : "Explain it" }).click();
    }
    // Explain it asks in words made for the kind of idea (its id and good answer are the whole-idea question's).
    await expect(win.getByTestId("explain")).toContainText("in your own words");
    // None of this asked for the rest of the bank: practice on the first bank has not begun.
    expect(await refills()).toBe(0);
    await win.getByRole("button", { name: "Back to this idea" }).click();
    // Practice is offered: the first bank is what it asks from.
    await expect(win.getByRole("button", { name: "Practice" })).toBeVisible();
    // "I already know this" needs an unseen case, which the rest of the bank brings: not yet, and it says so, and asks for it.
    await knowIt(win);
    await expect(win.getByTestId("idea-notice")).toContainText("has not been written yet");
    await expect(win.getByTestId("know")).toHaveCount(0);
    await expect.poll(refills, { timeout: 10_000 }).toBe(1);
    // When it arrives the run can be taken.
    await expect(async () => {
      await knowIt(win);
      await expect(win.getByTestId("know")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 150_000, intervals: [2000] });
    // One call for the idea's key points, however many asks waited for it.
    expect(await refills()).toBe(1);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

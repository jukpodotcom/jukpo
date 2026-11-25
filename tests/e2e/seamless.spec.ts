/**
 * A lesson read as it is written: the fake model streams it slowly and takes its time over the questions, so the
 * learner reads card 1 while card 2 is written, the screen never swaps when the lesson is kept, the quick checks come
 * with the lesson, not with the questions written after it, and Explain it takes the place of its wait when they come.
 */
import { rm } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { bare } from "../support/ring";
import { seed } from "../support/seed";
import { slowModel, startWritten } from "../support/slow";
import { scratchDir } from "../support/scratch";

const card = (win: Page) => win.getByTestId("lesson-card");

// The model is slow on purpose: a whole lesson and its questions take most of a minute.
test.describe.configure({ timeout: 120_000 });

test("card 1 is read while card 2 is written, and nothing jumps when the lesson is kept; its quick check comes with it", async () => {
  const scratch = await scratchDir("jukpo-e2e-seamless-");
  const fake = await slowModel(scratch);
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await startWritten(win);
    // Card 1 comes in the card's own look, whole, with the writing still going on above it.
    await expect(card(win)).toHaveAttribute("data-state", "draft", { timeout: 30_000 });
    await expect(card(win)).toContainText("Card 1 begins.");
    await expect(card(win)).toHaveAttribute("aria-label", /^Card 1 of about \d$/);
    await expect(win.getByTestId("writing-status")).toContainText("Writing the lesson");
    // The lesson is kept as soon as it is written, while the learner is on card 1: still card 1, now the kept one; the line
    // goes. No "ready" screen, no Start again, and no wait for the questions written after it.
    await expect(win.getByTestId("writing-status")).toHaveCount(0, { timeout: 30_000 });
    await expect(card(win)).not.toHaveAttribute("data-state", "draft");
    await expect(card(win)).toHaveAttribute("aria-label", "Card 1 of 3");
    await expect(card(win)).toContainText("Card 1 begins.");
    await expect(win.getByRole("button", { name: "Start the lesson" })).toHaveCount(0);
    // Its quick check comes at the next Next (the button says so), with the card tucked away, then card 2.
    await win.getByRole("button", { name: "On to the quick checks" }).click();
    await expect(card(win)).toHaveAttribute("data-state", "owed");
    await expect(win.getByTestId("owed-card")).toBeVisible();
    await win.getByText("Right answer 1", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(card(win)).toHaveAttribute("aria-label", "Card 2 of 3");
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("past the end of what is written the next card is waited for in place; the checks come with the lesson, and Explain it waits for the questions", async () => {
  const scratch = await scratchDir("jukpo-e2e-seamless-");
  const fake = await slowModel(scratch, { pieceMs: 300, bankMs: 8000 });
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await startWritten(win);
    await expect(card(win)).toContainText("Card 1 begins.", { timeout: 30_000 });
    await win.getByRole("button", { name: "Next card" }).click();
    // Card 2 is still being written: said in its place, and it appears there on its own.
    await expect(win.getByTestId("lesson-next")).toContainText("Card 2 is being written");
    await expect(card(win)).toContainText("Card 2 begins.", { timeout: 30_000 });
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(card(win)).toContainText("Card 3 begins.", { timeout: 30_000 });
    // The lesson is kept once written: its checks are asked at once, the questions after it still being written.
    await win.getByRole("button", { name: "On to the quick checks" }).click({ timeout: 30_000 });
    for (const n of [1, 2, 3]) {
      await expect(card(win)).toHaveAttribute("aria-label", `Card ${n} of 3 · quick check`);
      await win.getByText(`Right answer ${n}`, { exact: true }).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await win.getByRole("button", { name: n < 3 ? "Next check" : "Explain it" }).click();
    }
    // Explain it asks the whole-idea question the questions bring: the wait says so, and Explain it replaces it when they come.
    const waiting = win.getByTestId("questions-waiting");
    await expect(waiting).toContainText("Getting your questions ready");
    await expect(waiting.getByRole("button", { name: "Back to Space" })).toBeVisible();
    await expect(win.getByTestId("explain")).toBeVisible({ timeout: 40_000 });
    await expect(waiting).toHaveCount(0);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("leaving while the lesson is written and coming back goes on at the card the learner was on", async () => {
  const scratch = await scratchDir("jukpo-e2e-seamless-");
  const fake = await slowModel(scratch, { pieceMs: 400, bankMs: 10_000 });
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await startWritten(win);
    await expect(card(win)).toContainText("Card 1 begins.", { timeout: 30_000 });
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(card(win)).toContainText("Card 2 begins.", { timeout: 30_000 });
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await win.getByRole("button", { name: "Continue the lesson" }).click();
    await expect(card(win)).toContainText("Card 2 begins.");
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

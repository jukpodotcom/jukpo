/**
 * A lesson read as it is written: the fake model streams it slowly and takes its time over the questions, so the
 * learner reads card 1 while card 2 is written, the screen never swaps when the lesson is done, and the questions
 * take the place of their wait when they come.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { BANK_MARKER, LESSON_MARKER } from "../../src/core";
import { bankReply, lessonReply } from "../../src/core/teaching/fixtures";
import { fakeSpacesModel } from "./fakes";
import { launch } from "./launch";
import { bare, open } from "./ring";
import { seed } from "./seed";

const pieces = (text: string, n: number) => Array.from({ length: n }, (_, i) => text.slice(Math.floor((text.length * i) / n), Math.floor((text.length * (i + 1)) / n)));

/** The fake model, writing the lesson in many small pieces and the bank after a long pause. */
export async function slowModel(scratch: string, options: { pieceMs?: number; bankMs?: number } = {}) {
  const fake = await fakeSpacesModel(scratch, 10);
  const config = await fake.claude.config();
  const slow = [
    { when: LESSON_MARKER, reply: pieces(lessonReply(), 40), pieceDelayMs: options.pieceMs ?? 250 },
    { when: BANK_MARKER, reply: pieces(bankReply(), 2), pieceDelayMs: options.bankMs ?? 6000 },
  ];
  await fake.claude.configure({ ...config, replies: [...slow, ...(config.replies ?? [])] });
  return fake;
}

/** Starts the lesson of the idea with no lesson and skips its opening problem as soon as it can. */
async function start(win: Page) {
  await open(win, "Vnodes");
  await win.getByRole("button", { name: "Start the lesson" }).click();
  await expect(win.getByTestId("opener")).toBeVisible({ timeout: 60_000 });
  await win.getByRole("button", { name: "Skip", exact: true }).click();
}

const card = (win: Page) => win.getByTestId("lesson-card");

// The model is slow on purpose: a whole lesson and its questions take most of a minute.
test.describe.configure({ timeout: 120_000 });

test("card 1 is read while card 2 is written, and nothing jumps when the lesson is done or its questions come", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-seamless-"));
  const fake = await slowModel(scratch);
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await start(win);
    // Card 1 comes in the card's own look, whole, with the writing still going on above it.
    await expect(card(win)).toHaveAttribute("data-state", "draft", { timeout: 30_000 });
    await expect(card(win)).toContainText("Card 1 begins.");
    await expect(card(win)).toHaveAttribute("aria-label", /^Card 1 of about \d$/);
    await expect(win.getByTestId("writing-status")).toContainText("Writing the lesson");
    // The lesson is finished while the learner is on card 1: they stay there, and the line above says so.
    await expect(win.getByTestId("writing-status")).toContainText("Lesson complete", { timeout: 30_000 });
    await expect(card(win)).toContainText("Card 1 begins.");
    // The questions come: still card 1, now the kept one; the line goes. No "ready" screen, no Start again.
    await expect(win.getByTestId("writing-status")).toHaveCount(0, { timeout: 30_000 });
    await expect(card(win)).not.toHaveAttribute("data-state", "draft");
    await expect(card(win)).toHaveAttribute("aria-label", "Card 1 of 3");
    await expect(win.getByRole("button", { name: "Start the lesson" })).toHaveCount(0);
    // Its quick check comes at the next Next, with the card tucked away, then card 2.
    await win.getByRole("button", { name: "Next card" }).click();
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

test("past the end of what is written the next card is waited for in place, and after the last the questions take the wait's place", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-seamless-"));
  const fake = await slowModel(scratch, { pieceMs: 300, bankMs: 8000 });
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await start(win);
    await expect(card(win)).toContainText("Card 1 begins.", { timeout: 30_000 });
    await win.getByRole("button", { name: "Next card" }).click();
    // Card 2 is still being written: said in its place, and it appears there on its own.
    await expect(win.getByTestId("lesson-next")).toContainText("Card 2 is being written");
    await expect(card(win)).toContainText("Card 2 begins.", { timeout: 30_000 });
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(card(win)).toContainText("Card 3 begins.", { timeout: 30_000 });
    await win.getByRole("button", { name: "Done reading" }).click({ timeout: 30_000 });
    const waiting = win.getByTestId("questions-waiting");
    await expect(waiting).toContainText("Getting your questions ready");
    await expect(waiting.getByRole("button", { name: "Back to Space" })).toBeVisible();
    // The questions replace the wait the moment they are ready: the checks of the cards read, then Explain it.
    await expect(card(win)).toHaveAttribute("data-state", "owed", { timeout: 40_000 });
    await expect(waiting).toHaveCount(0);
    for (const n of [1, 2, 3]) {
      await expect(card(win)).toHaveAttribute("aria-label", `Quick check on card ${n}`);
      await win.getByText(`Right answer ${n}`, { exact: true }).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await win.getByRole("button", { name: /^(Next card|Explain it)$/ }).click();
    }
    await expect(win.getByTestId("explain")).toBeVisible();
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("leaving while the lesson is written and coming back goes on at the card the learner was on", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-seamless-"));
  const fake = await slowModel(scratch, { pieceMs: 400, bankMs: 10_000 });
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await start(win);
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

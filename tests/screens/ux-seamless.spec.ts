/**
 * A lesson read as it is written, both themes, into test-results/ux-seamless/after-<nn>-<name>-<graphite|paper>.png:
 * the opener as it streams, card 1 while card 2 is written, the end of what is written, the lesson complete with its
 * questions getting ready (on a card, and past the last card), the questions come, and the line a lesson set out
 * again since it was read gets. The fake model is slow on purpose; each step waits for what its picture shows.
 */
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { bare, open } from "../support/ring";
import { seed } from "../support/seed";
import { slowModel } from "../support/slow";
import { THEMES, scaled } from "../support/screens";
import { scratchDir } from "../support/scratch";

async function snap(win: Page, name: string, theme: string) {
  await win.mouse.move(1400, 880);
  await win.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/ux-seamless/after-${name}-${theme}.png` });
}

const card = (win: Page) => win.getByTestId("lesson-card");

// The model is slow on purpose, so the steps can be seen: a whole lesson and its questions take a minute or two.
test.describe.configure({ timeout: 240_000 });
const status = (win: Page) => win.getByTestId("writing-status");

for (const [scheme, theme] of THEMES) {
  test(`reading a lesson as it is written, in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-seamless-");
    const fake = await slowModel(scratch, { pieceMs: 450, bankMs: 12_000 });
    const { app, close } = await launch({
      env: fake.env,
      before: async (h) => (await fake.choose(h), await seed(h, bare)),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await expect(win.getByTestId("opener")).toBeVisible({ timeout: 60_000 });
      await snap(win, "01-opener-streaming", theme);
      await win.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(card(win)).toContainText("Card 1 begins.", { timeout: 60_000 });
      await expect(status(win)).toContainText("Writing the lesson");
      await snap(win, "02-card-1-while-card-2-is-written", theme);
      await win.getByRole("button", { name: "Next card" }).click();
      await expect(win.getByTestId("lesson-next")).toBeVisible();
      await snap(win, "03-end-of-what-is-written", theme);
      await expect(card(win)).toContainText("Card 2 begins.", { timeout: 60_000 });
      await expect(status(win)).toContainText("Lesson complete", { timeout: 60_000 });
      await snap(win, "04-lesson-complete-questions-getting-ready", theme);
      await win.getByRole("button", { name: "On to the quick checks" }).click();
      await win.getByText("Right answer 1", { exact: true }).click();
      await win.getByRole("button", { name: "Next check" }).click();
      await win.getByText("Right answer 2", { exact: true }).click();
      await win.getByRole("button", { name: "Next card" }).click();
      await win.getByText("Right answer 3", { exact: true }).click();
      await win.getByRole("button", { name: "Explain it" }).click();
      await expect(win.getByTestId("questions-waiting")).toBeVisible();
      await snap(win, "05-past-the-last-card-questions-getting-ready", theme);
      await expect(win.getByTestId("explain")).toBeVisible({ timeout: 120_000 });
      await snap(win, "06-questions-ready", theme);
    } finally {
      await close();
    }
  });

  test(`a lesson set out again since it was read, in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-seamless-");
    const fake = await slowModel(scratch, { pieceMs: 150, bankMs: 6000, redo: true });
    const { app, close } = await launch({
      env: fake.env,
      before: async (h) => (await fake.choose(h), await seed(h, bare)),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await win.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 60_000 });
      await expect(card(win)).toContainText("Card 1 begins.", { timeout: 60_000 });
      await expect(win.getByTestId("idea-notice")).toContainText("set out again", { timeout: 60_000 });
      await snap(win, "07-set-out-again-notice", theme);
    } finally {
      await close();
    }
  });
}

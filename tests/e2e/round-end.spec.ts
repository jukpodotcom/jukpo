/**
 * A practice round ends when it has asked every question the bank holds, and says so on a card: what the round did, the
 * way on, and "Keep practising", which waits (disabled, with the reason) until the background top-up lands and then
 * continues with only the new questions.
 */
import { rm } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { bare } from "../support/ring";
import { seed } from "../support/seed";
import { slowModel, startWritten } from "../support/slow";
import { scratchDir } from "../support/scratch";

test.describe.configure({ timeout: 240_000 });

test("a round that has asked everything ends on a card; Keep practising opens when the top-up lands and asks only new questions", async () => {
  const scratch = await scratchDir("jukpo-e2e-round-end-");
  const fake = await slowModel(scratch, { pieceMs: 20, bankMs: 200, refillMs: 20_000 });
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await startWritten(win);
    const card = win.getByTestId("lesson-card");
    await expect(card).toContainText("Card 1 begins.", { timeout: 60_000 });
    for (const n of [2, 3]) {
      await win.getByRole("button", { name: "Next card" }).click();
      await expect(card).toContainText(`Card ${n} begins.`, { timeout: 30_000 });
    }
    await expect(win.getByTestId("writing-status")).toHaveCount(0, { timeout: 60_000 });
    await win.getByRole("button", { name: "On to the quick checks" }).click();
    for (let i = 0; i < 3; i++) {
      await win.getByText(/^Right answer \d$/).click();
      await win.getByRole("button", { name: i < 2 ? "Next check" : "Explain it" }).click();
    }
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await win.getByRole("button", { name: "Practice" }).click();
    const option = win.getByText(/^Right answer \d$/);
    const box = win.getByRole("textbox", { name: "Your answer" });
    const end = win.getByTestId("round-end");
    let asked = 0;
    for (let i = 0; i < 12; i++) {
      // Either the next question or the card that ends the round.
      await expect(option.or(box).or(end)).toBeVisible();
      if (await end.isVisible()) break;
      asked++;
      if (await box.isVisible()) {
        await box.fill("Only the keys near it move.");
        await win.keyboard.press("ControlOrMeta+Enter");
        // Graded by the model at once; marked by the learner only if it could not be.
        const save = win.getByRole("button", { name: "Save my marks" });
        await expect(win.getByTestId("typed-feedback").or(save).first()).toBeVisible();
        if (await save.isVisible()) {
          for (const tick of await win.getByRole("checkbox").all()) if (!(await tick.isChecked())) await tick.check();
          await save.click();
        }
      } else {
        await option.click();
      }
      const next = win.getByRole("button", { name: "Next question" });
      await next.click();
      // The answered question goes before the next is looked for (a pick's Next is there, not live, from the start).
      await expect(win.getByRole("button", { name: "Next question", disabled: false })).toHaveCount(0);
    }
    await expect(end).toContainText("Round done");
    await expect(end).toContainText(new RegExp(`${asked} questions? · \\d+ right`));
    const keep = win.getByRole("button", { name: "Keep practising" });
    await expect(keep).toBeDisabled();
    await expect(win.getByTestId("round-more")).toHaveText("More questions are being written…");
    // The primary holds the focus, and stays there when the top-up lands.
    const primary = win.getByRole("button", { name: /^(Back to Space|Next idea: .*)$/ });
    await expect(primary).toBeFocused();
    await expect(keep).toBeEnabled({ timeout: 120_000 });
    await expect(win.getByTestId("round-more")).toHaveText(/^\d+ new questions? ready$/);
    await expect(primary).toBeFocused();
    await keep.click();
    await expect(end).toHaveCount(0);
    await expect(option.or(box)).toBeVisible();
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

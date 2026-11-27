/**
 * A practice round never runs out: when it has asked every question the bank holds it goes round again, and the top-up
 * asked for in the background brings new questions, which come first as they land.
 */
import { rm } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { bare } from "../support/ring";
import { seed } from "../support/seed";
import { slowModel, startWritten } from "../support/slow";
import { scratchDir } from "../support/scratch";

test.describe.configure({ timeout: 240_000 });

test("a round that has asked everything goes on round the bank, and takes the top-up's new questions as they land", async () => {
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
    const prompt = () => win.getByTestId("ask").locator("div.font-medium").first().innerText();
    const seen = new Set<string>();
    let repeated = false;
    let newAfterRepeat = false;
    // Never a card that ends the round: past the bank it asks again, and a question the top-up brings comes as it lands.
    for (let i = 0; i < 200 && !newAfterRepeat; i++) {
      await expect(option.or(box)).toBeVisible();
      await expect(win.getByTestId("round-end")).toHaveCount(0);
      const text = await prompt();
      if (seen.has(text)) repeated = true;
      else if (repeated) newAfterRepeat = true;
      seen.add(text);
      if (await box.isVisible()) {
        await box.fill("Only the keys near it move.");
        await win.keyboard.press("ControlOrMeta+Enter");
        // Shown at once while the model reads it, then graded, or handed to the learner to mark if it could not be:
        // go on only once it has settled (Next is live while it is read, and goes if it turns to marking).
        const save = win.getByRole("button", { name: "Save my marks" });
        await expect(win.locator("[data-testid=typed-point]:not([data-state=reading])").first().or(save)).toBeVisible();
        if (await save.isVisible()) {
          for (const tick of await win.getByRole("checkbox").all()) if (!(await tick.isChecked())) await tick.check();
          await save.click();
        }
      } else {
        await option.click();
      }
      await win.getByRole("button", { name: "Next question" }).click();
      // The answered question goes before the next is looked for (a pick's Next is there, not live, from the start).
      await expect(win.getByRole("button", { name: "Next question", disabled: false })).toHaveCount(0);
      // Once round again, give the top-up (which takes a while here) time to land.
      if (repeated) await win.waitForTimeout(500);
    }
    expect(repeated).toBe(true);
    expect(newAfterRepeat).toBe(true);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

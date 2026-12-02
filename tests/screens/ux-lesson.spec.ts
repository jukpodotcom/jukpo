/**
 * The lesson set out for reading, both themes, into test-results/ux-lesson/<stage>-<name>-<graphite|paper>.png
 * (`UX_STAGE` names the stage, "after" by default, so the same shots can be taken of an earlier build):
 * the readable lesson's first card, the readable lesson read through, and an old lesson of one-sentence paragraphs read through.
 */
import { expect, test, type Page } from "@playwright/test";
import { CHOPPED, READABLE_KEPT, onCard, onReading } from "../support/reading";

const STAGE = process.env["UX_STAGE"] ?? "after";

async function snap(win: Page, testId: string, name: string, theme: string) {
  await win.evaluate(async () => {
    await document.fonts.ready;
  });
  await win.getByTestId(testId).screenshot({ path: `test-results/ux-lesson/${STAGE}-${name}-${theme}.png` });
}

test("a card set out for reading", async () => {
  await onCard(async (win, theme) => {
    await expect(win.getByTestId("card-text").getByTestId("diagram").locator("svg .node")).toHaveCount(4, {
      timeout: 15_000,
    });
    await snap(win, "lesson-card", "01-card", theme);
  });
});
test("the readable lesson read through", async () => {
  await onReading(READABLE_KEPT, async (win, theme) => {
    // The diagram's own nodes, not any svg: the header's (i) icon is one, and is there before the diagram is drawn.
    await expect(win.getByTestId("lesson-reading").getByTestId("diagram").locator("svg .node")).toHaveCount(4, {
      timeout: 15_000,
    });
    await snap(win, "lesson-reading", "02-reading", theme);
  });
});
test("an old lesson of one-sentence paragraphs read through", async () => {
  await onReading(CHOPPED, async (win, theme) => {
    await snap(win, "lesson-reading", "03-old-lesson-reading", theme);
  });
});

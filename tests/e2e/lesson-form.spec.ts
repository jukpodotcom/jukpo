/** A lesson set out for reading: card headings, short paragraphs, a captioned diagram and key ideas; an old lesson of one-sentence paragraphs read as prose. */
import { expect, test } from "@playwright/test";
import { CHOPPED, READABLE_KEPT, onCard, onReading } from "../support/reading";

test("a card the model wrote has its heading, paragraphs, a diagram with what to notice under it, and a key idea", async () => {
  await onCard(async (win) => {
    const text = win.getByTestId("card-text");
    await expect(text.getByRole("heading", { name: "Which light a leaf uses" })).toBeVisible();
    await expect(text.locator("strong", { hasText: "chlorophyll" })).toBeVisible();
    await expect(text.getByTestId("diagram").locator("svg")).toBeVisible({ timeout: 15_000 });
    await expect(text.getByTestId("diagram-caption")).toHaveText(/^Notice that light is only the start/);
    const key = text.getByTestId("key-idea");
    await expect(key).toContainText("Key idea");
    await expect(key).toContainText("A leaf uses the red and blue parts");
    await expect(key.locator("blockquote")).toHaveCount(0);
  });
});

test("the lesson read through: the opener as a lead, each card a section with its heading", async () => {
  await onReading(READABLE_KEPT, async (win) => {
    const reading = win.getByTestId("lesson-reading");
    await expect(reading.getByTestId("lesson-opener")).toContainText("A leaf sits in full sun");
    await expect(reading.getByTestId("lesson-section")).toHaveCount(3);
    await expect(reading.getByRole("region", { name: "Card 2 of 3" }).getByRole("heading", { name: "Where the electrons come from" })).toBeVisible();
    await expect(reading.getByTestId("key-idea")).toHaveCount(2);
  });
});

test("an old lesson of one-sentence paragraphs reads as paragraphs, its list and lead-in kept", async () => {
  await onReading(CHOPPED, async (win) => {
    const first = win.getByTestId("lesson-section").first();
    await expect(first.locator("p").first()).toHaveText(/^Under normal operation.*followers\. Most nodes spend their lifetime as followers\. Followers remain passive/);
    await expect(first.locator("li")).toHaveCount(2);
    await expect(first.locator("p")).toHaveCount(3);
    await expect(win.getByTestId("lesson-opener").locator("p")).toHaveCount(1);
  });
});

test("the lesson read through draws its diagram in Graphite when it opens, and again after the theme changes", async () => {
  await onReading(READABLE_KEPT, async (win, theme) => {
    const diagram = win.getByTestId("lesson-reading").getByTestId("diagram");
    await expect(diagram.locator("svg .node"), theme).toHaveCount(4, { timeout: 15_000 });
    await expect(diagram, theme).toContainText("Excited electrons");
    await expect(win.getByTestId("diagram-loading")).toHaveCount(0);
  });
});

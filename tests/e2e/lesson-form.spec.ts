/**
 * A lesson set out for reading: card headings, short paragraphs, a captioned diagram and key ideas. An old lesson of
 * one-sentence paragraphs is read as prose by the core (src/core/content/content.test.ts).
 */
import { expect, test } from "@playwright/test";
import { READABLE_KEPT, onCard, onReading } from "../support/reading";

test(
  "a card the model wrote has " +
    "its heading, paragraphs, " +
    "a diagram with " +
    "what to notice " +
    "under it, and a key idea",
  async () => {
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
  },
);

test(
  "the lesson read through: the opener as a " +
    "lead, each card a " +
    "section with its heading, " +
    "and its diagram drawn in Graphite when it " +
    "opens and again after the theme changes",
  async () => {
    await onReading(READABLE_KEPT, async (win, theme) => {
      const reading = win.getByTestId("lesson-reading");
      if (theme === "graphite") {
        await expect(reading.getByTestId("lesson-opener")).toContainText("A leaf sits in full sun");
        await expect(reading.getByTestId("lesson-section")).toHaveCount(3);
        await expect(
          reading
            .getByRole("region", { name: "Card 2 of 3" })
            .getByRole("heading", { name: "Where the electrons come from" }),
        ).toBeVisible();
        await expect(reading.getByTestId("key-idea")).toHaveCount(2);
      }
      const diagram = reading.getByTestId("diagram");
      await expect(diagram.locator("svg .node"), theme).toHaveCount(4, { timeout: 15_000 });
      await expect(diagram, theme).toContainText("Excited electrons");
      await expect(win.getByTestId("diagram-loading")).toHaveCount(0);
    });
  },
);

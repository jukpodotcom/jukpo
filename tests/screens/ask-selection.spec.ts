/**
 * Asking about selected words, both themes, into test-results/screens/: the floating action by words selected in a
 * card, and the tutor panel opened with them quoted above the empty ask box.
 */
import { expect, test, type Page } from "@playwright/test";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, ring } from "../support/ring";
import { THEMES, scaled } from "../support/screens";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

async function snap(win: Page, name: string, theme: string) {
  await win.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/screens/${name}-${theme}.png` });
}

for (const [scheme, theme] of THEMES) {
  test(`asking about selected words in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-ask-sel-");
    const model = await fakeSpacesModel(scratch, 10);
    const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 3 * DAY, text: { opener: "Suppose a node joins a ring of four. Which keys have to move?", card: "On a ring, each key belongs to the **first node clockwise** from it. When a node joins, it takes over only the keys between it and the node before it.\n\nEvery other key stays where it was, which is why the ring scales.", more: ["Card two says few move.", "Card three says the rest stay."] } }))) });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.locator('[data-recent="Hashing"]').click();
      await win.locator("[data-area]").first().waitFor();
      const fold = win.getByRole("button", { name: "Show the ideas of Partitioning" });
      if (await fold.isVisible()) await fold.click();
      await win.locator("[data-idea-chip]").first().click();
      await expect(win.getByTestId("idea-head")).toBeVisible();
      await win.getByRole("button", { name: "Read the lesson" }).click();
      // A phrase in the middle of the first card's first paragraph, selected as a reader would.
      await win.getByTestId("card-text").first().locator("p").first().evaluate((p) => {
        const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        const texts: Text[] = [];
        for (let n = walk.nextNode(); n; n = walk.nextNode()) texts.push(n as Text);
        const start = texts.find((t) => t.data.includes("When a node joins"))!;
        const range = document.createRange();
        range.setStart(start, start.data.indexOf("When a node joins"));
        range.setEnd(start, start.data.length);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
      });
      await expect(win.getByTestId("ask-selection")).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "76-ask-selection-action", theme);
      await win.getByTestId("ask-selection").getByRole("button", { name: "Ask about this" }).click();
      await expect(win.getByTestId("tutor-quote")).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "76-ask-selection-quoted", theme);
    } finally {
      await close();
    }
  });
}

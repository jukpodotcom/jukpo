/**
 * The one toolbar by selected words and by a highlight, both themes, into test-results/screens/: the toolbar by words
 * selected in a card, the tutor panel opened with them quoted above the empty ask box, a highlight with its note open
 * under it, and the highlights gathered under the idea's note in the notes panel.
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
  test(`the toolbar by selected words, asking about them, and a highlight's note in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-ask-sel-");
    const model = await fakeSpacesModel(scratch, 10);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => {
        await model.choose(h);
        await seed(h, async (s) => {
          await ring(s, {
            readCardsAt: Date.now() - 3 * DAY,
            text: {
              opener: "Suppose a node joins a ring of four. Which keys have to move?",
              card:
                "On a ring, each key belongs to the " +
                "**first node clockwise** from it. When " +
                "a node joins, it takes over only the " +
                "keys between it and the node before " +
                "it.\n\nEvery other key stays where " +
                "it was, which is why the ring scales.",
              more: ["Card two says few move.", "Card three says the rest stay."],
            },
          });
          const handle = s.record.space((await s.record.read()).spaces[0]!.id as never);
          const idea = (await handle.state()).areas[0]!.ideas[0]!;
          await handle.notes.write(
            { idea: idea.id },
            "# Ring\n\nMy words: a new node only takes keys from its neighbour.\n",
            await handle.notes.start({ idea: idea.id }),
          );
          const lesson = (await handle.teaching.lesson(idea.id))!;
          await handle.evidence.highlight({
            idea: idea.id,
            lesson: lesson.id,
            card: lesson.cards[0]!.card,
            quote: "each key belongs to the first node clockwise from it",
            note: "Clockwise, always: never the nearest.",
          });
          await handle.evidence.highlight({
            idea: idea.id,
            lesson: lesson.id,
            card: lesson.cards[0]!.card,
            quote: "which is why the ring scales",
          });
        });
      },
    });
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
      await win
        .getByTestId("card-text")
        .first()
        .locator("p")
        .first()
        .evaluate((p) => {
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
      await expect(win.getByTestId("selection-toolbar")).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "76-selection-toolbar", theme);
      await win.getByTestId("selection-toolbar").getByRole("button", { name: "Ask about this" }).click();
      await expect(win.getByTestId("tutor-quote")).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "76-ask-selection-quoted", theme);
      // A highlight with words beside it, pressed: its toolbar; then its note open under it.
      await win.getByTestId("tutor").getByRole("button", { name: "Take off the quote" }).click();
      await win.getByTestId("highlight").first().click();
      await expect(win.getByTestId("selection-toolbar").getByRole("button", { name: "Edit note" })).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "76-highlight-toolbar", theme);
      await win.getByTestId("selection-toolbar").getByRole("button", { name: "Edit note" }).click();
      await expect(win.getByTestId("note-beside")).toBeVisible();
      await expect(win.getByTestId("note-beside-status")).toContainText("Saved");
      await snap(win, "76-highlight-note-open", theme);
      await win.keyboard.press("Escape");
      // Gathered under the idea's note in the panel.
      await win.getByTestId("notes-rail").getByRole("button").click();
      await expect(win.getByTestId("notes-panel").getByTestId("highlights")).toBeVisible();
      await expect(win.getByTestId("notes-panel").locator(".cm-content").first()).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "76-highlights-gathered", theme);
    } finally {
      await close();
    }
  });
}

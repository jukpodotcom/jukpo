/**
 * The full graphs' modes and camera, as a learner meets them: Back and closing the details are two different things (the
 * page against the graph; an idea chosen in it or not), the camera is the one last left however the graph is reopened, a
 * read that changes nothing the picture shows keeps Home's zoom, and a search finds only what the filter shows.
 */
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { windowUp } from "../support/ui";

const seeded = (home: string) =>
  seed(home, async (s) => {
    await s.space("Plants", { "Light reactions": ["Proton gradient", "ATP synthase"], "Calvin cycle": ["Carbon fixation", "Proton leak"] });
  });

const search = (win: Page) => win.getByRole("textbox", { name: "Search the graph" });
async function openSpaceGraph(win: Page) {
  await win.locator('aside [data-space="Plants"]').first().click();
  await expect(win.getByTestId("space-title")).toHaveText("Plants");
  await win.getByRole("button", { name: "Open the graph" }).click();
  await expect(search(win)).toBeVisible();
}

test("a search with an area filtered out counts, marks and chooses only the ideas still shown", async () => {
  const { app, close } = await launch({ before: seeded });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await openSpaceGraph(win);
    await win.getByRole("button", { name: /^Areas/ }).click();
    await win.locator('[data-filter]:has-text("Calvin cycle")').click();
    await win.keyboard.press("Escape");
    // "Proton" is in both areas; only the Calvin cycle's is shown.
    await search(win).fill("proton");
    await expect(win.getByTestId("search-count")).toHaveText("1 idea matches");
    await expect(win.locator("[data-idea][data-match]")).toHaveCount(1);
    await search(win).press("Enter");
    await expect(win.getByTestId("inspector-title")).toHaveText("Proton leak");
  } finally {
    await close();
  }
});

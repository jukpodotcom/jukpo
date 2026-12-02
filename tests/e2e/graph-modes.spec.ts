/**
 * The full graphs' modes and camera, as a learner meets them: Back and closing the details are two different things
 * (the page against the graph; an idea chosen in it or not), the camera is the one last left however the graph is
 * reopened, a read that changes nothing the picture shows keeps Home's zoom, and a search finds only what the filter
 * shows.
 */
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { windowUp } from "../support/ui";

const seeded = (home: string) =>
  seed(home, async (s) => {
    await s.space("Plants", {
      "Light reactions": ["Proton gradient", "ATP synthase"],
      "Calvin cycle": ["Carbon fixation", "Proton leak"],
    });
  });

const zoom = (win: Page) => win.locator("svg[data-graph]").getAttribute("data-zoom");
const search = (win: Page) => win.getByRole("textbox", { name: "Search the graph" });

/** Zooms out and waits for the camera to rest; returns where it rested. */
async function zoomOut(win: Page): Promise<string> {
  const before = Number(await zoom(win));
  await win.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(async () => Number(await zoom(win))).toBeLessThan(before);
  let last = await zoom(win);
  await expect
    .poll(async () => {
      const now = await zoom(win);
      const rested = now === last;
      last = now;
      return rested;
    })
    .toBe(true);
  return last!;
}

async function openSpaceGraph(win: Page) {
  await win.locator('aside [data-space="Plants"]').first().click();
  await expect(win.getByTestId("space-title")).toHaveText("Plants");
  await win.getByRole("button", { name: "Open the graph" }).click();
  await expect(search(win)).toBeVisible();
}

test(
  "in a Space's graph, closing " +
    "the details keeps the graph " +
    "and Back returns " +
    "to the page, " +
    "with or without an idea chosen",
  async () => {
    const { app, close } = await launch({ before: seeded });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await openSpaceGraph(win);
      // Back with nothing chosen: the page.
      await win.getByTestId("space-title").getByRole("button", { name: "Plants" }).click();
      await expect(win.getByRole("button", { name: "Open the graph" })).toBeVisible();

      await win.getByRole("button", { name: "Open the graph" }).click();
      await win.locator('[data-idea][aria-label="ATP synthase"]').click();
      await expect(win.getByTestId("inspector-title")).toHaveText("ATP synthase");
      // Closing the details: still the graph, nothing chosen.
      await win.getByRole("button", { name: "Close the details" }).click();
      await expect(win.getByTestId("inspector")).toHaveCount(0);
      await expect(search(win)).toBeVisible();
      // Back with an idea chosen: the page.
      await win.locator('[data-idea][aria-label="ATP synthase"]').click();
      await expect(win.getByTestId("inspector-title")).toHaveText("ATP synthase");
      await win.getByTestId("space-title").getByRole("button", { name: "Plants" }).click();
      await expect(win.getByRole("button", { name: "Open the graph" })).toBeVisible();
    } finally {
      await close();
    }
  },
);

test(
  "a Space's graph " +
    "reopened from " +
    "its own page has the camera " +
    "it was last left with, unless " +
    "its picture changed meanwhile",
  async () => {
    const { app, home, close } = await launch({ before: seeded });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await openSpaceGraph(win);
      const left = await zoomOut(win);
      await win.getByTestId("space-title").getByRole("button", { name: "Plants" }).click();
      await win.getByRole("button", { name: "Open the graph" }).click();
      await expect(win.locator("svg[data-graph]")).toHaveAttribute("data-zoom", left);

      // Another device adds an idea: a new picture, fitted afresh rather than seen through the old camera.
      await win.getByTestId("space-title").getByRole("button", { name: "Plants" }).click();
      await seed(
        home,
        async (s) => {
          const plants = (await s.record.read()).spaces.find((e) => e.title === "Plants")!;
          const space = s.record.space(plants.id);
          await space.outline.addIdea((await space.state()).areas[0]!.id as never, {
            title: "Photolysis",
            kind: "concept",
          });
        },
        { ids: 777 },
      );
      // The page's small graph draws the new idea once the Space is read again.
      await win.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(win.locator("[data-idea]")).toHaveCount(5);
      await win.getByRole("button", { name: "Open the graph" }).click();
      await expect(win.locator("[data-idea]")).toHaveCount(5);
      await expect(win.locator('[data-idea][aria-label="Photolysis"]')).toBeInViewport();
      expect(await zoom(win)).not.toBe(left);
    } finally {
      await close();
    }
  },
);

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

test("Home's graph keeps its zoom when the record is read again and its picture has not changed", async () => {
  const { app, home, close } = await launch({ before: seeded });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await win.getByRole("button", { name: "Expand the graph" }).click();
    await expect(search(win)).toBeVisible();
    const left = await zoomOut(win);
    // Another device renames an idea: the same picture, a new read.
    await seed(
      home,
      async (s) => {
        const plants = (await s.record.read()).spaces.find((e) => e.title === "Plants")!;
        const space = s.record.space(plants.id);
        const idea = (await space.state()).areas[0]!.ideas[0]!;
        await space.outline.set(idea.id, { title: "Proton gradient, renamed" });
      },
      { ids: 777 },
    );
    await win.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(win.locator('[data-idea][aria-label="Proton gradient, renamed"]')).toHaveCount(1);
    expect(await zoom(win)).toBe(left);
  } finally {
    await close();
  }
});

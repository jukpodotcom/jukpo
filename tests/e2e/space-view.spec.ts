/**
 * A Space's page is found as it was left: the areas unfolded, the scroll, the full graph, the "Revisits only" switch, each
 * Space's own; folds and the switch survive a restart; a search result that names an idea or area still wins.
 */
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { windowUp } from "../support/ui";

const ideas = (area: string) => Array.from({ length: 6 }, (_, i) => `${area} idea ${i + 1}`);
const areas = (prefix: string) => Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${prefix} area ${i + 1}`, ideas(`${prefix}${i + 1}`)]));

const open = (win: Page, space: string) => win.locator(`aside [data-space="${space}"]`).first().click();
const toggle = (win: Page, area: string) => win.getByRole("button", { name: `the ideas of ${area}` });
const scroller = (win: Page) => win.locator("[data-area]").first().evaluateHandle((el) => el.closest(".overflow-y-auto")!);
const scrollTop = async (win: Page) => (await scroller(win)).evaluate((el) => el.scrollTop);

test("a Space is found as it was left, each Space on its own, and the folds survive a restart", async () => {
  const launched = await launch({
    before: async (home) => {
      await seed(home, async (s) => {
        await s.space("Alpha", areas("A"), Date.now() - 3600_000);
        await s.space("Beta", areas("B"), Date.now());
      });
    },
  });
  let win = await launched.app.firstWindow();
  try {
    await windowUp(win);
    await open(win, "Alpha");
    await expect(win.getByTestId("space-title")).toHaveText("Alpha");
    for (const n of [1, 2, 3, 4, 5]) if ((await toggle(win, `A area ${n}`).getAttribute("aria-expanded")) === "false") await toggle(win, `A area ${n}`).click();
    await expect(toggle(win, "A area 5")).toHaveAttribute("aria-expanded", "true");
    await win.getByRole("switch", { name: "Revisits only" }).click();
    await (await scroller(win)).evaluate((el) => (el.scrollTop = 400));
    await expect.poll(() => scrollTop(win)).toBe(400);

    await win.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(win.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
    await open(win, "Beta");
    await expect(win.getByTestId("space-title")).toHaveText("Beta");
    // Beta has nothing of Alpha's.
    await expect(toggle(win, "B area 5")).toHaveAttribute("aria-expanded", "false");
    await expect(win.getByRole("switch", { name: "Revisits only" })).not.toBeChecked();
    expect(await scrollTop(win)).toBe(0);
    await toggle(win, "B area 2").click();

    await open(win, "Alpha");
    await expect(win.getByTestId("space-title")).toHaveText("Alpha");
    await expect(toggle(win, "A area 5")).toHaveAttribute("aria-expanded", "true");
    await expect(win.getByRole("switch", { name: "Revisits only" })).toBeChecked();
    await expect.poll(() => scrollTop(win)).toBe(400);

    // A restart keeps the folds and the switch (not the scroll). It reopens where the learner left off, Alpha's page; Home
    // is drawn only until that lands, so the window is waited for on the page it lands on, not on Home.
    win = await (await launched.reopen()).firstWindow();
    await expect(win.getByTestId("space-title")).toHaveText("Alpha");
    await open(win, "Alpha");
    await expect(toggle(win, "A area 5")).toHaveAttribute("aria-expanded", "true");
    await expect(win.getByRole("switch", { name: "Revisits only" })).toBeChecked();
    expect(await scrollTop(win)).toBe(0);
    await open(win, "Beta");
    await expect(toggle(win, "B area 2")).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(win, "B area 5")).toHaveAttribute("aria-expanded", "false");

    // A search result that names an idea in a folded area unfolds it, whatever was remembered.
    await toggle(win, "B area 2").click();
    await expect(toggle(win, "B area 2")).toHaveAttribute("aria-expanded", "false");
    await win.keyboard.press("ControlOrMeta+k");
    await win.getByRole("combobox", { name: "Search Spaces, areas and ideas" }).fill("B2 idea 3");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("selected-idea")).toContainText("B2 idea 3");
    await expect(toggle(win, "B area 2")).toHaveAttribute("aria-expanded", "true");
  } finally {
    await launched.close();
  }
});

test("the full graph is found open, with its idea chosen, after another Space", async () => {
  const launched = await launch({
    before: async (home) => {
      await seed(home, async (s) => {
        await s.space("Alpha", { Stars: ["Fusion", "Nebula"] }, Date.now() - 3600_000);
        await s.space("Beta", { Cells: ["Mitochondria"] }, Date.now());
      });
    },
  });
  const win = await launched.app.firstWindow();
  try {
    await windowUp(win);
    await open(win, "Alpha");
    await win.getByRole("button", { name: "Open the graph" }).click();
    await win.getByRole("textbox", { name: "Search the graph" }).fill("neb");
    await win.getByRole("textbox", { name: "Search the graph" }).press("Enter");
    await expect(win.getByTestId("inspector-title")).toHaveText("Nebula");
    await win.getByRole("button", { name: "Zoom in" }).click();
    const zoom = await win.locator("[data-zoom]").first().getAttribute("data-zoom");
    await open(win, "Beta");
    await expect(win.getByTestId("space-title")).toHaveText("Beta");
    await expect(win.getByRole("button", { name: "Open the graph" })).toBeVisible();
    await open(win, "Alpha");
    await expect(win.getByTestId("inspector-title")).toHaveText("Nebula");
    await expect(win.locator("[data-zoom]").first()).toHaveAttribute("data-zoom", zoom!);
  } finally {
    await launched.close();
  }
});

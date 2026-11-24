/**
 * Jukpo opens where the learner left it: the window's size, the page (a Space's graph, an idea's card, Settings' Model section), an unanswered
 * question again with its unsent words, the sidebar as it was; and a page whose idea has gone opens on its Space.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { bare, DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { windowUp } from "../support/ui";

const card = (win: Page) => win.getByTestId("lesson-card");

test("an idea left on its second card opens on that card after a restart, and again after another", async () => {
  const launched = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    let win = await launched.app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await win.getByText("Right 1", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(card(win)).toContainText("Card two");
    win = await (await launched.reopen()).firstWindow();
    win.setDefaultTimeout(5000);
    await expect(card(win)).toContainText("Card two");
    await expect(win.getByRole("navigation", { name: "Where this is" })).toContainText("Ring");
    // One restart later it is still the same card: coming back changes nothing in the learner's record.
    win = await (await launched.reopen()).firstWindow();
    await expect(card(win)).toContainText("Card two");
  } finally {
    await launched.close();
  }
});

test("an unanswered question comes back as the same question, with what was typed in it", async () => {
  const typed = (kp: string, n: number) => ({ keyPoints: [kp], type: "apply" as const, form: "typed" as const, taughtBy: { sentence: "Taught." }, prompt: `Explain the ring (${n}).`, reference: "Only nearby keys move." });
  const launched = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY, questions: (kp) => [typed(kp, 1), typed(kp, 2), typed(kp, 3), typed(kp, 4)] as never })) });
  try {
    let win = await launched.app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Practice", exact: true }).click();
    const box = win.getByRole("textbox", { name: "Your answer" });
    await box.fill("Only the nearby keys");
    const prompt = await win.getByText(/^Explain the ring \(\d\)\.$/).first().textContent();
    win = await (await launched.reopen()).firstWindow();
    win.setDefaultTimeout(5000);
    await expect(win.getByText(prompt!, { exact: true }).first()).toBeVisible();
    await expect(win.getByRole("textbox", { name: "Your answer" })).toHaveValue("Only the nearby keys");
  } finally {
    await launched.close();
  }
});

test("a Space's graph and Settings' Model section are found open after a restart", async () => {
  const launched = await launch({ before: (home) => seed(home, async (s) => void (await s.space("Alpha", { Stars: ["Fusion", "Nebula"] }, Date.now() - 3600_000))) });
  try {
    let win = await launched.app.firstWindow();
    await windowUp(win);
    await win.locator('aside [data-space="Alpha"]').first().click();
    await win.getByRole("button", { name: "Open the graph" }).click();
    await expect(win.getByRole("textbox", { name: "Search the graph" })).toBeVisible();
    win = await (await launched.reopen()).firstWindow();
    await expect(win.getByTestId("space-title")).toHaveText("Alpha");
    await expect(win.getByRole("textbox", { name: "Search the graph" })).toBeVisible();

    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const rail = win.getByRole("navigation", { name: "Settings sections" });
    await rail.getByRole("button", { name: "Model" }).click();
    await expect(rail.getByRole("button", { name: "Model" })).toHaveAttribute("aria-current", "page");
    win = await (await launched.reopen()).firstWindow();
    await expect(win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Model" })).toHaveAttribute("aria-current", "page");
  } finally {
    await launched.close();
  }
});

test("an idea that is gone when the app starts opens on its Space, not on an error", async () => {
  const launched = await launch({ before: (home) => seed(home, (s) => bare(s)) });
  try {
    let win = await launched.app.firstWindow();
    win.setDefaultTimeout(5000);
    await windowUp(win);
    await win.locator('[data-recent="Hashing"]').click();
    await win.locator("[data-area]").first().waitFor();
    const toggle = win.getByRole("button", { name: "Show the ideas of Partitioning" });
    if (await toggle.isVisible()) await toggle.click();
    await win.getByRole("button", { name: "Arcs", exact: true }).click();
    await expect(win.getByTestId("idea-head")).toBeVisible();
    // The idea is gone when the app next starts (deleted, split or merged on another device): what was kept names an idea the Space no longer has.
    const kept = join(launched.home, "where.json");
    win = await (await launched.reopen(async () => {
      const where = JSON.parse(await readFile(kept, "utf8")) as { route: { idea: string } };
      expect(where.route.idea).toMatch(/^i_/);
      where.route.idea = "i_0000000000zz";
      await writeFile(kept, JSON.stringify(where));
    })).firstWindow();
    win.setDefaultTimeout(5000);
    await expect(win.getByTestId("space-title")).toHaveText("Hashing");
    await expect(win.getByTestId("idea-head")).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

test("the window's size and the sidebar's collapsed rail are found as they were left", async () => {
  const launched = await launch({});
  try {
    let win = await launched.app.firstWindow();
    await windowUp(win);
    await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1100, 700));
    await win.getByRole("button", { name: "Collapse the sidebar" }).click();
    await expect(win.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
    // The size settles before it is kept.
    await expect.poll(() => launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize())).toEqual([1100, 700]);
    win = await (await launched.reopen()).firstWindow();
    await windowUp(win);
    expect(await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize())).toEqual([1100, 700]);
    await expect(win.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
  } finally {
    await launched.close();
  }
});

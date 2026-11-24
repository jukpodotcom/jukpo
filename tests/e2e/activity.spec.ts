/** The activity grid fills its column at every content width, text size and window width, on Home and on a Space, with each weekday name level with its row. */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { shot } from "../support/ui";

const box = async (l: Locator) => (await l.boundingBox())!;

async function choose(win: Page, group: "Text size" | "Content width", option: string) {
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Appearance" }).click();
  await win.getByRole("radiogroup", { name: group }).getByRole("radio", { name: option }).click();
}

/** The grid reaches both edges of the column the card above it spans, and every weekday name sits within its row of cells. */
async function fills(win: Page, card: Locator, where: string) {
  const grid = win.getByTestId("activity");
  await expect(grid).toBeVisible();
  const cells = grid.locator("[data-day]");
  // The page may still be settling (a scrollbar appearing as Home's cards load): measure the column and the grid together, until they agree.
  const edges = async () => {
    const [column, g, last] = [await box(card), await box(grid), await box(cells.last())];
    return { left: Math.abs(g.x - column.x), right: Math.abs(last.x + last.width - (column.x + column.width)) };
  };
  await expect.poll(async () => (await edges()).left, { message: `${where}: left edge` }).toBeLessThanOrEqual(1);
  await expect.poll(async () => (await edges()).right, { message: `${where}: right edge` }).toBeLessThanOrEqual(1);
  const last = await box(cells.last());
  expect(Math.abs(last.width - last.height), `${where}: square cells`).toBeLessThanOrEqual(0.5);
  for (const [row, name] of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].entries()) {
    const label = await box(grid.getByText(name, { exact: true }));
    const cell = await box(cells.nth(row));
    const middle = label.y + label.height / 2;
    expect(middle, `${where}: ${name} level with its row`).toBeGreaterThanOrEqual(cell.y - 0.5);
    expect(middle, `${where}: ${name} level with its row`).toBeLessThanOrEqual(cell.y + cell.height + 0.5);
  }
  expect(await win.evaluate(() => document.querySelector("main")!.scrollWidth <= document.querySelector("main")!.clientWidth), `${where}: no sideways scroll`).toBe(true);
}

test("the activity grid fills its column at every content width, text size and window width", async () => {
  // 27 combinations on two pages: about 12 s on an idle machine, so the default 30 s is too tight under load.
  test.setTimeout(120_000);
  const { app, close } = await launch({
    before: (home) =>
      seed(home, async (s) => {
        const id = await s.space("Optics", { Light: ["Refraction", "Reflection"] }, Date.parse("2026-10-01T10:00:00Z"));
        for (const day of [3, 9, 17, 25]) await s.answer(id, Date.parse(`2026-10-${String(day).padStart(2, "0")}T10:00:00Z`));
      }),
  });
  try {
    const win = await app.firstWindow();
    for (const width of ["Narrow", "Default", "Wide"]) {
      for (const size of ["Small", "Default", "Large"]) {
        await choose(win, "Content width", width);
        await choose(win, "Text size", size);
        for (const viewport of [1000, 1440, 1920]) {
          await win.setViewportSize({ width: viewport, height: 900 });
          const where = `${width} width, ${size} text, ${viewport} px window`;
          await win.getByRole("button", { name: "Home", exact: true }).click();
          await fills(win, win.getByRole("region", { name: "Spaces" }), `Home, ${where}`);
          await win.locator('aside [data-space="Optics"]').click();
          // This is about the page's own column: the notes panel, which takes room from it, is put away.
          if ((await win.getByTestId("notes-panel").count()) > 0) await win.getByRole("button", { name: "Close the notes" }).click();
          await fills(win, win.getByRole("list", { name: "Areas" }), `Space, ${where}`);
          if (viewport === 1440 && size === "Default") await shot(win, `activity-${width.toLowerCase()}`);
        }
      }
    }
  } finally {
    await close();
  }
});

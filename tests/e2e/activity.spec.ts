/**
 * The activity grid fills its column at every content width, text size and window width, on Home and on a Space, with
 * each weekday name level with its row.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { shot } from "../support/ui";

async function choose(win: Page, group: "Text size" | "Content width", option: string) {
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Appearance" }).click();
  await win.getByRole("radiogroup", { name: group }).getByRole("radio", { name: option }).click();
}

/**
 * What keeps the grid from filling the column the card above it spans: an edge off the column's, cells that are not
 * square, a weekday name beside its row of cells, a page that scrolls sideways. Nothing when it fits. Measured in the
 * window in one
 * go: one round trip per look, which a loaded machine can afford at every one of the many sizes.
 */
const misfits = (card: Locator) =>
  card.evaluate((column) => {
    const grid = document.querySelector('[data-testid="activity"]');
    const cells = grid ? [...grid.querySelectorAll("[data-day]")].map((c) => c.getBoundingClientRect()) : [];
    if (!grid || cells.length === 0) return ["no grid"];
    const edges = column.getBoundingClientRect();
    const last = cells[cells.length - 1]!;
    const out: string[] = [];
    if (Math.abs(grid.getBoundingClientRect().left - edges.left) > 1) out.push("left edge");
    if (Math.abs(last.right - edges.right) > 1) out.push("right edge");
    if (Math.abs(last.width - last.height) > 0.5) out.push("square cells");
    ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach((name, row) => {
      const label = [...grid.children].find((el) => el.textContent === name)!.getBoundingClientRect();
      const middle = label.top + label.height / 2;
      if (middle < cells[row]!.top - 0.5 || middle > cells[row]!.bottom + 0.5) out.push(`${name} level with its row`);
    });
    const main = document.querySelector("main")!;
    if (main.scrollWidth > main.clientWidth) out.push("no sideways scroll");
    return out;
  });

// One test per content width, so the three run side by side and each has the time its nine sizes take on a loaded
// machine.
for (const width of ["Narrow", "Default", "Wide"]) {
  test(
    `the activity grid ` +
      `fills its column ` +
      `at the ${width.toLowerCase()} ` +
      `content width, at every ` +
      `text size and window width`,
    async () => {
      const { app, close } = await launch({
        before: (home) =>
          seed(home, async (s) => {
            const id = await s.space(
              "Optics",
              { Light: ["Refraction", "Reflection"] },
              Date.parse("2026-10-01T10:00:00Z"),
            );
            for (const day of [3, 9, 17, 25])
              await s.answer(id, Date.parse(`2026-10-${String(day).padStart(2, "0")}T10:00:00Z`));
          }),
      });
      try {
        const win = await app.firstWindow();
        await choose(win, "Content width", width);
        for (const size of ["Small", "Default", "Large"]) {
          await choose(win, "Text size", size);
          for (const viewport of [1000, 1440, 1920]) {
            await win.setViewportSize({ width: viewport, height: 900 });
            const where = `${width} width, ${size} text, ${viewport} px window`;
            await win.getByRole("button", { name: "Home", exact: true }).click();
            // The page may still be settling (a scrollbar appearing as Home's cards load): look until it has.
            await expect
              .poll(() => misfits(win.getByRole("region", { name: "Spaces" })), { message: `Home, ${where}` })
              .toEqual([]);
            await win.locator('aside [data-space="Optics"]').click();
            // This is about the page's own column: the notes panel, which takes room from it, is put away.
            if ((await win.getByTestId("notes-panel").count()) > 0)
              await win.getByRole("button", { name: "Close the notes" }).click();
            await expect
              .poll(() => misfits(win.getByRole("list", { name: "Areas" })), { message: `Space, ${where}` })
              .toEqual([]);
            if (viewport === 1440 && size === "Default") await shot(win, `activity-${width.toLowerCase()}`);
          }
        }
      } finally {
        await close();
      }
    },
  );
}

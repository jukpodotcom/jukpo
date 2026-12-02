/**
 * A Space's colour is a hue: chosen on the ring in Icon and colour (with the keyboard too), and seen at once in the
 * sidebar's dot, the tile and the graph; a colour an earlier version stored is read as its nearest hue.
 */
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { space } from "../support/ui";

test("a hue is chosen on the ring with the keyboard and seen in the sidebar dot, the tile and the graph", async () => {
  const { app, close } = await launch({
    before: (h) => seed(h, async (s) => void (await s.space("Optics", { Light: ["Lenses", "Mirrors"] }))),
  });
  try {
    const win = await app.firstWindow();
    await expect(space(win, "Optics")).toBeVisible();
    await space(win, "Optics").getByRole("button").first().click();
    await win.getByRole("button", { name: "Icon and colour" }).first().click();
    const ring = win.getByRole("radiogroup", { name: "Hue" });
    await expect(ring.getByRole("radio")).toHaveCount(36);
    // The ring is one tab stop (the chosen hue; a Space nobody coloured has one fixed by its id); the arrows move round
    // it and Space chooses.
    const stops = await ring
      .getByRole("radio")
      .evaluateAll((els) =>
        els.filter((e) => e.getAttribute("tabindex") === "0").map((e) => e.getAttribute("aria-label")),
      );
    expect(stops).toHaveLength(1);
    await ring.getByRole("radio", { name: stops[0]! }).focus();
    await win.keyboard.press("Home");
    await expect(ring.getByRole("radio", { name: "Hue 0°" })).toBeFocused();
    for (let i = 0; i < 15; i++) await win.keyboard.press("ArrowRight");
    await expect(ring.getByRole("radio", { name: "Hue 150°" })).toBeFocused();
    await win.keyboard.press("Space");
    await expect(ring.getByRole("radio", { name: "Hue 150°" })).toHaveAttribute("aria-checked", "true");
    await win.keyboard.press("Escape");

    const dot = win.locator('aside [data-space="Optics"] [data-tile]');
    await expect(dot).toHaveAttribute("data-colour", "hue:150");
    expect(await dot.evaluate((el) => (el as HTMLElement).style.background)).toContain("150");
    await expect(win.locator("header [data-tile]")).toHaveAttribute("data-colour", "hue:150");
    // The graph's marks are in it: the banner's ideas are filled with the hue.
    await expect(win.locator('svg[aria-label^="Graph of"] circle[fill*=" 150)"]').first()).toBeVisible();
  } finally {
    await close();
  }
});

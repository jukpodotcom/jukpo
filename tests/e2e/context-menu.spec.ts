/** The right-click menu: it opens over selected text and over a field, and never over the app's own menus. */
import { expect, test } from "@playwright/test";
import { launch } from "./launch";
import { newSpace, space } from "./ui";

test("right-click opens the text menu over a selection, not over the sidebar's own menu", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
    // Count the native menus the main process opens (the menu itself is drawn by the system, out of the page's reach).
    await app.evaluate(({ Menu }) => {
      const g = globalThis as unknown as { popped: string[][] };
      g.popped = [];
      const popup = Menu.prototype.popup;
      Menu.prototype.popup = function (this: Electron.Menu, ...args: Parameters<Electron.Menu["popup"]>) {
        g.popped.push(this.items.map((i) => i.role ?? i.type));
        return popup.apply(this, args);
      };
    });
    const popped = () => app.evaluate(() => (globalThis as unknown as { popped: string[][] }).popped);

    // Nothing selected, nothing to offer.
    await win.getByRole("heading", { name: "Home" }).click({ button: "right" });
    expect(await popped()).toEqual([]);

    // Selected text: Copy only.
    await win.getByRole("heading", { name: "Home" }).evaluate((el) => getSelection()?.selectAllChildren(el));
    await win.getByRole("heading", { name: "Home" }).click({ button: "right" });
    await expect.poll(popped).toEqual([["copy"]]);
    await win.keyboard.press("Escape");

    // The sidebar's own menu: the page's, and the native one does not also open.
    await newSpace(win, "Chemistry");
    await space(win, "Chemistry").evaluate((el) => getSelection()?.selectAllChildren(el));
    await space(win, "Chemistry").click({ button: "right" });
    await expect(win.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    expect(await popped()).toEqual([["copy"]]);
  } finally {
    await close();
  }
});

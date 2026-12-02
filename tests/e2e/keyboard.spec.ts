/**
 * The same paths with the keyboard only: nothing here clicks. (A field or button is focused to start where a Tab walk
 * would have arrived.)
 */
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { expectRows, patiently, shot, windowUp } from "../support/ui";

test("keyboard only: make, rename, move and archive a Space, delete a folder, and turn a Settings switch", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    const key = (k: string) => win.keyboard.press(k);
    /**
     * Opens a "…" menu from the keyboard and walks to `item` with the arrows, waiting for the focus at each step (a key
     * sent before the menu has moved the focus is lost).
     */
    const menuTo = async (button: string, item: string, steps: string[]) => {
      await win.getByRole("button", { name: button }).focus();
      await key("Enter");
      for (const next of steps) {
        await expect(win.getByRole("menuitem", { name: next })).toBeFocused();
        await key("ArrowDown");
      }
      await expect(win.getByRole("menuitem", { name: item })).toBeFocused();
      await key("Enter");
    };

    // A Space: the + menu, New space, a name.
    await win.getByRole("button", { name: "New space or folder" }).focus();
    await key("Enter");
    await expect(win.getByRole("menuitem", { name: "New space" })).toBeFocused();
    await key("Enter");
    // The page opens on "What do you want to learn?"; typing the words and Enter sketches the Space and saves it, and
    // the page lands on it.
    await expect(win.getByRole("textbox", { name: "What do you want to learn?" })).toBeFocused();
    await win.keyboard.type("Chemistry");
    await key("Enter");
    await expectRows(win, ["Chemistry"]);

    // Rename it from its "…" menu, which is shown because the row has the focus.
    await win.getByRole("button", { name: "More for Chemistry" }).focus();
    await expect(win.getByRole("button", { name: "More for Chemistry" })).toHaveCSS("opacity", "1");
    await menuTo("More for Chemistry", "Rename", []);
    await expect(win.getByRole("textbox", { name: "Space name" })).toBeFocused();
    await win.getByRole("textbox", { name: "Space name" }).fill("Organic");
    await key("Enter");
    await expectRows(win, ["Organic"]);

    // The menu key (or Shift+F10) on the row's button opens the same menu as a right click.
    // (a Mac has no menu key, and its Shift+F10 opens nothing, so there the menu is not tried)
    if (process.platform !== "darwin") {
      await win.getByRole("button", { name: "Organic", exact: true }).focus();
      await key("Shift+F10");
      await expect(win.getByRole("menuitem", { name: "Rename" })).toBeVisible();
      await expect(win.getByRole("menuitem", { name: "Archive" })).toBeVisible();
      await key("Escape");
      await expect(win.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);
    }

    // Move to… a new folder named in the picker; the focus comes back to the Space.
    await menuTo("More for Organic", "Move to…", ["Rename", "Icon and colour"]);
    await expect(win.getByRole("textbox", { name: "Search folders" })).toBeFocused();
    await expect(win.getByText("No folders yet. Type a name to make one.")).toBeVisible();
    await shot(win, "shell-move-to-empty");
    await win.keyboard.type("Science");
    await key("Enter");
    await expectRows(win, ["[Science]", "  Organic"]);
    await expect(win.getByRole("button", { name: "Organic", exact: true })).toBeFocused();

    // Escape closes Move to… without moving anything, and so does Done.
    await menuTo("More for Organic", "Move to…", ["Rename", "Icon and colour"]);
    await expect(win.getByRole("dialog")).toBeVisible();
    await key("Escape");
    await expect(win.getByRole("dialog")).toHaveCount(0);
    await expectRows(win, ["[Science]", "  Organic"]);

    // A folder with a Space asks first: Cancel has the focus, Escape cancels and gives the focus back; Delete is
    // Shift+Tab away.
    await menuTo("More for Science", "Delete", ["Rename"]);
    await expect(win.getByRole("alertdialog", { name: "Delete Science" })).toContainText("Its Space stays.");
    await expect(win.getByRole("button", { name: "Cancel" })).toBeFocused();
    await key("Escape");
    await expect(win.getByRole("alertdialog")).toHaveCount(0);
    await expect(win.getByRole("button", { name: "Close Science" })).toBeFocused();
    await key("Enter"); // folds it: the button is a button
    await expectRows(win, ["[Science]"]);
    await key("Enter");
    await expectRows(win, ["[Science]", "  Organic"]);
    await menuTo("More for Science", "Delete", ["Rename"]);
    await expect(win.getByRole("button", { name: "Cancel" })).toBeFocused();
    await key("Shift+Tab");
    await expect(win.getByRole("alertdialog").getByRole("button", { name: "Delete" })).toBeFocused();
    await key("Enter");
    await expectRows(win, ["Organic"]);

    // A Space is archived at once, with Undo: Ctrl+Z brings it back, and archiving again leaves it gone.
    await menuTo("More for Organic", "Archive", ["Rename", "Icon and colour", "Move to…"]);
    await expectRows(win, []);
    await expect(win.getByTestId("undo-toast")).toBeVisible();
    await key("ControlOrMeta+z");
    await expectRows(win, ["Organic"]);
    await menuTo("More for Organic", "Archive", ["Rename", "Icon and colour", "Move to…"]);
    await expectRows(win, []);

    // Collapse and return, with the focus following the button.
    await win.getByRole("button", { name: "Collapse the sidebar" }).focus();
    await key("Enter");
    await expect(win.getByRole("button", { name: "Show the sidebar" })).toBeFocused();
    await key("Enter");
    await expect(win.getByRole("button", { name: "Collapse the sidebar" })).toBeFocused();

    // Settings: a switch turns with Space.
    await win.getByRole("button", { name: "Settings", exact: true }).focus();
    await key("Enter");
    const motion = win.getByRole("switch", { name: "Reduce motion" });
    await motion.focus();
    await expect(motion).toHaveAttribute("aria-checked", "false");
    await key("Space");
    await expect(motion).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => win.evaluate(() => document.documentElement.dataset["motion"])).toBe("reduced");
    await shot(win, "shell-keyboard-settings");
  } finally {
    await close();
  }
});

/**
 * Seven Spaces, each with seven areas of seven ideas, all with "Item" in their names: more results than the palette's
 * list can show at once.
 */
const many = async (home: string) =>
  seed(home, async (s) => {
    for (let n = 1; n <= 7; n++) {
      const areas = Object.fromEntries(
        Array.from({ length: 7 }, (_, a) => [
          `Item area ${n}.${a + 1}`,
          Array.from({ length: 7 }, (_, i) => `Item idea ${n}.${a + 1}.${i + 1}`),
        ]),
      );
      await s.space(`Item space ${n}`, areas, Date.parse("2026-01-01T00:00:00Z") + n * 3600_000);
    }
  });

test(
  "the search palette " +
    "is a combobox " +
    "over its results: the active " +
    "option is named by the field, " +
    "and the arrows keep it in view",
  async () => {
    const { app, close } = await launch({ before: many });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await win.keyboard.press("ControlOrMeta+k");
      const field = win.getByRole("combobox", { name: "Search Spaces, areas and ideas" });
      const list = win.getByRole("listbox", { name: "Results" });
      await expect(field).toBeFocused();
      // The palette searches what the window has read of the record, and 343 ideas take a loaded machine a few seconds
      // to read after the window is up: until then it has nothing to list.
      await expect(field).toHaveAttribute("aria-expanded", "true", { timeout: patiently(10_000) });
      await expect(field).toHaveAttribute("aria-controls", (await list.getAttribute("id")) ?? "none");
      const options = list.getByRole("option");
      await expect(options).toHaveCount(18);
      // The first option is the active one, and the field says so.
      const idOf = async (i: number) => (await options.nth(i).getAttribute("id")) ?? "none";
      await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
      await expect(field).toHaveAttribute("aria-activedescendant", await idOf(0));
      await win.keyboard.press("ArrowDown");
      await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
      await expect(field).toHaveAttribute("aria-activedescendant", await idOf(1));

      // Up from the first wraps to the last, which is far below the list's first screen: it is scrolled into view.
      await win.keyboard.press("ArrowUp");
      await win.keyboard.press("ArrowUp");
      await expect(options.nth(17)).toHaveAttribute("aria-selected", "true");
      await expect(field).toHaveAttribute("aria-activedescendant", await idOf(17));
      await expect
        .poll(async () => {
          const [inner, outer] = await Promise.all([options.nth(17).boundingBox(), list.boundingBox()]);
          return (
            inner !== null && outer !== null && inner.y >= outer.y && inner.y + inner.height <= outer.y + outer.height
          );
        })
        .toBe(true);
      // And back to the top: the first is in view again.
      await win.keyboard.press("ArrowDown");
      await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
      await expect
        .poll(async () => {
          const [inner, outer] = await Promise.all([options.nth(0).boundingBox(), list.boundingBox()]);
          return (
            inner !== null && outer !== null && inner.y >= outer.y && inner.y + inner.height <= outer.y + outer.height
          );
        })
        .toBe(true);
      await shot(win, "search-combobox");

      // A list that moves under a resting pointer (it opens, grows or scrolls) makes no choice: Chromium tells that as
      // a move of zero. A pointer that really moves does choose.
      await options.nth(3).dispatchEvent("mousemove", { movementX: 0, movementY: 0, bubbles: true });
      await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
      await options.nth(3).dispatchEvent("mousemove", { movementX: 2, movementY: 1, bubbles: true });
      await expect(options.nth(3)).toHaveAttribute("aria-selected", "true");
    } finally {
      await close();
    }
  },
);

test(
  "the icon grid keeps one tab " +
    "stop when it is scrolled " +
    "away from the active icon " +
    "and when a search narrows it",
  async () => {
    const { app, close } = await launch({ before: many });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await win.getByRole("button", { name: "More for Item space 1" }).click();
      await win.getByRole("menuitem", { name: "Icon and colour" }).click();
      const style = win.getByRole("dialog", { name: "Icon and colour" });
      const grid = style.getByRole("radiogroup", { name: "Icon" });
      const stops = grid.locator('[role="radio"][tabindex="0"]');
      await expect(grid.getByRole("radio").first()).toBeVisible();
      await expect(stops).toHaveCount(1);
      // Scrolled far from the icon that holds the tab stop (the first): a stop is still there.
      await grid.evaluate((el) => {
        el.scrollTop = 20_000;
      });
      await expect(grid.locator('[data-index="12"]')).toHaveCount(0);
      await expect(stops).toHaveCount(1);
      await expect(stops).toHaveAttribute("data-index", "0");
      // A search that leaves a few icons, from that scroll position: still one.
      await style.getByRole("textbox", { name: "Search icons" }).fill("sustainability");
      await expect(grid.getByRole("radio", { name: "Leaf", exact: true })).toBeVisible();
      await expect(stops).toHaveCount(1);
      // And Tab from the search field reaches it.
      await style.getByRole("textbox", { name: "Search icons" }).focus();
      await win.keyboard.press("Tab");
      await expect(grid.locator('[role="radio"]:focus')).toHaveCount(1);
    } finally {
      await close();
    }
  },
);

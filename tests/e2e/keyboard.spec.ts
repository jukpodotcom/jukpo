/** The same paths with the keyboard only: nothing here clicks. (A field or button is focused to start where a Tab walk would have arrived.) */
import { expect, test } from "@playwright/test";
import { launch } from "./launch";
import { expectRows, shot, windowUp } from "./ui";

test("keyboard only: make, rename, move and delete a Space and a folder, and turn a Settings switch", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    const key = (k: string) => win.keyboard.press(k);
    /** Opens a "…" menu from the keyboard and walks to `item` with the arrows, waiting for the focus at each step (a key sent before the menu has moved the focus is lost). */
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
    // The dialog opens on "What do you want to learn?"; with no model the draft button is disabled, so Tab goes to the link to Settings › Model, then the title, and Enter makes the Space.
    await expect(win.getByRole("textbox", { name: "What do you want to learn?" })).toBeFocused();
    await key("Tab");
    await expect(win.getByRole("button", { name: "Open Settings › Model" })).toBeFocused();
    await key("Tab");
    await expect(win.getByRole("textbox", { name: "Space title" })).toBeFocused();
    await win.keyboard.type("Chemistry");
    await key("Enter");
    await expectRows(win, ["Chemistry"]);

    // Rename it from its "…" menu, which is shown because the row has the focus.
    await win.getByRole("button", { name: "More for Chemistry" }).focus();
    await expect(win.getByRole("button", { name: "More for Chemistry" })).toHaveCSS("opacity", "1");
    await menuTo("More for Chemistry", "Rename", []);
    await expect(win.getByRole("textbox", { name: "Space name" })).toBeFocused();
    await win.keyboard.type("Organic");
    await key("Enter");
    await expectRows(win, ["Organic"]);

    // The menu key (or Shift+F10) on the row's button opens the same menu as a right click.
    await win.getByRole("button", { name: "Organic", exact: true }).focus();
    await key("Shift+F10");
    await expect(win.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    await expect(win.getByRole("menuitem", { name: "Delete" })).toBeVisible();
    await key("Escape");
    await expect(win.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);

    // Move to… a new folder named in the picker; the focus comes back to the Space.
    await menuTo("More for Organic", "Move to…", ["Rename", "Icon and colour"]);
    await expect(win.getByRole("textbox", { name: "Search folders" })).toBeFocused();
    await expect(win.getByText("No folders yet. Type a name to make one.")).toBeVisible();
    await shot(win, "shell-move-to-empty");
    await win.keyboard.type("Science");
    await key("Enter");
    await expectRows(win, ["[Science]", "  Organic"]);
    await expect(win.getByRole("button", { name: "Organic", exact: true })).toBeFocused();

    // Escape closes Move to… without moving anything, and so does Cancel.
    await menuTo("More for Organic", "Move to…", ["Rename", "Icon and colour"]);
    await expect(win.getByRole("dialog")).toBeVisible();
    await key("Escape");
    await expect(win.getByRole("dialog")).toHaveCount(0);
    await expectRows(win, ["[Science]", "  Organic"]);

    // A folder with a Space asks first: Cancel has the focus, Escape cancels and gives the focus back; Delete is Shift+Tab away.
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

    // The same for a Space.
    await menuTo("More for Organic", "Delete", ["Rename", "Icon and colour", "Move to…"]);
    await expect(win.getByRole("button", { name: "Cancel" })).toBeFocused();
    await key("Escape");
    await expect(win.getByRole("button", { name: "Organic", exact: true })).toBeFocused();
    await key("Enter"); // opens its page
    await expect(win.getByTestId("space-title")).toHaveText("Organic");
    await menuTo("More for Organic", "Delete", ["Rename", "Icon and colour", "Move to…"]);
    await expect(win.getByRole("button", { name: "Cancel" })).toBeFocused();
    await key("Shift+Tab");
    await expect(win.getByRole("alertdialog").getByRole("button", { name: "Delete" })).toBeFocused();
    await key("Enter");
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

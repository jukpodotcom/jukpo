/**
 * Every path through the sidebar, the window's part: Spaces, folders, Move to…, the sort, the width, search, and
 * another device's Space listed when the window gains the focus. The order, the folders, the picker's rows and search's
 * matches are the core's (src/core/sidebar/*.test.ts, src/core/spaces/search.test.ts,
 * src/core/workspace/workspace.test.ts).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { moveTo, expectRows, folder, newFolder, newSpace, shot, space } from "../support/ui";

const sidebarJson = async (home: string) => JSON.parse(await readFile(join(home, "sidebar.json"), "utf8"));

test(
  "a Space is made, renamed, selected " +
    "and archived in place; Home and " +
    "the Space show where " +
    "you are; another " +
    "device's Space is listed on focus",
  async () => {
    const { app, home, close } = await launch();
    try {
      const win = await app.firstWindow();
      await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
      await shot(win, "shell-home");

      await newSpace(win, "Organic chemistry");
      // The new Space is selected and its title shows.
      await expect(win.getByTestId("space-title")).toHaveText("Organic chemistry");
      await expect(win.getByRole("button", { name: "Organic chemistry", exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await shot(win, "shell-space");

      // Rename from the "…" menu; Escape keeps the old name.
      await win.getByRole("button", { name: "More for Organic chemistry" }).click();
      await win.getByRole("menuitem", { name: "Rename" }).click();
      await win.getByRole("textbox", { name: "Space name" }).fill("Thrown away");
      await win.keyboard.press("Escape");
      await expect(space(win, "Organic chemistry")).toBeVisible();
      // Rename from the right-click menu.
      await space(win, "Organic chemistry").click({ button: "right" });
      await win.getByRole("menuitem", { name: "Rename" }).click();
      await win.getByRole("textbox", { name: "Space name" }).fill("Chemistry");
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("space-title")).toHaveText("Chemistry");

      // The menu offers Icon and colour (its own spec, spaces.spec.ts, covers choosing).
      await win.getByRole("button", { name: "More for Chemistry" }).click();
      await expect(win.getByRole("menuitem", { name: /Icon and colour/ })).not.toHaveAttribute("data-disabled", "");
      await win.keyboard.press("Escape");

      // Home goes Home; a Space goes back to its page.
      await win.getByRole("button", { name: "Home", exact: true }).click();
      await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
      await win.getByRole("button", { name: "Chemistry", exact: true }).click();
      await expect(win.getByTestId("space-title")).toHaveText("Chemistry");

      // Archive takes it away at once and goes Home, with Undo (archive.spec.ts covers the rest); Undo brings it back.
      await win.getByRole("button", { name: "More for Chemistry" }).click();
      await win.getByRole("menuitem", { name: "Archive" }).click();
      await expect(space(win, "Chemistry")).toHaveCount(0);
      await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
      await win.getByTestId("undo-toast").getByRole("button", { name: /Undo/ }).click();
      await expect(space(win, "Chemistry")).toBeVisible();
      await space(win, "Chemistry").click({ button: "right" });
      await win.getByRole("menuitem", { name: "Archive" }).click();
      await expect(space(win, "Chemistry")).toHaveCount(0);

      // The window gaining the focus reads the record again: a Space another device wrote is listed.
      await seed(home, async (s) => void (await s.space("From another device")));
      await win.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(space(win, "From another device")).toBeVisible();
    } finally {
      await close();
    }
  },
);

test(
  "folders: a new one opens " +
    "into rename, numbers itself, " +
    "renames, sorts, folds and " +
    "deletes, leaving its Spaces",
  async () => {
    const { app, home, close } = await launch();
    try {
      const win = await app.firstWindow();
      await newSpace(win, "Biology");
      await newFolder(win); // "New folder"
      await newFolder(win); // "New folder 2"
      await expectRows(win, ["[New folder]", "[New folder 2]", "Biology"]);

      // Rename from the menu.
      await win.getByRole("button", { name: "More for New folder 2" }).click({ force: true });
      await win.getByRole("menuitem", { name: "Rename" }).click();
      await win.getByRole("textbox", { name: "Folder name" }).fill("Science");
      await win.keyboard.press("Enter");
      await expectRows(win, ["[New folder]", "[Science]", "Biology"]);

      // The sort: six options, Name (A to Z) chosen; another is drawn at once and kept in the device folder.
      await win.getByRole("button", { name: "Sort" }).click();
      await expect(win.getByRole("menuitemradio")).toHaveText([
        "Name (A to Z)",
        "Name (Z to A)",
        "Modified time (new to old)",
        "Modified time (old to new)",
        "Created time (new to old)",
        "Created time (old to new)",
      ]);
      await expect(win.getByRole("menuitemradio", { name: "Name (A to Z)" })).toHaveAttribute("aria-checked", "true");
      await shot(win, "shell-sort");
      await win.getByRole("menuitemradio", { name: "Name (Z to A)" }).click();
      await expectRows(win, ["[Science]", "[New folder]", "Biology"]);
      await expect.poll(async () => (await sidebarJson(home)).sort).toBe("name-desc");
      await win.getByRole("button", { name: "Sort" }).click();
      await win.getByRole("menuitemradio", { name: "Name (A to Z)" }).click();
      await expectRows(win, ["[New folder]", "[Science]", "Biology"]);

      // A Space moved in shows under it, and folding hides it.
      await moveTo(win, "Biology", "Science");
      await expectRows(win, ["[New folder]", "[Science]", "  Biology"]);
      await win.getByRole("button", { name: "Close Science" }).click();
      await expectRows(win, ["[New folder]", "[Science]"]);
      await win.getByRole("button", { name: "Open Science" }).click();
      await expectRows(win, ["[New folder]", "[Science]", "  Biology"]);

      // Deleting a folder leaves its Spaces.
      await folder(win, "Science").click({ button: "right" });
      await win.getByRole("menuitem", { name: "Delete" }).click();
      await expect(win.getByRole("alertdialog", { name: "Delete Science" })).toContainText("Its Space stays.");
      await win.getByRole("button", { name: "Cancel" }).click();
      await expectRows(win, ["[New folder]", "[Science]", "  Biology"]);
      await folder(win, "Science").click({ button: "right" });
      await win.getByRole("menuitem", { name: "Delete" }).click();
      await win.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      await expectRows(win, ["[New folder]", "Biology"]);
      // An empty folder goes at once.
      await folder(win, "New folder").click({ button: "right" });
      await win.getByRole("menuitem", { name: "Delete" }).click();
      await expectRows(win, ["Biology"]);
      await shot(win, "shell-folders");
    } finally {
      await close();
    }
  },
);

test(
  "Move to…: a new folder " + "from what was typed, the " + "current folder marked, " + "another folder, and No folder",
  async () => {
    const { app, home, close } = await launch();
    try {
      const win = await app.firstWindow();
      await newSpace(win, "Organic");
      await newFolder(win, "Physics");
      await newFolder(win, "Chemistry");

      // The picker's rows are the core's (folders.test.ts); here, typing a new name and Enter makes the folder and
      // moves in.
      await win.getByRole("button", { name: "More for Organic" }).click();
      await win.getByRole("menuitem", { name: "Move to…" }).click();
      await expect(win.getByRole("option")).toHaveText(["Chemistry", "Physics", "New folder"]);
      await shot(win, "shell-move-to");
      await win.getByRole("textbox", { name: "Search folders" }).fill("Quantum");
      await expect(win.getByRole("option")).toHaveText(["New folder “Quantum”"]);
      await win.keyboard.press("Enter");
      await expectRows(win, ["[Chemistry]", "[Physics]", "[Quantum]", "  Organic"]);
      expect((await sidebarJson(home)).folders.map((f: { title: string }) => f.title)).toContain("Quantum");

      // In a folder: the current one marked; a click on another moves there, and No folder moves out.
      await space(win, "Organic").click({ button: "right" });
      await win.getByRole("menuitem", { name: "Move to…" }).click();
      await expect(win.getByRole("option", { name: "Quantum" }).getByLabel("Current folder")).toBeVisible();
      await win.getByRole("option", { name: "Physics" }).click();
      await expectRows(win, ["[Chemistry]", "[Physics]", "  Organic", "[Quantum]"]);
      await space(win, "Organic").click({ button: "right" });
      await win.getByRole("menuitem", { name: "Move to…" }).click();
      await win.getByRole("option", { name: "No folder" }).click();
      await expectRows(win, ["[Chemistry]", "[Physics]", "[Quantum]", "Organic"]);
    } finally {
      await close();
    }
  },
);

test(
  "Move to… opens at the top " +
    "like search, Done and Escape " +
    "close it, and Ctrl+K does " +
    "not open search over it",
  async () => {
    const { app, close } = await launch();
    try {
      const win = await app.firstWindow();
      await win.setViewportSize({ width: 1000, height: 800 });
      await newSpace(win, "Organic");
      await win.getByRole("button", { name: "More for Organic" }).click();
      await win.getByRole("menuitem", { name: "Move to…" }).click();
      const dialog = win.getByRole("dialog");
      expect((await dialog.boundingBox())!.y).toBeLessThan(150);
      await win.keyboard.press("ControlOrMeta+k");
      await expect(win.getByRole("dialog")).toHaveCount(1);
      await expect(win.getByRole("textbox", { name: "Search folders" })).toBeVisible();
      await win.getByRole("button", { name: "Done" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(win.getByRole("button", { name: "Organic", exact: true })).toBeFocused();
      await expectRows(win, ["Organic"]);
      // Nothing is open, so Ctrl+K opens search.
      await win.keyboard.press("ControlOrMeta+k");
      await expect(win.getByRole("dialog", { name: "Search" })).toBeVisible();
    } finally {
      await close();
    }
  },
);

test("Move to… gives the focus back to the Space that was moved, even when another has the same name", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await newSpace(win, "Twin");
    await newSpace(win, "Twin");
    const second = win.locator('aside [data-space="Twin"]').nth(1);
    const id = await second.getAttribute("data-space-id");
    await second.getByRole("button", { name: /^More for/ }).click();
    await win.getByRole("menuitem", { name: "Move to…" }).click();
    await win.keyboard.type("Pairs");
    await win.keyboard.press("Enter");
    await expectRows(win, ["[Pairs]", "  Twin", "Twin"]);
    await expect(win.locator(`aside [data-space-id="${id}"] button`).first()).toBeFocused();
  } finally {
    await close();
  }
});

test("the sidebar's width is dragged between 180 and 420 and remembered; it collapses and comes back", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    const sidebar = win.getByRole("complementary", { name: "Sidebar" });
    const width = async () => Math.round((await sidebar.boundingBox())!.width);
    expect(await width()).toBe(232);
    const handle = win.getByRole("separator", { name: "Resize the sidebar" });
    /** Drags the handle to `x`, the way a person does: grab it where it is now, move in steps, let go. */
    const dragHandleTo = async (x: number) => {
      const at = (await handle.boundingBox())!;
      await win.mouse.move(at.x + at.width / 2, at.y + 200);
      await win.mouse.down();
      await win.mouse.move(x, at.y + 200, { steps: 6 });
      await win.mouse.up();
    };
    await dragHandleTo(364);
    expect(await width()).toBeGreaterThanOrEqual(360);
    expect(await width()).toBeLessThanOrEqual(366);
    await dragHandleTo(900);
    expect(await width()).toBe(420);
    await dragHandleTo(10);
    expect(await width()).toBe(180);
    await expect.poll(async () => (await sidebarJson(home)).width).toBe(180);
    await handle.focus();
    await win.keyboard.press("ArrowRight");
    expect(await width()).toBe(196);

    await win.getByRole("button", { name: "Collapse the sidebar" }).click();
    await expect(sidebar).toHaveCount(0);
    await win.getByRole("button", { name: "Show the sidebar" }).click();
    await expect(sidebar).toBeVisible();
  } finally {
    await close();
  }
});

test(
  "search: Ctrl+K opens a palette " +
    "of Spaces, Areas and Ideas, each " +
    "with its path, matches bold; " +
    "Enter opens and " +
    "unfolds its folder",
  async () => {
    const { app, close } = await launch({
      before: (h) =>
        seed(h, async (s) => {
          await s.space("Organic chemistry", { Reactions: ["Substitution", "Elimination"], Structure: ["Chirality"] });
          await s.space("Biology", { Cells: ["Organelles"] });
        }),
    });
    try {
      const win = await app.firstWindow();
      await expect(space(win, "Organic chemistry")).toBeVisible();
      await newFolder(win, "Science");
      await moveTo(win, "Organic chemistry", "Science");
      await win.getByRole("button", { name: "Close Science" }).click();
      await expectRows(win, ["[Science]", "Biology"]);

      await win.keyboard.press("ControlOrMeta+k");
      const palette = win.getByRole("dialog", { name: "Search" });
      await expect(palette).toBeVisible();
      expect(Math.round((await palette.boundingBox())!.width)).toBe(720);
      const result = (name: string) => win.getByRole("option").filter({ hasText: name });
      // Groups in order, even for a Space in a closed folder.
      await expect(win.getByRole("group").getByText(/^(Spaces|Areas|Ideas)$/)).toHaveText(["Spaces", "Areas", "Ideas"]);
      await shot(win, "shell-search-empty");

      // The path comes before the name, and is matched: "chem" finds the Space (its name), its areas and ideas (its
      // path).
      await win.getByRole("combobox", { name: /Search Spaces/ }).fill("chem");
      await expect(win.getByRole("option")).toHaveText([
        "Science › Organic chemistry",
        "Science › Organic chemistry › Reactions",
        "Science › Organic chemistry › Structure",
        "Science › Organic chemistry › Reactions › Substitution",
        "Science › Organic chemistry › Reactions › Elimination",
        "Science › Organic chemistry › Structure › Chirality",
      ]);
      // Matched words are bold.
      const bold = await result("Science › Organic chemistry › Reactions")
        .first()
        .evaluate((el) =>
          [...el.querySelectorAll("span")]
            .filter((s) => s.children.length === 0 && Number(getComputedStyle(s).fontWeight) >= 600)
            .map((s) => s.textContent),
        );
      expect(bold).toEqual(["chem"]);
      await shot(win, "shell-search");

      // Up and Down wrap; Enter opens the idea's Space and unfolds the folder.
      await expect(win.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
      await win.keyboard.press("ArrowUp");
      await expect(win.getByRole("option").last()).toHaveAttribute("aria-selected", "true");
      await win.keyboard.press("ArrowDown");
      await expect(win.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
      await win.keyboard.press("Enter");
      await expect(palette).toHaveCount(0);
      await expect(win.getByTestId("space-title")).toHaveText("Organic chemistry");
      await expectRows(win, ["[Science]", "  Organic chemistry", "Biology"]);

      // The sidebar's button opens it too; Escape closes it; nothing matching says so.
      await win.getByRole("button", { name: "Search", exact: true }).click();
      await win.getByRole("combobox", { name: /Search Spaces/ }).fill("zzzz");
      await expect(win.getByText("No results")).toBeVisible();
      await win.keyboard.press("Escape");
      await expect(palette).toHaveCount(0);

      // Clicking a result opens it.
      await win.keyboard.press("ControlOrMeta+k");
      await win.getByRole("combobox", { name: /Search Spaces/ }).fill("organelles");
      await result("Biology › Cells › Organelles").click();
      await expect(win.getByTestId("space-title")).toHaveText("Biology");
    } finally {
      await close();
    }
  },
);

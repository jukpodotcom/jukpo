/** Every path through the sidebar: Spaces, folders, drag and drop, Move to…, the sort, the width, search. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { launch } from "./launch";
import { seed } from "./seed";
import { drag, expectRows, folder, newFolder, newSpace, shot, sidebarRows, space } from "./ui";

const sidebarJson = async (home: string) => JSON.parse(await readFile(join(home, "sidebar.json"), "utf8"));


test("a Space is made, renamed, selected and deleted in place; Home and the Space show where you are", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
    await shot(win, "shell-home");

    await newSpace(win, "Organic chemistry");
    // The new Space is selected and its title shows.
    await expect(win.getByTestId("space-title")).toHaveText("Organic chemistry");
    await expect(win.getByRole("button", { name: "Organic chemistry", exact: true })).toHaveAttribute("aria-current", "page");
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
    // A blank name changes nothing.
    await space(win, "Chemistry").click({ button: "right" });
    await win.getByRole("menuitem", { name: "Rename" }).click();
    await win.getByRole("textbox", { name: "Space name" }).fill("   ");
    await win.keyboard.press("Enter");
    await expect(space(win, "Chemistry")).toBeVisible();

    // The menu offers Icon and colour (its own spec, spaces.spec.ts, covers choosing).
    await win.getByRole("button", { name: "More for Chemistry" }).click();
    await expect(win.getByRole("menuitem", { name: /Icon and colour/ })).not.toHaveAttribute("data-disabled", "");
    await win.keyboard.press("Escape");

    // Home goes Home; a Space goes back to its page.
    await win.getByRole("button", { name: "Home", exact: true }).click();
    await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
    await win.getByRole("button", { name: "Chemistry", exact: true }).click();
    await expect(win.getByTestId("space-title")).toHaveText("Chemistry");

    // Delete asks in place; Cancel keeps it, Delete removes it and goes Home.
    await win.getByRole("button", { name: "More for Chemistry" }).click();
    await win.getByRole("menuitem", { name: "Delete" }).click();
    await expect(win.getByRole("alertdialog", { name: "Delete Chemistry" })).toBeVisible();
    await win.getByRole("button", { name: "Cancel" }).click();
    await expect(space(win, "Chemistry")).toBeVisible();
    await space(win, "Chemistry").click({ button: "right" });
    await win.getByRole("menuitem", { name: "Delete" }).click();
    await win.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(space(win, "Chemistry")).toHaveCount(0);
    await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
  } finally {
    await close();
  }
});

test("folders: a new one opens into rename, numbers itself, folds, renames and deletes, leaving its Spaces", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await newSpace(win, "Biology");
    await newFolder(win); // "New folder"
    await newFolder(win); // "New folder 2"
    await expectRows(win, ["[New folder]", "[New folder 2]", "Biology"]);

    // Rename from the menu; blank keeps the name.
    await win.getByRole("button", { name: "More for New folder 2" }).click({ force: true });
    await win.getByRole("menuitem", { name: "Rename" }).click();
    await win.getByRole("textbox", { name: "Folder name" }).fill("Science");
    await win.keyboard.press("Enter");
    await folder(win, "New folder").click({ button: "right" });
    await win.getByRole("menuitem", { name: "Rename" }).click();
    await win.getByRole("textbox", { name: "Folder name" }).fill("  ");
    await win.keyboard.press("Enter");
    await expectRows(win, ["[New folder]", "[Science]", "Biology"]);

    // A Space moved in shows under it, and folding hides it.
    await drag(win, space(win, "Biology"), folder(win, "Science"));
    await expectRows(win, ["[New folder]", "[Science]", "  Biology"]);
    await win.getByRole("button", { name: "Close Science" }).click();
    await expectRows(win, ["[New folder]", "[Science]"]);
    await win.getByRole("button", { name: "Open Science" }).click();
    await expectRows(win, ["[New folder]", "[Science]", "  Biology"]);
    expect((await sidebarJson(home)).folders.find((f: { title: string }) => f.title === "Science").open).toBe(true);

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
});

test("drag and drop: onto a folder or a Space in it goes in; onto the heading, Home or Move out of folder comes out", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    for (const name of ["Art", "Biology", "Chemistry"]) await newSpace(win, name);
    await newFolder(win, "Humanities");
    await newFolder(win, "Sciences");

    await drag(win, space(win, "Art"), folder(win, "Humanities"));
    await expectRows(win, ["[Humanities]", "  Art", "[Sciences]", "Biology", "Chemistry"]);

    // Onto a Space that is in a folder: into that folder.
    await drag(win, space(win, "Biology"), space(win, "Art"));
    await expectRows(win, ["[Humanities]", "  Art", "  Biology", "[Sciences]", "Chemistry"]);
    // Folder to folder.
    await drag(win, space(win, "Biology"), folder(win, "Sciences"));
    await expectRows(win, ["[Humanities]", "  Art", "[Sciences]", "  Biology", "Chemistry"]);

    // The dashed row is shown only while a Space that is in a folder is being dragged.
    await expect(win.getByText("Move out of folder")).toHaveCount(0);
    const from = (await space(win, "Biology").boundingBox())!;
    await win.mouse.move(from.x + 40, from.y + from.height / 2);
    await win.mouse.down();
    await win.mouse.move(from.x + 60, from.y + from.height / 2 + 30, { steps: 4 });
    await expect(win.getByText("Move out of folder")).toBeVisible();
    await shot(win, "shell-dragging");
    const out = (await win.getByText("Move out of folder").boundingBox())!;
    await win.mouse.move(out.x + out.width / 2, out.y + out.height / 2, { steps: 8 });
    await win.mouse.up();
    await expectRows(win, ["[Humanities]", "  Art", "[Sciences]", "Biology", "Chemistry"]);
    await expect(win.getByText("Move out of folder")).toHaveCount(0);

    // Onto the heading, onto Home, and onto a Space at the top level: out. A Space not in a folder dropped on nothing stays put.
    await drag(win, space(win, "Art"), win.getByText("Spaces", { exact: true }));
    await expectRows(win, ["[Humanities]", "[Sciences]", "Art", "Biology", "Chemistry"]);
    await drag(win, space(win, "Art"), folder(win, "Sciences"));
    await drag(win, space(win, "Art"), win.getByRole("button", { name: "Home", exact: true }));
    await expectRows(win, ["[Humanities]", "[Sciences]", "Art", "Biology", "Chemistry"]);
    await drag(win, space(win, "Biology"), folder(win, "Sciences"));
    await drag(win, space(win, "Biology"), space(win, "Chemistry"));
    await expectRows(win, ["[Humanities]", "[Sciences]", "Art", "Biology", "Chemistry"]);
  } finally {
    await close();
  }
});

test("Move to…: a searchable picker with No folder first, the current folder marked, and a new folder from what was typed", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await newSpace(win, "Organic");
    await newFolder(win, "Physics");
    await newFolder(win, "Chemistry");

    // Not in a folder: no "No folder" row; folders A to Z; a new-folder row last.
    await win.getByRole("button", { name: "More for Organic" }).click();
    await win.getByRole("menuitem", { name: "Move to…" }).click();
    const options = win.getByRole("option");
    await expect(options).toHaveText(["Chemistry", "Physics", "New folder"]);
    await shot(win, "shell-move-to");

    // Typing narrows; a name no folder has is offered as New folder “…”.
    await win.getByRole("textbox", { name: "Search folders" }).fill("phy");
    await expect(options).toHaveText(["Physics", "New folder “phy”"]);
    await win.getByRole("textbox", { name: "Search folders" }).fill("Quantum");
    await expect(options).toHaveText(["New folder “Quantum”"]);
    await win.keyboard.press("Enter");
    await expectRows(win, ["[Chemistry]", "[Physics]", "[Quantum]", "  Organic"]);

    // In a folder: No folder first, the current one marked and not choosable; Down skips it; Enter picks.
    await space(win, "Organic").click({ button: "right" });
    await win.getByRole("menuitem", { name: "Move to…" }).click();
    await expect(options).toHaveText(["No folder", "Chemistry", "Physics", "Quantum", "New folder"]);
    await expect(win.getByRole("option", { name: "Quantum" }).getByLabel("Current folder")).toBeVisible();
    await expect(win.getByRole("option", { name: "Quantum" })).toHaveAttribute("aria-disabled", "true");
    await win.getByRole("option", { name: "Quantum" }).click({ force: true }); // the current folder cannot be picked
    await expect(win.getByRole("dialog")).toBeVisible();
    await win.keyboard.press("ArrowDown");
    await win.keyboard.press("ArrowDown");
    await win.keyboard.press("ArrowDown");
    await win.keyboard.press("ArrowDown");
    await expect(win.getByRole("option", { name: "New folder" })).toHaveAttribute("aria-selected", "true");
    await win.keyboard.press("ArrowUp"); // passes over Quantum, the current folder
    await expect(win.getByRole("option", { name: "Physics" })).toHaveAttribute("aria-selected", "true");
    await win.keyboard.press("Enter");
    await expectRows(win, ["[Chemistry]", "[Physics]", "  Organic", "[Quantum]"]);

    // No folder moves out.
    await space(win, "Organic").click({ button: "right" });
    await win.getByRole("menuitem", { name: "Move to…" }).click();
    await win.getByRole("option", { name: "No folder" }).click();
    await expectRows(win, ["[Chemistry]", "[Physics]", "[Quantum]", "Organic"]);

    // An empty search offers a numbered New folder, which opens into rename.
    await space(win, "Organic").click({ button: "right" });
    await win.getByRole("menuitem", { name: "Move to…" }).click();
    await win.getByRole("option", { name: "New folder", exact: true }).click();
    await expect(win.getByRole("textbox", { name: "Folder name" })).toBeFocused();
    await win.getByRole("textbox", { name: "Folder name" }).fill("Zoology");
    await win.keyboard.press("Enter");
    await expectRows(win, ["[Chemistry]", "[Physics]", "[Quantum]", "[Zoology]", "  Organic"]);
    expect((await sidebarJson(home)).folders.map((f: { title: string }) => f.title)).toContain("Zoology");
  } finally {
    await close();
  }
});

test("Move to… opens at the top like search, Cancel and Escape close it, and Ctrl+K does not open search over it", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await win.setViewportSize({ width: 1000, height: 800 });
    await newSpace(win, "Organic");
    await win.getByRole("button", { name: "More for Organic" }).click();
    await win.getByRole("menuitem", { name: "Move to…" }).click();
    const dialog = win.getByRole("dialog");
    expect((await dialog.boundingBox())!.y).toBeLessThan(150);
    await win.keyboard.press("Control+k");
    await expect(win.getByRole("dialog")).toHaveCount(1);
    await expect(win.getByRole("textbox", { name: "Search folders" })).toBeVisible();
    await win.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(win.getByRole("button", { name: "Organic", exact: true })).toBeFocused();
    await expectRows(win, ["Organic"]);
    // Nothing is open, so Ctrl+K opens search.
    await win.keyboard.press("Control+k");
    await expect(win.getByRole("dialog", { name: "Search" })).toBeVisible();
  } finally {
    await close();
  }
});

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

test("the sort: each of the six options, folders first, and the choice is kept in the device folder", async () => {
  const day = (n: number) => Date.parse("2026-02-01T00:00:00Z") + n * 86_400_000;
  const { app, home, close } = await launch({
    before: (h) =>
      seed(h, async (s) => {
        // Made in this order: Space 10, zebra, Space 2, Étude, apple. Answered: zebra last, Space 2 before it.
        const ids = [await s.space("Space 10", {}, day(1)), await s.space("zebra", { A: ["i"] }, day(2)), await s.space("Space 2", { A: ["i"] }, day(3)), await s.space("Étude", {}, day(4)), await s.space("apple", {}, day(5))];
        await s.answer(ids[2]!, day(20));
        await s.answer(ids[1]!, day(30));
      }),
  });
  try {
    const win = await app.firstWindow();
    await expect(space(win, "apple")).toBeVisible();
    await newFolder(win, "Folder B");
    await newFolder(win, "Folder A");
    const names = async () => sidebarRows(win);
    const choose = async (label: string) => {
      await win.getByRole("button", { name: "Sort" }).click();
      await win.getByRole("menuitemradio", { name: label }).click();
    };

    // The menu: six options in order, Name (A to Z) chosen.
    await win.getByRole("button", { name: "Sort" }).click();
    await expect(win.getByRole("menuitemradio")).toHaveText(["Name (A to Z)", "Name (Z to A)", "Modified time (new to old)", "Modified time (old to new)", "Created time (new to old)", "Created time (old to new)"]);
    await expect(win.getByRole("menuitemradio", { name: "Name (A to Z)" })).toHaveAttribute("aria-checked", "true");
    await shot(win, "shell-sort");
    await win.keyboard.press("Escape");

    // Names compare without case or accents, numbers by value; folders A to Z first.
    expect(await names()).toEqual(["[Folder A]", "[Folder B]", "apple", "Étude", "Space 2", "Space 10", "zebra"]);
    await choose("Name (Z to A)");
    expect(await names()).toEqual(["[Folder B]", "[Folder A]", "zebra", "Space 10", "Space 2", "Étude", "apple"]);
    // Modified: the latest answer, else when it was made.
    await choose("Modified time (new to old)");
    expect(await names()).toEqual(["[Folder A]", "[Folder B]", "zebra", "Space 2", "apple", "Étude", "Space 10"]);
    await choose("Modified time (old to new)");
    expect(await names()).toEqual(["[Folder A]", "[Folder B]", "Space 10", "Étude", "apple", "Space 2", "zebra"]);
    await choose("Created time (new to old)");
    expect(await names()).toEqual(["[Folder A]", "[Folder B]", "apple", "Étude", "Space 2", "zebra", "Space 10"]);
    await choose("Created time (old to new)");
    expect(await names()).toEqual(["[Folder A]", "[Folder B]", "Space 10", "zebra", "Space 2", "Étude", "apple"]);
    expect((await sidebarJson(home)).sort).toBe("created-asc");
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
    expect(await width()).toBe(264);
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

test("search: Ctrl+K opens a palette of Spaces, Areas and Ideas, each with its path, matches bold; Enter opens and unfolds its folder", async () => {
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
    await drag(win, space(win, "Organic chemistry"), folder(win, "Science"));
    await win.getByRole("button", { name: "Close Science" }).click();
    await expectRows(win, ["[Science]", "Biology"]);

    await win.keyboard.press("Control+k");
    const palette = win.getByRole("dialog", { name: "Search" });
    await expect(palette).toBeVisible();
    expect(Math.round((await palette.boundingBox())!.width)).toBe(720);
    const result = (name: string) => win.getByRole("option").filter({ hasText: name });
    // Groups in order, even for a Space in a closed folder.
    await expect(win.getByRole("group").getByText(/^(Spaces|Areas|Ideas)$/)).toHaveText(["Spaces", "Areas", "Ideas"]);
    await shot(win, "shell-search-empty");

    // The path comes before the name, and is matched: "chem" finds the Space (its name), its areas and ideas (its path).
    await win.getByRole("textbox", { name: /Search Spaces/ }).fill("chem");
    await expect(win.getByRole("option")).toHaveText(["Science › Organic chemistry", "Science › Organic chemistry › Reactions", "Science › Organic chemistry › Structure", "Science › Organic chemistry › Reactions › Substitution", "Science › Organic chemistry › Reactions › Elimination", "Science › Organic chemistry › Structure › Chirality"]);
    // Matched words are bold.
    expect(await result("Science › Organic chemistry › Reactions").first().locator(".font-semibold").allTextContents()).toEqual(["chem"]);
    // A name match ranks above a path match: "reac" puts the area before the ideas under it.
    await win.getByRole("textbox", { name: /Search Spaces/ }).fill("subst");
    await expect(win.getByRole("option")).toHaveText(["Science › Organic chemistry › Reactions › Substitution"]);
    await shot(win, "shell-search");
    await win.getByRole("textbox", { name: /Search Spaces/ }).fill("chirality science");
    await expect(win.getByRole("option")).toHaveCount(1);

    // Up and Down wrap; Enter opens the idea's Space and unfolds the folder.
    await win.getByRole("textbox", { name: /Search Spaces/ }).fill("chem");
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
    await win.getByRole("textbox", { name: /Search Spaces/ }).fill("zzzz");
    await expect(win.getByText("Nothing matches.")).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // Clicking a result opens it.
    await win.keyboard.press("Control+k");
    await win.getByRole("textbox", { name: /Search Spaces/ }).fill("organelles");
    await result("Biology › Cells › Organelles").click();
    await expect(win.getByTestId("space-title")).toHaveText("Biology");
  } finally {
    await close();
  }
});

test("a Space that another device wrote is listed when the window is focused again", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await newSpace(win, "Local");
    await seed(home, async (s) => void (await s.space("From another device")));
    await win.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(space(win, "From another device")).toBeVisible();
  } finally {
    await close();
  }
});


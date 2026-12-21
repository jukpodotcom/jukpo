import { chromium, expect, type Page } from "@playwright/test";
import { startMobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const mobileViewport = { width: 390, height: 844 };

async function longPressDrag(
  page: Page,
  source: ReturnType<Page["locator"]>,
  target: ReturnType<Page["locator"]>,
  targetYRatio = 0.5,
): Promise<void> {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  expect(from).not.toBeNull();
  expect(to).not.toBeNull();
  if (from === null || to === null) return;
  const sx = from.x + from.width / 2;
  const sy = from.y + from.height / 2;
  const tx = to.x + to.width / 2;
  const ty = to.y + to.height * targetYRatio;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await expect(page.locator(".drag-ghost")).toBeVisible();
  await page.mouse.move(tx, ty, { steps: 6 });
  await page.mouse.up();
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
}

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Pocket Notes");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada");
  await page.getByLabel("Password", { exact: true }).fill("mobile-pass-123");
  await page.getByLabel("Confirm password").fill("mobile-pass-123");
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
}

async function nameIt(page: Page, title: string, name: string, confirm: string): Promise<void> {
  const sheet = page.getByRole("dialog", { name: title });
  await sheet.getByRole("textbox").fill(name);
  await sheet.getByRole("button", { name: confirm }).click();
  await expect(sheet).toBeHidden();
}

async function chooseOption(page: Page, itemName: string, action: string): Promise<void> {
  await page.getByRole("button", { name: `Options for ${itemName}` }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

test.describe("Mobile workspace navigation shell", () => {
  test("navigates Spaces, Folders, and Pages with touch actions and keeps them across reload", async ({
    startServer,
  }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: mobileViewport, hasTouch: true, isMobile: true });
      const errors: string[] = [];
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
      });

      await page.goto(bundle.origin);
      await setUpAdmin(page, server);

      // Personal space is bootstrapped and listed under the Account, with live connection status.
      const personal = page.getByRole("button", { name: /^Personal/ });
      const research = page.getByRole("button", { name: /^Research/ });
      await expect(personal).toContainText("Empty");
      await expect(page.getByRole("img", { name: "Connected to Pocket Notes" })).toBeVisible();
      await assertNoHorizontalOverflow(page);

      // Space contents: create a folder, drill into it, and create a note there.
      await personal.click();
      await expect(page.getByRole("heading", { level: 1, name: "Personal" })).toBeVisible();
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New folder" }).click();
      await nameIt(page, "New folder", "Projects", "Create folder");
      await page.getByRole("button", { name: /^Projects/ }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Folder path" })).toContainText("Personal");

      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New page" }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("");
      await expect(page.getByRole("navigation", { name: "Page path" })).toContainText("Personal");
      await expect(page.getByRole("navigation", { name: "Page path" })).toContainText("Projects");
      await assertNoHorizontalOverflow(page);

      // Note view: pick an icon, then go back to the folder.
      await page.getByRole("button", { name: "Change page icon" }).click();
      await expect(page.getByRole("dialog", { name: "Change icon" })).toBeVisible();
      await page.getByRole("combobox", { name: "Search icons" }).fill("rocket");
      await page.getByRole("option", { name: "Rocket" }).first().click();
      await expect(page.getByRole("dialog", { name: "Change icon" })).toBeHidden();
      await page.getByRole("button", { name: "Back to Projects" }).click();
      await expect(page.getByRole("button", { name: "Untitled", exact: true })).toBeVisible();

      // Move the note to the top of the Space; the folder empties.
      await chooseOption(page, "Untitled", "Move to…");
      await page.getByRole("menuitem", { name: "Top of Personal" }).click();
      await expect(page.getByText("Nothing in Projects yet.")).toBeVisible();

      // Back at the Space root: rename the Folder, drag the Page into it and back via breadcrumb, and delete a
      // scratch Folder.
      await page.getByRole("button", { name: "Back to Personal" }).click();
      await expect(page.getByRole("button", { name: "Untitled", exact: true })).toBeVisible();
      await chooseOption(page, "Projects", "Rename");
      await nameIt(page, "Rename folder", "Fieldwork", "Rename");
      const fieldwork = page.getByRole("button", { name: /^Fieldwork/ });
      await expect(fieldwork).toBeVisible();
      await longPressDrag(page, page.getByRole("button", { name: "Untitled", exact: true }), fieldwork);
      await expect(page.getByRole("button", { name: "Untitled", exact: true })).toBeHidden();
      await fieldwork.click();
      await expect(page.getByRole("button", { name: "Untitled", exact: true })).toBeVisible();
      await longPressDrag(
        page,
        page.getByRole("button", { name: "Untitled", exact: true }),
        page.getByRole("navigation", { name: "Folder path" }).getByRole("button", { name: "Personal" }),
      );
      await expect(page.getByText("Nothing in Fieldwork yet.")).toBeVisible();
      await page.getByRole("button", { name: "Back to Personal" }).click();
      await expect(page.getByRole("button", { name: "Untitled", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New folder" }).click();
      await nameIt(page, "New folder", "Scratch", "Create folder");

      // Sort pages sheet supports keyboard navigation, reorders folders/pages, and returns focus on Escape.
      const itemNames = page.locator("ul.list li.row .name");
      const sortBtn = page.getByRole("button", { name: "Sort pages" });
      await expect(itemNames).toHaveText(["Fieldwork", "Scratch", "Untitled"]);
      await sortBtn.click();
      await expect(page.getByRole("menuitemradio", { name: "Name (A to Z)" })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("menuitemradio", { name: "Name (Z to A)" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(sortBtn).toBeFocused();
      await sortBtn.click();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(itemNames).toHaveText(["Scratch", "Fieldwork", "Untitled"]);
      await expect(sortBtn).toBeFocused();
      await sortBtn.click();
      await expect(page.getByRole("menuitemradio", { name: "Name (Z to A)" })).toHaveAttribute("aria-checked", "true");
      await page.getByRole("menuitemradio", { name: "Name (A to Z)" }).click();
      await expect(itemNames).toHaveText(["Fieldwork", "Scratch", "Untitled"]);

      await chooseOption(page, "Scratch", "Delete");
      await expect(page.getByRole("button", { name: /^Scratch/ })).toBeHidden();

      // Spaces list reflects counts; create a second space and edit its Look.
      await page.getByRole("button", { name: "Back to Spaces" }).click();
      await expect(personal).toContainText("1 page · 1 folder");
      await page.getByRole("button", { name: "New space" }).click();
      await nameIt(page, "New space", "Research", "Create space");
      await expect(page.getByRole("heading", { level: 1, name: "Research" })).toBeVisible();
      await page.getByRole("button", { name: "Space options" }).click();
      await page.getByRole("menuitem", { name: "Edit space…" }).click();
      const editDialog = page.getByRole("dialog", { name: "Edit Research" });
      await expect(editDialog).toBeVisible();
      await editDialog.getByRole("tab", { name: "Icon" }).click();
      const iconCellsBox = await editDialog.getByRole("listbox", { name: "Icons" }).boundingBox();
      expect(iconCellsBox?.height ?? 0).toBeGreaterThan(200);
      await editDialog.getByRole("radio", { name: "Delft" }).click();
      await editDialog.getByRole("tab", { name: "Letter" }).click();
      await editDialog.getByLabel("Custom monogram").fill("rx");
      await editDialog.getByRole("button", { name: "Save" }).click();
      await page.getByRole("button", { name: "Back to Spaces" }).click();
      await expect(research).toContainText("RX");

      // Recent pages on Spaces filters by last editor and jumps straight to a Page in another Space.
      const recentSection = page.getByRole("region", { name: "Recent pages" });
      await expect(recentSection.getByRole("button", { name: /Untitled/ })).toContainText("Personal");
      await recentSection.getByRole("button", { name: "Filter recent pages" }).click();
      await page.getByRole("menuitemradio", { name: "Edited by others" }).click();
      await expect(recentSection.getByText("No pages edited by others yet.")).toBeVisible();
      await recentSection.getByRole("button", { name: "Filter recent pages" }).click();
      await page.getByRole("menuitemradio", { name: "All" }).click();
      await expect(recentSection.getByText("No recent pages yet.")).toHaveCount(0);
      await expect(recentSection.getByRole("button", { name: /Untitled/ })).toBeVisible();
      await recentSection.getByRole("button", { name: "Filter recent pages" }).click();
      await page.getByRole("menuitemradio", { name: "Edited by me" }).click();
      await recentSection.getByRole("button", { name: /Untitled/ }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("");
      await expect(page.getByRole("button", { name: "Back to Personal" })).toBeVisible();
      await page.getByRole("button", { name: "Back to Personal" }).click();
      await page.getByRole("button", { name: "Back to Spaces" }).click();
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();

      // Long-press drag Research above Personal and verify order persists across reload.
      await longPressDrag(page, research, personal, 0.2);
      const spaceNames = page.locator("section.group ul.list li.row .name");
      await expect(spaceNames).toHaveText(["Research", "Personal"]);

      // Accounts → Add a server → back keeps the workspace as it was.
      await page.getByRole("button", { name: "Accounts" }).click();
      await page.getByRole("dialog", { name: "Accounts" }).getByRole("button", { name: "Add a server" }).click();
      await expect(page.getByRole("heading", { name: "Add a server" })).toBeVisible();
      await page.getByRole("button", { name: "Back to your accounts" }).click();
      await expect(research).toBeVisible();
      await assertNoHorizontalOverflow(page);

      // Reload: Spaces, custom order, Look, Folders, and Notes come back.
      await page.reload();
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await expect(spaceNames).toHaveText(["Research", "Personal"]);
      await expect(research).toContainText("RX");
      await expect(personal).toContainText("1 page · 1 folder");
      await personal.click();
      await expect(page.getByRole("button", { name: /^Fieldwork/ })).toBeVisible();
      await page.getByRole("button", { name: "Untitled", exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("");
      await expect(page.getByRole("navigation", { name: "Page path" })).not.toContainText("Fieldwork");
      await page.getByRole("button", { name: "Back to Personal" }).click();

      // Space & Folder overviews: Add README, embedded README card, interactive Tasks rollup, and folder-scoped search.
      await expect(page.getByRole("heading", { level: 1, name: "Personal" })).toBeVisible();
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "Add README" }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("README");
      const editor = page.locator(".ProseMirror");
      await editor.click();
      await page.keyboard.type("Space guide text");
      await page.keyboard.press("Enter");
      await page.keyboard.type("[ ] Pack compass");
      await page.getByRole("button", { name: "Back to Personal" }).click();
      const spaceReadme = page.getByRole("region", { name: "README" });
      await expect(spaceReadme).toContainText("Space guide text");
      const spaceTasks = page.getByRole("region", { name: "Tasks" });
      await expect(spaceTasks.getByRole("checkbox", { name: "Pack compass" })).toBeVisible();

      // Enter Fieldwork folder: verify Folder options, Folder-scoped search, Folder README, and scoped Tasks.
      await page.getByRole("button", { name: /^Fieldwork/ }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Fieldwork" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Folder options" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Tasks" })).toHaveCount(0);
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "Add README" }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("README");
      await editor.click();
      await page.keyboard.type("Fieldwork intro");
      await page.keyboard.press("Enter");
      await page.keyboard.type("[ ] Check lichen samples");
      await page.getByRole("button", { name: "Back to Fieldwork" }).click();
      await expect(page.getByRole("region", { name: "README" })).toContainText("Fieldwork intro");
      const folderTasks = page.getByRole("region", { name: "Tasks" });
      await expect(folderTasks.getByRole("checkbox", { name: "Check lichen samples" })).toBeVisible();
      await expect(folderTasks.getByRole("checkbox", { name: "Pack compass" })).toHaveCount(0);

      // Folder-scoped search shows only Fieldwork's README, not the Space root's pages.
      await page.getByRole("button", { name: "Search in Fieldwork…" }).click();
      const searchDialog = page.getByRole("dialog", { name: "Search pages" });
      await expect(searchDialog.getByPlaceholder("Search pages in Fieldwork…")).toBeVisible();
      await expect(searchDialog.getByRole("option")).toHaveCount(1);
      await searchDialog.getByRole("button", { name: "Cancel" }).click();

      // Toggle the Folder task from the Space overview; README stays collapsed and task state survives reload.
      await page.getByRole("button", { name: "Back to Personal" }).click();
      const readmeToggle = spaceReadme.getByRole("button", { name: "README" });
      await readmeToggle.click();
      await expect(readmeToggle).toHaveAttribute("aria-expanded", "false");
      await expect(spaceTasks.getByRole("checkbox", { name: "Pack compass" })).toBeVisible();
      await expect(spaceTasks.getByRole("checkbox", { name: "Check lichen samples" })).toBeVisible();
      await spaceTasks.getByRole("checkbox", { name: "Check lichen samples" }).click();
      await expect(spaceTasks.getByText("1 open")).toBeVisible();
      await expect(readmeToggle).toHaveAttribute("aria-expanded", "false");
      await readmeToggle.click();
      await expect(readmeToggle).toHaveAttribute("aria-expanded", "true");
      await spaceTasks.getByRole("button", { name: "Show 1 completed" }).click();
      await expect(spaceTasks.getByRole("checkbox", { name: "Check lichen samples" })).toBeChecked();
      await page.reload();
      await personal.click();
      await expect(spaceTasks.getByText("1 open")).toBeVisible();
      await expect(spaceTasks.getByRole("button", { name: "Show 1 completed" })).toBeVisible();

      // Two Folders with the same name must render cleanly in the Move ActionSheet without duplicate-key crashes.
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New folder" }).click();
      await page.getByLabel("Folder name").fill("Fieldwork");
      await page.getByRole("button", { name: "Create" }).click();
      await page.getByRole("button", { name: "Options for Untitled" }).click();
      await page.getByRole("menuitem", { name: "Move to…" }).click();
      const moveSheet = page.getByRole("dialog", { name: "Move Untitled to" });
      await expect(moveSheet.getByRole("menuitem", { name: "Fieldwork", exact: true })).toHaveCount(2);
      await moveSheet.getByRole("button", { name: "Cancel" }).click();

      await page.getByRole("button", { name: "Back to Spaces" }).click();
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();

      expect(errors).toEqual([]);
      await context.close();
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });
});

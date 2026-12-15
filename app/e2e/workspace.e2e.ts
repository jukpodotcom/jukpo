import { rm } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { launchApp } from "./launch";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Studio");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
  await page.getByLabel("Password", { exact: true }).fill("workspace-pass-123");
  await page.getByLabel("Confirm password").fill("workspace-pass-123");
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

test.describe("Desktop workspace shell, navigation, NoteTree, and TabBar", () => {
  test("manages spaces, looks, folders, pages, drag-and-drop, icons, tabs, and persistence across restart", async ({
    startServer,
  }) => {
    const server = await startServer();
    const device = await launchApp();

    try {
      try {
        const { page } = device;
        await setUpAdmin(page, server);

        // Personal space is bootstrapped automatically.
        await expect(page.getByRole("button", { name: "Personal", exact: true })).toBeVisible();

        // Create a folder and a note inside it via the unified + menu.
        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New folder" }).click();
        await page.getByLabel("Folder name").fill("Projects");
        await page.getByLabel("Folder name").press("Enter");
        await expect(page.getByRole("button", { name: "Projects", exact: true })).toBeVisible();

        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New page" }).click();
        await expect(page.getByRole("tab", { name: "Untitled" })).toBeVisible();
        await expect(page.locator(".crumb-row")).toContainText("Projects");

        // Pick an icon for the active note via the IconPicker popover.
        await page.getByRole("button", { name: "Change page icon" }).click();
        await expect(page.getByRole("dialog", { name: "Change icon" })).toBeVisible();
        await page.getByRole("combobox", { name: "Search icons" }).fill("rocket");
        await page.getByRole("option", { name: "Rocket" }).first().click();
        await expect(page.getByRole("dialog", { name: "Change icon" })).toBeHidden();

        // Add a second tab, verify tab switching and closing, and sidebar hide/show.
        await page.getByRole("button", { name: "New tab" }).click();
        await expect(page.getByRole("tab", { name: "New tab" })).toBeVisible();
        await page.getByRole("button", { name: "Close New tab" }).click();
        await expect(page.getByRole("tab", { name: "New tab" })).toBeHidden();

        await page.getByRole("button", { name: "Hide sidebar" }).click();
        await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeHidden();
        await page.getByRole("button", { name: "Show sidebar" }).click();
        await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();

        // Rename the folder via context menu.
        await page.getByRole("button", { name: "Projects", exact: true }).hover();
        await page.getByRole("button", { name: "Options for Projects" }).click();
        await page.getByRole("menuitem", { name: "Rename" }).click();
        await page.getByLabel("Rename folder").fill("Fieldwork");
        await page.getByLabel("Rename folder").press("Enter");
        await expect(page.getByRole("button", { name: "Fieldwork", exact: true })).toBeVisible();
        await expect(page.locator(".crumb-row")).toContainText("Fieldwork");

        // Drag the note out of Fieldwork to the root of NoteTree and verify breadcrumb updates.
        const noteBtn = sidebar.getByRole("button", { name: "Untitled", exact: true });
        await noteBtn.dragTo(page.locator(".tree"), { targetPosition: { x: 10, y: 260 } });
        await expect(page.locator(".crumb-row")).not.toContainText("Fieldwork");

        // Drag the note back into Fieldwork and verify breadcrumb restores.
        const folderBtn = sidebar.getByRole("button", { name: "Fieldwork", exact: true });
        await noteBtn.dragTo(folderBtn);
        await expect(page.locator(".crumb-row")).toContainText("Fieldwork");

        // Open Space overview while a folder is selected: clears folder selection, dims TabBar,
        // and supports Back & Ctrl+W.
        await folderBtn.click();
        await sidebar.getByRole("button", { name: "Open Personal overview" }).click();
        const overview = page.getByRole("article", { name: "Personal overview" });
        await expect(overview).toBeVisible();
        await expect(overview.getByRole("heading", { name: "Personal", exact: true })).toBeVisible();
        await expect(overview.getByRole("heading", { name: "Recent pages" })).toBeVisible();
        await expect(overview.getByRole("heading", { name: "Folders" })).toBeVisible();
        await expect(page.locator('[role="tab"][aria-selected="true"]')).toHaveCount(0);
        await expect(sidebar.locator(".row.selected")).toHaveCount(0);

        // Ctrl+W dismisses Space overview without closing the background page tab.
        await page.keyboard.press("ControlOrMeta+w");
        await expect(overview).toBeHidden();
        await expect(page.getByRole("tab", { name: "Untitled" })).toBeVisible();

        // Back from Space overview returns to the page you opened it from.
        await page.locator(".crumb-row").getByRole("button", { name: "Open Personal overview" }).click();
        await expect(overview).toBeVisible();
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await expect(overview).toBeHidden();
        await expect(page.getByLabel("Page title")).toBeVisible();

        // Opening a page directly from Space overview closes overview and shows the editor.
        await sidebar.getByRole("button", { name: "Open Personal overview" }).click();
        await expect(overview).toBeVisible();
        await overview.getByRole("button", { name: /Untitled/ }).click();
        await expect(overview).toBeHidden();
        await expect(page.getByLabel("Page title")).toBeVisible();

        // A top-level README page renders its body inside a styled README card on the Space overview.
        await sidebar.getByRole("button", { name: "Open Personal overview" }).click();
        await overview.getByRole("button", { name: "New page" }).click();
        await page.getByLabel("Page title").fill("README");
        await page.getByLabel("Page title").press("Enter");
        await page.keyboard.type("Welcome to Personal space.");
        await page.keyboard.press("Enter");
        await page.keyboard.type("[] Pack compass");
        await sidebar.getByRole("button", { name: "Open Personal overview" }).click();
        const readmeCard = overview.getByRole("region", { name: "README" });
        await expect(readmeCard).toBeVisible();
        await expect(readmeCard).toContainText("Welcome to Personal space.");

        // Tasks from sub-pages accumulate in the Tasks section and can be checked off directly.
        const taskCheck = overview.getByRole("checkbox", { name: "Pack compass", exact: true });
        await expect(taskCheck).toBeVisible();
        await expect(taskCheck).not.toBeChecked();
        await taskCheck.click();
        await expect(overview.getByText("All tasks completed.")).toBeVisible();
        await overview.getByRole("button", { name: "Show 1 completed" }).click();
        await expect(overview.getByRole("checkbox", { name: "Pack compass", exact: true })).toBeChecked();

        // Clicking a folder card opens the Folder overview with its own scoped directory and breadcrumb.
        await overview.getByRole("button", { name: /^Fieldwork/ }).click();
        const folderOverview = page.getByRole("article", { name: "Fieldwork overview" });
        await expect(folderOverview).toBeVisible();
        await expect(folderOverview.getByRole("heading", { name: "Fieldwork", exact: true })).toBeVisible();
        await expect(folderOverview.getByRole("button", { name: "Search in Fieldwork" })).toBeVisible();
        // Flat folder with <= 6 pages skips the duplicate Recent pages section.
        await expect(folderOverview.getByRole("heading", { name: "Recent pages" })).toHaveCount(0);
        await expect(folderOverview.getByRole("region", { name: "README" })).toHaveCount(0);
        await folderOverview.getByRole("button", { name: "New folder" }).click();
        await folderOverview.getByLabel("New subfolder name").fill("Samples");
        await folderOverview.getByLabel("New subfolder name").press("Enter");
        await expect(folderOverview.getByRole("button", { name: /^Samples/ })).toBeVisible();
        await folderOverview.getByRole("button", { name: "Add README" }).click();
        await expect(page.getByLabel("Page title")).toHaveValue("README");
        await page.locator(".crumb-row").getByRole("button", { name: "Open Fieldwork overview" }).click();
        await expect(folderOverview.getByRole("region", { name: "README" })).toBeVisible();
        await expect(folderOverview.getByRole("button", { name: "Add README" })).toHaveCount(0);
        await page.locator(".crumb-row").getByRole("button", { name: "Open Personal overview" }).click();
        await expect(readmeCard).toBeVisible();
        await readmeCard.getByRole("button", { name: "Edit" }).click();
        await expect(overview).toBeHidden();
        await expect(page.getByLabel("Page title")).toHaveValue("README");
        await expect(page.locator('ul[data-type="taskList"] > li')).toHaveAttribute("data-checked", "true");

        // Create a second space from SpaceRail and customize its Look.
        await page.getByRole("button", { name: "New space" }).click();
        await page.getByLabel("Space name").fill("Research");
        await page.getByRole("button", { name: "Create space" }).click();
        await expect(page.getByRole("button", { name: "Research", exact: true })).toBeVisible();

        // Edit Research's name and Look (delft color + flask icon) in the unified Edit space dialog.
        await page.getByRole("button", { name: "Space options" }).click();
        await page.getByRole("menuitem", { name: "Edit space…" }).click();
        await expect(page.getByRole("dialog", { name: "Edit Research" })).toBeVisible();
        await page.getByRole("radio", { name: "Delft" }).click();
        await page.getByRole("tab", { name: "Icon" }).click();
        await page.getByRole("combobox", { name: "Search icons" }).fill("flask");
        await page.getByRole("option", { name: "Flask Conical", exact: true }).click();
        await page.getByRole("button", { name: "Save" }).click();

        // Switch back to Personal from SpaceRail, set a 2-letter custom monogram (GG), and verify it renders.
        await page.getByRole("button", { name: "Personal", exact: true }).click();
        await expect(page.getByRole("button", { name: "Fieldwork", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Space options" }).click();
        await page.getByRole("menuitem", { name: "Edit space…" }).click();
        await expect(page.getByRole("dialog", { name: "Edit Personal" })).toBeVisible();
        await page.getByRole("tab", { name: "Letter" }).click();
        await page.getByLabel("Custom monogram").fill("gg");
        await expect(page.getByRole("dialog", { name: "Edit Personal" })).toContainText("GG");
        await page.getByRole("button", { name: "Save" }).click();
        await expect(page.getByRole("button", { name: "Personal", exact: true })).toHaveText("GG");

        // Home overview shows Space cards across Spaces and recent pages filterable by editor.
        await page.getByRole("button", { name: "Home", exact: true }).click();
        const home = page.getByRole("article", { name: "Home" });
        await expect(home).toBeVisible();
        await expect(home.getByRole("button", { name: /^Personal/ })).toBeVisible();
        await expect(home.getByRole("button", { name: /^Research/ })).toBeVisible();
        await expect(home.getByRole("button", { name: /README/ }).first()).toBeVisible();
        await home.getByRole("tab", { name: "Edited by me" }).click();
        await expect(home.getByRole("button", { name: /README/ }).first()).toBeVisible();
        await home.getByRole("tab", { name: "Edited by others" }).click();
        await expect(home.getByText("No pages edited by others yet.")).toBeVisible();
        await home.getByRole("tab", { name: "All" }).click();
        await home
          .getByRole("button", { name: /README/ })
          .first()
          .click();
        await expect(home).toBeHidden();
        await expect(page.getByLabel("Page title")).toHaveValue("README");

        // Escape and Cmd/Ctrl+K both dismiss Home cleanly.
        await page.getByRole("button", { name: "Home", exact: true }).click();
        await expect(home).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(home).toBeHidden();

        await page.getByRole("button", { name: "Home", exact: true }).click();
        await expect(home).toBeVisible();
        await page.keyboard.press("ControlOrMeta+k");
        await expect(home).toBeHidden();
        await page.keyboard.press("Escape");
        await expect(home).toBeHidden();

        // Clicking a Space card in Home enters that Space's overview, and clicking a recent Page switches Spaces.
        await page.getByRole("button", { name: "Home", exact: true }).click();
        await expect(home).toBeVisible();
        await home.getByRole("button", { name: /^Research/ }).click();
        await expect(home).toBeHidden();
        await expect(page.getByRole("article", { name: "Research overview" })).toBeVisible();

        await page.getByRole("button", { name: "Home", exact: true }).click();
        await expect(home).toBeVisible();
        await home
          .getByRole("button", { name: /README/ })
          .first()
          .click();
        await expect(home).toBeHidden();
        await expect(page.getByLabel("Page title")).toHaveValue("README");
        await expect(sidebar.getByRole("button", { name: "Open Personal overview" })).toBeVisible();

        // Unmounting a hovered control during the tooltip delay must not leave an orphan tooltip.
        await page.getByRole("button", { name: "Hide sidebar" }).hover();
        await page.keyboard.press("ControlOrMeta+b");
        await expect(sidebar).toBeHidden();
        await page.waitForTimeout(550);
        await expect(page.locator('[role="tooltip"]')).toHaveCount(0);
        await page.keyboard.press("ControlOrMeta+b");
        await expect(sidebar).toBeVisible();

        // Sort menu toggles open/closed cleanly, shows all six options with the active checkmark,
        // and reorders the tree.
        const sortBtn = sidebar.getByRole("button", { name: "Sort pages", exact: true });
        await sortBtn.click();
        const sortMenu = page.getByRole("menu", { name: "Sort pages" });
        await expect(sortMenu).toBeVisible();
        await sortBtn.click();
        await expect(sortMenu).toBeHidden();

        // Escape closes it and returns focus to the button without the closed menu reading its dropped props.
        await sortBtn.click();
        await expect(sortMenu).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(sortMenu).toBeHidden();
        await expect(sortBtn).toBeFocused();
        expect(device.errors).toEqual([]);

        await sortBtn.click();
        await expect(sortMenu.getByRole("menuitemradio")).toHaveText([
          "Name (A to Z)",
          "Name (Z to A)",
          "Modified time (new to old)",
          "Modified time (old to new)",
          "Created time (new to old)",
          "Created time (old to new)",
        ]);
        await expect(sortMenu.getByRole("menuitemradio", { name: "Name (A to Z)" })).toHaveAttribute(
          "aria-checked",
          "true",
        );
        const fieldworkNoteNames = () => sidebar.locator(".tree .inside-folder > li > .row.note .name").allInnerTexts();
        await expect.poll(fieldworkNoteNames).toEqual(["README", "Untitled"]);
        await sortMenu.getByRole("menuitemradio", { name: "Name (Z to A)" }).click();
        await expect(sortMenu).toBeHidden();
        await expect.poll(fieldworkNoteNames).toEqual(["Untitled", "README"]);
        await sortBtn.click();
        await expect(sortMenu.getByRole("menuitemradio", { name: "Name (Z to A)" })).toHaveAttribute(
          "aria-checked",
          "true",
        );
        await sortMenu.getByRole("menuitemradio", { name: "Name (A to Z)" }).click();
        await expect.poll(fieldworkNoteNames).toEqual(["README", "Untitled"]);

        // Unified + menu also toggles closed on a second click.
        const newBtn = sidebar.getByRole("button", { name: "New", exact: true });
        await newBtn.click();
        await expect(page.getByRole("menu", { name: "New" })).toBeVisible();
        await newBtn.click();
        await expect(page.getByRole("menu", { name: "New" })).toBeHidden();

        // Server connection dot reflects live /events status and reveals its label on hover.
        const statusDot = sidebar.getByRole("status", { name: "Connected to Studio" });
        await expect(statusDot).toBeVisible();
        await statusDot.hover();
        await expect(page.getByRole("tooltip")).toHaveText("Connected to Studio");

        // Scrolling an inner overflow container (non-bubbling scroll event) must clear an active tooltip.
        await sidebar.getByRole("button", { name: "New", exact: true }).hover();
        await expect(page.locator('[role="tooltip"]')).toHaveCount(1);
        await sidebar.locator(".tree").dispatchEvent("scroll");
        await expect(page.locator('[role="tooltip"]')).toHaveCount(0);

        expect(device.errors).toEqual([]);
      } finally {
        await device.close({ keepUserData: true });
      }

      // Relaunch with the same userData and verify spaces, 2-letter monogram, folder, and note persisted in SQLite.
      let relaunched: Awaited<ReturnType<typeof launchApp>> | undefined;
      try {
        relaunched = await launchApp(device.userData);
        const { page } = relaunched;
        await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Personal", exact: true })).toHaveText("GG");
        await expect(page.getByRole("button", { name: "Research", exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "Fieldwork", exact: true })).toBeVisible();
        expect(relaunched.errors).toEqual([]);
      } finally {
        await relaunched?.close();
      }
    } finally {
      await rm(device.userData, { recursive: true, force: true });
    }
  });
});

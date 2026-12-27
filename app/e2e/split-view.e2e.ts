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
  await page.getByLabel("Password", { exact: true }).fill("split-view-pass-123");
  await page.getByLabel("Confirm password").fill("split-view-pass-123");
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

test.describe("Desktop split view and persisted layout (S3.6)", () => {
  test("splits in 4 directions, drags from sidebar, shares a live NoteDoc, resizes, and persists", async ({
    startServer,
  }) => {
    const server = await startServer();
    const device = await launchApp();

    try {
      try {
        const { page } = device;
        await setUpAdmin(page, server);

        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });

        // Create a folder and three Pages inside it.
        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New folder" }).click();
        await page.getByLabel("Folder name").fill("Research");
        await page.getByLabel("Folder name").press("Enter");
        await expect(sidebar.getByRole("button", { name: "Research", exact: true })).toBeVisible();

        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New page" }).click();
        await page.getByLabel("Page title").fill("Alpha");
        await page.locator(".ProseMirror").click();
        await page.keyboard.type("Shared body");

        // Open split view via Cmd/Ctrl+\ while typing; focus stays in the active editor and syncs live.
        await page.keyboard.press("ControlOrMeta+\\");
        const pane1 = page.locator('[data-pane="pane-1"]');
        const pane2 = page.locator('[data-pane="pane-2"]');
        await expect(pane1).toBeVisible();
        await expect(pane2).toBeVisible();

        // Both panes show Alpha sharing one live NoteDoc: typing right away updates both sides live.
        await expect(pane1.getByLabel("Page title")).toHaveValue("Alpha");
        await expect(pane2.getByLabel("Page title")).toHaveValue("Alpha");
        await page.keyboard.press("End");
        await page.keyboard.type(" live sync");
        await expect(pane1.locator(".ProseMirror")).toContainText("Shared body live sync");

        // Closing split with Cmd/Ctrl+\ deduplicates the copied Alpha tab and preserves title focus.
        await pane2.getByLabel("Page title").click();
        await page.keyboard.press("ControlOrMeta+\\");
        await expect(pane2).toHaveCount(0);
        await expect(page.getByRole("tab")).toHaveCount(1);
        await expect(page.getByLabel("Page title")).toBeFocused();
        await page.keyboard.press("ControlOrMeta+\\");
        await expect(pane1).toBeVisible();
        await expect(pane2).toBeVisible();

        // Cmd/Ctrl+F opens Find only in the active (second) pane.
        await page.keyboard.press("ControlOrMeta+f");
        await expect(pane2.getByRole("textbox", { name: "Find in page" })).toBeVisible();
        await expect(pane1.getByRole("textbox", { name: "Find in page" })).toHaveCount(0);
        await page.keyboard.press("Escape");

        // Create Beta in pane 2 and Gamma in a nested bottom split via sidebar drag-to-split.
        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New page" }).click();
        await pane2.getByLabel("Page title").fill("Beta");
        await expect(pane1.getByLabel("Page title")).toHaveValue("Alpha");
        await expect(pane2.getByLabel("Page title")).toHaveValue("Beta");

        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New page" }).click();
        await pane2.getByLabel("Page title").fill("Gamma");
        // Switch pane 2 back to Beta, then drag Gamma from the sidebar onto the bottom edge of pane 2.
        await sidebar.getByRole("button", { name: "Beta", exact: true }).click();
        await expect(pane2.getByLabel("Page title")).toHaveValue("Beta");

        const gammaRow = sidebar.getByRole("button", { name: "Gamma", exact: true });
        const pane2Sheet = pane2.locator(".sheet");
        const sheetBox = await pane2Sheet.boundingBox();
        expect(sheetBox).not.toBeNull();
        if (sheetBox !== null) {
          await gammaRow.dragTo(pane2Sheet, {
            targetPosition: { x: Math.round(sheetBox.width / 2), y: Math.round(sheetBox.height * 0.9) },
          });
        }
        const pane3 = page.locator('[data-pane="pane-3"]');
        await expect(pane3).toBeVisible();
        await expect(pane3.getByLabel("Page title")).toHaveValue("Gamma");
        // Sidebar drag onto a pane must not insert the dragged Page title into the target editor body.
        await expect(pane2.locator(".ProseMirror")).not.toContainText("Gamma");

        // Closing an inactive pane must keep the currently active pane (Alpha) active.
        await pane1.getByLabel("Page title").click();
        await pane3.getByRole("button", { name: "Close Gamma" }).click();
        await expect(pane3).toHaveCount(0);
        await expect(pane1.getByLabel("Page title")).toBeFocused();

        // Resize the vertical split divider with keyboard.
        const divider = page.getByRole("separator", { name: "Resize split view" });
        await expect(divider).toHaveAttribute("aria-valuenow", "50");
        await divider.focus();
        await page.keyboard.press("ArrowRight");
        await expect(divider).toHaveAttribute("aria-valuenow", "55");
        await page.keyboard.press("ArrowRight");
        await expect(divider).toHaveAttribute("aria-valuenow", "60");

        // Collapse Research folder, and verify tab context menu 4-way split options.
        const collapseBtn = sidebar.getByRole("button", { name: "Collapse Research" });
        await collapseBtn.click();
        await expect(sidebar.getByRole("button", { name: "Expand Research" })).toBeVisible();

        // Drag Beta from pane 2 to pane 1's tab bar to collapse split, then split Beta right via context menu.
        const betaTab = pane2.getByRole("tab", { name: "Beta" });
        const pane1TabList = pane1.getByRole("tablist");
        await betaTab.dragTo(pane1TabList);
        await expect(pane2).toHaveCount(0);
        await expect(page.getByRole("tab", { name: "Alpha" })).toBeVisible();
        await expect(page.getByRole("tab", { name: "Beta" })).toBeVisible();

        await page.getByRole("tab", { name: "Beta" }).click({ button: "right" });
        await expect(page.getByRole("menuitem", { name: "Split left" })).toBeVisible();
        await expect(page.getByRole("menuitem", { name: "Split down" })).toBeVisible();
        await expect(page.getByRole("menuitem", { name: "Split up" })).toBeVisible();
        await page.getByRole("menuitem", { name: "Split right" }).click();
        await expect(pane1).toBeVisible();
        await expect(pane2).toBeVisible();
        await expect(pane1.getByLabel("Page title")).toHaveValue("Alpha");
        await expect(pane2.getByLabel("Page title")).toHaveValue("Beta");

        // Set divider to 60% before restart.
        await divider.focus();
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ArrowRight");
        await expect(divider).toHaveAttribute("aria-valuenow", "60");
        expect(device.errors).toEqual([]);
      } finally {
        await device.close({ keepUserData: true });
      }

      // Relaunch with default setting (Restore tabs on startup = Off): fresh single-pane view, collapsed folder kept.
      const freshLaunch = await launchApp(device.userData);
      try {
        const { page } = freshLaunch;
        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
        await expect(sidebar).toBeVisible();
        await expect(page.locator('[data-pane="pane-2"]')).toHaveCount(0);
        await expect(page.getByRole("tab", { name: "Alpha" })).toHaveCount(0);
        await expect(sidebar.getByRole("button", { name: "Expand Research" })).toBeVisible();

        // Turn on "Restore tabs on startup", reopen split view (Alpha | Beta, 60% divider), and restart again.
        await page.keyboard.press("ControlOrMeta+Comma");
        const appSettings = page.getByRole("dialog", { name: "Settings" });
        await appSettings
          .getByRole("group", { name: "Restore tabs on startup" })
          .getByText("On", { exact: true })
          .click();
        await page.keyboard.press("Escape");

        await sidebar.getByRole("button", { name: "Expand Research" }).click();
        await sidebar.getByRole("button", { name: "Alpha", exact: true }).click();
        await sidebar.getByRole("button", { name: "Beta", exact: true }).click({ modifiers: ["ControlOrMeta"] });
        await page.getByRole("tab", { name: "Beta" }).click({ button: "right" });
        await page.getByRole("menuitem", { name: "Split right" }).click();
        await expect(page.locator('[data-pane="pane-1"]').getByLabel("Page title")).toHaveValue("Alpha");
        await expect(page.locator('[data-pane="pane-2"]').getByLabel("Page title")).toHaveValue("Beta");

        const divider = page.getByRole("separator", { name: "Resize split view" });
        await divider.focus();
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ArrowRight");
        await expect(divider).toHaveAttribute("aria-valuenow", "60");
        await sidebar.getByRole("button", { name: "Collapse Research" }).click();
        await expect(sidebar.getByRole("button", { name: "Expand Research" })).toBeVisible();
        expect(freshLaunch.errors).toEqual([]);
      } finally {
        await freshLaunch.close({ keepUserData: true });
      }

      // Relaunch with Restore tabs on startup = On: split view, tabs, divider ratio, and collapsed folder persist.
      const reopened = await launchApp(device.userData);
      try {
        const { page } = reopened;
        const pane1 = page.locator('[data-pane="pane-1"]');
        const pane2 = page.locator('[data-pane="pane-2"]');
        await expect(pane1).toBeVisible();
        await expect(pane2).toBeVisible();
        await expect(pane1.getByLabel("Page title")).toHaveValue("Alpha");
        await expect(pane2.getByLabel("Page title")).toHaveValue("Beta");
        await expect(pane1.locator(".ProseMirror")).toContainText("Shared body live sync");
        await expect(page.getByRole("separator", { name: "Resize split view" })).toHaveAttribute("aria-valuenow", "60");
        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
        await expect(sidebar.getByRole("button", { name: "Expand Research" })).toBeVisible();

        // Promoting pane 2 to single-pane after editing must release its live-title claim cleanly when closed.
        await sidebar.getByRole("button", { name: "Expand Research" }).click();
        await pane2.getByLabel("Page title").fill("Beta draft");
        await expect(sidebar.getByRole("button", { name: "Beta draft", exact: true })).toBeVisible();
        await pane1.getByRole("button", { name: "Close Alpha" }).click();
        await expect(pane2).toHaveCount(0);
        await expect(page.getByLabel("Page title")).toHaveValue("Beta draft");
        await page.getByLabel("Page title").fill("Beta final");
        await expect(sidebar.getByRole("button", { name: "Beta final", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Close Beta final" }).click();
        await expect(sidebar.getByRole("button", { name: "Beta final", exact: true })).toBeVisible();
        await expect(sidebar.getByRole("button", { name: "Beta draft", exact: true })).toHaveCount(0);
        expect(reopened.errors).toEqual([]);
      } finally {
        await reopened.close();
      }
    } finally {
      await rm(device.userData, { recursive: true, force: true });
    }
  });
});

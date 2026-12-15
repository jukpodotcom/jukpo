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
  test("splits with Cmd/Ctrl+\\, shares a live NoteDoc, resizes, drags tabs, and persists", async ({ startServer }) => {
    const server = await startServer();
    const device = await launchApp();

    try {
      try {
        const { page } = device;
        await setUpAdmin(page, server);

        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });

        // Create a folder with one Page and a second Page at the root.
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
        const leftPane = page.locator('[data-pane="left"]');
        const rightPane = page.locator('[data-pane="right"]');
        await expect(leftPane).toBeVisible();
        await expect(rightPane).toBeVisible();

        // Both panes show Alpha sharing one live NoteDoc: typing right away updates both sides live.
        await expect(leftPane.getByLabel("Page title")).toHaveValue("Alpha");
        await expect(rightPane.getByLabel("Page title")).toHaveValue("Alpha");
        await page.keyboard.press("End");
        await page.keyboard.type(" live sync");
        await expect(leftPane.locator(".ProseMirror")).toContainText("Shared body live sync");

        // Cmd/Ctrl+F opens Find only in the active (right) pane.
        await page.keyboard.press("ControlOrMeta+f");
        await expect(rightPane.getByRole("textbox", { name: "Find in page" })).toBeVisible();
        await expect(leftPane.getByRole("textbox", { name: "Find in page" })).toHaveCount(0);
        await page.keyboard.press("Escape");

        // Create a second Page in the right pane so the two panes show different Pages.
        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New page" }).click();
        await rightPane.getByLabel("Page title").fill("Beta");
        await expect(leftPane.getByLabel("Page title")).toHaveValue("Alpha");
        await expect(rightPane.getByLabel("Page title")).toHaveValue("Beta");

        // Resize the split divider with keyboard and pointer.
        const divider = page.getByRole("separator", { name: "Resize split view" });
        await expect(divider).toHaveAttribute("aria-valuenow", "50");
        await divider.focus();
        await page.keyboard.press("ArrowRight");
        await expect(divider).toHaveAttribute("aria-valuenow", "55");
        await page.keyboard.press("ArrowRight");
        await expect(divider).toHaveAttribute("aria-valuenow", "60");

        // Collapse the Research folder in the sidebar so we can verify its state persists too.
        const collapseBtn = sidebar.getByRole("button", { name: "Collapse Research" });
        await collapseBtn.click();
        await expect(sidebar.getByRole("button", { name: "Expand Research" })).toBeVisible();

        // Close split via moving Beta from right pane to left pane, then drag Beta back to split right.
        const betaTab = rightPane.getByRole("tab", { name: "Beta" });
        const leftTabList = leftPane.getByRole("tablist");
        await betaTab.dragTo(leftTabList);
        await expect(rightPane).toHaveCount(0);
        await expect(page.getByRole("tab", { name: "Alpha" })).toBeVisible();
        await expect(page.getByRole("tab", { name: "Beta" })).toBeVisible();

        // Split Beta back to the right via the tab context menu and set divider to 60% before restart.
        await page.getByRole("tab", { name: "Beta" }).click({ button: "right" });
        await page.getByRole("menuitem", { name: "Split right" }).click();
        await expect(leftPane).toBeVisible();
        await expect(rightPane).toBeVisible();
        await expect(leftPane.getByLabel("Page title")).toHaveValue("Alpha");
        await expect(rightPane.getByLabel("Page title")).toHaveValue("Beta");
        expect(device.errors).toEqual([]);
      } finally {
        await device.close({ keepUserData: true });
      }

      // Relaunch with the same profile: split view, tabs, divider ratio, and collapsed folder persist.
      const reopened = await launchApp(device.userData);
      try {
        const { page } = reopened;
        const leftPane = page.locator('[data-pane="left"]');
        const rightPane = page.locator('[data-pane="right"]');
        await expect(leftPane).toBeVisible();
        await expect(rightPane).toBeVisible();
        await expect(leftPane.getByLabel("Page title")).toHaveValue("Alpha");
        await expect(rightPane.getByLabel("Page title")).toHaveValue("Beta");
        await expect(leftPane.locator(".ProseMirror")).toContainText("Shared body live sync");
        await expect(page.getByRole("separator", { name: "Resize split view" })).toHaveAttribute("aria-valuenow", "60");
        await expect(
          page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "Expand Research" }),
        ).toBeVisible();

        // Promoting the right pane to left after editing must release its live-title claim cleanly when closed.
        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
        await sidebar.getByRole("button", { name: "Expand Research" }).click();
        await rightPane.getByLabel("Page title").fill("Beta draft");
        await expect(sidebar.getByRole("button", { name: "Beta draft", exact: true })).toBeVisible();
        await leftPane.getByRole("button", { name: "Close Alpha" }).click();
        await expect(rightPane).toHaveCount(0);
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

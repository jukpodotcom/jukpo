import { rm } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const password = "trash-e2e-password-123";

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Field Notes");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

async function logInSecondDevice(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByRole("button", { name: "Log in to Field Notes" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

async function createPage(page: Page, title: string, body = ""): Promise<void> {
  const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
  await sidebar.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill(title);
  await expect(sidebar.getByRole("button", { name: title, exact: true })).toBeVisible();
  if (body !== "") {
    await page.locator(".ProseMirror").click();
    await page.keyboard.type(body);
  }
}

async function deleteFromSidebar(page: Page, name: string): Promise<void> {
  const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
  await sidebar.getByRole("button", { name, exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
}

test.describe("Desktop Trash and permanent erasure (S3.5a)", () => {
  test("supports undo toast, restore, permanent erase, and empty trash across restart", async ({ startServer }) => {
    const server = await startServer();
    const device = await launchApp();

    try {
      try {
        const { page } = device;
        await setUpAdmin(page, server);
        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });

        // Undo toast restores a deleted Page immediately.
        await createPage(page, "Draft");
        await deleteFromSidebar(page, "Draft");
        await expect(sidebar.getByRole("button", { name: "Draft", exact: true })).toHaveCount(0);
        const toast = page.getByRole("status").filter({ hasText: 'Moved "Draft" to Trash' });
        await expect(toast).toBeVisible();
        await toast.getByRole("button", { name: "Undo" }).click();
        await expect(sidebar.getByRole("button", { name: "Draft", exact: true })).toBeVisible();

        // Create a Folder with a nested Page and three root Pages.
        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New folder" }).click();
        await page.getByLabel("Folder name").fill("Archive");
        await page.getByLabel("Folder name").press("Enter");
        await expect(sidebar.getByRole("button", { name: "Archive", exact: true })).toBeVisible();

        await sidebar.getByRole("button", { name: "Archive", exact: true }).hover();
        await sidebar.getByRole("button", { name: "New page in Archive" }).click();
        await page.getByLabel("Page title").fill("Nested");
        await expect(sidebar.getByRole("button", { name: "Nested", exact: true })).toBeVisible();

        await sidebar.getByRole("button", { name: "Draft", exact: true }).click();
        await createPage(page, "Alpha");
        await createPage(page, "Beta");
        await createPage(page, "Gamma");

        // Move Alpha and Archive (containing Nested) to Trash.
        await deleteFromSidebar(page, "Alpha");
        await deleteFromSidebar(page, "Archive");
        await expect(sidebar.getByRole("button", { name: "Alpha", exact: true })).toHaveCount(0);
        await expect(sidebar.getByRole("button", { name: "Archive", exact: true })).toHaveCount(0);
        await expect(sidebar.getByRole("button", { name: "Trash" })).toContainText("2");

        // Open TrashPanel: Tab stays trapped inside the dialog; restore Archive, permanently erase Alpha.
        await sidebar.getByRole("button", { name: "Trash" }).click();
        const dialog = page.getByRole("dialog", { name: "Trash" });
        await expect(dialog).toBeVisible();
        for (let i = 0; i < 8; i++) {
          await page.keyboard.press("Tab");
          const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
          expect(inside).toBe(true);
        }
        const archiveRow = dialog.locator(".row", { hasText: "Archive" });
        await expect(archiveRow).toContainText("1 page");
        await archiveRow.getByRole("button", { name: "Restore" }).click();
        await expect(archiveRow).toHaveCount(0);
        await expect(sidebar.getByRole("button", { name: "Archive", exact: true })).toBeVisible();
        await expect(sidebar.getByRole("button", { name: "Nested", exact: true })).toBeVisible();

        const alphaRow = dialog.locator(".row", { hasText: "Alpha" });
        const alphaErase = alphaRow.getByRole("button", { name: "Erase", exact: true });
        await alphaErase.focus();
        await page.keyboard.press("Enter");
        await expect(alphaRow.getByRole("button", { name: "Cancel" })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(alphaErase).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(alphaRow.getByRole("button", { name: "Cancel" })).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(alphaRow.getByRole("button", { name: "Erase forever" })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(dialog).toContainText("Trash is empty.");
        await expect(dialog).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();

        // Empty trash removes multiple items permanently via keyboard-only confirm flow.
        await deleteFromSidebar(page, "Beta");
        await deleteFromSidebar(page, "Gamma");
        await sidebar.getByRole("button", { name: "Trash" }).click();
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Empty trash" }).focus();
        await page.keyboard.press("Enter");
        await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(dialog.getByRole("button", { name: "Confirm empty" })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(dialog).toContainText("Trash is empty.");
        await expect(dialog).toBeFocused();
        await page.keyboard.press("Escape");
        expect(device.errors).toEqual([]);
      } finally {
        await device.close({ keepUserData: true });
      }

      // Relaunch: erased Pages stay gone and restored Archive + Nested remain.
      const reopened = await launchApp(device.userData);
      try {
        const { page } = reopened;
        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
        await expect(sidebar.getByRole("button", { name: "Archive", exact: true })).toBeVisible();
        await expect(sidebar.getByRole("button", { name: "Nested", exact: true })).toBeVisible();
        await expect(sidebar.getByRole("button", { name: "Draft", exact: true })).toBeVisible();
        await expect(sidebar.getByRole("button", { name: "Alpha", exact: true })).toHaveCount(0);
        await expect(sidebar.getByRole("button", { name: "Beta", exact: true })).toHaveCount(0);
        await expect(sidebar.getByRole("button", { name: "Gamma", exact: true })).toHaveCount(0);
        expect(reopened.errors).toEqual([]);
      } finally {
        await reopened.close();
      }
    } finally {
      await rm(device.userData, { recursive: true, force: true });
    }
  });

  test("revives a trashed Page on concurrent edit (edit-beats-delete) and propagates permanent erase", async ({
    startServer,
  }) => {
    const server = await startServer();
    const deviceA = await launchApp();
    let deviceB: LaunchedApp | undefined;

    try {
      await setUpAdmin(deviceA.page, server);
      await createPage(deviceA.page, "Shared", "Initial line");
      await createPage(deviceA.page, "Ephemeral", "Soon gone");

      deviceB = await launchApp();
      await logInSecondDevice(deviceB.page, server);
      const sidebarA = deviceA.page.getByRole("navigation", { name: "Space sidebar" });
      const sidebarB = deviceB.page.getByRole("navigation", { name: "Space sidebar" });

      await expect(sidebarB.getByRole("button", { name: "Shared", exact: true })).toBeVisible();
      await expect(sidebarB.getByRole("button", { name: "Ephemeral", exact: true })).toBeVisible();

      // Open Shared on Device B so it is loaded and ready to edit, then trash Shared on Device A.
      await sidebarB.getByRole("button", { name: "Shared", exact: true }).click();
      await expect(deviceB.page.locator(".ProseMirror")).toContainText("Initial line");

      await deleteFromSidebar(deviceA.page, "Shared");
      await expect(sidebarA.getByRole("button", { name: "Shared", exact: true })).toHaveCount(0);

      // Device B edits Shared: edit-beats-delete revives Shared on both Devices.
      await deviceB.page.locator(".ProseMirror").click();
      await deviceB.page.keyboard.press("End");
      await deviceB.page.keyboard.type(" + revived edit");

      await expect(sidebarA.getByRole("button", { name: "Shared", exact: true })).toBeVisible();
      await expect(sidebarB.getByRole("button", { name: "Shared", exact: true })).toBeVisible();
      await sidebarA.getByRole("button", { name: "Shared", exact: true }).click();
      await expect(deviceA.page.locator(".ProseMirror")).toContainText("Initial line + revived edit");

      // Device A permanently erases Ephemeral; it disappears from Device B's sidebar and Trash.
      await deleteFromSidebar(deviceA.page, "Ephemeral");
      await sidebarA.getByRole("button", { name: "Trash" }).click();
      const dialogA = deviceA.page.getByRole("dialog", { name: "Trash" });
      const rowA = dialogA.locator(".row", { hasText: "Ephemeral" });
      await rowA.getByRole("button", { name: "Erase", exact: true }).click();
      await rowA.getByRole("button", { name: "Erase forever" }).click();
      await expect(dialogA).toContainText("Trash is empty.");

      await expect(sidebarB.getByRole("button", { name: "Ephemeral", exact: true })).toHaveCount(0);
      await sidebarB.getByRole("button", { name: "Trash" }).click();
      await expect(deviceB.page.getByRole("dialog", { name: "Trash" })).toContainText("Trash is empty.");

      expect(deviceA.errors).toEqual([]);
      expect(deviceB.errors).toEqual([]);
    } finally {
      await deviceB?.close();
      await deviceA.close();
    }
  });
});

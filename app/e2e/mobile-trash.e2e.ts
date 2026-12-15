import { chromium, expect, type Page } from "@playwright/test";
import { startMobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const mobileViewport = { width: 390, height: 844 };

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

async function logInSecondDevice(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByRole("button", { name: "Log in to Pocket Notes" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Password", { exact: true }).fill("mobile-pass-123");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
}

async function createPage(page: Page, title: string, backLabel: string): Promise<void> {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill(title);
  await page.getByRole("button", { name: backLabel }).click();
  await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
}

async function createFolder(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New folder" }).click();
  const sheet = page.getByRole("dialog", { name: "New folder" });
  await sheet.getByRole("textbox").fill(name);
  await sheet.getByRole("button", { name: "Create folder" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
}

async function deleteItem(page: Page, itemName: string): Promise<void> {
  await page.getByRole("button", { name: `Options for ${itemName}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
}

test.describe("Mobile Trash and permanent erasure", () => {
  test("supports undo toast, full-screen Trash restore, permanent erase, and empty trash across reload", async ({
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
      await page.getByRole("button", { name: /^Personal/ }).click();

      // Undo toast restores a deleted Page immediately without covering the New toolbar.
      await createPage(page, "Draft", "Back to Personal");
      await deleteItem(page, "Draft");
      await expect(page.getByRole("button", { name: "Draft", exact: true })).toHaveCount(0);
      const toast = page.getByRole("status").filter({ hasText: 'Moved "Draft" to Trash' });
      await expect(toast).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await toast.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByRole("button", { name: "Draft", exact: true })).toBeVisible();

      // Create a Folder with a nested Page and three root Pages.
      await createFolder(page, "Archive");
      await page.getByRole("button", { name: /^Archive/ }).click();
      await createPage(page, "Nested", "Back to Archive");
      await page.getByRole("button", { name: "Back to Personal" }).click();
      await createPage(page, "Alpha", "Back to Personal");
      await createPage(page, "Beta", "Back to Personal");
      await createPage(page, "Gamma", "Back to Personal");

      // Move Alpha and Archive (containing Nested) to Trash.
      await deleteItem(page, "Alpha");
      await deleteItem(page, "Archive");
      await expect(page.getByRole("button", { name: "Alpha", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Archive/ })).toHaveCount(0);
      const trashBtn = page.getByRole("button", { name: /^Trash/ });
      await expect(trashBtn).toContainText("2");

      // Open full-screen TrashPanel: verify full-viewport bounds, restore Archive, permanently erase Alpha.
      await trashBtn.click();
      const dialog = page.getByRole("dialog", { name: "Trash" });
      await expect(dialog).toBeVisible();
      const box = await dialog.boundingBox();
      expect(box).toEqual({ x: 0, y: 0, width: mobileViewport.width, height: mobileViewport.height });
      await assertNoHorizontalOverflow(page);

      const archiveRow = dialog.locator(".row", { hasText: "Archive" });
      await expect(archiveRow).toContainText("1 page");
      await archiveRow.getByRole("button", { name: "Restore" }).click();
      await expect(archiveRow).toHaveCount(0);

      const alphaRow = dialog.locator(".row", { hasText: "Alpha" });
      await alphaRow.getByRole("button", { name: "Erase", exact: true }).click();
      await alphaRow.getByRole("button", { name: "Erase forever" }).click();
      await expect(dialog).toContainText("Trash is empty.");
      await dialog.getByRole("button", { name: "Close trash" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("button", { name: /^Archive/ })).toBeVisible();

      // Empty trash removes multiple items permanently.
      await deleteItem(page, "Beta");
      await deleteItem(page, "Gamma");
      await trashBtn.click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Empty trash" }).click();
      await dialog.getByRole("button", { name: "Confirm empty" }).click();
      await expect(dialog).toContainText("Trash is empty.");
      await dialog.getByRole("button", { name: "Close trash" }).click();

      // Reload: erased Pages stay gone and restored Archive + Nested + Draft remain.
      await page.reload();
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await page.getByRole("button", { name: /^Personal/ }).click();
      await expect(page.getByRole("button", { name: "Draft", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Archive/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Alpha", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Beta", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Gamma", exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: /^Archive/ }).click();
      await expect(page.getByRole("button", { name: "Nested", exact: true })).toBeVisible();
      expect(errors).toEqual([]);
      await context.close();
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });

  test("revives a trashed Page on concurrent edit (edit-beats-delete) and propagates permanent erase", async ({
    startServer,
  }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const ctxA = await browser.newContext({ viewport: mobileViewport, hasTouch: true, isMobile: true });
      const ctxB = await browser.newContext({ viewport: mobileViewport, hasTouch: true, isMobile: true });
      const errors: string[] = [];
      const pageA = await ctxA.newPage();
      const pageB = await ctxB.newPage();
      for (const p of [pageA, pageB]) {
        p.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
        p.on("console", (message) => {
          if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
        });
      }

      await pageA.goto(bundle.origin);
      await setUpAdmin(pageA, server);
      await pageA.getByRole("button", { name: /^Personal/ }).click();
      await createPage(pageA, "Shared", "Back to Personal");
      await createPage(pageA, "Doomed", "Back to Personal");

      await pageB.goto(bundle.origin);
      await logInSecondDevice(pageB, server);
      await pageB.getByRole("button", { name: /^Personal/ }).click();
      await expect(pageB.getByRole("button", { name: "Shared", exact: true })).toBeVisible();
      await expect(pageB.getByRole("button", { name: "Doomed", exact: true })).toBeVisible();

      // Device B opens Shared before Device A trashes both Pages.
      await pageB.getByRole("button", { name: "Shared", exact: true }).click();
      await expect(pageB.getByLabel("Page title")).toHaveValue("Shared");

      await deleteItem(pageA, "Shared");
      await deleteItem(pageA, "Doomed");
      await expect(pageA.getByRole("button", { name: /^Trash/ })).toContainText("2");

      // Device B edits Shared, reviving it via edit-beats-delete.
      await pageB.getByLabel("Page title").fill("Shared revived");
      await pageB.getByRole("button", { name: "Back to Personal" }).click();
      await expect(pageA.getByRole("button", { name: "Shared revived", exact: true })).toBeVisible();

      // Device A empties Trash: Doomed is permanently erased on both Devices, Shared revived stays live.
      await pageA.getByRole("button", { name: /^Trash/ }).click();
      const dialog = pageA.getByRole("dialog", { name: "Trash" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Empty trash" }).click();
      await dialog.getByRole("button", { name: "Confirm empty" }).click();
      await expect(dialog).toContainText("Trash is empty.");
      await dialog.getByRole("button", { name: "Close trash" }).click();

      await expect(pageA.getByRole("button", { name: "Shared revived", exact: true })).toBeVisible();
      await expect(pageB.getByRole("button", { name: "Shared revived", exact: true })).toBeVisible();
      await expect(pageB.getByRole("button", { name: "Doomed", exact: true })).toHaveCount(0);
      expect(errors).toEqual([]);
      await ctxA.close();
      await ctxB.close();
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });
});

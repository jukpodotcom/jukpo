import { rm } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { launchApp } from "./launch";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

async function setUpAsAda(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Studio");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
  await page.getByLabel("Password", { exact: true }).fill("first-pass-123");
  await page.getByLabel("Confirm password").fill("first-pass-123");
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

test.describe("Desktop App Settings and Account management", () => {
  test("persists appearance preferences across restarts and updates profile and security settings", async ({
    startServer,
  }) => {
    test.setTimeout(120_000);
    const server = await startServer();
    const first = await launchApp();
    let userData = first.userData;
    try {
      const { page } = first;
      await setUpAsAda(page, server);

      // App Settings opens via Cmd/Ctrl+, and is separate from Accounts.
      await page.keyboard.press("ControlOrMeta+Comma");
      const appSettings = page.getByRole("dialog", { name: "Settings" });
      await expect(appSettings).toBeVisible();
      await appSettings.getByText("Dark", { exact: true }).click();
      await appSettings.getByRole("radio", { name: "Delft" }).check({ force: true });
      await appSettings.getByText("Wide", { exact: true }).click();
      await appSettings.getByText("Large", { exact: true }).click();
      await appSettings.getByText("Nord", { exact: true }).click();

      const root = page.locator("html");
      await expect(root).toHaveAttribute("data-theme", "nord");
      await expect(root).toHaveAttribute("data-scheme", "dark");
      await expect(root).toHaveAttribute("data-accent", "delft");
      await expect(root).toHaveAttribute("data-page-width", "wide");
      await expect(root).toHaveAttribute("data-editor-size", "large");

      await page.keyboard.press("Escape");
      await expect(appSettings).toBeHidden();

      // Open Accounts dialog separately and update Display name, Password, and Recovery key.
      await page.getByRole("button", { name: "Accounts", exact: true }).click();
      const accounts = page.getByRole("dialog", { name: "Accounts" });
      await expect(accounts).toBeVisible();

      const displayNameInput = accounts.getByLabel("Display name");
      await expect(displayNameInput).toHaveValue("Ada Lovelace");
      await displayNameInput.fill("Ada Byron");
      await accounts.getByRole("button", { name: "Save", exact: true }).click();
      await expect(accounts.getByText("Display name saved.")).toBeVisible();
      await expect(accounts.getByRole("heading", { name: "Ada Byron" })).toBeVisible();

      // Password change: reject wrong current password, then succeed with real password.
      await accounts.getByRole("button", { name: "Change password" }).click();
      await accounts.getByLabel("Current password").fill("wrong-password-1");
      await accounts.getByLabel("New password", { exact: true }).fill("second-pass-456");
      await accounts.getByLabel("Confirm new password").fill("second-pass-456");
      await accounts.getByRole("button", { name: "Update password" }).click();
      await expect(accounts.getByText("Current password is wrong.")).toBeVisible();

      await accounts.getByLabel("Current password").fill("first-pass-123");
      await accounts.getByRole("button", { name: "Update password" }).click();
      await expect(accounts.getByText("Password updated.")).toBeVisible();

      // Recovery key rotation using the new password.
      await accounts.getByRole("button", { name: "Rotate recovery key" }).click();
      await expect(accounts.getByRole("list", { name: "New recovery key" }).getByRole("listitem")).toHaveCount(12);
      await accounts.getByLabel("I have saved these 12 words in a safe place.").check();
      await accounts.getByLabel("Current password").fill("second-pass-456");
      await accounts.getByRole("button", { name: "Replace recovery key" }).click();
      await expect(accounts.getByText("Recovery key replaced.")).toBeVisible();

      // Restart with the same userData and confirm preferences + updated display name persist.
      expect(first.errors).toEqual([]);
      await first.close({ keepUserData: true });

      const restarted = await launchApp(userData);
      userData = restarted.userData;
      try {
        const restartedPage = restarted.page;
        await expect(restartedPage.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
        await expect(restartedPage.getByRole("button", { name: "Account (Ada Byron)" })).toBeVisible();

        const restartedRoot = restartedPage.locator("html");
        await expect(restartedRoot).toHaveAttribute("data-theme", "nord");
        await expect(restartedRoot).toHaveAttribute("data-scheme", "dark");
        await expect(restartedRoot).toHaveAttribute("data-accent", "delft");
        await expect(restartedRoot).toHaveAttribute("data-page-width", "wide");
        await expect(restartedRoot).toHaveAttribute("data-editor-size", "large");

        // Log out and log back in with the new password.
        await restartedPage.getByRole("button", { name: "Accounts", exact: true }).click();
        const reopened = restartedPage.getByRole("dialog", { name: "Accounts" });
        await reopened.getByRole("button", { name: "Log out" }).click();
        await expect(restartedPage.getByRole("heading", { name: "Connect your server" })).toBeVisible();

        await restartedPage.getByLabel("Server address or invite link").fill(server.origin);
        await restartedPage.getByRole("button", { name: "Connect to Server" }).click();
        await restartedPage.getByRole("button", { name: "Log in to Studio" }).click();
        await restartedPage.getByLabel("Username").fill("ada");
        await restartedPage.getByLabel("Password").fill("second-pass-456");
        await restartedPage.getByRole("button", { name: "Log in" }).click();
        await expect(restartedPage.getByRole("button", { name: "Account (Ada Byron)" })).toBeVisible();
        expect(restarted.errors).toEqual([]);
      } finally {
        await restarted.close();
      }
    } finally {
      await first.close().catch(() => {});
      await rm(userData, { recursive: true, force: true });
    }
  });
});

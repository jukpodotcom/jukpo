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

      await page.getByRole("button", { name: "Write your first page" }).click();
      const body = page.getByRole("textbox", { name: "Page body" });
      await expect(body).toBeVisible();
      expect(await body.evaluate((el) => getComputedStyle(el).fontSize)).toBe("14px");
      expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("14px");

      const settingsBtn = page.getByRole("button", { name: "Settings", exact: true });
      await settingsBtn.focus();
      await page.keyboard.press("ControlOrMeta+Comma");
      const appSettings = page.getByRole("dialog", { name: "Settings" });
      await expect(appSettings).toBeVisible();

      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("Tab");
        const inside = await appSettings.evaluate((el) => el.contains(document.activeElement));
        expect(inside).toBe(true);
      }

      await appSettings.getByText("Dark", { exact: true }).click();
      await appSettings.getByText("Nord", { exact: true }).click();
      const accentTrigger = appSettings.getByRole("button", { name: "Accent color" });
      await expect(accentTrigger).toContainText("Theme default");
      await accentTrigger.click();
      const accentPopover = appSettings.getByRole("dialog", { name: "Choose accent color" });
      await accentPopover.getByLabel("Hex color").fill("#7aa2f7");
      await accentPopover.getByRole("button", { name: "Done" }).click();
      await expect(accentTrigger).toContainText("#7AA2F7");
      await expect(appSettings.getByRole("button", { name: "Reset", exact: true })).toBeVisible();
      await appSettings.getByText("Wide", { exact: true }).click();
      await appSettings.getByRole("group", { name: "Interface text size" }).getByText("Small", { exact: true }).click();
      await appSettings.getByRole("group", { name: "Editor text size" }).getByText("Large", { exact: true }).click();
      await appSettings.getByRole("switch", { name: "Editor bar" }).click();

      const root = page.locator("html");
      await expect(root).toHaveAttribute("data-theme", "nord");
      await expect(root).toHaveAttribute("data-scheme", "dark");
      await expect(root).toHaveAttribute("data-accent", "#7AA2F7");
      await expect(root).toHaveAttribute("data-page-width", "wide");
      await expect(root).toHaveAttribute("data-interface-size", "small");
      await expect(root).toHaveAttribute("data-editor-size", "large");

      await page.keyboard.press("Escape");
      await expect(appSettings).toBeHidden();
      await expect(settingsBtn).toBeFocused();
      expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("12px");
      expect(await body.evaluate((el) => getComputedStyle(el).fontSize)).toBe("17px");
      await expect(page.getByRole("toolbar", { name: "Formatting" })).toBeHidden();

      // Keyboard shortcut toggles the editor bar on the fly even while focused in the editor body.
      await body.click();
      await page.keyboard.press("ControlOrMeta+Shift+T");
      await expect(page.getByRole("toolbar", { name: "Formatting" })).toBeVisible();
      await page.keyboard.press("ControlOrMeta+Shift+T");
      await expect(page.getByRole("toolbar", { name: "Formatting" })).toBeHidden();

      await page.getByRole("button", { name: "Accounts", exact: true }).click();
      const accounts = page.getByRole("dialog", { name: "Accounts" });
      await expect(accounts).toBeVisible();

      const displayNameInput = accounts.getByLabel("Display name");
      await expect(displayNameInput).toHaveValue("Ada Lovelace");
      await displayNameInput.fill("");
      await accounts.getByRole("button", { name: "Save", exact: true }).click();
      await expect(accounts.getByText("Display name saved.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Account (ada)" })).toBeVisible();

      await displayNameInput.fill("Ada Byron");
      await accounts.getByRole("button", { name: "Save", exact: true }).click();
      await expect(accounts.getByText("Display name saved.")).toBeVisible();
      await expect(accounts.getByRole("heading", { name: "Ada Byron" })).toBeVisible();

      await accounts.getByRole("button", { name: "Change password" }).click();
      await accounts.getByLabel("Current password").fill("wrong-password-1");
      await accounts.getByLabel("New password", { exact: true }).fill("second-pass-456");
      await accounts.getByLabel("Confirm new password").fill("second-pass-456");
      await accounts.getByRole("button", { name: "Update password" }).click();
      await expect(accounts.getByText("Current password is wrong.")).toBeVisible();

      await accounts.getByLabel("Current password").fill("first-pass-123");
      await accounts.getByRole("button", { name: "Update password" }).click();
      await expect(accounts.getByText("Password updated.")).toBeVisible();

      await accounts.getByRole("button", { name: "Rotate recovery key" }).click();
      const wordItems = accounts.getByRole("list", { name: "New recovery key" }).getByRole("listitem");
      await expect(wordItems).toHaveCount(12);
      const rotatedWords = (await wordItems.locator(".mono").allTextContents()).map((w) => w.trim());
      await accounts.getByLabel("I have saved these 12 words in a safe place.").check();
      await accounts.getByLabel("Current password").fill("second-pass-456");
      await accounts.getByRole("button", { name: "Replace recovery key" }).click();
      await expect(accounts.getByText("Recovery key replaced.")).toBeVisible();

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
        await expect(restartedRoot).toHaveAttribute("data-accent", "#7AA2F7");
        await expect(restartedRoot).toHaveAttribute("data-page-width", "wide");
        await expect(restartedRoot).toHaveAttribute("data-interface-size", "small");
        await expect(restartedRoot).toHaveAttribute("data-editor-size", "large");
        expect(await restartedPage.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("12px");
        await restartedPage
          .getByRole("navigation", { name: "Space sidebar" })
          .getByRole("button", { name: "Untitled" })
          .click();
        await expect(restartedPage.getByRole("toolbar", { name: "Formatting" })).toBeHidden();

        await restartedPage.keyboard.press("ControlOrMeta+Comma");
        const reopenedSettings = restartedPage.getByRole("dialog", { name: "Settings" });
        await reopenedSettings.getByRole("button", { name: "Reset to defaults" }).click();
        await expect(reopenedSettings.getByRole("button", { name: "Defaults restored" })).toBeVisible();
        await expect(restartedRoot).toHaveAttribute("data-theme", "flynt");
        await expect(restartedRoot).not.toHaveAttribute("data-scheme");
        await expect(restartedRoot).not.toHaveAttribute("data-accent");
        await expect(restartedRoot).not.toHaveAttribute("data-page-width");
        await expect(restartedRoot).not.toHaveAttribute("data-interface-size");
        await expect(restartedRoot).not.toHaveAttribute("data-editor-size");
        expect(await restartedPage.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("14px");
        await restartedPage.keyboard.press("Escape");
        await expect(restartedPage.getByRole("toolbar", { name: "Formatting" })).toBeVisible();

        await restartedPage.getByRole("button", { name: "Accounts", exact: true }).click();
        const reopened = restartedPage.getByRole("dialog", { name: "Accounts" });
        await reopened.getByRole("button", { name: "Log out" }).click();
        await expect(restartedPage.getByRole("heading", { name: "Connect your server" })).toBeVisible();

        await restartedPage.getByLabel("Server address or invite link").fill(server.origin);
        await restartedPage.getByRole("button", { name: "Connect to Server" }).click();
        await restartedPage.getByRole("button", { name: "Log in to Studio" }).click();
        await restartedPage.getByLabel("Username").fill("ada");
        await restartedPage.getByRole("button", { name: "Forgot password?" }).click();
        await restartedPage.getByLabel("Recovery key").fill(rotatedWords.join(" "));
        await restartedPage.getByLabel("New password", { exact: true }).fill("recovered-pass-789");
        await restartedPage.getByLabel("Confirm new password").fill("recovered-pass-789");
        await restartedPage.getByRole("button", { name: "Reset password" }).click();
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

import { chromium, expect, type Page } from "@playwright/test";
import { startMobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const mobileViewport = { width: 390, height: 844 };

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
}

async function setUpOnPhone(page: Page, origin: string, server: RunningServer): Promise<void> {
  await page.goto(origin);
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Pocket Studio");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
  await page.getByLabel("Password", { exact: true }).fill("mobile-first-123");
  await page.getByLabel("Confirm password").fill("mobile-first-123");
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
}

test.describe("Mobile App Settings and Account management", () => {
  test("persists appearance preferences and updates display name, password, and recovery key without overflow", async ({
    startServer,
  }) => {
    test.setTimeout(120_000);
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({
          viewport: mobileViewport,
          hasTouch: true,
          isMobile: true,
        });
        const errors: string[] = [];
        try {
          const page = await context.newPage();
          page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
          page.on("console", (message) => {
            if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
          });

          await setUpOnPhone(page, bundle.origin, server);

          // App Settings is separate from Accounts and hides Desktop-only Page width.
          await page.getByRole("button", { name: "Settings", exact: true }).click();
          const appSettings = page.getByRole("dialog", { name: "Settings" });
          await expect(appSettings).toBeVisible();
          await expect(appSettings.getByText("Page width")).toHaveCount(0);
          await appSettings.getByText("Dark", { exact: true }).click();
          await appSettings.getByRole("radio", { name: "Fern" }).check({ force: true });
          await appSettings.getByText("Small", { exact: true }).click();
          await appSettings.getByText("Catppuccin", { exact: true }).click();
          await assertNoHorizontalOverflow(page);

          const root = page.locator("html");
          await expect(root).toHaveAttribute("data-theme", "catppuccin");
          await expect(root).toHaveAttribute("data-scheme", "dark");
          await expect(root).toHaveAttribute("data-accent", "fern");
          await expect(root).toHaveAttribute("data-editor-size", "small");

          await appSettings.getByRole("button", { name: "Close" }).click();
          await expect(appSettings).toBeHidden();

          // Reload and verify preferences persist.
          await page.reload();
          await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
          await expect(root).toHaveAttribute("data-theme", "catppuccin");
          await expect(root).toHaveAttribute("data-scheme", "dark");
          await expect(root).toHaveAttribute("data-accent", "fern");
          await expect(root).toHaveAttribute("data-editor-size", "small");

          // Open Accounts and update Display name, Password, and Recovery key.
          await page.getByRole("button", { name: "Accounts", exact: true }).click();
          const accounts = page.getByRole("dialog", { name: "Accounts" });
          await expect(accounts).toBeVisible();
          await accounts.getByRole("button", { name: /@ada\b/ }).click();
          await assertNoHorizontalOverflow(page);

          await accounts.getByLabel("Display name").fill("Ada Byron");
          await accounts.getByRole("button", { name: "Save", exact: true }).click();
          await expect(accounts.getByText("Display name saved.")).toBeVisible();

          await accounts.getByRole("button", { name: "Change password" }).click();
          await accounts.getByLabel("Current password").fill("mobile-first-123");
          await accounts.getByLabel("New password", { exact: true }).fill("mobile-second-456");
          await accounts.getByLabel("Confirm new password").fill("mobile-second-456");
          await accounts.getByRole("button", { name: "Update password" }).click();
          await expect(accounts.getByText("Password updated.")).toBeVisible();

          await accounts.getByRole("button", { name: "Rotate recovery key" }).click();
          await expect(accounts.getByRole("list", { name: "New recovery key" }).getByRole("listitem")).toHaveCount(12);
          await assertNoHorizontalOverflow(page);
          await accounts.getByLabel("I have saved these 12 words in a safe place.").check();
          await accounts.getByLabel("Current password").fill("mobile-second-456");
          await accounts.getByRole("button", { name: "Replace recovery key" }).click();
          await expect(accounts.getByText("Recovery key replaced.")).toBeVisible();

          // Log out and log back in with the updated password.
          await accounts.getByRole("button", { name: "Log out" }).click();
          await expect(page.getByRole("heading", { name: "Connect your server" })).toBeVisible();
          await page.getByLabel("Server address or invite link").fill(server.origin);
          await page.getByRole("button", { name: "Connect to Server" }).click();
          await page.getByRole("button", { name: "Log in to Pocket Studio" }).click();
          await page.getByLabel("Username").fill("ada");
          await page.getByLabel("Password").fill("mobile-second-456");
          await page.getByRole("button", { name: "Log in" }).click();
          await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
          await expect(page.getByText("Ada Byron")).toBeVisible();
          await assertNoHorizontalOverflow(page);

          expect(errors).toEqual([]);
        } finally {
          await context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });
});

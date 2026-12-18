import { chromium, expect, type Page } from "@playwright/test";
import { startMobileBundleServer } from "./mobile-server";
import { test } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const mobileViewport = { width: 390, height: 844 };

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
}

async function expectSignedInAs(page: Page, username: string, serverName: string): Promise<void> {
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.getByRole("group", { name: serverName })).toBeVisible();
  await expect(dialog.getByText(`@${username}`)).toBeVisible();
}

async function openAccountInSettings(page: Page, username: string): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: new RegExp(`@${username}\\b`) }).click();
  await expect(dialog.getByRole("button", { name: "Log out" })).toBeVisible();
}

test.describe("Mobile onboarding and auth flows", () => {
  test("runs setup, reload persistence, invite join, logout, re-login, and recovery reset on mobile viewport", async ({
    startServer,
  }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        // 1. Device 1 (mobile): fresh server setup, reload persistence, and invite creation.
        const context1 = await browser.newContext({
          viewport: mobileViewport,
          hasTouch: true,
          isMobile: true,
        });
        const errors1: string[] = [];
        let adminRecoveryWords: string[];
        let inviteUrl: string;
        try {
          const page = await context1.newPage();
          page.on("pageerror", (error) => errors1.push(`pageerror: ${error.message}`));
          page.on("console", (message) => {
            if (message.type() === "error") errors1.push(`console.error: ${message.text()}`);
          });

          await page.goto(bundle.origin);
          await expect(page.getByRole("heading", { name: "Connect your server" })).toBeVisible();
          await assertNoHorizontalOverflow(page);

          // Rejects insecure remote http:// address (S3).
          await page.getByLabel("Server address or invite link").fill("http://notes.example.com");
          await page.getByRole("button", { name: "Connect to Server" }).click();
          await expect(page.getByRole("alert")).toContainText("https://");

          // Connects to real server over CORS -> Step 1 setup code.
          await page.getByLabel("Server address or invite link").fill(server.origin);
          await page.getByRole("button", { name: "Connect to Server" }).click();
          await expect(page.getByRole("heading", { name: "Set up your server" })).toBeVisible();

          await page.getByLabel("Setup code").fill(server.setupCode);
          await page.getByRole("button", { name: "Continue" }).click();

          // Step 2: Name server.
          await expect(page.getByRole("heading", { name: "Name your server" })).toBeVisible();
          await page.getByLabel("Server name").fill("Pocket Notes");
          await page.getByRole("button", { name: "Continue" }).click();

          // Step 3: Create admin account.
          await expect(page.getByRole("heading", { name: "Create your admin account" })).toBeVisible();
          await page.getByLabel("Username").fill("ada");
          await page.getByLabel("Display name (optional)").fill("Ada");
          await page.getByLabel("Password", { exact: true }).fill("mobile-pass-123");
          await page.getByLabel("Confirm password").fill("mobile-pass-123");
          await page.getByRole("button", { name: "Continue" }).click();

          // Step 4: Recovery key save + confirmation (verify no horizontal overflow on 2-col grid).
          await assertNoHorizontalOverflow(page);
          adminRecoveryWords = await confirmRecoveryKey(page);
          await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
          await assertNoHorizontalOverflow(page);

          // Reload page -> session persists via mobile SecretStore.
          await page.reload();
          await expectSignedInAs(page, "ada", "Pocket Notes");
          await assertNoHorizontalOverflow(page);

          // Create a one-time invite link from Manage server.
          const settings = page.getByRole("dialog", { name: "Settings" });
          await settings.getByRole("button", { name: "Manage server" }).click();
          await settings.getByRole("button", { name: "Create invite" }).click();
          const inviteCode = settings.locator("code");
          await expect(inviteCode).toContainText(`${server.origin}/invite/`);
          inviteUrl = (await inviteCode.textContent()) ?? "";
          await assertNoHorizontalOverflow(page);
          expect(errors1).toEqual([]);
        } finally {
          await context1.close();
        }

        // 2. Device 2 (mobile): invite join, used-invite refusal, logout, login, and recovery reset.
        const context2 = await browser.newContext({
          viewport: mobileViewport,
          hasTouch: true,
          isMobile: true,
        });
        const errors2: string[] = [];
        try {
          const page = await context2.newPage();
          page.on("pageerror", (error) => errors2.push(`pageerror: ${error.message}`));
          page.on("console", (message) => {
            if (message.type() !== "error") return;
            // Intentional wrong-password login test returns HTTP 401 from fetch() inside the mobile WebView.
            if (message.text().includes("status of 401 (Unauthorized)")) return;
            errors2.push(`console.error: ${message.text()}`);
          });

          await page.goto(bundle.origin);
          await page.getByLabel("Server address or invite link").fill(inviteUrl);
          await page.getByRole("button", { name: "Join via Invite" }).click();
          await expect(page.getByRole("heading", { name: "Join Pocket Notes" })).toBeVisible();
          await expect(page.getByText("Invited by Ada")).toBeVisible();

          await page.getByRole("button", { name: "Create account" }).click();
          await page.getByLabel("Username").fill("ada");
          await expect(page.getByRole("alert")).toContainText("@ada is taken");

          await page.getByLabel("Username").fill("sam");
          await expect(page.getByText("@sam is available")).toBeVisible();
          await page.getByLabel("Display name (optional)").fill("Sam");
          await page.getByLabel("Password", { exact: true }).fill("sam-mobile-123");
          await page.getByLabel("Confirm password").fill("sam-mobile-123");
          await page.getByRole("button", { name: "Continue" }).click();

          await confirmRecoveryKey(page);
          await expectSignedInAs(page, "sam", "Pocket Notes");

          // Reusing the invite reports already used.
          await page.getByRole("button", { name: "Add a server" }).click();
          await page.getByLabel("Server address or invite link").fill(inviteUrl);
          await page.getByRole("button", { name: "Join via Invite" }).click();
          await expect(page.getByRole("alert")).toContainText("already been used");
          await page.getByRole("button", { name: "Paste another link" }).click();
          await page.getByRole("button", { name: "Back to your accounts" }).click();

          // Log out Sam, log in as Ada, then reset Ada's password via recovery key.
          await expectSignedInAs(page, "sam", "Pocket Notes");
          await openAccountInSettings(page, "sam");
          await page.getByRole("button", { name: "Log out" }).click();
          await page.getByLabel("Server address or invite link").fill(server.origin);
          await page.getByRole("button", { name: "Connect to Server" }).click();
          await page.getByRole("button", { name: "Log in to Pocket Notes" }).click();

          await page.getByLabel("Username").fill("@Ada");
          await page.getByLabel("Password").fill("mobile-pass-123");
          await page.getByRole("button", { name: "Log in" }).click();
          await expectSignedInAs(page, "ada", "Pocket Notes");

          await openAccountInSettings(page, "ada");
          await page.getByRole("button", { name: "Log out" }).click();
          await page.getByLabel("Server address or invite link").fill(server.origin);
          await page.getByRole("button", { name: "Connect to Server" }).click();
          await page.getByRole("button", { name: "Log in to Pocket Notes" }).click();
          await page.getByLabel("Username").fill("ada");
          await page.getByRole("button", { name: "Forgot password?" }).click();

          await page.getByLabel("Recovery key").fill(adminRecoveryWords.join(" "));
          await page.getByLabel("New password", { exact: true }).fill("mobile-recovered-456");
          await page.getByLabel("Confirm new password").fill("mobile-recovered-456");
          await page.getByRole("button", { name: "Reset password" }).click();
          await expectSignedInAs(page, "ada", "Pocket Notes");

          // Confirm old password fails and recovered password succeeds.
          await openAccountInSettings(page, "ada");
          await page.getByRole("button", { name: "Log out" }).click();
          await page.getByLabel("Server address or invite link").fill(server.origin);
          await page.getByRole("button", { name: "Connect to Server" }).click();
          await page.getByRole("button", { name: "Log in to Pocket Notes" }).click();
          await page.getByLabel("Username").fill("ada");
          await page.getByLabel("Password").fill("mobile-pass-123");
          await page.getByRole("button", { name: "Log in" }).click();
          await expect(page.getByRole("alert")).toContainText("isn't right");

          await page.getByLabel("Password").fill("mobile-recovered-456");
          await page.getByRole("button", { name: "Log in" }).click();
          await expectSignedInAs(page, "ada", "Pocket Notes");
          expect(errors2).toEqual([]);
        } finally {
          await context2.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });
});

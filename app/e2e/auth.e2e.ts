import { rm } from "node:fs/promises";
import { expect } from "@playwright/test";
import { launchApp } from "./launch";
import { test } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

test.describe("Desktop onboarding and auth flows", () => {
  test("sets up a fresh server, persists across restart, invites a member, logs out, re-logs in, and resets password", async ({
    startServer,
  }) => {
    const server = await startServer();

    // 1. Fresh server setup on Device 1, then relaunch with the same userData to verify persistence.
    const device1 = await launchApp();
    let adminRecoveryWords: string[];
    let inviteUrl: string;
    try {
      try {
        const { page } = device1;
        await expect(page.getByRole("heading", { name: "Connect your server" })).toBeVisible();

        // Rejects insecure remote http:// address (S3).
        await page.getByLabel("Server address or invite link").fill("http://notes.example.com");
        await page.getByRole("button", { name: "Connect to Server" }).click();
        await expect(page.getByRole("alert")).toContainText("https://");

        // Connects to local test server -> Step 1 setup code.
        await page.getByLabel("Server address or invite link").fill(server.origin);
        await page.getByRole("button", { name: "Connect to Server" }).click();
        await expect(page.getByRole("heading", { name: "Set up your server" })).toBeVisible();

        // Rejects short and wrong setup codes.
        await page.getByLabel("Setup code").fill("SHORT");
        await page.getByRole("button", { name: "Continue" }).click();
        await expect(page.getByRole("alert")).toContainText("8 letters and numbers");

        await page.getByLabel("Setup code").fill("ZZZZ-ZZZZ");
        await page.getByRole("button", { name: "Continue" }).click();
        await expect(page.getByRole("alert")).toContainText("isn't right");

        // Accepts valid setup code (with lowercase + spaces).
        await page
          .getByLabel("Setup code")
          .fill(`${server.setupCode.slice(0, 4).toLowerCase()} ${server.setupCode.slice(4)}`);
        await page.getByRole("button", { name: "Continue" }).click();

        // Step 2: Name server.
        await expect(page.getByRole("heading", { name: "Name your server" })).toBeVisible();
        await page.getByLabel("Server name").fill("Workshop");
        await page.getByRole("button", { name: "Continue" }).click();

        // Step 3: Create admin account.
        await expect(page.getByRole("heading", { name: "Create your admin account" })).toBeVisible();
        await page.getByLabel("Username").fill("Ada");
        await expect(page.getByLabel("Username")).toHaveValue("ada");
        await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
        await page.getByLabel("Password", { exact: true }).fill("first-password-123");
        await page.getByLabel("Confirm password").fill("mismatch-123");
        await page.getByRole("button", { name: "Continue" }).click();
        await expect(page.getByRole("alert")).toContainText("don't match");

        await page.getByLabel("Confirm password").fill("first-password-123");
        await page.getByRole("button", { name: "Continue" }).click();

        // Step 4: Recovery key save + confirmation -> lands in Desktop workspace with Personal space bootstrapped.
        adminRecoveryWords = await confirmRecoveryKey(page);
        await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
        await page.getByRole("button", { name: "Accounts" }).click();
        const accountsDialog = page.getByRole("dialog", { name: "Accounts" });
        await expect(accountsDialog).toBeVisible();
        await expect(accountsDialog.getByText("@ada")).toBeVisible();
        await expect(accountsDialog.getByText("Workshop")).toBeVisible();
        expect(device1.errors).toEqual([]);
      } finally {
        await device1.close({ keepUserData: true });
      }

      let relaunched: Awaited<ReturnType<typeof launchApp>> | undefined;
      try {
        relaunched = await launchApp(device1.userData);
        const { page } = relaunched;
        await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
        await page.getByRole("button", { name: "Accounts" }).click();
        const accountsDialog = page.getByRole("dialog", { name: "Accounts" });
        await expect(accountsDialog.getByText("@ada")).toBeVisible();
        await expect(accountsDialog.getByText("Workshop")).toBeVisible();

        await page.getByRole("button", { name: "Invite" }).click();
        const inviteCode = page.locator("code");
        await expect(inviteCode).toContainText(`${server.origin}/invite/`);
        inviteUrl = (await inviteCode.textContent()) ?? "";
        expect(relaunched.errors).toEqual([]);
      } finally {
        await relaunched?.close();
      }
    } finally {
      await rm(device1.userData, { recursive: true, force: true });
    }

    // 3. Join as a second user on Device 2 using the invite link, then verify invite cannot be reused.
    const device2 = await launchApp();
    try {
      const { page } = device2;
      await page.getByLabel("Server address or invite link").fill(inviteUrl);
      await page.getByRole("button", { name: "Join via Invite" }).click();
      await expect(page.getByRole("heading", { name: "Join Workshop" })).toBeVisible();
      await expect(page.getByText("Invited by Ada Lovelace")).toBeVisible();

      await page.getByRole("button", { name: "Create account" }).click();
      await page.getByLabel("Username").fill("ada");
      await expect(page.getByRole("alert")).toContainText("@ada is taken");

      await page.getByLabel("Username").fill("sam");
      await expect(page.getByText("@sam is available")).toBeVisible();
      await page.getByLabel("Display name (optional)").fill("Sam");
      await page.getByLabel("Password", { exact: true }).fill("sam-password-123");
      await page.getByLabel("Confirm password").fill("sam-password-123");
      await page.getByRole("button", { name: "Continue" }).click();

      await confirmRecoveryKey(page);
      await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
      await page.getByRole("button", { name: "Accounts" }).click();
      const samDialog = page.getByRole("dialog", { name: "Accounts" });
      await expect(samDialog.getByText("@sam")).toBeVisible();
      await expect(samDialog.getByText("Workshop")).toBeVisible();

      // Reusing the same invite link reports already used.
      await page.getByRole("button", { name: "Add a server" }).click();
      await page.getByLabel("Server address or invite link").fill(inviteUrl);
      await page.getByRole("button", { name: "Join via Invite" }).click();
      await expect(page.getByRole("alert")).toContainText("already been used");
      await page.getByRole("button", { name: "Paste another link" }).click();
      await page.getByRole("button", { name: "Back to your accounts" }).click();

      // Log out Sam, then test LogIn + RecoverPassword as Ada.
      await page.getByRole("button", { name: "Accounts" }).click();
      await page.getByRole("button", { name: "Log out" }).click();
      await expect(page.getByRole("heading", { name: "Connect your server" })).toBeVisible();

      await page.getByLabel("Server address or invite link").fill(server.origin);
      await page.getByRole("button", { name: "Connect to Server" }).click();
      await page.getByRole("button", { name: "Log in to Workshop" }).click();

      // Wrong password error, then successful login with @Ada normalization.
      await page.getByLabel("Username").fill("@Ada");
      await page.getByLabel("Password").fill("wrong-password");
      await page.getByRole("button", { name: "Log in" }).click();
      await expect(page.getByRole("alert")).toContainText("isn't right");

      await page.getByLabel("Password").fill("first-password-123");
      await page.getByRole("button", { name: "Log in" }).click();
      await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
      await page.getByRole("button", { name: "Accounts" }).click();
      const adaLoginDialog = page.getByRole("dialog", { name: "Accounts" });
      await expect(adaLoginDialog.getByText("@ada")).toBeVisible();
      await expect(adaLoginDialog.getByText("Workshop")).toBeVisible();
      await page.getByRole("button", { name: "Log out" }).click();
      await page.getByLabel("Server address or invite link").fill(server.origin);
      await page.getByRole("button", { name: "Connect to Server" }).click();
      await page.getByRole("button", { name: "Log in to Workshop" }).click();
      await page.getByLabel("Username").fill("ada");
      await page.getByRole("button", { name: "Forgot password?" }).click();

      await expect(page.getByRole("heading", { name: "Reset your password on Workshop" })).toBeVisible();
      await page.getByLabel("Recovery key").fill([...adminRecoveryWords].reverse().join(" "));
      await page.getByLabel("New password", { exact: true }).fill("recovered-password-456");
      await page.getByLabel("Confirm new password").fill("recovered-password-456");
      await page.getByRole("button", { name: "Reset password" }).click();
      await expect(page.getByRole("alert")).toContainText("recovery key isn't right");

      await page.getByLabel("Recovery key").fill(adminRecoveryWords.join(" "));
      await page.getByRole("button", { name: "Reset password" }).click();
      await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
      await page.getByRole("button", { name: "Accounts" }).click();
      const adaResetDialog = page.getByRole("dialog", { name: "Accounts" });
      await expect(adaResetDialog.getByText("@ada")).toBeVisible();
      await expect(adaResetDialog.getByText("Workshop")).toBeVisible();

      // Log out, verify old password fails and recovered password succeeds.
      await page.getByRole("button", { name: "Log out" }).click();
      await page.getByLabel("Server address or invite link").fill(server.origin);
      await page.getByRole("button", { name: "Connect to Server" }).click();
      await page.getByRole("button", { name: "Log in to Workshop" }).click();
      await page.getByLabel("Username").fill("ada");
      await page.getByLabel("Password").fill("first-password-123");
      await page.getByRole("button", { name: "Log in" }).click();
      await expect(page.getByRole("alert")).toContainText("isn't right");

      await page.getByLabel("Password").fill("recovered-password-456");
      await page.getByRole("button", { name: "Log in" }).click();
      await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
      await page.getByRole("button", { name: "Accounts" }).click();
      const adaFinalDialog = page.getByRole("dialog", { name: "Accounts" });
      await expect(adaFinalDialog.getByText("@ada")).toBeVisible();
      await expect(adaFinalDialog.getByText("Workshop")).toBeVisible();

      expect(device2.errors).toEqual([]);
    } finally {
      await device2.close();
    }
  });
});

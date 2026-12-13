// Captures light and dark Desktop and Mobile screenshots across onboarding and auth screens.
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { chromium, expect, type Page } from "@playwright/test";
import { launchApp } from "./launch";
import { startMobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const outDir = path.resolve(import.meta.dirname, "../test-results/screenshots");

async function captureThemes(page: Page, dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.screenshot({ path: path.join(dir, `${name}-${theme}.png`), fullPage: true, animations: "disabled" });
  }
}

async function captureAuthScreens(page: Page, server: RunningServer, platform: "desktop" | "mobile"): Promise<void> {
  const dir = path.join(outDir, platform, "auth");

  await expect(page.getByRole("heading", { name: "Connect your server" })).toBeVisible();
  await page.waitForTimeout(1_600);
  await captureThemes(page, dir, "01-connect");

  // Step 1: Setup code
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: /Connect to Server/ }).click();
  await expect(page.getByRole("heading", { name: "Set up your server" })).toBeVisible();
  await captureThemes(page, dir, "02-setup-code");

  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 2: Server name
  await expect(page.getByRole("heading", { name: "Name your server" })).toBeVisible();
  await captureThemes(page, dir, "03-setup-name");

  await page.getByLabel("Server name").fill("Field Notes");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3: Admin account
  await expect(page.getByRole("heading", { name: "Create your admin account" })).toBeVisible();
  await captureThemes(page, dir, "04-setup-account");

  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
  await page.getByLabel("Password", { exact: true }).fill("field-pass-123");
  await page.getByLabel("Confirm password").fill("field-pass-123");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 4: Recovery key + confirmation
  await expect(page.getByRole("heading", { name: "Save your recovery key" })).toBeVisible();
  await captureThemes(page, dir, "05-recovery-key");

  await confirmRecoveryKey(page, () => captureThemes(page, dir, "06-recovery-confirm"));

  // Signed-in shell + invite creation
  if (platform === "desktop") {
    await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
    await page.getByRole("button", { name: "Accounts" }).click();
    const accountsDialog = page.getByRole("dialog", { name: "Accounts" });
    await expect(accountsDialog.getByText("@ada")).toBeVisible();
    await expect(accountsDialog.getByText("Field Notes")).toBeVisible();
    await page.getByRole("button", { name: "Invite" }).click();
  } else {
    await expect(page.getByText("@ada · Field Notes (admin)")).toBeVisible();
    await page.getByRole("button", { name: "Create invite" }).click();
  }
  const inviteCode = page.locator("code");
  await expect(inviteCode).toContainText(`${server.origin}/invite/`);
  const inviteUrl = (await inviteCode.textContent()) ?? "";
  await captureThemes(page, dir, "07-signed-in");

  // Log out -> Connect -> Log in
  await page.getByRole("button", { name: "Log out" }).click();
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: /Connect to Server/ }).click();
  await page.getByRole("button", { name: "Log in to Field Notes" }).click();
  await expect(page.getByRole("heading", { name: "Log in to Field Notes" })).toBeVisible();
  await captureThemes(page, dir, "08-login");

  // Recover password
  await page.getByLabel("Username").fill("ada");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password on Field Notes" })).toBeVisible();
  await captureThemes(page, dir, "09-recover");

  // Join server via invite link
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Log in to Field Notes" })).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByLabel("Server address or invite link").fill(inviteUrl);
  await page.getByRole("button", { name: /Join via Invite/ }).click();
  await expect(page.getByRole("heading", { name: "Join Field Notes" })).toBeVisible();
  await expect(page.getByText("Invited by Ada Lovelace")).toBeVisible();
  await captureThemes(page, dir, "10-join");
}

test.describe("Auth screenshots", () => {
  test.beforeAll(async () => {
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
  });

  test("captures Desktop onboarding and auth screens in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const app = await launchApp();
    try {
      await captureAuthScreens(app.page, server, "desktop");
      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("captures Desktop workspace shell screens in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const app = await launchApp();
    try {
      const { page } = app;
      const dir = path.join(outDir, "desktop", "workspace");

      await page.getByLabel("Server address or invite link").fill(server.origin);
      await page.getByRole("button", { name: /Connect to Server/ }).click();
      await page.getByLabel("Setup code").fill(server.setupCode);
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByLabel("Server name").fill("Field Notes");
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByLabel("Username").fill("ada");
      await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
      await page.getByLabel("Password", { exact: true }).fill("field-pass-123");
      await page.getByLabel("Confirm password").fill("field-pass-123");
      await page.getByRole("button", { name: "Continue" }).click();
      await confirmRecoveryKey(page);

      await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
      await page.getByRole("button", { name: "New folder" }).click();
      await page.getByLabel("Folder name").fill("Fieldwork");
      await page.getByLabel("Folder name").press("Enter");
      await page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "New note" }).click();
      await page.getByRole("button", { name: "Change note icon" }).click();
      await page.getByRole("combobox", { name: "Search icons" }).fill("compass");
      await page.getByRole("option", { name: "Compass" }).first().click();

      await page.getByRole("button", { name: "New space" }).click();
      await page.getByLabel("Space name").fill("Research");
      await page.getByRole("button", { name: "Create space" }).click();
      await page.getByRole("button", { name: "Space options" }).click();
      await page.getByRole("menuitem", { name: "Edit space…" }).click();
      await page.getByRole("radio", { name: "Delft" }).click();
      await page.getByRole("tab", { name: "Icon" }).click();
      await page.getByRole("option", { name: "Flask Conical", exact: true }).click();
      await captureThemes(page, dir, "03-edit-space-dialog");
      await page.getByRole("button", { name: "Save" }).click();

      await page.getByRole("button", { name: "Personal", exact: true }).click();
      await expect(page.getByRole("button", { name: "Fieldwork", exact: true })).toBeVisible();
      await captureThemes(page, dir, "01-workspace-space");

      await page.evaluate(() => {
        document.documentElement.dataset.platform = "mac";
      });
      await captureThemes(page, dir, "02-workspace-mac");

      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("captures Mobile onboarding and auth screens in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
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
          await page.goto(bundle.origin);
          await captureAuthScreens(page, server, "mobile");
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

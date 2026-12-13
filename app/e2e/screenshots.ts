// Captures light and dark Desktop and Mobile screenshots across onboarding, auth, and workspace screens.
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

async function setUpFieldNotes(page: Page, server: RunningServer): Promise<void> {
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
}

// Fills the open Desktop Note with a realistic mix of Blocks and marks for the workspace screenshots.
async function writeSurveyNote(page: Page): Promise<void> {
  await page.getByRole("textbox", { name: "Note title" }).click();
  await page.keyboard.type("Ridge survey");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## Plan\nWalk the north ridge at first light and log every ");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("lichen colony");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type(" above the tree line.\n- Pack the field kit\nCheck the ");
  await page.keyboard.press("ControlOrMeta+i");
  await page.keyboard.type("tide tables");
  await page.keyboard.press("ControlOrMeta+i");
  await page.keyboard.type("\n\n[ ] Charge the GPS\nPrint the trail map\n\n> Leave no trace.\n\n``` ");
  await page.keyboard.type("waypoints: 14");
  const body = page.getByLabel("Note body");
  await body.locator('ul[data-type="taskList"] > li').first().getByRole("checkbox").check();
  await expect(body.locator("pre code")).toHaveText("waypoints: 14");
}

async function nameInSheet(page: Page, title: string, name: string, confirm: string): Promise<void> {
  const sheet = page.getByRole("dialog", { name: title });
  await sheet.getByRole("textbox").fill(name);
  await sheet.getByRole("button", { name: confirm }).click();
  await expect(sheet).toBeHidden();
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

  // Signed-in workspace + invite creation
  if (platform === "desktop") {
    await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
  } else {
    await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
  }
  await page.getByRole("button", { name: "Accounts" }).click();
  const accountsDialog = page.getByRole("dialog", { name: "Accounts" });
  await expect(accountsDialog.getByText("@ada")).toBeVisible();
  await expect(accountsDialog.getByText("Field Notes")).toBeVisible();
  await page.getByRole("button", { name: "Invite" }).click();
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

      await setUpFieldNotes(page, server);

      await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
      await page.getByRole("button", { name: "New folder" }).click();
      await page.getByLabel("Folder name").fill("Fieldwork");
      await page.getByLabel("Folder name").press("Enter");
      await page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "New note" }).click();
      await page.getByRole("button", { name: "Change note icon" }).click();
      await page.getByRole("combobox", { name: "Search icons" }).fill("compass");
      await page.getByRole("option", { name: "Compass" }).first().click();
      await writeSurveyNote(page);
      await expect(page.getByRole("tab", { name: "Ridge survey" })).toBeVisible();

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

  test("captures Mobile workspace navigation screens in light and dark mode", async ({ startServer }) => {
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
          const dir = path.join(outDir, "mobile", "workspace");
          await page.goto(bundle.origin);
          await setUpFieldNotes(page, server);
          await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();

          // Fill Personal with a folder, notes, and icons.
          await page.getByRole("button", { name: /^Personal/ }).click();
          await page.getByRole("button", { name: "New folder" }).click();
          await nameInSheet(page, "New folder", "Fieldwork", "Create folder");
          await page.getByRole("button", { name: "New note" }).click();
          await page.getByRole("button", { name: "Change note icon" }).click();
          await page.getByRole("combobox", { name: "Search icons" }).fill("compass");
          await page.getByRole("option", { name: "Compass" }).first().click();
          await page.getByRole("button", { name: "Back to Personal" }).click();
          await page.getByRole("button", { name: /^Fieldwork/ }).click();
          await page.getByRole("button", { name: "New folder" }).click();
          await nameInSheet(page, "New folder", "Survey sites", "Create folder");
          await page.getByRole("button", { name: "New note" }).click();
          await expect(page.getByRole("textbox", { name: "Note title" })).toBeFocused();
          await page.keyboard.type("Tide pools");
          await page.keyboard.press("Enter");
          await page.keyboard.type("Low water at 06:40. Bring the ");
          const toolbar = page.getByRole("toolbar", { name: "Formatting" });
          await toolbar.getByRole("button", { name: "Bold" }).tap();
          await page.keyboard.type("red bucket");
          await toolbar.getByRole("button", { name: "Bold" }).tap();
          await page.keyboard.type(".\nTo count");
          await toolbar.getByRole("button", { name: "Heading 2" }).tap();
          await page.keyboard.press("Enter");
          await toolbar.getByRole("button", { name: "Checklist" }).tap();
          await page.keyboard.type("Sea stars\nAnemones\nHermit crabs");
          await expect(page.getByLabel("Note body").locator('ul[data-type="taskList"] > li')).toHaveCount(3);
          await page
            .getByLabel("Note body")
            .locator('ul[data-type="taskList"] > li')
            .first()
            .getByRole("checkbox")
            .tap();
          await toolbar.getByRole("button", { name: "Undo" }).scrollIntoViewIfNeeded();
          await captureThemes(page, dir, "04-note");
          await page.getByRole("button", { name: "Back to Fieldwork" }).click();
          await expect(page.getByRole("navigation", { name: "Folder path" })).toBeVisible();
          await captureThemes(page, dir, "03-folder");

          await page.getByRole("button", { name: "Options for Survey sites" }).click();
          await expect(page.getByRole("menu", { name: "Survey sites" })).toBeVisible();
          await captureThemes(page, dir, "05-item-actions");
          await page.getByRole("button", { name: "Cancel" }).click();

          await page.getByRole("button", { name: "Back to Personal" }).click();
          await expect(page.getByRole("button", { name: /^Fieldwork/ })).toBeVisible();
          await captureThemes(page, dir, "02-space-contents");

          // Second space with a custom Look, then the Spaces list.
          await page.getByRole("button", { name: "Back to Spaces" }).click();
          await page.getByRole("button", { name: "New space" }).click();
          await expect(page.getByRole("dialog", { name: "New space" })).toBeVisible();
          await page.getByRole("dialog", { name: "New space" }).getByRole("textbox").fill("Research");
          await captureThemes(page, dir, "06-new-space-sheet");
          await page.getByRole("dialog", { name: "New space" }).getByRole("button", { name: "Create space" }).click();
          await page.getByRole("button", { name: "Space options" }).click();
          await page.getByRole("menuitem", { name: "Edit space…" }).click();
          await page.getByRole("radio", { name: "Delft" }).click();
          await page.getByRole("tab", { name: "Icon" }).click();
          await page.getByRole("option", { name: "Flask Conical", exact: true }).click();
          await captureThemes(page, dir, "07-edit-space-dialog");
          await page.getByRole("button", { name: "Save" }).click();
          await page.getByRole("button", { name: "Back to Spaces" }).click();
          await expect(page.getByRole("button", { name: /^Research/ })).toBeVisible();
          await expect(page.getByRole("button", { name: /^Personal/ })).toContainText("2 notes · 2 folders");
          await captureThemes(page, dir, "01-spaces");

          await page.getByRole("button", { name: "Accounts" }).click();
          await expect(page.getByRole("dialog", { name: "Accounts" })).toBeVisible();
          await captureThemes(page, dir, "08-accounts");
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

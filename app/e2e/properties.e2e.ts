import { chromium, expect, type Page } from "@playwright/test";
import { launchApp } from "./launch";
import { startMobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const mobileViewport = { width: 390, height: 844 };

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Field Notes");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada");
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-99");
  await page.getByLabel("Confirm password").fill("correct-horse-99");
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
}

async function addProperty(page: Page, name: string, type: string): Promise<void> {
  await page.getByRole("button", { name: "Add property" }).click();
  await page.getByLabel("New property name").fill(name);
  await page.getByLabel("New property type").selectOption(type);
  await page.getByRole("button", { name: "Add", exact: true }).click();
}

test.describe("Page properties", () => {
  test("edits, renames, links, collapses, and persists all 7 property types on Desktop", async ({ startServer }) => {
    const server = await startServer();
    const device = await launchApp();

    try {
      try {
        const { page } = device;
        await setUpAdmin(page, server);
        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
        await expect(sidebar).toBeVisible();

        const createPage = async (title: string) => {
          await sidebar.getByRole("button", { name: "New", exact: true }).click();
          await page.getByRole("menuitem", { name: "New page" }).click();
          await page.getByLabel("Page title").fill(title);
          await expect(sidebar.getByRole("button", { name: title, exact: true })).toBeVisible();
        };

        await createPage("Reference");
        await createPage("Field report");

        const props = page.getByRole("region", { name: "Page properties" });
        await addProperty(page, "status", "text");
        await props.getByLabel("status", { exact: true }).fill("Draft");

        await addProperty(page, "priority", "number");
        const priorityInput = props.getByLabel("priority", { exact: true });
        await expect(priorityInput).toBeFocused();
        await priorityInput.pressSequentially("1.05");
        await expect(priorityInput).toHaveValue("1.05");

        await addProperty(page, "published", "checkbox");
        await props.getByLabel("published", { exact: true }).check();

        await addProperty(page, "due", "date");
        await props.getByLabel("due", { exact: true }).fill("2026-12-25");

        await addProperty(page, "authors", "list");
        await props.getByLabel("Add to authors").fill("Ada");
        await props.getByLabel("Add to authors").press("Enter");
        await props.getByLabel("Add to authors").fill("Grace");
        await props.getByLabel("Add to authors").press("Enter");

        await addProperty(page, "tags", "tags");
        await props.getByLabel("Add to tags").fill("fieldwork");
        await props.getByLabel("Add to tags").press("Enter");
        await props.getByLabel("Add to tags").fill("#alpine");
        await props.getByLabel("Add to tags").press("Enter");

        await addProperty(page, "related", "page");
        await props.getByLabel("related", { exact: true }).selectOption({ label: "Reference" });

        // Clicking the page-link chip navigates to Reference, which shows Field report in Linked from.
        await props.getByRole("button", { name: "Reference", exact: true }).click();
        await expect(page.getByLabel("Page title")).toHaveValue("Reference");
        await expect(page.getByRole("region", { name: "Linked from" })).toContainText("Field report");

        // On Reference, Add property suggests keys already used in this Space (e.g. status, tags).
        await page.getByRole("button", { name: "Add property" }).click();
        const suggestions = page.getByLabel("Property suggestions");
        await expect(suggestions).toContainText("status");
        await suggestions.getByRole("button", { name: /^status/ }).click();
        await expect(props.getByLabel("status", { exact: true })).toBeVisible();
        await expect(props.getByLabel("status", { exact: true })).toBeFocused();

        // Typing #fi in the body opens the inline Tag menu with Space tags plus "Create #fi".
        const body = page.getByRole("textbox", { name: "Page body" });
        await body.click();
        await page.keyboard.type("# Heading");
        await expect(body.locator("h1")).toContainText("Heading");
        await page.keyboard.press("Enter");
        await page.keyboard.type("Track (#f");
        const tagMenu = page.getByRole("listbox", { name: "Tag" });
        await expect(tagMenu).toBeVisible();
        await expect(tagMenu.getByRole("option", { name: "Create #f" })).toBeVisible();
        await page.keyboard.type("i");
        await expect(tagMenu.getByRole("option", { name: "Create #fi" })).toBeVisible();
        await tagMenu.getByRole("option", { name: "#fieldwork" }).click();
        await expect(body.locator(".inline-tag", { hasText: "#fieldwork" })).toBeVisible();

        // Inline tags written earlier on the same Page are also suggested later in that Page.
        await page.keyboard.type(") #localonly ");
        await page.keyboard.type("#loc");
        await expect(tagMenu).toBeVisible();
        await expect(tagMenu.getByRole("option", { name: "#localonly" })).toBeVisible();
        await page.keyboard.press("Escape");

        // Adding a tags property on Reference suggests existing Space tags and supports keyboard Tab selection.
        await page.getByRole("button", { name: "Add property" }).click();
        await page.getByLabel("Property suggestions").getByRole("button", { name: /^tags/ }).click();
        await props.getByLabel("Add to tags").focus();
        await expect(props.getByLabel("Tag suggestions")).toContainText("#fieldwork");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await expect(props).toContainText("#fieldwork");

        // Return to Field report, rename status -> stage, remove priority, and toggle collapse.
        await sidebar.getByRole("button", { name: "Field report", exact: true }).click();
        await expect(props).toBeVisible();
        const keyInput = props.getByLabel("Property name status");
        await keyInput.fill("stage");
        await keyInput.press("Enter");
        await expect(props.getByLabel("stage", { exact: true })).toHaveValue("Draft");

        await props.getByRole("button", { name: "Options for property priority" }).click();
        await page.getByRole("menuitem", { name: "Remove property" }).click();
        await expect(props.getByLabel("priority", { exact: true })).toHaveCount(0);
        await expect(props.getByRole("button", { name: "Options for property published" })).toBeFocused();

        await props.getByRole("button", { name: /^Properties/ }).click();
        await expect(props.getByLabel("stage", { exact: true })).toBeHidden();
        await props.getByRole("button", { name: /^Properties/ }).click();
        await expect(props.getByLabel("stage", { exact: true })).toBeVisible();
        expect(device.errors).toEqual([]);
      } finally {
        await device.close({ keepUserData: true });
      }

      // Relaunch: every remaining property and value persists.
      const reopened = await launchApp(device.userData);
      try {
        const { page } = reopened;
        const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
        await sidebar.getByRole("button", { name: "Field report", exact: true }).click();
        const props = page.getByRole("region", { name: "Page properties" });
        await expect(props.getByLabel("stage", { exact: true })).toHaveValue("Draft");
        await expect(props.getByLabel("published", { exact: true })).toBeChecked();
        await expect(props.getByLabel("due", { exact: true })).toHaveValue("2026-12-25");
        await expect(props).toContainText("Ada");
        await expect(props).toContainText("Grace");
        await expect(props).toContainText("#fieldwork");
        await expect(props).toContainText("#alpine");
        await expect(props.getByRole("button", { name: "Reference", exact: true })).toBeVisible();
        await expect(props.getByLabel("priority", { exact: true })).toHaveCount(0);
        expect(reopened.errors).toEqual([]);
      } finally {
        await reopened.close();
      }
    } finally {
      await server.stop();
    }
  });

  test("edits and persists Page properties on Mobile with no horizontal overflow", async ({ startServer }) => {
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
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await page.getByRole("button", { name: /^Personal/ }).click();

      const createMobilePage = async (title: string) => {
        await page.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New page" }).click();
        await page.getByLabel("Page title").fill(title);
      };

      await createMobilePage("Reference");
      await page.getByRole("button", { name: "Back to Personal" }).click();
      await createMobilePage("Field report");

      const props = page.getByRole("region", { name: "Page properties" });
      await addProperty(page, "status", "text");
      await props.getByLabel("status", { exact: true }).fill("Active");
      await addProperty(page, "done", "checkbox");
      await props.getByLabel("done", { exact: true }).check();
      await addProperty(page, "tags", "tags");
      await props.getByLabel("Add to tags").fill("mobile");
      await props.getByLabel("Add to tags").press("Enter");
      await addProperty(page, "related", "page");
      await props.getByLabel("related", { exact: true }).selectOption({ label: "Reference" });

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);

      // Tap page-link chip to navigate to Reference.
      await props.getByRole("button", { name: "Reference", exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Reference");

      // Reload and verify properties persist on Field report.
      await page.reload();
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await page.getByRole("button", { name: /^Personal/ }).click();
      await page.getByRole("button", { name: "Field report", exact: true }).click();
      await expect(props.getByLabel("status", { exact: true })).toHaveValue("Active");
      await expect(props.getByLabel("done", { exact: true })).toBeChecked();
      await expect(props).toContainText("#mobile");
      await expect(props.getByRole("button", { name: "Reference", exact: true })).toBeVisible();
      expect(errors).toEqual([]);
      await context.close();
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });
});

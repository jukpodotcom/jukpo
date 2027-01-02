import { expect, type Page } from "@playwright/test";
import { launchApp } from "./launch";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Base Studio");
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

test.describe("Obsidian Bases", () => {
  test("creates standalone Base, edits two-way, switches views, summarizes, and transcludes", async ({
    startServer,
  }) => {
    const server = await startServer();
    const device = await launchApp();

    try {
      const { page } = device;
      await setUpAdmin(page, server);
      const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
      await expect(sidebar).toBeVisible();

      const createPage = async (title: string, status: string, priority: string) => {
        await sidebar.getByRole("button", { name: "New", exact: true }).click();
        await page.getByRole("menuitem", { name: "New page" }).click();
        await page.getByLabel("Page title").fill(title);
        await expect(sidebar.getByRole("button", { name: title, exact: true })).toBeVisible();
        const props = page.getByRole("region", { name: "Page properties" });
        await addProperty(page, "status", "text");
        await props.getByLabel("status", { exact: true }).fill(status);
        await addProperty(page, "priority", "number");
        await props.getByLabel("priority", { exact: true }).fill(priority);
        await props.getByLabel("priority", { exact: true }).press("Enter");
      };

      await createPage("API Spec", "In Progress", "3");
      await createPage("Design Tokens", "Done", "5");

      // Create a standalone Base from the sidebar New menu.
      await sidebar.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New base" }).click();
      await page.getByLabel("Page title").fill("Projects");
      await expect(sidebar.getByRole("button", { name: "Projects", exact: true })).toBeVisible();

      const base = page.locator("section.base-preview").first();
      await expect(base).toBeVisible();

      // Auto-discovered Page properties (priority, status) appear as columns with live values.
      await expect(base.locator("thead")).toContainText("priority");
      await expect(base.locator("thead")).toContainText("status");
      await expect(base.locator("tbody")).toContainText("API Spec");
      await expect(base.locator("tbody")).toContainText("Design Tokens");

      // Table column summary computes live Sum (3 + 5 = 8) and shows the unsaved bar.
      await base.getByRole("button", { name: "Summary for priority" }).click();
      await page.locator(".base-popover button.base-popover-option", { hasText: "Sum" }).click();
      await expect(base.getByRole("button", { name: "Summary for priority" })).toHaveText("Sum 8");
      await expect(base.locator(".base-unsaved-bar")).toBeVisible();
      await base.getByRole("button", { name: "Save to view" }).click();
      await expect(base.locator(".base-unsaved-bar")).toBeHidden();

      // Two-way inline cell edit writes back to the Page's Y.Map("properties").
      await base.getByRole("button", { name: "Edit status for API Spec" }).click();
      const cellInput = base.getByLabel("status for API Spec");
      await cellInput.fill("Review");
      await cellInput.press("Enter");
      await expect(base.getByRole("button", { name: "Edit status for API Spec" })).toHaveText("Review");

      // Quick layout switcher flips between Board, Cards, List, and back to Table.
      await base.getByRole("radio", { name: "Board" }).click();
      await expect(base.locator(".base-board")).toBeVisible();
      await base.getByRole("radio", { name: "Cards" }).click();
      await expect(base.locator(".base-cards")).toBeVisible();
      await base.getByRole("radio", { name: "List" }).click();
      await expect(base.locator(".base-list")).toBeVisible();
      await base.getByRole("button", { name: "Reset view" }).click();
      await expect(base.locator(".base-table")).toBeVisible();

      // Collapsible YAML panel opens above the Base and contains persisted summaries.
      await base.getByRole("button", { name: "YAML" }).click();
      const yamlEditor = page.getByLabel("Base YAML definition");
      await expect(yamlEditor).toBeVisible();
      await expect(yamlEditor).toHaveValue(/priority:\s*Sum/);
      await page.getByRole("button", { name: "Hide YAML" }).click();
      await expect(yamlEditor).toBeHidden();

      // Verify the two-way edit persisted on API Spec and transclude `![[Projects]]` in its body.
      await sidebar.getByRole("button", { name: "API Spec", exact: true }).click();
      const props = page.getByRole("region", { name: "Page properties" });
      await expect(props.getByLabel("status", { exact: true })).toHaveValue("Review");

      const body = page.getByRole("textbox", { name: "Page body" });
      await body.click();
      await page.keyboard.type("![[Projects]]");
      const embedBase = page.locator("section.note-embed section.base-preview");
      await expect(embedBase).toBeVisible();
      await expect(embedBase.locator("tbody")).toContainText("Design Tokens");
    } finally {
      await device.close();
      await server.stop();
    }
  });
});

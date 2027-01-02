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

  test("exercises search, AND/OR filters, multi-sort, grouping, properties, formulas, and view tabs", async ({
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

      await createPage("Alpha", "Done", "2");
      await createPage("Beta", "Backlog", "1");
      await createPage("Gamma", "In Progress", "3");

      await sidebar.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New base" }).click();
      await page.getByLabel("Page title").fill("Tracker");
      await expect(sidebar.getByRole("button", { name: "Tracker", exact: true })).toBeVisible();

      const base = page.locator("section.base-preview").first();
      await expect(base.locator("tbody tr")).toHaveCount(3);

      // 1. Ephemeral Quick Search narrows rows without triggering the unsaved bar.
      await base.getByRole("button", { name: "Quick search" }).click();
      const searchInput = base.getByLabel("Filter base rows");
      await searchInput.fill("Beta");
      await expect(base.locator("tbody tr")).toHaveCount(1);
      await expect(base.locator("tbody")).toContainText("Beta");
      await expect(base.locator(".base-temp-badge")).toBeVisible();
      await expect(base.locator(".base-unsaved-bar")).toBeHidden();
      await base.getByRole("button", { name: "Clear filter" }).click();
      await expect(base.locator("tbody tr")).toHaveCount(3);

      // 2. Filter popover with 2 rules + OR combinator + filter chip removal.
      await base.getByRole("button", { name: "Filter" }).click();
      const popover = page.locator(".base-popover");
      await popover.getByRole("button", { name: "+ Add filter rule" }).click();
      await popover.locator(".base-rule-row").nth(0).locator("select").nth(0).selectOption("status");
      await popover.locator(".base-rule-row").nth(0).locator("select").nth(1).selectOption("is");
      await popover.locator(".base-rule-row").nth(0).locator("input").fill("Done");
      await expect(base.locator("tbody tr")).toHaveCount(1);
      await expect(base.locator(".base-filter-chip")).toHaveCount(1);

      await popover.getByRole("button", { name: "+ Add filter rule" }).click();
      await popover.locator(".base-rule-row").nth(1).locator("select").nth(0).selectOption("status");
      await popover.locator(".base-rule-row").nth(1).locator("select").nth(1).selectOption("is");
      await popover.locator(".base-rule-row").nth(1).locator("input").fill("Backlog");
      // Default AND matches 0 rows; switching to OR matches Alpha + Beta (2 rows).
      await expect(base.locator(".base-status")).toContainText("No matching pages");
      await popover.getByLabel("Filter combinator").selectOption("or");
      await expect(base.locator("tbody tr")).toHaveCount(2);
      await page.keyboard.press("Escape");
      await base.getByRole("button", { name: "Reset view" }).click();
      await expect(base.locator("tbody tr")).toHaveCount(3);

      // 3. Multi-column Sort popover orders rows by priority descending (Gamma 3, Alpha 2, Beta 1).
      await base.getByRole("button", { name: "Sort" }).click();
      await popover.getByRole("button", { name: "+ Add sort rule" }).click();
      await popover.locator(".base-rule-row").nth(0).locator("select").nth(0).selectOption("priority");
      await popover.locator(".base-rule-row").nth(0).locator("select").nth(1).selectOption("desc");
      await expect(base.locator("tbody tr").nth(0)).toContainText("Gamma");
      await expect(base.locator("tbody tr").nth(2)).toContainText("Beta");
      await page.keyboard.press("Escape");
      await base.getByRole("button", { name: "Reset view" }).click();

      // 4. Group By popover groups Table rows into sections by status.
      await base.getByRole("button", { name: "Group" }).click();
      await popover.locator("button.base-popover-option", { hasText: /^status$/i }).click();
      await expect(base.locator(".base-group")).toHaveCount(3);
      await base.getByRole("button", { name: "Reset view" }).click();
      await expect(base.locator(".base-group")).toHaveCount(0);

      // 5. Properties popover toggles column visibility and adds a live Formula column.
      await base.getByRole("button", { name: "Properties" }).click();
      const statusCheckbox = popover.locator("label.base-popover-option", { hasText: "status" }).locator("input");
      await statusCheckbox.uncheck();
      await expect(base.locator("thead")).not.toContainText("status");
      await statusCheckbox.check();
      await expect(base.locator("thead")).toContainText("status");

      await popover.getByRole("button", { name: "+ Add formula" }).click();
      await page.getByLabel("Formula name").fill("double_prio");
      await page.getByLabel("Formula expression").fill("priority * 2");
      await page.getByRole("button", { name: "Save formula" }).click();
      await expect(base.locator("thead")).toContainText("double_prio");
      await expect(base.locator("tbody")).toContainText("6");

      // 6. View tabs: "+" creates a new view, clicking active tab renames it, "×" deletes it.
      await base.getByRole("button", { name: "New view" }).click();
      const promptInput = page.locator(".base-prompt-card input");
      await promptInput.fill("Sprint");
      await page.getByRole("button", { name: "Confirm" }).click();
      const activeTab = base.locator('button.base-tab[data-active="true"]');
      await expect(activeTab).toContainText("Sprint");

      await activeTab.click();
      const renameInput = activeTab.locator("input.base-tab-rename-input");
      await renameInput.fill("Q1 Sprint");
      await renameInput.press("Enter");
      await expect(base.locator('button.base-tab[data-active="true"]')).toContainText("Q1 Sprint");

      await base.getByRole("button", { name: "Delete view Q1 Sprint" }).click();
      await expect(base.locator("button.base-tab")).toHaveCount(1);

      // 7. Interface text size scales Bases UI typography.
      const tab = base.locator("button.base-tab").first();
      const defaultTabSize = await tab.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      await page.keyboard.press("ControlOrMeta+Comma");
      const settings = page.getByRole("dialog", { name: "Settings" });
      await settings.getByRole("group", { name: "Interface text size" }).getByText("Large", { exact: true }).click();
      await page.keyboard.press("Escape");
      const largeTabSize = await tab.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(largeTabSize).toBeGreaterThan(defaultTabSize);
    } finally {
      await device.close();
      await server.stop();
    }
  });
});

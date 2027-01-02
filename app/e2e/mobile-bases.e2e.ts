import { chromium, expect, type Page } from "@playwright/test";
import { startMobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const mobileViewport = { width: 390, height: 844 };

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
}

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Pocket Bases");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada");
  await page.getByLabel("Password", { exact: true }).fill("mobile-bases-123");
  await page.getByLabel("Confirm password").fill("mobile-bases-123");
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
}

async function addProperty(page: Page, name: string, type: "text" | "number", value: string): Promise<void> {
  await page.getByRole("button", { name: "Add property" }).click();
  await page.getByLabel("New property name").fill(name);
  await page.getByLabel("New property type").selectOption(type);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const field = page.getByRole("region", { name: "Page properties" }).getByLabel(name, { exact: true });
  await field.fill(value);
  await field.press("Enter");
}

async function createMobilePage(page: Page, title: string, status: string, priority: string): Promise<void> {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  const titleInput = page.getByLabel("Page title");
  await expect(titleInput).toBeVisible();
  await titleInput.fill(title);
  await addProperty(page, "status", "text", status);
  await addProperty(page, "priority", "number", priority);
  await page.getByRole("button", { name: "Back to Personal" }).click();
  await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
}

test.describe("Mobile Bases views and touch property editing", () => {
  test("creates Base, switches views, edits two-way, and uses controls without overflow", async ({ startServer }) => {
    test.setTimeout(60_000);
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

          await page.goto(bundle.origin);
          await setUpAdmin(page, server);
          await page.getByRole("button", { name: /^Personal/ }).click();
          await expect(page.getByRole("heading", { name: "Personal" })).toBeVisible();

          await createMobilePage(page, "Alpha", "active", "2");
          await createMobilePage(page, "Beta", "done", "1");
          await createMobilePage(page, "Gamma", "todo", "3");

          // Create a standalone Base via Mobile Add sheet.
          await page.getByRole("button", { name: "New", exact: true }).click();
          await page.getByRole("menuitem", { name: "New base" }).click();
          const titleInput = page.getByLabel("Page title");
          await expect(titleInput).toBeVisible();
          await titleInput.fill("Roadmap");

          const base = page.locator(".standalone-base-host .base-preview");
          await expect(base).toBeVisible();
          await expect(base.locator("tbody tr")).toHaveCount(3);
          await assertNoHorizontalOverflow(page);

          // Touch two-way edit: update Alpha's status directly in the Base table cell.
          const alphaRow = base.locator("tbody tr", { hasText: "Alpha" });
          await base.getByRole("button", { name: "Edit status for Alpha" }).click();
          const cellInput = alphaRow.locator("input.base-cell-input");
          await expect(cellInput).toBeVisible();
          await cellInput.fill("shipped");
          await cellInput.press("Enter");
          await expect(alphaRow).toContainText("shipped");

          // Switch across Board, Cards, List, and back to Table with zero horizontal overflow.
          await base.getByRole("radio", { name: "Board" }).click();
          await expect(base.locator(".base-board")).toBeVisible();
          await assertNoHorizontalOverflow(page);

          await base.getByRole("radio", { name: "Cards" }).click();
          await expect(base.locator(".base-cards")).toBeVisible();
          await assertNoHorizontalOverflow(page);

          await base.getByRole("radio", { name: "List" }).click();
          await expect(base.locator(".base-list")).toBeVisible();
          await assertNoHorizontalOverflow(page);

          await base.getByRole("radio", { name: "Table" }).click();
          await expect(base.locator("table.base-table")).toBeVisible();

          // Quick search filters rows cleanly on Mobile.
          await base.getByRole("button", { name: "Quick search" }).click();
          const searchInput = base.getByLabel("Filter base rows");
          await searchInput.fill("Gamma");
          await expect(base.locator("tbody tr")).toHaveCount(1);
          await assertNoHorizontalOverflow(page);
          await searchInput.fill("");
          await expect(base.locator("tbody tr")).toHaveCount(3);

          // Filter popover stays inside the 390px viewport and filters rows.
          const popover = page.locator(".base-popover");
          await base.getByRole("button", { name: "Filter", exact: true }).click();
          await expect(popover).toBeVisible();
          const box = await popover.boundingBox();
          expect(box).not.toBeNull();
          if (box !== null) {
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(mobileViewport.width);
          }
          await popover.getByRole("button", { name: "+ Add filter rule" }).click();
          await popover.locator(".base-rule-row select").nth(0).selectOption("status");
          await popover.locator(".base-rule-row select").nth(1).selectOption("is");
          await popover.locator(".base-rule-row input").fill("shipped");
          await expect(base.locator("tbody tr")).toHaveCount(1);
          await expect(base.locator("tbody tr").first()).toContainText("Alpha");
          await page.keyboard.press("Escape");
          await base.getByRole("button", { name: "Reset view" }).click();

          // Group By popover works on Mobile.
          await base.getByRole("button", { name: "Group" }).click();
          await popover.locator("button.base-popover-option", { hasText: /^status$/i }).click();
          await expect(base.locator(".base-group")).toHaveCount(3);
          await assertNoHorizontalOverflow(page);
          await base.getByRole("button", { name: "Reset view" }).click();

          // Properties popover adds a live formula column.
          await base.getByRole("button", { name: "Properties" }).click();
          await popover.getByRole("button", { name: "+ Add formula" }).click();
          await page.getByLabel("Formula name").fill("double_prio");
          await page.getByLabel("Formula expression").fill("priority * 2");
          await page.getByRole("button", { name: "Save formula" }).click();
          await expect(base.locator("thead")).toContainText("double_prio");
          await expect(base.locator("tbody")).toContainText("6");
          await assertNoHorizontalOverflow(page);

          // YAML panel opens cleanly on Mobile without overflow.
          await base.getByRole("button", { name: "YAML" }).click();
          await expect(page.getByLabel("Base YAML definition")).toBeVisible();
          await assertNoHorizontalOverflow(page);
          await page.getByRole("button", { name: "Hide YAML" }).click();

          // Navigate back to Alpha and confirm the two-way edit persisted to its Properties bar.
          await page.getByRole("button", { name: "Back to Personal" }).click();
          await page.getByRole("button", { name: "Alpha", exact: true }).click();
          await expect(
            page.getByRole("region", { name: "Page properties" }).getByLabel("status", { exact: true }),
          ).toHaveValue("shipped");

          expect(errors).toEqual([]);
        } finally {
          await context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
      await server.stop();
    }
  });
});

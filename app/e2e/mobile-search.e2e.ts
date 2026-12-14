import { chromium, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { startMobileBundleServer, type MobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const mobileViewport = { width: 390, height: 844 };
const password = "mobile-search-pass-1";

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Pocket Notes");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
}

async function logIn(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByRole("button", { name: "Log in to Pocket Notes" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
}

async function openMobileDevice(
  browser: Browser,
  bundle: MobileBundleServer,
): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext({ viewport: mobileViewport, hasTouch: true, isMobile: true });
  const errors: string[] = [];
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  await page.goto(bundle.origin);
  return { context, page, errors };
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
}

async function assertTouchTarget(locator: Locator, minSize = 44): Promise<void> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  if (box === null) return;
  expect(box.height).toBeGreaterThanOrEqual(minSize);
  expect(box.width).toBeGreaterThanOrEqual(minSize);
}

const panelOf = (page: Page): Locator => page.getByRole("dialog", { name: "Search pages" });
const fieldOf = (page: Page): Locator => panelOf(page).getByRole("combobox", { name: "Search pages" });
const resultTitles = (page: Page): Locator => panelOf(page).getByRole("option").locator(".title");

async function nameIt(page: Page, title: string, name: string, confirm: string): Promise<void> {
  const sheet = page.getByRole("dialog", { name: title });
  await sheet.getByRole("textbox").fill(name);
  await sheet.getByRole("button", { name: confirm }).click();
  await expect(sheet).toBeHidden();
}

async function createPage(page: Page, title: string, body: string, backTo: string): Promise<void> {
  await page.getByRole("button", { name: "New", exact: true }).tap();
  await page.getByRole("menuitem", { name: "New page" }).tap();
  await page.getByLabel("Page title").fill(title);
  if (body !== "") {
    await page.getByRole("textbox", { name: "Page body" }).tap();
    await page.keyboard.type(body);
  }
  await page.getByRole("button", { name: `Back to ${backTo}` }).tap();
  await expect(page.getByRole("heading", { level: 1, name: backTo })).toBeVisible();
}

test.describe("Mobile search", () => {
  test("searches by title, body, accents, and folder path with touch targets and opens or cancels cleanly", async ({
    startServer,
  }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const { context, page, errors } = await openMobileDevice(browser, bundle);
      try {
        await setUpAdmin(page, server);
        await page.getByRole("button", { name: /^Personal/ }).tap();
        await expect(page.getByRole("heading", { level: 1, name: "Personal" })).toBeVisible();

        // Empty Space shows the empty-space message on blank query.
        const searchBtn = page.getByRole("button", { name: "Search pages" });
        await assertTouchTarget(searchBtn);
        await searchBtn.tap();
        const panel = panelOf(page);
        await expect(panel).toBeVisible();
        await expect(fieldOf(page)).toBeFocused();
        await expect(panel.getByRole("status")).toHaveText("No pages in this space yet");
        await assertNoHorizontalOverflow(page);

        const cancelBtn = panel.getByRole("button", { name: "Cancel" });
        await assertTouchTarget(cancelBtn);
        await cancelBtn.tap();
        await expect(panel).toBeHidden();

        // Create Pages at the Space root and inside a Folder.
        await createPage(page, "Packing list", "Sunscreen and crampons for the ridge", "Personal");
        await createPage(page, "Café crème", "Morning coffee notes", "Personal");

        await page.getByRole("button", { name: "New", exact: true }).tap();
        await page.getByRole("menuitem", { name: "New folder" }).tap();
        await nameIt(page, "New folder", "Fieldwork", "Create folder");
        await page.getByRole("button", { name: /^Fieldwork/ }).tap();
        await expect(page.getByRole("heading", { level: 1, name: "Fieldwork" })).toBeVisible();
        await createPage(page, "Trip plan", "Check packing gear before leaving", "Fieldwork");

        // Search from inside Fieldwork still searches the whole Space and shows folder paths.
        await page.getByRole("button", { name: "Search pages" }).tap();
        await expect(panel).toBeVisible();
        await expect(panel.getByRole("listbox", { name: "Recent pages", exact: true })).toBeVisible();
        await expect(resultTitles(page)).toHaveCount(3);
        await expect(panel.getByRole("option", { name: /Trip plan/ })).toBeVisible();
        await expect(panel.getByRole("option", { name: /Café crème/ })).toBeVisible();
        await expect(panel.getByRole("option", { name: /Packing list/ })).toBeVisible();
        await assertTouchTarget(panel.getByRole("option").first());

        await fieldOf(page).fill("pack");
        await expect(resultTitles(page)).toHaveText(["Packing list", "Trip plan"]);
        await expect(panel.getByRole("option").first().locator(".title mark")).toHaveText(["Packing"]);
        await expect(panel.getByRole("option").nth(1).locator(".path")).toHaveText("Fieldwork");
        await expect(panel.getByRole("option").nth(1).locator(".snippet mark")).toHaveText(["packing"]);
        await assertNoHorizontalOverflow(page);

        // Accent-insensitive matching and unmatched empty state.
        await fieldOf(page).fill("CREME");
        await expect(resultTitles(page)).toHaveText(["Café crème"]);

        await fieldOf(page).fill("zzz");
        await expect(panel.getByRole("status")).toHaveText("No matching pages");

        // Clear button resets to Recent pages and keeps focus on the input.
        const clearBtn = panel.getByRole("button", { name: "Clear search" });
        await assertTouchTarget(clearBtn);

        // Hardware keyboard Tab/Shift+Tab stays trapped inside the modal dialog.
        await page.keyboard.press("Shift+Tab");
        await expect(cancelBtn).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(fieldOf(page)).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(clearBtn).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(cancelBtn).toBeFocused();

        await clearBtn.tap();
        await expect(fieldOf(page)).toHaveValue("");
        await expect(fieldOf(page)).toBeFocused();
        await expect(panel.getByRole("listbox", { name: "Recent pages", exact: true })).toBeVisible();
        await expect(resultTitles(page)).toHaveCount(3);

        // ArrowDown highlights the selected row on Mobile and Enter opens that chosen Page.
        await fieldOf(page).fill("pack");
        await expect(resultTitles(page)).toHaveText(["Packing list", "Trip plan"]);
        await expect(panel.getByRole("option").first()).toHaveAttribute("aria-selected", "false");
        await page.keyboard.press("ArrowDown");
        await expect(panel.getByRole("option").first()).toHaveClass(/selected/);
        await page.keyboard.press("ArrowDown");
        await expect(panel.getByRole("option").nth(1)).toHaveClass(/selected/);
        await expect(panel.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("Enter");
        await expect(panel).toBeHidden();
        await expect(page.getByLabel("Page title")).toHaveValue("Trip plan");
        await expect(page.getByRole("button", { name: "Back to Fieldwork" })).toBeVisible();

        // Tapping a root result from inside Fieldwork opens it with Back leading to Personal.
        await page.getByRole("button", { name: "Back to Fieldwork" }).tap();
        await page.getByRole("button", { name: "Search pages" }).tap();
        await fieldOf(page).fill("crampons");
        await expect(resultTitles(page)).toHaveText(["Packing list"]);
        await panel.getByRole("option").first().tap();
        await expect(panel).toBeHidden();
        await expect(page.getByLabel("Page title")).toHaveValue("Packing list");
        await expect(page.getByRole("button", { name: "Back to Personal" })).toBeVisible();
        await assertNoHorizontalOverflow(page);

        // Deleting a Page removes it from search, and another Space has its own isolated results.
        await page.getByRole("button", { name: "Back to Personal" }).tap();
        await page.getByRole("button", { name: "Options for Packing list" }).tap();
        await page.getByRole("menuitem", { name: "Delete" }).tap();
        await expect(page.getByRole("button", { name: "Packing list", exact: true })).toBeHidden();

        await page.getByRole("button", { name: "Search pages" }).tap();
        await fieldOf(page).fill("crampons");
        await expect(panel.getByRole("status")).toHaveText("No matching pages");
        await panel.getByRole("button", { name: "Cancel" }).tap();

        await page.getByRole("button", { name: "Back to Spaces" }).tap();
        await page.getByRole("button", { name: "New space" }).tap();
        await nameIt(page, "New space", "Research", "Create space");
        await expect(page.getByRole("heading", { level: 1, name: "Research" })).toBeVisible();
        await page.getByRole("button", { name: "Search pages" }).tap();
        await expect(panel.getByRole("status")).toHaveText("No pages in this space yet");
        await panel.getByRole("button", { name: "Cancel" }).tap();

        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });

  test("refreshes open search results when another Device renames or deletes a Page", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const phoneA = await openMobileDevice(browser, bundle);
      const phoneB = await openMobileDevice(browser, bundle);
      try {
        await setUpAdmin(phoneA.page, server);
        await phoneA.page.getByRole("button", { name: /^Personal/ }).tap();
        await createPage(phoneA.page, "Shared agenda", "Monday standup", "Personal");
        await createPage(phoneA.page, "Agenda archive", "Older items", "Personal");

        await logIn(phoneB.page, server);
        await phoneB.page.getByRole("button", { name: /^Personal/ }).tap();
        await expect(phoneB.page.getByRole("button", { name: "Agenda archive", exact: true })).toBeVisible();

        await phoneB.page.getByRole("button", { name: "Search pages" }).tap();
        await fieldOf(phoneB.page).fill("agenda");
        await expect(resultTitles(phoneB.page)).toHaveCount(2);

        // Phone A renames Shared agenda -> Phone B's open search drops it.
        await phoneA.page.getByRole("button", { name: "Shared agenda", exact: true }).tap();
        await phoneA.page.getByLabel("Page title").fill("Shared minutes");
        await expect(resultTitles(phoneB.page)).toHaveText(["Agenda archive"]);

        // Phone A deletes Agenda archive -> Phone B's open search shows No matching pages.
        await phoneA.page.getByRole("button", { name: "Back to Personal" }).tap();
        await phoneA.page.getByRole("button", { name: "Options for Agenda archive" }).tap();
        await phoneA.page.getByRole("menuitem", { name: "Delete" }).tap();
        await expect(panelOf(phoneB.page).getByRole("status")).toHaveText("No matching pages");

        await fieldOf(phoneB.page).fill("minutes");
        await expect(resultTitles(phoneB.page)).toHaveText(["Shared minutes"]);

        // Selecting row 2 survives a live refresh from another Device and Enter still opens that row.
        await createPage(phoneA.page, "Minutes checklist", "Checklist items", "Personal");
        await expect(resultTitles(phoneB.page)).toHaveCount(2);
        const secondTitle = (await resultTitles(phoneB.page).nth(1).textContent())?.trim() ?? "";
        await phoneB.page.keyboard.press("ArrowDown");
        await phoneB.page.keyboard.press("ArrowDown");
        await expect(panelOf(phoneB.page).getByRole("option", { name: new RegExp(secondTitle) })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        await createPage(phoneA.page, "Minutes extra", "Extra minutes", "Personal");
        await expect(resultTitles(phoneB.page)).toHaveCount(3);
        await expect(panelOf(phoneB.page).getByRole("option", { name: new RegExp(secondTitle) })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        await phoneB.page.keyboard.press("Enter");
        await expect(panelOf(phoneB.page)).toBeHidden();
        await expect(phoneB.page.getByLabel("Page title")).toHaveValue(secondTitle);

        expect(phoneA.errors).toEqual([]);
        expect(phoneB.errors).toEqual([]);
      } finally {
        await phoneB.context.close();
        await phoneA.context.close();
      }
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });
});

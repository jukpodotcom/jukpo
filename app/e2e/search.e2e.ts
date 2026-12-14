import { expect, type Locator, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const password = "search-pass-1";

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Studio");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("button", { name: "Personal", exact: true })).toBeVisible();
}

async function withApp(server: () => Promise<RunningServer>, run: (app: LaunchedApp) => Promise<void>) {
  const running = await server();
  const app = await launchApp();
  try {
    await setUpAdmin(app.page, running);
    await run(app);
    expect(app.errors).toEqual([]);
  } finally {
    await app.close();
  }
}

const sidebarOf = (page: Page): Locator => page.getByRole("navigation", { name: "Space sidebar" });
const bodyOf = (page: Page): Locator => page.getByRole("textbox", { name: "Page body" });
const panelOf = (page: Page): Locator => page.getByRole("dialog", { name: "Search pages" });
const resultTitles = (page: Page): Locator => panelOf(page).getByRole("option").locator(".title");

/** Creates a Page with `title`, typing `body` into it. */
async function newPage(page: Page, title: string, body = ""): Promise<void> {
  await sidebarOf(page).getByRole("button", { name: "New page" }).click();
  await page.getByLabel("Page title").fill(title);
  await expect(page.getByRole("tab", { name: title })).toBeVisible();
  await page.getByLabel("Page title").press("Enter");
  if (body !== "") await page.keyboard.type(body);
}

async function searchFor(page: Page, query: string): Promise<void> {
  await panelOf(page).getByRole("combobox", { name: "Search pages" }).fill(query);
}

test.describe("Desktop search", () => {
  test("finds Pages by title, body, linked Page title, accents, and punctuation, title matches first", async ({
    startServer,
  }) => {
    await withApp(startServer, async ({ page }) => {
      await newPage(page, "Packing list", "Sunscreen and crampons");
      await newPage(page, "Café crème", "Morning coffee notes");
      await newPage(page, "Trip plan", "Check ");
      await page.keyboard.type("[[pack");
      await expect(page.getByRole("listbox", { name: "Link page" })).toBeVisible();
      await page.keyboard.press("Enter");
      await page.keyboard.type("before leaving with foo:bar (baz) gear");

      // The shortcut works while writing, and the latest words are searchable at once.
      await page.keyboard.press("ControlOrMeta+K");
      const panel = panelOf(page);
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("combobox", { name: "Search pages" })).toBeFocused();
      await expect(panel.getByRole("listbox", { name: "Recent pages", exact: true })).toBeVisible();
      await expect(resultTitles(page)).toHaveText(["Trip plan", "Café crème", "Packing list"]);

      await searchFor(page, "pack");
      await expect(resultTitles(page)).toHaveText(["Packing list", "Trip plan"]);
      await expect(panel.getByRole("option").first().locator("mark")).toHaveText(["Packing"]);
      await expect(panel.getByRole("option").nth(1).locator(".snippet mark")).toHaveText(["Packing"]);

      await searchFor(page, "crampons");
      await expect(resultTitles(page)).toHaveText(["Packing list"]);
      await expect(panel.locator(".snippet mark")).toHaveText(["crampons"]);

      await searchFor(page, "CREME");
      await expect(resultTitles(page)).toHaveText(["Café crème"]);
      await searchFor(page, "Café");
      await expect(resultTitles(page)).toHaveText(["Café crème"]);

      await searchFor(page, '"foo:bar (baz)*');
      await expect(resultTitles(page)).toHaveText(["Trip plan"]);
      await expect(panel.locator(".snippet mark")).toHaveText(["foo", "bar", "baz"]);

      await searchFor(page, "zzz");
      await expect(panel.getByRole("status")).toHaveText("No matching pages");

      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(bodyOf(page)).toBeFocused();
    });
  });

  test("opens the chosen Page from the keyboard, in this tab or a new one", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newPage(page, "Alpha");
      await newPage(page, "Beta");
      await newPage(page, "Gamma");

      await sidebarOf(page).getByRole("button", { name: "Search pages" }).click();
      const panel = panelOf(page);
      await expect(resultTitles(page)).toHaveText(["Gamma", "Beta", "Alpha"]);
      await expect(panel.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowUp");
      await expect(panel.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Enter");
      await expect(panel).toBeHidden();
      await expect(page.getByLabel("Page title")).toHaveValue("Beta");
      await expect(page.getByRole("tab")).toHaveCount(1);

      await page.keyboard.press("ControlOrMeta+K");
      await searchFor(page, "alp");
      await expect(resultTitles(page)).toHaveText(["Alpha"]);
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(panel).toBeHidden();
      await expect(page.getByRole("tab")).toHaveCount(2);
      await expect(page.getByRole("tab", { name: "Alpha" })).toHaveAttribute("aria-selected", "true");

      // A click outside the panel closes it, leaving the open Page as it was.
      await page.keyboard.press("ControlOrMeta+K");
      await expect(panel).toBeVisible();
      await page.mouse.click(8, 8);
      await expect(panel).toBeHidden();
      await expect(page.getByLabel("Page title")).toHaveValue("Alpha");
    });
  });

  test("leaves out deleted Pages and Pages of other Spaces", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newPage(page, "Granite notes", "Coarse granite boulders");
      await newPage(page, "Old granite", "Granite from last year");

      await sidebarOf(page).getByRole("button", { name: "Old granite", exact: true }).hover();
      await sidebarOf(page).getByRole("button", { name: "Options for Old granite" }).click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await expect(sidebarOf(page).getByRole("button", { name: "Old granite", exact: true })).toBeHidden();

      await page.keyboard.press("ControlOrMeta+K");
      await searchFor(page, "granite");
      await expect(resultTitles(page)).toHaveText(["Granite notes"]);
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "New space" }).click();
      await page.getByLabel("Space name").fill("Research");
      await page.getByRole("button", { name: "Create space" }).click();
      await expect(page.getByRole("button", { name: "Research", exact: true })).toBeVisible();

      await page.keyboard.press("ControlOrMeta+K");
      await expect(panelOf(page).getByRole("status")).toHaveText("No pages in this space yet");
      await searchFor(page, "granite");
      await expect(panelOf(page).getByRole("status")).toHaveText("No matching pages");
      await page.keyboard.press("Escape");

      await newPage(page, "Research granite", "Thin sections");
      await page.keyboard.press("ControlOrMeta+K");
      await searchFor(page, "granite");
      await expect(resultTitles(page)).toHaveText(["Research granite"]);
    });
  });
});

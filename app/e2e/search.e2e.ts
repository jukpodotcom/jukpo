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

async function logIn(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByRole("button", { name: "Log in to Studio" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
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
const fieldOf = (page: Page): Locator => panelOf(page).getByRole("combobox", { name: "Search pages" });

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
      await expect(fieldOf(page)).toHaveAttribute("aria-expanded", "false");
      await expect(fieldOf(page)).not.toHaveAttribute("aria-controls");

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

      // A Space shortcut waits until search closes; search then answers for the Space switched to.
      await page.keyboard.press("ControlOrMeta+1");
      await expect(panelOf(page)).toBeVisible();
      await expect(resultTitles(page)).toHaveText(["Research granite"]);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Personal", exact: true }).click();
      await expect(sidebarOf(page).getByRole("button", { name: "Granite notes", exact: true })).toBeVisible();
      await page.keyboard.press("ControlOrMeta+K");
      await searchFor(page, "granite");
      await expect(resultTitles(page)).toHaveText(["Granite notes"]);
    });
  });

  test("opens what the typed query finds when Enter follows at once, ready for typing", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newPage(page, "Alpha", "Alpha body");
      await newPage(page, "Beta", "Beta body");
      await newPage(page, "Gamma", "Gamma body");

      // From the editor: typed and opened before the typing pause ends, never the Recent row under it.
      await page.keyboard.press("ControlOrMeta+K");
      await expect(resultTitles(page)).toHaveText(["Gamma", "Beta", "Alpha"]);
      await page.keyboard.type("alp");
      await page.keyboard.press("Enter");
      await expect(panelOf(page)).toBeHidden();
      await expect(page.getByLabel("Page title")).toHaveValue("Alpha");
      await expect(bodyOf(page)).toBeFocused();
      await page.keyboard.type("Typed after search ");
      await expect(bodyOf(page)).toContainText("Typed after search");

      // From the Sidebar button, with the query pasted in.
      await sidebarOf(page).getByRole("button", { name: "Search pages" }).click();
      await expect(resultTitles(page)).toHaveText(["Alpha", "Gamma", "Beta"]);
      await fieldOf(page).fill("beta");
      await page.keyboard.press("Enter");
      await expect(panelOf(page)).toBeHidden();
      await expect(page.getByLabel("Page title")).toHaveValue("Beta");
      await expect(bodyOf(page)).toBeFocused();
      await page.keyboard.type("More words ");
      await expect(bodyOf(page)).toContainText("More words");
      await expect(page.getByRole("tab")).toHaveCount(1);
    });
  });

  test("keeps keys and focus in the panel, hides menus behind it, and gives focus back on Escape", async ({
    startServer,
  }) => {
    await withApp(startServer, async ({ page }) => {
      await newPage(page, "Alpha", "First ");
      await page.keyboard.type("[[");
      const linkMenu = page.getByRole("listbox", { name: "Link page" });
      await expect(linkMenu).toBeVisible();

      await page.keyboard.press("ControlOrMeta+K");
      const panel = panelOf(page);
      await expect(fieldOf(page)).toBeFocused();
      await expect(linkMenu).toBeHidden();

      await page.keyboard.press("Tab");
      await expect(fieldOf(page)).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(fieldOf(page)).toBeFocused();

      await page.keyboard.press("ControlOrMeta+F");
      await page.keyboard.press("ControlOrMeta+B");
      await expect(page.getByRole("search", { name: "Find in page" })).toBeHidden();
      await expect(sidebarOf(page)).toBeVisible();

      // Escape closes the panel wherever focus is inside it, and the keys never reach the Page.
      await panel.getByRole("heading", { name: "Recent pages" }).click();
      await expect(fieldOf(page)).not.toBeFocused();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(bodyOf(page)).toBeFocused();
      await expect(linkMenu).toBeVisible();
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Backspace");
      await expect(linkMenu).toBeHidden();

      // The shortcut closes a context menu it opens over.
      await sidebarOf(page).getByRole("button", { name: "Alpha", exact: true }).hover();
      await sidebarOf(page).getByRole("button", { name: "Options for Alpha" }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await page.keyboard.press("ControlOrMeta+K");
      await expect(panel).toBeVisible();
      await expect(page.getByRole("menu")).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    });
  });

  test("updates open results as another Device renames and deletes Pages", async ({ startServer }) => {
    const server = await startServer();
    const laptop = await launchApp();
    let desk: LaunchedApp | undefined;
    try {
      await setUpAdmin(laptop.page, server);
      await newPage(laptop.page, "Shared agenda", "Monday standup");
      await newPage(laptop.page, "Agenda archive", "Older items");

      desk = await launchApp();
      await logIn(desk.page, server);
      await expect(sidebarOf(desk.page).getByRole("button", { name: "Agenda archive", exact: true })).toBeVisible();
      await desk.page.keyboard.press("ControlOrMeta+K");
      await searchFor(desk.page, "agenda");
      await expect(resultTitles(desk.page)).toHaveCount(2);

      await sidebarOf(laptop.page).getByRole("button", { name: "Shared agenda", exact: true }).click();
      await laptop.page.getByLabel("Page title").fill("Shared minutes");
      await expect(resultTitles(desk.page)).toHaveText(["Agenda archive"]);

      await sidebarOf(laptop.page).getByRole("button", { name: "Agenda archive", exact: true }).hover();
      await sidebarOf(laptop.page).getByRole("button", { name: "Options for Agenda archive" }).click();
      await laptop.page.getByRole("menuitem", { name: "Delete" }).click();
      await expect(panelOf(desk.page).getByRole("status")).toHaveText("No matching pages");

      await searchFor(desk.page, "minutes");
      await expect(resultTitles(desk.page)).toHaveText(["Shared minutes"]);
      expect(laptop.errors).toEqual([]);
      expect(desk.errors).toEqual([]);
    } finally {
      await desk?.close();
      await laptop.close();
    }
  });
});

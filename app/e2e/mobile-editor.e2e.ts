import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { startMobileBundleServer, type MobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const mobileDevice = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const password = "mobile-editor-123";
// Generous enough for the /events stream's reconnect backoff after the Server comes back.
const syncTimeout = { timeout: 45_000 };

type MobilePage = { page: Page; errors: string[] };

async function openDevice(browser: Browser, bundle: MobileBundleServer): Promise<MobilePage> {
  const context = await browser.newContext(mobileDevice);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    // Chromium logs each refused request while the Server is deliberately stopped; those are not app errors.
    if (message.type() === "error" && !message.text().includes("net::ERR_CONNECTION_REFUSED")) {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  await page.goto(bundle.origin);
  return { page, errors };
}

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

const titleField = (page: Page) => page.getByRole("textbox", { name: "Note title" });
const noteBody = (page: Page) => page.getByLabel("Note body");
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Formatting" });
const tool = (page: Page, name: string) => toolbar(page).getByRole("button", { name, exact: true });

async function openNote(page: Page, title: string, options?: { timeout: number }): Promise<void> {
  await page.getByRole("button", { name: /^Personal/ }).click();
  await page.getByRole("button", { name: title, exact: true }).click(options);
  await expect(titleField(page)).toHaveValue(title);
}

async function newNote(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: /^Personal/ }).click();
  await page.getByRole("button", { name: "New note" }).click();
  await expect(titleField(page)).toBeFocused();
  await page.keyboard.type(title);
  await expect(page.getByRole("navigation", { name: "Note path" })).toContainText(title);
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
}

/** Taps a toolbar toggle, types, and taps it again so only `text` carries the mark. */
async function typeMarked(page: Page, name: string, text: string): Promise<void> {
  await tool(page, name).tap();
  await page.keyboard.type(text);
  await tool(page, name).tap();
}

test.describe("Mobile Note editor", () => {
  test("edits the title, formats with the touch toolbar, and keeps the Note across reload", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const { page, errors } = await openDevice(browser, bundle);
      await setUpAdmin(page, server);
      await newNote(page, "Market list");

      // The toolbar keeps the editor focused, offers 44px targets, and scrolls sideways inside the viewport.
      await page.keyboard.press("Enter");
      await expect(noteBody(page)).toBeFocused();
      await expect(tool(page, "Undo")).toBeEnabled();
      await expect(tool(page, "Redo")).toBeDisabled();
      for (const button of await toolbar(page).getByRole("button").all()) {
        const box = await button.boundingBox();
        expect(box?.width).toBeGreaterThanOrEqual(44);
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }

      await page.keyboard.type("Fruit");
      await tool(page, "Heading 1").tap();
      await expect(tool(page, "Heading 1")).toHaveAttribute("aria-pressed", "true");
      await expect(noteBody(page)).toBeFocused();
      await page.keyboard.type("\nCitrus");
      await tool(page, "Heading 2").tap();
      await page.keyboard.type("\nLocal");
      await tool(page, "Heading 3").tap();
      await page.keyboard.press("Enter");
      await typeMarked(page, "Bold", "bold");
      await page.keyboard.type(" ");
      await typeMarked(page, "Italic", "italic");
      await page.keyboard.type(" ");
      await typeMarked(page, "Underline", "under");
      await page.keyboard.type(" ");
      await typeMarked(page, "Strikethrough", "strike");
      await page.keyboard.type(" ");
      await typeMarked(page, "Inline code", "code");
      await page.keyboard.press("Enter");
      await tool(page, "Bulleted list").tap();
      await page.keyboard.type("apples\npears\n\n");
      await tool(page, "Numbered list").tap();
      await page.keyboard.type("one\n\n");
      await tool(page, "Checklist").tap();
      await page.keyboard.type("buy milk\n\n");
      await tool(page, "Quote").tap();
      await page.keyboard.type("fresh is best\n\n");
      await tool(page, "Code block").tap();
      await page.keyboard.type("total = 12");
      await expect(tool(page, "Code block")).toHaveAttribute("aria-pressed", "true");
      await expect(noteBody(page)).toBeFocused();

      const body = noteBody(page);
      await expect(body.locator("h1")).toHaveText("Fruit");
      await expect(body.locator("h2")).toHaveText("Citrus");
      await expect(body.locator("h3")).toHaveText("Local");
      await expect(body.locator("strong")).toHaveText("bold");
      await expect(body.locator("em")).toHaveText("italic");
      await expect(body.locator("u")).toHaveText("under");
      await expect(body.locator("s")).toHaveText("strike");
      await expect(body.locator("p > code")).toHaveText("code");
      await expect(body.locator("ul:not([data-type]) > li")).toHaveText(["apples", "pears"]);
      await expect(body.locator("ol > li")).toHaveText(["one"]);
      await expect(body.locator('ul[data-type="taskList"] > li p')).toHaveText("buy milk");
      await expect(body.locator("blockquote")).toHaveText("fresh is best");
      await expect(body.locator("pre code")).toHaveText("total = 12");

      // Undo and redo from the toolbar.
      await tool(page, "Undo").tap();
      await expect(body).not.toContainText("total = 12");
      await expect(tool(page, "Redo")).toBeEnabled();
      await tool(page, "Redo").tap();
      await expect(body.locator("pre code")).toHaveText("total = 12");
      await assertNoHorizontalOverflow(page);

      // The title edits live and shows in the path; the Note survives a reload.
      await titleField(page).tap();
      await page.keyboard.press("End");
      await page.keyboard.type(" 🍋");
      await expect(page.getByRole("navigation", { name: "Note path" })).toContainText("Market list 🍋");
      await page.waitForTimeout(500);
      await page.reload();
      await openNote(page, "Market list 🍋");
      await expect(body.locator("h1")).toHaveText("Fruit");
      await expect(body.locator("strong")).toHaveText("bold");
      await expect(body.locator("pre code")).toHaveText("total = 12");
      await expect(toolbar(page)).toBeVisible();
      await assertNoHorizontalOverflow(page);

      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });

  test("keeps offline edits across reload, then co-edits live with a second device through the Server", async ({
    startServer,
  }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const first = await openDevice(browser, bundle);
      await setUpAdmin(first.page, server);
      await newNote(first.page, "Shared list");
      await first.page.keyboard.press("Enter");
      await first.page.keyboard.type("From first");

      // Edit while the Server is down, then reload: the edits come back from local storage.
      await server.stop();
      await titleField(first.page).tap();
      await first.page.keyboard.press("End");
      await first.page.keyboard.type(" (offline)");
      await noteBody(first.page).tap();
      await first.page.keyboard.press("ControlOrMeta+End");
      await first.page.keyboard.type("\nOffline line");
      await expect(noteBody(first.page).locator("p")).toHaveText(["From first", "Offline line"]);
      await first.page.waitForTimeout(500);
      await first.page.reload();
      await openNote(first.page, "Shared list (offline)");
      await expect(noteBody(first.page).locator("p")).toHaveText(["From first", "Offline line"]);

      // The Server returns; a second device signed in to the same account gets the offline edits.
      await server.start();
      const second = await openDevice(browser, bundle);
      await logIn(second.page, server);
      await openNote(second.page, "Shared list (offline)", syncTimeout);
      await expect(noteBody(second.page).locator("p")).toHaveText(["From first", "Offline line"], syncTimeout);

      // Both devices edit at once and see each other's changes without reloading.
      await noteBody(second.page).tap();
      await second.page.keyboard.press("ControlOrMeta+End");
      await second.page.keyboard.type("\nFrom second");
      await noteBody(first.page).tap();
      await first.page.keyboard.press("ControlOrMeta+End");
      await first.page.keyboard.type("!");
      for (const device of [first, second]) {
        await expect(noteBody(device.page).locator("p")).toHaveText(
          ["From first", "Offline line!", "From second"],
          syncTimeout,
        );
      }
      await titleField(second.page).tap();
      await second.page.keyboard.press("End");
      await second.page.keyboard.type(" v2");
      await expect(titleField(first.page)).toHaveValue("Shared list (offline) v2", syncTimeout);
      await expect(first.page.getByRole("navigation", { name: "Note path" })).toContainText("Shared list (offline) v2");
      await assertNoHorizontalOverflow(first.page);

      expect(first.errors).toEqual([]);
      expect(second.errors).toEqual([]);
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });
});

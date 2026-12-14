import { chromium, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { startMobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const password = "mobile-editor-123";

type MobileDevice = { page: Page; errors: string[] };

async function openDevice(browser: Browser, origin: string): Promise<MobileDevice> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  await page.goto(origin);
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

const bodyOf = (page: Page): Locator => page.getByRole("textbox", { name: "Page body" });
const toolbarOf = (page: Page): Locator => page.getByRole("toolbar", { name: "Formatting" });

async function newNote(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: /^Personal/ }).click();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill(title);
  await expect(page.getByRole("navigation", { name: "Page path" })).toContainText(title);
}

async function openNote(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: /^Personal/ }).click();
  await page.getByRole("button", { name: title, exact: true }).click();
  await expect(page.getByLabel("Page title")).toHaveValue(title);
}

async function format(page: Page, tool: string): Promise<void> {
  await toolbarOf(page).getByRole("button", { name: tool, exact: true }).tap();
}

async function line(page: Page, text: string): Promise<void> {
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

// Leaves a list or quote by pressing Enter again on its empty last line, the way a writer does.
async function lastLine(page: Page, text: string): Promise<void> {
  await line(page, text);
  await page.keyboard.press("Enter");
}

async function writeRichBody(page: Page): Promise<void> {
  await page.getByLabel("Page title").press("Enter");
  await line(page, "Opening paragraph");
  await page.getByRole("toolbar", { name: "Formatting" }).getByLabel("Text style").selectOption("2");
  await line(page, "Milestones");
  await format(page, "Bullet list");
  await line(page, "Design");
  await lastLine(page, "Build");
  await format(page, "Numbered list");
  await lastLine(page, "First");
  await format(page, "Checklist");
  await lastLine(page, "Ship it");
  await format(page, "Quote");
  await lastLine(page, "Stay curious");
  await format(page, "Bold");
  await page.keyboard.type("bold");
  await format(page, "Bold");
  await page.keyboard.type(" ");
  await format(page, "Italic");
  await page.keyboard.type("italic");
  await format(page, "Italic");
  await page.keyboard.type(" ");
  await format(page, "Strikethrough");
  await page.keyboard.type("struck");
  await format(page, "Strikethrough");
  await page.keyboard.type(" ");
  await format(page, "Inline code");
  await page.keyboard.type("code");
  await format(page, "Inline code");
  await page.keyboard.press("Enter");
  await page.keyboard.type("```c++ ");
  await page.keyboard.type("int total = 0;");
}

async function expectRichBody(page: Page): Promise<void> {
  const body = bodyOf(page);
  await expect(body.locator("p").first()).toHaveText("Opening paragraph");
  await expect(body.locator("h2")).toHaveText("Milestones");
  await expect(body.locator("ul:not([data-type]) > li")).toHaveText(["Design", "Build"]);
  await expect(body.locator("ol > li")).toHaveText(["First"]);
  await expect(body.locator('ul[data-type="taskList"] > li > div')).toHaveText(["Ship it"]);
  await expect(body.locator("blockquote")).toHaveText("Stay curious");
  await expect(body.locator("p strong")).toHaveText("bold");
  await expect(body.locator("p em")).toHaveText("italic");
  await expect(body.locator("p s")).toHaveText("struck");
  await expect(body.locator("p code")).toHaveText("code");
  await expect(body.locator("pre code")).toHaveText("int total = 0;");
  await expect(body.locator("pre code .hljs-type")).toHaveText("int");
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflowing = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll(".editor-scroll")]
      .filter((element) => element.scrollWidth > element.clientWidth)
      .map((element) => element.className),
  );
  expect(overflowing).toEqual([]);
}

test.describe("Mobile collaborative Page editor", () => {
  test("edits a Page with the touch formatting toolbar, undo, and redo", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const { page, errors } = await openDevice(browser, bundle.origin);
      await setUpAdmin(page, server);
      await newNote(page, "Launch plan");

      const toolbar = toolbarOf(page);
      const toolbarBox = await toolbar.boundingBox();
      expect(toolbarBox).not.toBeNull();
      if (toolbarBox !== null) {
        expect(toolbarBox.y + toolbarBox.height).toBeLessThanOrEqual(844);
        expect(toolbarBox.width).toBeLessThanOrEqual(390);
      }
      for (const box of await Promise.all(
        (await toolbar.getByRole("button").all()).map((tool) => tool.boundingBox()),
      )) {
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
      }

      await writeRichBody(page);
      await expectRichBody(page);
      const picker = page.getByLabel("Code language");
      const copyButton = page.getByRole("button", { name: "Copy code" });
      await expect(picker).toHaveValue("cpp");
      expect((await picker.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect((await copyButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await picker.selectOption("python");
      await expect(bodyOf(page).locator("pre code .hljs-built_in")).toHaveText("int");

      const task = bodyOf(page).locator('ul[data-type="taskList"] > li');
      await task.getByRole("checkbox").tap();
      await expect(task).toHaveAttribute("data-checked", "true");

      // Yjs groups edits made within 500 ms into one undo step, so pause to make this paragraph its own step.
      await bodyOf(page).locator("p").first().tap();
      await page.keyboard.press("End");
      await page.waitForTimeout(600);
      await page.keyboard.type(" undo me");
      const undoable = bodyOf(page).getByText("Opening paragraph undo me");
      await expect(undoable).toBeVisible();
      await format(page, "Undo");
      await expect(undoable).toBeHidden();
      await format(page, "Redo");
      await expect(undoable).toBeVisible();

      await page.getByLabel("Page title").fill("Launch plan, a very long title that keeps going past the screen edge");
      await expect(page.getByRole("navigation", { name: "Page path" })).toContainText("keeps going past");
      await expectNoHorizontalOverflow(page);

      await page.getByRole("button", { name: "Back to Personal" }).click();
      await expect(
        page.getByRole("button", {
          name: "Launch plan, a very long title that keeps going past the screen edge",
          exact: true,
        }),
      ).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });

  test("edits offline and keeps the title and rich content across a reload", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const { page, errors } = await openDevice(browser, bundle.origin);
      await setUpAdmin(page, server);
      await newNote(page, "Draft");
      await server.stop();

      await page.getByLabel("Page title").fill("Offline field notes");
      await writeRichBody(page);
      await expectRichBody(page);
      await expect(page.getByRole("navigation", { name: "Page path" })).toContainText("Offline field notes");

      await page.reload();
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await openNote(page, "Offline field notes");
      await expectRichBody(page);
      await expect(page.getByLabel("Code language")).toHaveValue("cpp");

      // A stopped Server refuses every sync request, and the browser logs each refused fetch.
      expect(errors.filter((error) => !error.includes("net::ERR_CONNECTION_REFUSED"))).toEqual([]);
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });

  test("co-edits one Page live on two Devices through the real Server", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const phone = await openDevice(browser, bundle.origin);
      await setUpAdmin(phone.page, server);
      await newNote(phone.page, "Shared agenda");
      await phone.page.getByLabel("Page title").press("Enter");
      await phone.page.keyboard.type("Agenda from the phone");

      const tablet = await openDevice(browser, bundle.origin);
      await logIn(tablet.page, server);
      await openNote(tablet.page, "Shared agenda");
      await expect(bodyOf(tablet.page)).toContainText("Agenda from the phone");

      await phone.page.getByLabel("Page title").fill("Shared agenda v2");
      await expect(tablet.page.getByLabel("Page title")).toHaveValue("Shared agenda v2");
      await expect(tablet.page.getByRole("navigation", { name: "Page path" })).toContainText("Shared agenda v2");

      await bodyOf(phone.page).tap();
      await phone.page.keyboard.press("ControlOrMeta+End");
      await phone.page.keyboard.press("Enter");
      await phone.page.keyboard.type("Live from the phone");
      await expect(bodyOf(tablet.page)).toContainText("Live from the phone");

      await bodyOf(tablet.page).tap();
      await tablet.page.keyboard.press("ControlOrMeta+End");
      await tablet.page.keyboard.press("Enter");
      await tablet.page.keyboard.type("Reply from the tablet");
      await expect(bodyOf(phone.page)).toContainText("Reply from the tablet");
      await tablet.page.getByLabel("Page title").fill("Shared agenda v3");
      await expect(phone.page.getByLabel("Page title")).toHaveValue("Shared agenda v3");

      const expected = ["Agenda from the phone", "Live from the phone", "Reply from the tablet"];
      await expect(bodyOf(phone.page).locator("p")).toHaveText(expected);
      await expect(bodyOf(tablet.page).locator("p")).toHaveText(expected);
      expect(phone.errors).toEqual([]);
      expect(tablet.errors).toEqual([]);
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });
});

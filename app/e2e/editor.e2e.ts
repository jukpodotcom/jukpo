import { rm } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const password = "editor-pass-123";

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Studio");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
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

const sidebarOf = (page: Page): Locator => page.getByRole("navigation", { name: "Space sidebar" });
const bodyOf = (page: Page): Locator => page.getByRole("textbox", { name: "Page body" });

async function newNote(page: Page, title: string): Promise<void> {
  await sidebarOf(page).getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill(title);
  await expect(page.getByRole("tab", { name: title })).toBeVisible();
}

async function format(page: Page, tool: string): Promise<void> {
  await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: tool, exact: true }).click();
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
  await format(page, "Code block");
  await page.keyboard.type("npm run verify");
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
  await expect(body.locator("pre code")).toHaveText("npm run verify");
}

test.describe("Desktop collaborative Page editor", () => {
  test("edits a titled Page with every Block type, inline marks, undo, and redo", async ({ startServer }) => {
    const server = await startServer();
    const device = await launchApp();
    try {
      const { page } = device;
      await setUpAdmin(page, server);

      await newNote(page, "Launch plan");
      await expect(page.locator(".crumb-row")).toContainText("Launch plan");
      await expect(sidebarOf(page).getByRole("button", { name: "Launch plan", exact: true })).toBeVisible();

      await writeRichBody(page);
      await expectRichBody(page);

      const task = bodyOf(page).locator('ul[data-type="taskList"] > li');
      await task.getByRole("checkbox").check();
      await expect(task).toHaveAttribute("data-checked", "true");

      // Yjs groups edits made within 500 ms into one undo step, so pause to make this paragraph its own step.
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(600);
      await page.keyboard.type("Undo me");
      const undoable = bodyOf(page).getByText("Undo me");
      await expect(undoable).toBeVisible();

      await page.keyboard.press("ControlOrMeta+z");
      await expect(undoable).toBeHidden();
      await format(page, "Redo");
      await expect(undoable).toBeVisible();
      await format(page, "Undo");
      await expect(undoable).toBeHidden();
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await expect(undoable).toBeVisible();
      await expectRichBody(page);

      expect(device.errors).toEqual([]);
    } finally {
      await device.close();
    }
  });

  test("opens a highlighted code block from a c++ fence and keeps the language picked for it", async ({
    startServer,
  }) => {
    const server = await startServer();
    const device = await launchApp();
    try {
      const { page } = device;
      await setUpAdmin(page, server);
      await newNote(page, "Snippets");
      await page.getByLabel("Page title").press("Enter");
      await line(page, "Intro");
      await page.keyboard.type("```c++ ");
      await page.keyboard.type("int total = 0;");

      const code = bodyOf(page).locator("pre code");
      const picker = page.getByLabel("Code language");
      await expect(code.locator(".hljs-type")).toHaveText("int");
      await expect(code.locator(".hljs-number")).toHaveText("0");
      await expect(picker).toHaveValue("cpp");
      await expect(picker.locator('option[value="python-repl"]')).toHaveCount(0);

      // Clicking Copy must not steal editor focus, so immediate Ctrl/Cmd+Z undoes the last edit.
      await page.waitForTimeout(600);
      await page.keyboard.type("!");
      await expect(code).toHaveText("int total = 0;!");
      await page.getByRole("button", { name: "Copy code" }).click();
      await page.keyboard.press("ControlOrMeta+z");
      await expect(code).toHaveText("int total = 0;");

      await picker.selectOption("plaintext");
      await expect(code.locator("[class^='hljs-']")).toHaveCount(0);
      await picker.selectOption("javascript");
      await expect(code).toHaveClass("language-javascript");
      await expect(code.locator(".hljs-number")).toHaveText("0");
      await expect(code.locator(".hljs-type")).toHaveCount(0);

      await page.getByRole("button", { name: "Close Snippets" }).click();
      await sidebarOf(page).getByRole("button", { name: "Snippets", exact: true }).click();
      await expect(picker).toHaveValue("javascript");
      await expect(code).toHaveText("int total = 0;");
      await expect(code.locator(".hljs-number")).toHaveText("0");

      // The caret sits in the paragraph above, so the new language must re-highlight a block it is not in.
      await picker.selectOption("python");
      await expect(code.locator(".hljs-built_in")).toHaveText("int");
      expect(device.errors).toEqual([]);
    } finally {
      await device.close();
    }
  });

  test("edits offline and keeps the title and rich content across a restart", async ({ startServer }) => {
    const server = await startServer();
    const device = await launchApp();
    let relaunched: LaunchedApp | undefined;
    try {
      try {
        const { page } = device;
        await setUpAdmin(page, server);
        await server.stop();

        await newNote(page, "Offline field notes");
        await writeRichBody(page);
        await expectRichBody(page);

        // Reopening loads the Note from SQLite only after its queued edits are saved.
        await page.getByRole("button", { name: "Close Offline field notes" }).click();
        await sidebarOf(page).getByRole("button", { name: "Offline field notes", exact: true }).click();
        await expect(page.getByLabel("Page title")).toHaveValue("Offline field notes");
        await expectRichBody(page);
        expect(device.errors).toEqual([]);
      } finally {
        await device.close({ keepUserData: true });
      }

      relaunched = await launchApp(device.userData);
      const { page } = relaunched;
      const saved = sidebarOf(page).getByRole("button", { name: "Offline field notes", exact: true });
      await saved.click();
      await expect(page.getByRole("tab", { name: "Offline field notes" })).toBeVisible();
      await expect(page.getByLabel("Page title")).toHaveValue("Offline field notes");
      await expectRichBody(page);
      expect(relaunched.errors).toEqual([]);
    } finally {
      await relaunched?.close();
      await rm(device.userData, { recursive: true, force: true });
    }
  });

  test("saves rapid edits made just before the window closes", async ({ startServer }) => {
    const server = await startServer();
    const device = await launchApp();
    const lines = Array.from({ length: 6 }, (_, index) => `Line ${index + 1} written moments before closing`);
    const finalTitle = "Closing notes, every keystroke kept";
    let relaunched: LaunchedApp | undefined;
    try {
      try {
        const { page } = device;
        await setUpAdmin(page, server);
        await server.stop();

        await newNote(page, "Closing notes");
        await page.getByLabel("Page title").press("Enter");
        await page.keyboard.type(lines.join("\n"));
        // Stalls the main process so the quit below lands while the first title save is still in flight.
        const stalled = device.electron.evaluate(() => {
          const until = Date.now() + 1000;
          while (Date.now() < until);
        });
        await page.waitForTimeout(200);
        await page.evaluate((title) => {
          const field = document.querySelector("input[aria-label='Page title']");
          if (!(field instanceof HTMLInputElement)) throw new Error("Expected the Page title field");
          for (let end = field.value.length + 1; end <= title.length; end++) {
            field.value = title.slice(0, end);
            field.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }, finalTitle);
        await device.electron.evaluate(({ BrowserWindow }) => {
          for (const window of BrowserWindow.getAllWindows()) window.close();
        });
        await stalled;
      } finally {
        await device.close({ keepUserData: true });
      }

      relaunched = await launchApp(device.userData);
      const { page } = relaunched;
      await sidebarOf(page).getByRole("button", { name: finalTitle, exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue(finalTitle);
      await expect(bodyOf(page).locator("p")).toHaveText(lines);
      expect(relaunched.errors).toEqual([]);
    } finally {
      await relaunched?.close();
      await rm(device.userData, { recursive: true, force: true });
    }
  });

  test("keeps the title read-only until its Page has loaded", async ({ startServer }) => {
    const server = await startServer();
    const device = await launchApp();
    try {
      const { page } = device;
      await setUpAdmin(page, server);
      await page.evaluate(() => {
        const readOnlyOnMount: boolean[] = [];
        Reflect.set(window, "readOnlyOnMount", readOnlyOnMount);
        const seen = new WeakSet<Element>();
        new MutationObserver(() => {
          for (const field of document.querySelectorAll("input[aria-label='Page title']")) {
            if (seen.has(field)) continue;
            seen.add(field);
            readOnlyOnMount.push(field instanceof HTMLInputElement && field.readOnly);
          }
        }).observe(document.body, { childList: true, subtree: true });
      });

      await newNote(page, "Typed after loading");
      await page.getByLabel("Page title").press("End");
      await page.keyboard.type(" and kept");

      await expect(page.getByLabel("Page title")).toHaveValue("Typed after loading and kept");
      expect(await page.evaluate(() => Reflect.get(window, "readOnlyOnMount"))).toEqual([true]);
      expect(device.errors).toEqual([]);
    } finally {
      await device.close();
    }
  });

  test("co-edits one Page live on two Devices through the real Server", async ({ startServer }) => {
    const server = await startServer();
    const laptop = await launchApp();
    let desk: LaunchedApp | undefined;
    try {
      await setUpAdmin(laptop.page, server);
      await newNote(laptop.page, "Shared agenda");
      await laptop.page.getByLabel("Page title").press("Enter");
      await laptop.page.keyboard.type("Agenda from the laptop");

      desk = await launchApp();
      await logIn(desk.page, server);
      await sidebarOf(desk.page).getByRole("button", { name: "Shared agenda", exact: true }).click();
      await expect(desk.page.getByLabel("Page title")).toHaveValue("Shared agenda");
      await expect(bodyOf(desk.page)).toContainText("Agenda from the laptop");

      await laptop.page.getByLabel("Page title").fill("Shared agenda v2");
      await expect(desk.page.getByLabel("Page title")).toHaveValue("Shared agenda v2");
      await expect(desk.page.getByRole("tab", { name: "Shared agenda v2" })).toBeVisible();
      await expect(sidebarOf(desk.page).getByRole("button", { name: "Shared agenda v2", exact: true })).toBeVisible();

      await bodyOf(laptop.page).click();
      await laptop.page.keyboard.press("ControlOrMeta+End");
      await laptop.page.keyboard.press("Enter");
      await laptop.page.keyboard.type("Live from the laptop");
      await expect(bodyOf(desk.page)).toContainText("Live from the laptop");

      await bodyOf(desk.page).click();
      await desk.page.keyboard.press("ControlOrMeta+End");
      await desk.page.keyboard.press("Enter");
      await desk.page.keyboard.type("Reply from the desk");
      await expect(bodyOf(laptop.page)).toContainText("Reply from the desk");
      await desk.page.getByLabel("Page title").fill("Shared agenda v3");
      await expect(laptop.page.getByLabel("Page title")).toHaveValue("Shared agenda v3");
      await expect(laptop.page.getByRole("tab", { name: "Shared agenda v3" })).toBeVisible();

      await expect(bodyOf(laptop.page).locator("p")).toHaveText([
        "Agenda from the laptop",
        "Live from the laptop",
        "Reply from the desk",
      ]);
      await expect(bodyOf(desk.page).locator("p")).toHaveText([
        "Agenda from the laptop",
        "Live from the laptop",
        "Reply from the desk",
      ]);
      expect(laptop.errors).toEqual([]);
      expect(desk.errors).toEqual([]);
    } finally {
      await desk?.close();
      await laptop.close();
    }
  });
});

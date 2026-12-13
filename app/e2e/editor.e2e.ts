import { rm } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const password = "editor-pass-123";
// Generous enough for the /events stream's reconnect backoff after the Server comes back.
const syncTimeout = { timeout: 45_000 };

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
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

async function logIn(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByRole("button", { name: "Log in to Studio" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

const titleField = (page: Page) => page.getByRole("textbox", { name: "Note title" });
const noteBody = (page: Page) => page.getByLabel("Note body");
const sidebarNote = (page: Page, title: string) =>
  page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: title, exact: true });

async function newNote(page: Page, title: string): Promise<void> {
  await page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "New note" }).click();
  await expect(titleField(page)).toBeFocused();
  await page.keyboard.type(title);
  await expect(sidebarNote(page, title)).toBeVisible();
}

async function typeMarked(page: Page, shortcut: string, text: string): Promise<void> {
  await page.keyboard.press(shortcut);
  await page.keyboard.type(text);
  await page.keyboard.press(shortcut);
}

async function waitUntilSaved(page: Page): Promise<void> {
  await expect(page.locator(".note-editor")).toHaveAttribute("data-saving", "false");
}

test.describe("Desktop Note editor", () => {
  test("formats rich text, undoes title and body together, shows live titles, and keeps everything after relaunch", async ({
    startServer,
  }) => {
    const server = await startServer();
    const device = await launchApp();
    try {
      try {
        const { page } = device;
        await setUpAdmin(page, server);
        await newNote(page, "Field log");
        await expect(page.getByRole("tab", { name: "Field log" })).toBeVisible();
        await expect(page.locator(".crumb-row")).toContainText("Field log");

        await page.keyboard.press("Enter");
        await expect(noteBody(page)).toBeFocused();
        await page.keyboard.type("# Overview\n## Goals\n### Details\nPlain ");
        await typeMarked(page, "ControlOrMeta+b", "bold");
        await page.keyboard.type(" ");
        await typeMarked(page, "ControlOrMeta+i", "italic");
        await page.keyboard.type(" ");
        await typeMarked(page, "ControlOrMeta+u", "under");
        await page.keyboard.type(" ");
        await typeMarked(page, "ControlOrMeta+Shift+s", "strike");
        await page.keyboard.type(" ");
        await typeMarked(page, "ControlOrMeta+e", "code");
        await page.keyboard.type("\n- first\nsecond\n\n1. one\ntwo\n\n[ ] pack gear\n\n");
        await page.keyboard.type("line one");
        await page.keyboard.press("Shift+Enter");
        await page.keyboard.type("line two\n---");
        await page.keyboard.type("> quoted\n\n");
        await page.keyboard.type("``` ");
        await page.keyboard.type("let x = 1;");

        const body = noteBody(page);
        await expect(body.locator("h1")).toHaveText("Overview");
        await expect(body.locator("h2")).toHaveText("Goals");
        await expect(body.locator("h3")).toHaveText("Details");
        await expect(body.locator("strong")).toHaveText("bold");
        await expect(body.locator("em")).toHaveText("italic");
        await expect(body.locator("u")).toHaveText("under");
        await expect(body.locator("s")).toHaveText("strike");
        await expect(body.locator("p > code")).toHaveText("code");
        await expect(body.locator("ul:not([data-type]) > li")).toHaveText(["first", "second"]);
        await expect(body.locator("ol > li")).toHaveText(["one", "two"]);
        await expect(
          body.locator("p", { hasText: "line one" }).locator("br:not(.ProseMirror-trailingBreak)"),
        ).toHaveCount(1);
        await expect(body.locator("hr")).toHaveCount(1);
        await expect(body.locator("blockquote")).toHaveText("quoted");
        await expect(body.locator("pre code")).toHaveText("let x = 1;");

        const task = body.locator('ul[data-type="taskList"] > li');
        await expect(task.locator("p")).toHaveText("pack gear");
        await task.getByRole("checkbox").check();
        await expect(task).toHaveAttribute("data-checked", "true");

        await titleField(page).click();
        await page.keyboard.press("End");
        await page.keyboard.type(" v2");
        await expect(page.getByRole("tab", { name: "Field log v2" })).toBeVisible();
        await expect(sidebarNote(page, "Field log v2")).toBeVisible();
        await expect(page.locator(".crumb-row")).toContainText("Field log v2");
        await body.locator("pre code").click();
        await page.keyboard.press("End");
        await page.keyboard.type(" // tail");
        await expect(body.locator("pre code")).toHaveText("let x = 1; // tail");

        await page.keyboard.press("ControlOrMeta+z");
        await expect(body.locator("pre code")).toHaveText("let x = 1;");
        await expect(titleField(page)).toHaveValue("Field log v2");
        await page.keyboard.press("ControlOrMeta+z");
        await expect(titleField(page)).toHaveValue("Field log");
        await expect(sidebarNote(page, "Field log")).toBeVisible();
        await page.keyboard.press("ControlOrMeta+Shift+z");
        await expect(titleField(page)).toHaveValue("Field log v2");
        await page.keyboard.press("ControlOrMeta+Shift+z");
        await expect(body.locator("pre code")).toHaveText("let x = 1; // tail");
        await titleField(page).click();
        await page.keyboard.press("ControlOrMeta+z");
        await expect(body.locator("pre code")).toHaveText("let x = 1;");
        await page.keyboard.press("ControlOrMeta+y");
        await expect(body.locator("pre code")).toHaveText("let x = 1; // tail");
        await expect(titleField(page)).toBeFocused();

        // Title undo/redo keeps the caret after the restored text.
        await page.keyboard.press("End");
        await page.keyboard.press("Backspace");
        await page.keyboard.press("Backspace");
        await page.keyboard.press("Backspace");
        await expect(titleField(page)).toHaveValue("Field log");
        await page.keyboard.press("ControlOrMeta+z");
        await expect(titleField(page)).toHaveValue("Field log v2");
        await page.keyboard.type("!");
        await expect(titleField(page)).toHaveValue("Field log v2!");
        await page.keyboard.press("ControlOrMeta+z");
        await expect(titleField(page)).toHaveValue("Field log v2");

        await waitUntilSaved(page);
        expect(device.errors).toEqual([]);
      } finally {
        await device.close({ keepUserData: true });
      }

      const relaunched = await launchApp(device.userData);
      try {
        const { page } = relaunched;
        await sidebarNote(page, "Field log v2").click();
        await expect(titleField(page)).toHaveValue("Field log v2");
        const body = noteBody(page);
        await expect(body.locator("h1")).toHaveText("Overview");
        await expect(body.locator("strong")).toHaveText("bold");
        await expect(body.locator('ul[data-type="taskList"] > li')).toHaveAttribute("data-checked", "true");
        await expect(body.locator("pre code")).toHaveText("let x = 1; // tail");
        await expect(body.locator(":scope > *").last()).toHaveJSProperty("tagName", "PRE");
        expect(relaunched.errors).toEqual([]);
      } finally {
        await relaunched.close();
      }
    } finally {
      await rm(device.userData, { recursive: true, force: true });
    }
  });

  test("keeps offline edits across a relaunch and syncs them to a second device when the Server returns", async ({
    startServer,
  }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const laptop = await launchApp();
    let relaunched: LaunchedApp | undefined;
    let phone: LaunchedApp | undefined;
    try {
      try {
        const { page } = laptop;
        await setUpAdmin(page, server);
        await newNote(page, "Trip plan");
        await page.keyboard.press("Enter");
        await page.keyboard.type("Written online");

        await server.stop();
        await titleField(page).click();
        await page.keyboard.press("End");
        await page.keyboard.type(" (offline)");
        await noteBody(page).click();
        await page.keyboard.press("ControlOrMeta+End");
        await page.keyboard.type("\nWritten offline");
        await expect(noteBody(page).locator("p")).toHaveText(["Written online", "Written offline"]);
        await waitUntilSaved(page);
        expect(laptop.errors).toEqual([]);
      } finally {
        await laptop.close({ keepUserData: true });
      }

      relaunched = await launchApp(laptop.userData);
      await sidebarNote(relaunched.page, "Trip plan (offline)").click();
      await expect(titleField(relaunched.page)).toHaveValue("Trip plan (offline)");
      await expect(noteBody(relaunched.page).locator("p")).toHaveText(["Written online", "Written offline"]);

      await server.start();
      phone = await launchApp();
      await logIn(phone.page, server);
      await sidebarNote(phone.page, "Trip plan (offline)").click({ timeout: syncTimeout.timeout });
      await expect(noteBody(phone.page).locator("p")).toHaveText(["Written online", "Written offline"], syncTimeout);

      expect(relaunched.errors).toEqual([]);
      expect(phone.errors).toEqual([]);
    } finally {
      await phone?.close();
      await relaunched?.close();
      await rm(laptop.userData, { recursive: true, force: true });
    }
  });

  test("co-edits one Note live on two devices through the Server", async ({ startServer }) => {
    test.setTimeout(120_000);
    const server = await startServer();
    const laptop = await launchApp();
    let phone: LaunchedApp | undefined;
    try {
      await setUpAdmin(laptop.page, server);
      await newNote(laptop.page, "Shared draft");
      await laptop.page.keyboard.press("Enter");
      await laptop.page.keyboard.type("From laptop");

      phone = await launchApp();
      await logIn(phone.page, server);
      await sidebarNote(phone.page, "Shared draft").click(syncTimeout);
      await expect(noteBody(phone.page).locator("p")).toHaveText(["From laptop"], syncTimeout);

      await noteBody(phone.page).click();
      await phone.page.keyboard.press("ControlOrMeta+End");
      await phone.page.keyboard.type("\nFrom phone");
      await noteBody(laptop.page).locator("p", { hasText: "From laptop" }).click();
      await laptop.page.keyboard.press("End");
      await laptop.page.keyboard.type(" and more");
      for (const device of [laptop, phone]) {
        await expect(noteBody(device.page).locator("p")).toHaveText(
          ["From laptop and more", "From phone"],
          syncTimeout,
        );
      }

      await titleField(phone.page).click();
      await phone.page.keyboard.press("End");
      await phone.page.keyboard.type(" v2");
      await expect(titleField(laptop.page)).toHaveValue("Shared draft v2", syncTimeout);
      await expect(laptop.page.getByRole("tab", { name: "Shared draft v2" })).toBeVisible();
      await expect(sidebarNote(laptop.page, "Shared draft v2")).toBeVisible();

      // Active IME composition in the title survives a concurrent remote title edit.
      await titleField(laptop.page).click();
      await laptop.page.keyboard.press("End");
      const cdp = await laptop.page.context().newCDPSession(laptop.page);
      await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
      await cdp.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 });
      await titleField(phone.page).click();
      await phone.page.keyboard.press("Home");
      await phone.page.keyboard.type("Z");
      await expect(titleField(phone.page)).toHaveValue("ZShared draft v2");
      await expect(laptop.page.getByRole("tab", { name: "ZShared draft v2" })).toBeVisible(syncTimeout);
      await cdp.send("Input.insertText", { text: "日本" });
      await expect(titleField(laptop.page)).toHaveValue("ZShared draft v2日本", syncTimeout);
      await expect(titleField(phone.page)).toHaveValue("ZShared draft v2日本", syncTimeout);

      expect(laptop.errors).toEqual([]);
      expect(phone.errors).toEqual([]);
    } finally {
      await phone?.close();
      await laptop.close();
    }
  });
});
